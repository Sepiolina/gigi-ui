//! `ScopeRegistry` (RFC-001 §10.3): every request, stream, watcher and file handle belongs to the
//! scope that created it. Closing a scope cancels its token (and the tokens of all child scopes),
//! forgets its file handles and deletes its temp directory.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tokio_util::sync::CancellationToken;

/// Opaque handle to a host-managed file. The webview never sees the path (§10.5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHandle {
    /// Unguessable handle id.
    pub id: String,
    /// File name shown to the user (no directories).
    pub name: String,
    /// Size in bytes when the handle was created.
    pub size: u64,
    /// MIME type guessed from the extension.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    /// When the file was last changed, in milliseconds since 1970, if the system says so (A-60).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified: Option<u64>,
    /// Folder inside a listed `Folder`, such as `line2/shift1`; none at its top (A-60).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

/// Scope or file handle error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScopeError {
    /// `scope_open` with an id that is already open.
    AlreadyOpen(String),
    /// The scope (or the parent passed to `scope_open`) is not open.
    UnknownScope(String),
    /// The file handle does not exist or its scope was closed.
    UnknownFile(String),
    /// File system error.
    Io(String),
}

impl std::fmt::Display for ScopeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::AlreadyOpen(s) => write!(f, "scope `{s}` is already open"),
            Self::UnknownScope(s) => write!(f, "scope `{s}` is not open"),
            Self::UnknownFile(id) => write!(f, "unknown file handle `{id}`"),
            Self::Io(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for ScopeError {}

#[derive(Debug)]
struct ScopeEntry {
    parent: Option<String>,
    cancel: CancellationToken,
    children: Vec<String>,
    files: Vec<String>,
    temp_dir: Option<PathBuf>,
}

#[derive(Debug, Clone)]
struct FileEntry {
    scope: String,
    path: PathBuf,
    handle: FileHandle,
}

#[derive(Debug, Default)]
struct Inner {
    scopes: HashMap<String, ScopeEntry>,
    files: HashMap<String, FileEntry>,
    /// Handles given out by folder listings, so the same file keeps its handle (A-60).
    listed: HashMap<(String, PathBuf), String>,
    next_dir: u64,
}

/// Tracks open scopes, their cancellation tokens, file handles and temp directories.
#[derive(Debug)]
pub struct ScopeRegistry {
    temp_root: PathBuf,
    inner: Mutex<Inner>,
}

impl ScopeRegistry {
    /// Creates a registry whose per-scope temp directories live under `temp_root`.
    #[must_use]
    pub fn new(temp_root: impl Into<PathBuf>) -> Self {
        Self {
            temp_root: temp_root.into(),
            inner: Mutex::new(Inner::default()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Opens `scope_id` as a child of `parent` (or as a root scope).
    pub fn open(&self, scope_id: &str, parent: Option<&str>) -> Result<(), ScopeError> {
        let mut inner = self.lock();
        if inner.scopes.contains_key(scope_id) {
            return Err(ScopeError::AlreadyOpen(scope_id.to_string()));
        }
        let cancel = match parent {
            Some(p) => {
                let pe = inner
                    .scopes
                    .get_mut(p)
                    .ok_or_else(|| ScopeError::UnknownScope(p.to_string()))?;
                pe.children.push(scope_id.to_string());
                pe.cancel.child_token()
            }
            None => CancellationToken::new(),
        };
        inner.scopes.insert(
            scope_id.to_string(),
            ScopeEntry {
                parent: parent.map(str::to_string),
                cancel,
                children: Vec::new(),
                files: Vec::new(),
                temp_dir: None,
            },
        );
        Ok(())
    }

    /// Closes `scope_id` and all its descendants: cancels tokens, forgets file handles and
    /// deletes temp directories. Closing an unknown scope is a no-op.
    pub fn close(&self, scope_id: &str) {
        let mut dirs = Vec::new();
        {
            let mut inner = self.lock();
            if let Some(parent) = inner.scopes.get(scope_id).and_then(|e| e.parent.clone())
                && let Some(pe) = inner.scopes.get_mut(&parent)
            {
                pe.children.retain(|c| c != scope_id);
            }
            let mut stack = vec![scope_id.to_string()];
            while let Some(id) = stack.pop() {
                let Some(entry) = inner.scopes.remove(&id) else {
                    continue;
                };
                entry.cancel.cancel();
                for f in &entry.files {
                    inner.files.remove(f);
                }
                inner.listed.retain(|(scope, _), _| *scope != id);
                dirs.extend(entry.temp_dir);
                stack.extend(entry.children);
            }
        }
        for d in dirs {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    /// Closes every open scope (app shutdown).
    pub fn close_all(&self) {
        let roots: Vec<String> = self
            .lock()
            .scopes
            .iter()
            .filter(|(_, e)| e.parent.is_none())
            .map(|(k, _)| k.clone())
            .collect();
        for r in roots {
            self.close(&r);
        }
    }

    /// Whether `scope_id` is open.
    #[must_use]
    pub fn is_open(&self, scope_id: &str) -> bool {
        self.lock().scopes.contains_key(scope_id)
    }

    /// A new token that is cancelled when `scope_id` closes; cancelling it does not close the
    /// scope. Use one per request, stream or watcher.
    pub fn child_token(&self, scope_id: &str) -> Result<CancellationToken, ScopeError> {
        self.lock()
            .scopes
            .get(scope_id)
            .map(|e| e.cancel.child_token())
            .ok_or_else(|| ScopeError::UnknownScope(scope_id.to_string()))
    }

    /// The scope's temp directory, created on first use and deleted on close.
    pub fn temp_dir(&self, scope_id: &str) -> Result<PathBuf, ScopeError> {
        let mut inner = self.lock();
        let n = inner.next_dir;
        let entry = inner
            .scopes
            .get_mut(scope_id)
            .ok_or_else(|| ScopeError::UnknownScope(scope_id.to_string()))?;
        if let Some(d) = &entry.temp_dir {
            return Ok(d.clone());
        }
        let dir = self.temp_root.join(format!("scope-{n}"));
        std::fs::create_dir_all(&dir)
            .map_err(|e| ScopeError::Io(format!("cannot create `{}`: {e}", dir.display())))?;
        entry.temp_dir = Some(dir.clone());
        inner.next_dir += 1;
        Ok(dir)
    }

    /// Registers `path` under `scope_id` and returns its handle. `display_name` defaults to the
    /// file name.
    pub fn register_file(
        &self,
        scope_id: &str,
        path: &Path,
        display_name: Option<&str>,
    ) -> Result<FileHandle, ScopeError> {
        let meta = std::fs::metadata(path)
            .map_err(|e| ScopeError::Io(format!("cannot stat `{}`: {e}", path.display())))?;
        let name = display_name
            .map(str::to_string)
            .or_else(|| path.file_name().map(|n| n.to_string_lossy().into_owned()))
            .unwrap_or_else(|| "file".to_string());
        let handle = FileHandle {
            id: new_handle_id(),
            mime: guess_mime(&name).map(str::to_string),
            name,
            size: meta.len(),
            modified: modified_ms(&meta),
            folder: None,
        };
        let mut inner = self.lock();
        let entry = inner
            .scopes
            .get_mut(scope_id)
            .ok_or_else(|| ScopeError::UnknownScope(scope_id.to_string()))?;
        entry.files.push(handle.id.clone());
        inner.files.insert(
            handle.id.clone(),
            FileEntry {
                scope: scope_id.to_string(),
                path: path.to_path_buf(),
                handle: handle.clone(),
            },
        );
        Ok(handle)
    }

    /// Registers the files of one folder listing, as `(path, name, folder inside)` (A-60). A file
    /// that was listed before under this scope keeps its handle, so what the operator picked stays
    /// picked and listing again and again does not pile up handles. Files that are gone by now are
    /// left out.
    pub fn register_listing(
        &self,
        scope_id: &str,
        files: &[(PathBuf, String, String)],
    ) -> Result<Vec<FileHandle>, ScopeError> {
        let mut out = Vec::with_capacity(files.len());
        for (path, name, inside) in files {
            // Outside the lock: a slow network share must not hold up everything else.
            let Ok(meta) = std::fs::metadata(path) else {
                continue;
            };
            let mut inner = self.lock();
            let inner = &mut *inner;
            let entry = inner
                .scopes
                .get_mut(scope_id)
                .ok_or_else(|| ScopeError::UnknownScope(scope_id.to_string()))?;
            let id = inner
                .listed
                .entry((scope_id.to_string(), path.clone()))
                .or_insert_with(|| {
                    let id = new_handle_id();
                    entry.files.push(id.clone());
                    id
                });
            let handle = FileHandle {
                id: id.clone(),
                name: name.clone(),
                size: meta.len(),
                mime: guess_mime(name).map(str::to_string),
                modified: modified_ms(&meta),
                folder: Some(inside.clone()).filter(|f| !f.is_empty()),
            };
            inner.files.insert(
                handle.id.clone(),
                FileEntry {
                    scope: scope_id.to_string(),
                    path: path.clone(),
                    handle: handle.clone(),
                },
            );
            out.push(handle);
        }
        Ok(out)
    }

    /// Host-side path and metadata of a handle. Never send the path to the webview.
    pub fn file_path(&self, handle_id: &str) -> Result<(PathBuf, FileHandle), ScopeError> {
        self.lock()
            .files
            .get(handle_id)
            .map(|f| (f.path.clone(), f.handle.clone()))
            .ok_or_else(|| ScopeError::UnknownFile(handle_id.to_string()))
    }

    /// Scope that owns a handle.
    pub fn file_scope(&self, handle_id: &str) -> Result<String, ScopeError> {
        self.lock()
            .files
            .get(handle_id)
            .map(|f| f.scope.clone())
            .ok_or_else(|| ScopeError::UnknownFile(handle_id.to_string()))
    }

    /// Size of a handle's file right now (it may have been replaced since it was registered).
    pub async fn file_size(&self, handle_id: &str) -> Result<u64, ScopeError> {
        let (path, _) = self.file_path(handle_id)?;
        let meta = tokio::fs::metadata(&path)
            .await
            .map_err(|e| ScopeError::Io(format!("cannot read file: {e}")))?;
        Ok(meta.len())
    }

    /// Up to `length` bytes of a handle's file from `offset` (at most [`MAX_READ_PIECE`]); fewer
    /// at its end. Lets a viewer open a large document without loading all of it (A-56).
    pub async fn read_range(
        &self,
        handle_id: &str,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>, ScopeError> {
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        let (path, _) = self.file_path(handle_id)?;
        let io = |e: std::io::Error| ScopeError::Io(format!("cannot read file: {e}"));
        let mut file = tokio::fs::File::open(&path).await.map_err(io)?;
        file.seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(io)?;
        let mut out = Vec::new();
        file.take(length.min(MAX_READ_PIECE))
            .read_to_end(&mut out)
            .await
            .map_err(io)?;
        Ok(out)
    }

    /// `file_read_text`: reads a handle as text, failing if larger than `max_bytes`. `old_page`
    /// names the code page for text that is not Unicode (see [`crate::text::decode`]).
    pub async fn read_text(
        &self,
        handle_id: &str,
        max_bytes: u64,
        old_page: Option<&str>,
    ) -> Result<String, ScopeError> {
        let (path, _) = self.file_path(handle_id)?;
        let meta = tokio::fs::metadata(&path)
            .await
            .map_err(|e| ScopeError::Io(format!("cannot read file: {e}")))?;
        if meta.len() > max_bytes {
            return Err(ScopeError::Io(format!(
                "file is {} bytes, limit is {max_bytes}",
                meta.len()
            )));
        }
        let bytes = tokio::fs::read(&path)
            .await
            .map_err(|e| ScopeError::Io(format!("cannot read file: {e}")))?;
        if bytes.len() as u64 > max_bytes {
            return Err(ScopeError::Io(format!(
                "file grew beyond {max_bytes} bytes"
            )));
        }
        Ok(crate::text::decode(&bytes, old_page))
    }
}

/// Largest piece one [`ScopeRegistry::read_range`] or asset read returns.
pub const MAX_READ_PIECE: u64 = 4 * 1024 * 1024;

fn modified_ms(meta: &std::fs::Metadata) -> Option<u64> {
    let since = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    u64::try_from(since.as_millis()).ok()
}

/// A random, unguessable handle id (`f-<32 hex>`).
fn new_handle_id() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("OS random source");
    let mut s = String::with_capacity(34);
    s.push_str("f-");
    for x in b {
        s.push_str(&format!("{x:02x}"));
    }
    s
}

/// MIME type for common factory file extensions.
#[must_use]
pub fn guess_mime(name: &str) -> Option<&'static str> {
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    Some(match ext.as_str() {
        "json" => "application/json",
        "csv" => "text/csv",
        "txt" | "log" => "text/plain",
        "xml" => "application/xml",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls" => "application/vnd.ms-excel",
        "wav" => "audio/wav",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_cancels_descendants_and_deletes_temp_files() {
        let root = tempfile::tempdir().unwrap();
        let reg = ScopeRegistry::new(root.path());
        reg.open("app", None).unwrap();
        reg.open("station:A", Some("app")).unwrap();
        reg.open("run:1", Some("station:A")).unwrap();
        let app_tok = reg.child_token("app").unwrap();
        let run_tok = reg.child_token("run:1").unwrap();

        let dir = reg.temp_dir("run:1").unwrap();
        let f = dir.join("report.csv");
        std::fs::write(&f, "a,b\n").unwrap();
        let h = reg.register_file("run:1", &f, None).unwrap();
        assert_eq!(h.mime.as_deref(), Some("text/csv"));
        assert_eq!(h.size, 4);

        reg.close("station:A");
        assert!(run_tok.is_cancelled());
        assert!(!app_tok.is_cancelled());
        assert!(!reg.is_open("run:1"));
        assert!(!dir.exists(), "temp dir deleted");
        assert_eq!(
            reg.file_path(&h.id).unwrap_err(),
            ScopeError::UnknownFile(h.id.clone())
        );
        // Re-opening the same id after close works.
        reg.open("station:A", Some("app")).unwrap();
        reg.close_all();
        assert!(app_tok.is_cancelled());
    }

    #[test]
    fn open_errors() {
        let reg = ScopeRegistry::new(std::env::temp_dir());
        reg.open("app", None).unwrap();
        assert_eq!(
            reg.open("app", None),
            Err(ScopeError::AlreadyOpen("app".into()))
        );
        assert_eq!(
            reg.open("x", Some("nope")),
            Err(ScopeError::UnknownScope("nope".into()))
        );
        reg.close("never-opened");
    }

    #[tokio::test]
    async fn read_text_respects_limit() {
        let root = tempfile::tempdir().unwrap();
        let reg = ScopeRegistry::new(root.path());
        reg.open("app", None).unwrap();
        let f = root.path().join("a.txt");
        std::fs::write(&f, "hello").unwrap();
        let h = reg.register_file("app", &f, Some("shown.txt")).unwrap();
        assert_eq!(h.name, "shown.txt");
        assert_eq!(reg.read_text(&h.id, 5, None).await.unwrap(), "hello");
        assert!(reg.read_text(&h.id, 4, None).await.is_err());
        let other = new_handle_id();
        assert_ne!(other, h.id);
        assert_eq!(other.len(), 34);
    }
}
