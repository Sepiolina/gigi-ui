//! File access for Gembarq Studio (RFC-001 §8.1, §8.4): open, conflict-checked atomic save, and a
//! watcher that reports edits made outside Studio (VS Code, `git pull`). Plain Rust, tested with
//! `cargo test`; the Tauri commands in [`crate::commands`] only forward to it.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

/// A file opened in Studio (`StudioFile` in `@gembarq/studio-ide`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenedFile {
    /// Absolute path.
    pub path: String,
    /// File name for the title bar.
    pub name: String,
    /// UTF-8 text.
    pub text: String,
    /// BLAKE3 hex of the bytes on disk.
    pub hash: String,
}

/// Result of [`save`] (`SaveResult` in `@gembarq/studio-ide`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum SaveOutcome {
    /// Written; `hash` is the new content hash.
    Saved {
        /// Always `true`.
        ok: bool,
        /// BLAKE3 hex of the written bytes.
        hash: String,
    },
    /// The file changed on disk since the expected hash; nothing was written.
    Conflict {
        /// Always `false`.
        ok: bool,
        /// Always `true`.
        conflict: bool,
        /// Current disk text.
        #[serde(rename = "diskText")]
        disk_text: String,
        /// Current disk hash.
        #[serde(rename = "diskHash")]
        disk_hash: String,
    },
}

/// An edit made outside Studio (`ExternalChange` in `@gembarq/studio-ide`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ExternalChange {
    /// New text.
    pub text: String,
    /// BLAKE3 hex of the new bytes.
    pub hash: String,
}

/// BLAKE3 hex of `bytes`.
#[must_use]
pub fn hash(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

fn io_err(path: &Path, e: &std::io::Error) -> String {
    format!("{}: {e}", path.display())
}

/// Reads a `.gembarq` file. Fails on I/O errors and on text that is not UTF-8.
pub fn read(path: &Path) -> Result<OpenedFile, String> {
    let bytes = std::fs::read(path).map_err(|e| io_err(path, &e))?;
    let hash = hash(&bytes);
    let text =
        String::from_utf8(bytes).map_err(|_| format!("{} is not UTF-8 text", path.display()))?;
    let path = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    Ok(OpenedFile {
        name: path
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
        path: path.to_string_lossy().into_owned(),
        text,
        hash,
    })
}

/// Writes `text` to `path` unless the file on disk no longer has `expected_hash` (an external
/// edit that Studio has not loaded). The write goes to a temporary file in the same folder
/// that is then renamed over the target, so readers never see a half-written file.
pub fn save(path: &Path, text: &str, expected_hash: Option<&str>) -> Result<SaveOutcome, String> {
    if let Some(expected) = expected_hash {
        match std::fs::read(path) {
            Ok(disk) if hash(&disk) != expected => {
                return Ok(SaveOutcome::Conflict {
                    ok: false,
                    conflict: true,
                    disk_hash: hash(&disk),
                    disk_text: String::from_utf8_lossy(&disk).into_owned(),
                });
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(io_err(path, &e)),
        }
    }
    atomic_write(path, text.as_bytes())?;
    Ok(SaveOutcome::Saved {
        ok: true,
        hash: hash(text.as_bytes()),
    })
}

/// Writes `bytes` via a sibling temporary file and a rename.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = path
        .file_name()
        .map_or_else(|| "file".into(), |n| n.to_string_lossy().into_owned());
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| io_err(&tmp, &e))?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(io_err(path, &e));
    }
    Ok(())
}

/// A file of a new project (`CreateProjectRequest.files` in `@gembarq/studio-ide`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ProjectFile {
    /// File name inside the project folder.
    pub name: String,
    /// UTF-8 text.
    pub text: String,
}

/// A name with no folder part that is safe on Windows and Linux.
fn plain_name(name: &str, allow_dot: bool) -> bool {
    let first_ok = name
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || (allow_dot && c == '.'));
    first_ok
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Creates `parent/folder/` with `files` (A-33) and returns `main` opened. Refuses a folder
/// that already exists with files in it, names with folder parts, and a `main` not in `files`.
pub fn create_project(
    parent: &Path,
    folder: &str,
    files: &[ProjectFile],
    main: &str,
) -> Result<OpenedFile, String> {
    if !plain_name(folder, false) {
        return Err(format!("`{folder}` cannot be used as a folder name."));
    }
    if let Some(f) = files.iter().find(|f| !plain_name(&f.name, true)) {
        return Err(format!("`{}` cannot be used as a file name.", f.name));
    }
    if !files.iter().any(|f| f.name == main) {
        return Err(format!("{main} is not one of the files."));
    }
    let dir = parent.join(folder);
    match std::fs::read_dir(&dir) {
        Ok(mut rd) => {
            if rd.next().is_some() {
                return Err(format!(
                    "The folder {folder} already exists in {} and is not empty.",
                    parent.display()
                ));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir(&dir).map_err(|e| io_err(&dir, &e))?;
        }
        Err(e) => return Err(io_err(&dir, &e)),
    }
    for f in files {
        atomic_write(&dir.join(&f.name), f.text.as_bytes())?;
    }
    read(&dir.join(main))
}

/// First line of every page `gembarq-c doc` writes (`gembarq_edit::docs::GENERATED_MARK`):
/// pages that start with it may be replaced or removed when the docs are written again.
pub const GENERATED_MARK: &str = "<!-- Generated by gembarq-c doc";

/// Writes generated docs (A-35) into `docs/` next to `source` and removes generated pages
/// there that are no longer produced; hand-written files are left alone. Returns the folder.
pub fn write_docs(source: &Path, files: &[ProjectFile]) -> Result<PathBuf, String> {
    if let Some(f) = files
        .iter()
        .find(|f| !plain_name(&f.name, false) || !f.name.ends_with(".md"))
    {
        return Err(format!("`{}` cannot be used as a docs page name.", f.name));
    }
    let dir = source
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
        .join("docs");
    std::fs::create_dir_all(&dir).map_err(|e| io_err(&dir, &e))?;
    let rd = std::fs::read_dir(&dir).map_err(|e| io_err(&dir, &e))?;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".md") || files.iter().any(|f| f.name == name) {
            continue;
        }
        let path = entry.path();
        if std::fs::read_to_string(&path).is_ok_and(|t| t.starts_with(GENERATED_MARK)) {
            std::fs::remove_file(&path).map_err(|e| io_err(&path, &e))?;
        }
    }
    for f in files {
        let path = dir.join(&f.name);
        if std::fs::read(&path).is_ok_and(|old| old == f.text.as_bytes()) {
            continue;
        }
        atomic_write(&path, f.text.as_bytes())?;
    }
    Ok(dir)
}

/// The content hash Studio last read or wrote for the watched file. Saves update it, so the
/// watcher does not report Studio's own writes.
#[derive(Debug, Clone, Default)]
pub struct KnownHash(Arc<Mutex<Option<String>>>);

impl KnownHash {
    /// Records `hash` as Studio's own version.
    pub fn set(&self, hash: String) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(hash);
    }

    /// The recorded hash.
    #[must_use]
    pub fn get(&self) -> Option<String> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Restores an earlier value from [`Self::get`].
    pub fn restore(&self, hash: Option<String>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = hash;
    }

    /// Replaces the known hash with `hash`; returns `true` if it changed.
    fn update(&self, hash: &str) -> bool {
        let mut g = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if g.as_deref() == Some(hash) {
            return false;
        }
        *g = Some(hash.to_string());
        true
    }
}

/// Watches one file for external edits. Uses the OS watcher on the file's folder and falls back
/// to polling (network shares, D-20); events are debounced and compared by content hash, so
/// editors that write through a temporary file and a rename are reported once.
pub struct FileWatch {
    stop: mpsc::Sender<()>,
    _watcher: Option<notify::RecommendedWatcher>,
}

impl std::fmt::Debug for FileWatch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FileWatch").finish_non_exhaustive()
    }
}

/// Debounce for bursts of file events.
const DEBOUNCE: Duration = Duration::from_millis(120);

impl FileWatch {
    /// Starts watching `path`. `known` is Studio's current hash of it; `on_change` runs on a
    /// background thread for each external change.
    pub fn start(
        path: PathBuf,
        known: KnownHash,
        poll: Duration,
        on_change: impl Fn(ExternalChange) + Send + 'static,
    ) -> Self {
        use notify::Watcher as _;
        let (tick_tx, tick_rx) = mpsc::channel::<()>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let name = path.file_name().map(std::ffi::OsStr::to_os_string);
        let dir = path
            .parent()
            .map_or_else(|| PathBuf::from("."), Path::to_path_buf);
        let tx = tick_tx.clone();
        let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if let Ok(ev) = res
                && ev
                    .paths
                    .iter()
                    .any(|p| p.file_name().map(std::ffi::OsStr::to_os_string) == name)
            {
                let _ = tx.send(());
            }
        })
        .ok()
        .and_then(|mut w| {
            w.watch(&dir, notify::RecursiveMode::NonRecursive)
                .ok()
                .map(|()| w)
        });
        let poll_every = if watcher.is_some() {
            poll.max(Duration::from_secs(2))
        } else {
            poll
        };

        thread::spawn(move || {
            let mut stamp = stamp_of(&path);
            loop {
                let woke = tick_rx.recv_timeout(poll_every);
                if stop_rx.try_recv().is_ok()
                    || matches!(woke, Err(mpsc::RecvTimeoutError::Disconnected))
                {
                    return;
                }
                if woke.is_ok() {
                    // Let the burst settle (truncate + write, or temp file + rename).
                    thread::sleep(DEBOUNCE);
                    while tick_rx.try_recv().is_ok() {}
                } else {
                    let now = stamp_of(&path);
                    if now == stamp {
                        continue;
                    }
                }
                stamp = stamp_of(&path);
                let Ok(bytes) = std::fs::read(&path) else {
                    continue;
                };
                if known.get().as_deref() == Some(hash(&bytes).as_str()) {
                    continue;
                }
                // Read again before telling Studio: this may be a file that another program has
                // emptied and not written yet.
                let mut stopped = false;
                let bytes = settled(
                    bytes,
                    || {
                        thread::sleep(DEBOUNCE);
                        stopped = stop_rx.try_recv().is_ok();
                        !stopped
                    },
                    || std::fs::read(&path).ok(),
                );
                if stopped {
                    return;
                }
                let Some(bytes) = bytes else {
                    continue;
                };
                let h = hash(&bytes);
                if !known.update(&h) {
                    continue;
                }
                match String::from_utf8(bytes) {
                    Ok(text) => on_change(ExternalChange { text, hash: h }),
                    Err(_) => log::warn!("{} changed on disk but is not UTF-8", path.display()),
                }
            }
        });
        drop(tick_tx);
        Self {
            stop: stop_tx,
            _watcher: watcher,
        }
    }
}

impl Drop for FileWatch {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

/// Reads until two reads in a row give the same content. `None` when `wait` says to give up or
/// the file cannot be read.
fn settled(
    first: Vec<u8>,
    mut wait: impl FnMut() -> bool,
    mut read: impl FnMut() -> Option<Vec<u8>>,
) -> Option<Vec<u8>> {
    let mut last = first;
    while wait() {
        let next = read()?;
        if next == last {
            return Some(last);
        }
        last = next;
    }
    None
}

fn stamp_of(path: &Path) -> Option<(SystemTime, u64)> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn write_docs_replaces_generated_pages_only() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("line.gembarq");
        let docs = dir.path().join("docs");
        std::fs::create_dir(&docs).unwrap();
        std::fs::write(
            docs.join("old-screen.md"),
            format!("{GENERATED_MARK} -->\nold"),
        )
        .unwrap();
        std::fs::write(docs.join("notes.md"), "hand written").unwrap();
        let page = |name: &str| ProjectFile {
            name: name.into(),
            text: format!("{GENERATED_MARK} -->\n# {name}\n"),
        };
        let out = write_docs(&src, &[page("README.md"), page("screen-login.md")]).unwrap();
        assert_eq!(out, docs);
        assert!(docs.join("README.md").exists() && docs.join("screen-login.md").exists());
        assert!(
            !docs.join("old-screen.md").exists(),
            "stale generated page removed"
        );
        assert_eq!(
            std::fs::read_to_string(docs.join("notes.md")).unwrap(),
            "hand written"
        );
        assert!(write_docs(&src, &[page("../escape.md")]).is_err());
        assert!(
            write_docs(
                &src,
                &[ProjectFile {
                    name: "x.sh".into(),
                    text: String::new()
                }]
            )
            .is_err()
        );
    }

    #[test]
    fn create_project_writes_a_fresh_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let files = [
            ProjectFile {
                name: "line.gembarq".into(),
                text: "app \"Line\"\n".into(),
            },
            ProjectFile {
                name: ".gitignore".into(),
                text: "*.gembarq.pkg\n".into(),
            },
        ];
        let opened = create_project(dir.path(), "line", &files, "line.gembarq").unwrap();
        assert_eq!(opened.name, "line.gembarq");
        assert_eq!(opened.text, "app \"Line\"\n");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("line").join(".gitignore")).unwrap(),
            "*.gembarq.pkg\n"
        );
        // Not over an existing project.
        let again = create_project(dir.path(), "line", &files, "line.gembarq").unwrap_err();
        assert!(again.contains("not empty"), "{again}");
        // An empty folder is fine.
        std::fs::create_dir(dir.path().join("empty")).unwrap();
        assert!(create_project(dir.path(), "empty", &files, "line.gembarq").is_ok());
        // No paths, no missing main file.
        assert!(create_project(dir.path(), "../up", &files, "line.gembarq").is_err());
        assert!(create_project(dir.path(), ".hidden", &files, "line.gembarq").is_err());
        let bad = [ProjectFile {
            name: "../x.gembarq".into(),
            text: String::new(),
        }];
        assert!(create_project(dir.path(), "x", &bad, "../x.gembarq").is_err());
        assert!(create_project(dir.path(), "y", &files, "other.gembarq").is_err());
        assert!(!dir.path().join("y").exists());
    }

    #[test]
    fn save_refuses_to_overwrite_an_external_edit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.gembarq");
        std::fs::write(&path, "app \"A\"\n").unwrap();
        let opened = read(&path).unwrap();
        assert_eq!(opened.name, "app.gembarq");
        assert_eq!(opened.hash, hash(b"app \"A\"\n"));

        let saved = save(&path, "app \"B\"\n", Some(&opened.hash)).unwrap();
        let SaveOutcome::Saved { hash: h1, .. } = saved else {
            panic!("{saved:?}")
        };
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "app \"B\"\n");

        std::fs::write(&path, "app \"C\"\n").unwrap();
        let conflict = save(&path, "app \"D\"\n", Some(&h1)).unwrap();
        assert!(
            matches!(conflict, SaveOutcome::Conflict { ref disk_text, .. } if disk_text == "app \"C\"\n")
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "app \"C\"\n");

        // Without an expected hash (Keep mine / Save As) the write goes through.
        assert!(matches!(
            save(&path, "app \"D\"\n", None).unwrap(),
            SaveOutcome::Saved { .. }
        ));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "app \"D\"\n");
        // No temporary files are left behind.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn read_rejects_non_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.gembarq");
        std::fs::write(&path, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read(&path).unwrap_err().contains("not UTF-8"));
    }

    #[test]
    fn serializes_like_the_ts_host_types() {
        let s = serde_json::to_value(SaveOutcome::Conflict {
            ok: false,
            conflict: true,
            disk_text: "x".into(),
            disk_hash: "h".into(),
        })
        .unwrap();
        assert_eq!(
            s,
            serde_json::json!({ "ok": false, "conflict": true, "diskText": "x", "diskHash": "h" })
        );
    }

    #[test]
    fn a_file_that_is_still_being_written_is_read_again() {
        // Emptied, half written, written.
        let mut reads = [&b"thr"[..], b"three", b"three"].into_iter();
        let got = settled(Vec::new(), || true, || reads.next().map(<[u8]>::to_vec));
        assert_eq!(got.as_deref(), Some(&b"three"[..]));
        // The watch ended, or the file is gone for a moment.
        assert_eq!(settled(Vec::new(), || false, || Some(Vec::new())), None);
        assert_eq!(settled(Vec::new(), || true, || None), None);
    }

    fn wait_for(rx: &mpsc::Receiver<ExternalChange>) -> Option<ExternalChange> {
        rx.recv_timeout(Duration::from_secs(10)).ok()
    }

    fn watcher_reports_external_edits_only(poll: Duration) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.gembarq");
        std::fs::write(&path, "one\n").unwrap();
        let known = KnownHash::default();
        known.set(hash(b"one\n"));
        let (tx, rx) = mpsc::channel();
        let _w = FileWatch::start(path.clone(), known.clone(), poll, move |c| {
            let _ = tx.send(c);
        });
        // Give the OS watcher time to arm.
        thread::sleep(Duration::from_millis(200));

        // Studio's own save: the known hash is updated first, so nothing is reported.
        known.set(hash(b"two\n"));
        atomic_write(&path, b"two\n").unwrap();
        thread::sleep(Duration::from_millis(600));
        assert!(rx.try_recv().is_err(), "own save was reported");

        // An external editor writes the file.
        let start = Instant::now();
        std::fs::write(&path, "three, with a longer line\n").unwrap();
        let change = wait_for(&rx).expect("external change reported");
        assert_eq!(change.text, "three, with a longer line\n");
        assert!(start.elapsed() < Duration::from_secs(10));
        // Reported once per content.
        thread::sleep(Duration::from_millis(400));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn watcher_reports_external_edits_with_os_events() {
        watcher_reports_external_edits_only(Duration::from_millis(100));
    }
}
