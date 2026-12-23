//! `Folder` host part (A-60): the files of a folder that the PC's administrator set up in
//! `instancer.toml` `[folders]`, or that the operator pointed at in the native folder dialog.
//!
//! The webview only ever names a folder (`tester_logs`); it gets file handles, never access by
//! path. Listing never leaves the folder: links are skipped. Saving needs `write = true` in
//! `instancer.toml` and never replaces a file.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::scope::{FileHandle, ScopeError, ScopeRegistry};
use crate::watch::glob_match;

/// Most files one listing returns.
pub const MAX_SHOW: usize = 5_000;
/// Most files and folders one listing looks at, so a wrong folder cannot hang the app.
const MAX_LOOKED_AT: usize = 200_000;
/// How many folders deep a listing with `subfolders` goes.
const MAX_DEPTH: usize = 8;

/// One entry of `[folders]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderConfig {
    /// The folder on this PC or the network.
    pub path: PathBuf,
    /// Whether the app may save files in it.
    pub write: bool,
    /// Whether the operator may point at another folder instead (when the app offers it).
    pub choose: bool,
}

/// `FolderListSpec` from the webview.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderListSpec {
    /// Scope that owns the handles.
    pub scope_id: String,
    /// Name under `[folders]`.
    pub folder: String,
    /// File names to list, such as `*.csv` or `*.csv;*.txt`; all files when absent.
    #[serde(default)]
    pub pattern: Option<String>,
    /// Looks in folders inside the folder too.
    #[serde(default)]
    pub subfolders: bool,
    /// How many of the newest files to return.
    pub limit: usize,
}

/// The newest files of a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderPage {
    /// Where the files are, as text to show. It gives no access.
    pub path: String,
    /// The operator pointed at this folder; it is not the one from `instancer.toml`.
    pub chosen: bool,
    /// Whether the operator may point at another folder on this PC.
    pub can_choose: bool,
    /// How many files match, also those that are not in `files`.
    pub total: usize,
    /// Newest first.
    pub files: Vec<FileHandle>,
    /// Why the files could not be listed; `files` is empty then.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// Folders of the running app.
#[derive(Debug)]
pub struct FolderService {
    scopes: Arc<ScopeRegistry>,
    configured: BTreeMap<String, FolderConfig>,
    /// Folders the operator pointed at, until the app is started again.
    chosen: Mutex<HashMap<String, PathBuf>>,
}

struct Found {
    path: PathBuf,
    name: String,
    /// Folder inside the listed one, with `/`; empty at the top.
    inside: String,
    modified: Option<SystemTime>,
}

impl FolderService {
    /// Creates the service from `[folders]`.
    #[must_use]
    pub fn new(scopes: Arc<ScopeRegistry>, configured: BTreeMap<String, FolderConfig>) -> Self {
        Self {
            scopes,
            configured,
            chosen: Mutex::new(HashMap::new()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, PathBuf>> {
        self.chosen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Whether the operator may point `folder` somewhere else on this PC.
    #[must_use]
    pub fn can_choose(&self, folder: &str) -> bool {
        self.configured.get(folder).is_none_or(|c| c.choose)
    }

    /// Where `folder` is now, and whether the operator chose it.
    fn place(&self, folder: &str) -> Result<(PathBuf, bool), ScopeError> {
        if let Some(p) = self.lock().get(folder) {
            return Ok((p.clone(), true));
        }
        self.configured
            .get(folder)
            .map(|c| (c.path.clone(), false))
            .ok_or_else(|| {
                ScopeError::Io(format!(
                    "this PC has no folder named \"{folder}\" yet: add it under [folders] in instancer.toml"
                ))
            })
    }

    /// The folder a dialog should open in.
    #[must_use]
    pub fn start_dir(&self, folder: &str) -> Option<PathBuf> {
        self.place(folder).ok().map(|(p, _)| p)
    }

    /// Uses the folder the operator picked in the native dialog, until [`Self::use_default`] or
    /// the next start of the app.
    pub fn set_chosen(&self, folder: &str, path: PathBuf) -> Result<(), ScopeError> {
        if !self.can_choose(folder) {
            return Err(ScopeError::Io(format!(
                "this PC does not allow another folder for \"{folder}\""
            )));
        }
        self.lock().insert(folder.to_string(), path);
        Ok(())
    }

    /// Goes back to the folder from `instancer.toml`.
    pub fn use_default(&self, folder: &str) {
        self.lock().remove(folder);
    }

    /// Lists the newest files. A folder that is missing or cannot be read is reported in
    /// `problem`, so the app can still offer another one. Blocks: call it off the async threads.
    pub fn list(&self, spec: &FolderListSpec) -> Result<FolderPage, ScopeError> {
        if !self.scopes.is_open(&spec.scope_id) {
            return Err(ScopeError::UnknownScope(spec.scope_id.clone()));
        }
        let mut page = FolderPage {
            path: String::new(),
            chosen: false,
            can_choose: self.can_choose(&spec.folder),
            total: 0,
            files: Vec::new(),
            problem: None,
        };
        let dir = match self.place(&spec.folder) {
            Ok((dir, chosen)) => {
                page.path = dir.display().to_string();
                page.chosen = chosen;
                dir
            }
            Err(e) => {
                page.problem = Some(e.to_string());
                return Ok(page);
            }
        };
        let pattern = spec.pattern.as_deref().filter(|p| !p.trim().is_empty());
        let mut found = match find_files(&dir, pattern, spec.subfolders) {
            Ok(f) => f,
            Err(e) => {
                page.problem = Some(read_problem(&e));
                return Ok(page);
            }
        };
        page.total = found.len();
        found.sort_by(|a, b| {
            (Reverse(a.modified), &a.inside, &a.name).cmp(&(
                Reverse(b.modified),
                &b.inside,
                &b.name,
            ))
        });
        found.truncate(spec.limit.min(MAX_SHOW));
        let files: Vec<_> = found
            .into_iter()
            .map(|f| (f.path, f.name, f.inside))
            .collect();
        page.files = self.scopes.register_listing(&spec.scope_id, &files)?;
        Ok(page)
    }

    /// Copies a file handle into the folder under `name` and returns the name it got: a file that
    /// is there already is never replaced, the new one becomes `name (2)`.
    pub fn save(&self, folder: &str, file_id: &str, name: &str) -> Result<String, ScopeError> {
        let (src, handle) = self.scopes.file_path(file_id)?;
        let (dir, chosen) = self.place(folder)?;
        if !self.configured.get(folder).is_some_and(|c| c.write) {
            return Err(ScopeError::Io(format!(
                "the app may not save files in \"{folder}\" on this PC: set write = true for it under [folders] in instancer.toml"
            )));
        }
        if chosen && !dir.is_dir() {
            return Err(ScopeError::Io(
                "the chosen folder is not there any more".into(),
            ));
        }
        let wanted = safe_file_name(if name.trim().is_empty() {
            &handle.name
        } else {
            name
        });
        save_new(&src, &dir, &wanted)
            .map_err(|e| ScopeError::Io(format!("cannot save \"{wanted}\": {e}")))
    }
}

/// Why a folder could not be read, in words for the operator.
fn read_problem(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => {
            "the folder is not there, or the network is not connected".into()
        }
        std::io::ErrorKind::PermissionDenied => "this PC's user may not open the folder".into(),
        _ => format!("the folder cannot be read: {e}"),
    }
}

/// Files of `dir` that match. Links, hidden files and Office's lock files are skipped; folders
/// inside that cannot be read are skipped too.
fn find_files(dir: &Path, pattern: Option<&str>, subfolders: bool) -> std::io::Result<Vec<Found>> {
    let mut out = Vec::new();
    let mut looked_at = 0;
    let mut stack = vec![(dir.to_path_buf(), String::new(), 0)];
    while let Some((at, inside, depth)) = stack.pop() {
        let entries = match std::fs::read_dir(&at) {
            Ok(e) => e,
            Err(e) if depth == 0 => return Err(e),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            looked_at += 1;
            if looked_at > MAX_LOOKED_AT {
                return Ok(out);
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name.starts_with("~$") {
                continue;
            }
            // `file_type` does not follow links.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if subfolders && depth < MAX_DEPTH {
                    let deeper = if inside.is_empty() {
                        name
                    } else {
                        format!("{inside}/{name}")
                    };
                    stack.push((entry.path(), deeper, depth + 1));
                }
            } else if kind.is_file() && pattern.is_none_or(|p| glob_match(p, &name)) {
                out.push(Found {
                    path: entry.path(),
                    name,
                    inside: inside.clone(),
                    modified: entry.metadata().ok().and_then(|m| m.modified().ok()),
                });
            }
        }
    }
    Ok(out)
}

/// `name` as a file name on every system: no folders, no characters or names Windows refuses.
#[must_use]
pub fn safe_file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    // Windows drops dots and spaces at the end; a dot in front hides the file elsewhere.
    let clean = clean
        .trim()
        .trim_end_matches(['.', ' '])
        .trim_start_matches('.');
    let mut out: String = clean.chars().take(150).collect();
    let stem = out
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    if out.is_empty() {
        out.push_str("file");
    } else if device {
        out.insert(0, '_');
    }
    out
}

/// Copies `src` to `dir/name`, or `name (2)`, … when that is taken. The name is reserved first
/// and the content put in place in one step, so nobody reads half a file under the final name.
fn save_new(src: &Path, dir: &Path, name: &str) -> std::io::Result<String> {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    for n in 1..1000 {
        let candidate = if n == 1 {
            name.to_string()
        } else {
            format!("{stem} ({n}){ext}")
        };
        let dest = dir.join(&candidate);
        match std::fs::File::create_new(&dest) {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
        let part = dir.join(format!(".{candidate}.gembarq-partial"));
        let done = std::fs::copy(src, &part).and_then(|_| std::fs::rename(&part, &dest));
        if let Err(e) = done {
            let _ = std::fs::remove_file(&part);
            let _ = std::fs::remove_file(&dest);
            return Err(e);
        }
        return Ok(candidate);
    }
    Err(std::io::Error::other(
        "there are too many files with this name",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    struct Setup {
        root: tempfile::TempDir,
        scopes: Arc<ScopeRegistry>,
        folders: FolderService,
    }

    fn setup(write: bool, choose: bool) -> Setup {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("logs/line2")).unwrap();
        std::fs::create_dir_all(root.path().join("usb")).unwrap();
        let scopes = Arc::new(ScopeRegistry::new(root.path().join("tmp")));
        scopes.open("app", None).unwrap();
        let folders = FolderService::new(
            Arc::clone(&scopes),
            BTreeMap::from([(
                "logs".to_string(),
                FolderConfig {
                    path: root.path().join("logs"),
                    write,
                    choose,
                },
            )]),
        );
        Setup {
            root,
            scopes,
            folders,
        }
    }

    impl Setup {
        fn file(&self, path: &str, age_s: u64) {
            let p = self.root.path().join(path);
            std::fs::write(&p, path).unwrap();
            std::fs::File::options()
                .write(true)
                .open(&p)
                .unwrap()
                .set_modified(SystemTime::now() - Duration::from_secs(age_s))
                .unwrap();
        }
        fn list(&self, pattern: Option<&str>, subfolders: bool, limit: usize) -> FolderPage {
            self.folders
                .list(&FolderListSpec {
                    scope_id: "app".into(),
                    folder: "logs".into(),
                    pattern: pattern.map(str::to_string),
                    subfolders,
                    limit,
                })
                .unwrap()
        }
    }

    fn names(p: &FolderPage) -> Vec<&str> {
        p.files.iter().map(|f| f.name.as_str()).collect()
    }

    #[test]
    fn lists_newest_first_and_keeps_handles() {
        let s = setup(false, true);
        s.file("logs/old.csv", 100);
        s.file("logs/new.CSV", 1);
        s.file("logs/mid.txt", 50);
        s.file("logs/.hidden.csv", 1);
        s.file("logs/~$new.csv", 1);
        s.file("logs/line2/deep.csv", 5);
        let p = s.list(Some("*.csv"), false, 10);
        assert_eq!(names(&p), ["new.CSV", "old.csv"]);
        assert_eq!((p.total, p.chosen, p.can_choose), (2, false, true));
        assert!(p.files[0].modified.is_some());
        let q = s.list(Some("*.csv; *.txt"), true, 2);
        assert_eq!(names(&q), ["new.CSV", "deep.csv"]);
        assert_eq!(q.total, 4);
        assert_eq!(q.files[1].folder.as_deref(), Some("line2"));
        assert_eq!(
            p.files[0].id, q.files[0].id,
            "the same file keeps its handle"
        );
        s.file("logs/new.CSV", 0);
        s.scopes.close("app");
        assert!(s.scopes.file_path(&p.files[0].id).is_err());
    }

    #[test]
    fn missing_folders_are_reported_not_fatal() {
        let s = setup(false, true);
        std::fs::remove_dir_all(s.root.path().join("logs")).unwrap();
        let p = s.list(None, false, 10);
        assert!(p.problem.unwrap().contains("not there"));
        let spec = FolderListSpec {
            scope_id: "app".into(),
            folder: "other".into(),
            pattern: None,
            subfolders: false,
            limit: 1,
        };
        let p = s.folders.list(&spec).unwrap();
        assert!(p.can_choose);
        assert!(p.problem.unwrap().contains("[folders]"));
    }

    #[test]
    fn the_operators_folder_replaces_the_fixed_one_until_reset() {
        let s = setup(false, true);
        s.file("logs/a.csv", 1);
        s.file("usb/b.csv", 1);
        s.folders
            .set_chosen("logs", s.root.path().join("usb"))
            .unwrap();
        let p = s.list(None, false, 10);
        assert!(p.chosen);
        assert_eq!(names(&p), ["b.csv"]);
        s.folders.use_default("logs");
        assert_eq!(names(&s.list(None, false, 10)), ["a.csv"]);

        let locked = setup(false, false);
        assert!(!locked.list(None, false, 1).can_choose);
        assert!(
            locked
                .folders
                .set_chosen("logs", locked.root.path().join("usb"))
                .is_err()
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_the_folder_are_not_followed() {
        let s = setup(false, true);
        s.file("usb/secret.csv", 1);
        std::os::unix::fs::symlink(s.root.path().join("usb"), s.root.path().join("logs/link"))
            .unwrap();
        std::os::unix::fs::symlink(
            s.root.path().join("usb/secret.csv"),
            s.root.path().join("logs/link.csv"),
        )
        .unwrap();
        assert_eq!(s.list(None, true, 10).total, 0);
    }

    #[test]
    fn saving_needs_permission_and_never_replaces() {
        let s = setup(false, true);
        s.file("usb/r.csv", 1);
        let src = s.root.path().join("usb/r.csv");
        let h = s.scopes.register_file("app", &src, None).unwrap();
        let e = s.folders.save("logs", &h.id, "r.csv").unwrap_err();
        assert!(e.to_string().contains("write = true"));

        let s = setup(true, true);
        s.file("usb/r.csv", 1);
        let src = s.root.path().join("usb/r.csv");
        let h = s.scopes.register_file("app", &src, None).unwrap();
        assert_eq!(s.folders.save("logs", &h.id, "").unwrap(), "r.csv");
        assert_eq!(s.folders.save("logs", &h.id, "r.csv").unwrap(), "r (2).csv");
        assert_eq!(
            s.folders.save("logs", &h.id, "../../up.csv").unwrap(),
            "_.._up.csv"
        );
        let mut there: Vec<_> = std::fs::read_dir(s.root.path().join("logs"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        there.sort();
        assert_eq!(there, ["_.._up.csv", "line2", "r (2).csv", "r.csv"]);
    }

    #[test]
    fn file_names_are_safe_everywhere() {
        for (given, safe) in [
            ("a:b?.csv", "a_b_.csv"),
            ("..", "file"),
            ("  ", "file"),
            ("nul.txt", "_nul.txt"),
            ("COM1", "_COM1"),
            ("report. ", "report"),
            ("ผลทดสอบ.csv", "ผลทดสอบ.csv"),
        ] {
            assert_eq!(safe_file_name(given), safe);
        }
    }
}
