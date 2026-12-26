//! `Folder` host part (A-60): the files of a folder that the PC's administrator set up in
//! `instancer.toml` `[folders]`, or that the operator pointed at in the native folder dialog.
//!
//! The webview only ever names a folder (`tester_logs`); it gets file handles, never access by
//! path. Listing never leaves the folder: links are skipped. Saving needs `write = true` in
//! `instancer.toml` and never replaces a file.
//!
//! A folder on the network can be away (A-76). [`FolderService::check`] says so without hanging, and
//! what is saved with `keep` waits in the [`Outbox`] until the folder is back. The folder itself is
//! never made, only folders inside it: a share that is not connected must not become a folder of
//! this PC.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::outbox::{Content, Outbox};
use crate::scope::{FileHandle, ScopeError, ScopeRegistry};
use crate::watch::glob_match;

/// Most files one listing returns.
pub const MAX_SHOW: usize = 5_000;
/// Most files and folders one listing looks at, so a wrong folder cannot hang the app.
const MAX_LOOKED_AT: usize = 200_000;
/// How many folders deep a listing with `subfolders` goes.
const MAX_DEPTH: usize = 8;
/// How long a folder may take to answer [`FolderService::check`]. Windows can wait a minute for a
/// server that is off.
const CHECK_TIME: Duration = Duration::from_secs(5);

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

/// `FolderSaveSpec` from the webview: a copy of a file, or a line for the end of one (A-76).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSaveSpec {
    /// Name under `[folders]`.
    pub folder: String,
    /// The file to copy. Without it `line` is added.
    #[serde(default)]
    pub file_id: Option<String>,
    /// The line to add.
    #[serde(default)]
    pub line: Option<String>,
    /// Name of the file in the folder.
    pub name: String,
    /// Folders inside the folder, with `/` between them. They are made when they are needed.
    #[serde(default)]
    pub into: String,
    /// Keeps it on this PC while the folder is away, and sends it later.
    #[serde(default)]
    pub keep: bool,
}

/// What became of something that was saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderSaved {
    /// Where it is in the folder, such as `2026-12-26/result.csv`.
    pub name: String,
    /// How many files wait on this PC until the folder is back.
    pub waiting: usize,
}

/// Whether a folder can be reached now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderState {
    /// It answered.
    pub reachable: bool,
    /// How many files wait on this PC until the folder is back.
    pub waiting: usize,
    /// Why it cannot be reached.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// A look at a folder that is on its way. A share that hangs is not asked twice at a time.
#[derive(Debug, Default)]
struct Look {
    found: Mutex<Option<Result<(), String>>>,
    done: Condvar,
}

/// Folders of the running app.
#[derive(Debug)]
pub struct FolderService {
    scopes: Arc<ScopeRegistry>,
    configured: BTreeMap<String, FolderConfig>,
    /// Folders the operator pointed at, until the app is started again.
    chosen: Mutex<HashMap<String, PathBuf>>,
    outbox: Outbox,
    looks: Arc<Mutex<HashMap<PathBuf, Arc<Look>>>>,
}

struct Found {
    path: PathBuf,
    name: String,
    /// Folder inside the listed one, with `/`; empty at the top.
    inside: String,
    modified: Option<SystemTime>,
}

impl FolderService {
    /// Creates the service from `[folders]`. What waits in `outbox` for one of them is sent from now
    /// on, whichever app saved it.
    #[must_use]
    pub fn new(
        scopes: Arc<ScopeRegistry>,
        configured: BTreeMap<String, FolderConfig>,
        outbox: Outbox,
    ) -> Self {
        outbox.set_places(
            configured
                .iter()
                .filter(|(_, c)| c.write)
                .map(|(name, c)| (name.clone(), c.path.clone()))
                .collect(),
        );
        Self {
            scopes,
            configured,
            chosen: Mutex::new(HashMap::new()),
            outbox,
            looks: Arc::default(),
        }
    }

    /// The outbox that [`Self::save`] keeps files in.
    #[must_use]
    pub fn outbox(&self) -> &Outbox {
        &self.outbox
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

    /// Where to save in `folder`, and whether the operator chose it.
    fn save_place(&self, folder: &str) -> Result<(PathBuf, bool), ScopeError> {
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
        Ok((dir, chosen))
    }

    /// Copies a file into the folder, or adds a line to a file in it, and returns the name it got: a
    /// file that is there already is never replaced, the new one becomes `name (2)`.
    ///
    /// With `keep` it waits on this PC while the folder is away. A folder that the operator chose is
    /// not waited for: they are there to choose another one. Blocks: call it off the async threads.
    pub fn save(&self, spec: &FolderSaveSpec) -> Result<FolderSaved, ScopeError> {
        let source = match &spec.file_id {
            Some(id) => Some(self.scopes.file_path(id)?),
            None => None,
        };
        let content = match (&source, &spec.line) {
            (Some((path, _)), _) => Content::File(path),
            (None, Some(line)) => Content::Line(line),
            (None, None) => return Err(ScopeError::Io("there is nothing to save".into())),
        };
        let (dir, chosen) = self.save_place(&spec.folder)?;
        let own_name = source.as_ref().map_or("log.txt", |(_, h)| &h.name);
        let wanted = safe_file_name(if spec.name.trim().is_empty() {
            own_name
        } else {
            &spec.name
        });
        let into = inside(&spec.into);
        let direct = || -> std::io::Result<String> {
            let at = make_inside(&dir, &into)?;
            match content {
                Content::File(src) => save_new(src, &at, &wanted, &part_tag(), None),
                Content::Line(line) => {
                    let line = crate::outbox::one_line(line);
                    crate::outbox::add_lines(&at.join(&wanted), line.as_bytes())
                        .map(|()| wanted.clone())
                }
            }
        };
        let got = if spec.keep && !chosen {
            match self.outbox.put(&spec.folder, &into, &wanted, content) {
                Ok(put) => Ok(put.name),
                // This PC cannot keep it, but the folder may well take it.
                Err(kept) => direct().map_err(|e| {
                    std::io::Error::other(format!(
                        "{}, and it cannot be kept on this PC: {kept}",
                        why_not(&e)
                    ))
                }),
            }
        } else {
            direct()
        };
        let name =
            got.map_err(|e| ScopeError::Io(format!("cannot save \"{wanted}\": {}", why_not(&e))))?;
        let mut path = into;
        path.push(name);
        Ok(FolderSaved {
            name: path.join("/"),
            waiting: self.outbox.waiting(&spec.folder),
        })
    }

    /// Makes a folder inside the folder, and those on the way to it, and returns its name. One that
    /// is there already is fine.
    pub fn make(&self, folder: &str, name: &str) -> Result<String, ScopeError> {
        let (dir, _) = self.save_place(folder)?;
        let into = inside(name);
        if into.is_empty() {
            return Err(ScopeError::Io("the new folder has no name".into()));
        }
        make_inside(&dir, &into)
            .map(|_| into.join("/"))
            .map_err(|e| {
                ScopeError::Io(format!(
                    "cannot make the folder \"{}\": {}",
                    into.join("/"),
                    why_not(&e)
                ))
            })
    }

    /// Whether the folder can be reached now. Answers within a few seconds, also when the server
    /// behind it does not. Blocks: call it off the async threads.
    pub fn check(&self, folder: &str) -> FolderState {
        let problem = match self.place(folder) {
            Ok((dir, chosen)) => {
                let found = self.look(&dir, CHECK_TIME);
                if found.is_ok() && !chosen {
                    self.outbox.poke(folder);
                }
                found.err()
            }
            Err(e) => Some(e.to_string()),
        };
        FolderState {
            reachable: problem.is_none(),
            waiting: self.outbox.waiting(folder),
            problem,
        }
    }

    fn look(&self, dir: &Path, time: Duration) -> Result<(), String> {
        let look = {
            let mut looks = self.looks.lock().unwrap_or_else(PoisonError::into_inner);
            if let Some(l) = looks.get(dir) {
                Arc::clone(l)
            } else {
                let look = Arc::new(Look::default());
                let (all, mine, at) = (
                    Arc::clone(&self.looks),
                    Arc::clone(&look),
                    dir.to_path_buf(),
                );
                std::thread::Builder::new()
                    .name("gembarq-folder".into())
                    .spawn(move || {
                        let found = std::fs::read_dir(&at)
                            .map(|_| ())
                            .map_err(|e| read_problem(&e));
                        all.lock()
                            .unwrap_or_else(PoisonError::into_inner)
                            .remove(&at);
                        *mine.found.lock().unwrap_or_else(PoisonError::into_inner) = Some(found);
                        mine.done.notify_all();
                    })
                    .map_err(|e| e.to_string())?;
                looks.insert(dir.to_path_buf(), Arc::clone(&look));
                look
            }
        };
        let found = look.found.lock().unwrap_or_else(PoisonError::into_inner);
        look.done
            .wait_timeout_while(found, time, |f| f.is_none())
            .unwrap_or_else(PoisonError::into_inner)
            .0
            .clone()
            .unwrap_or_else(|| Err("the folder does not answer".into()))
    }
}

/// The parts of `2026-12-26/OK` as folder names that every system takes. Nothing in it leads out of
/// the folder.
pub(crate) fn inside(path: &str) -> Vec<String> {
    path.split(['/', '\\'])
        .map(str::trim)
        .filter(|p| !p.is_empty() && !p.chars().all(|c| c == '.'))
        .take(MAX_DEPTH)
        .map(safe_file_name)
        .collect()
}

/// Makes the folders `into` below `root`, one by one so that `root` itself is never made.
pub(crate) fn make_inside(root: &Path, into: &[String]) -> std::io::Result<PathBuf> {
    let mut at = root.to_path_buf();
    for part in into {
        at.push(part);
        match std::fs::create_dir(&at) {
            Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
    }
    Ok(at)
}

/// Tells two copies apart that are made in the same folder at the same time.
fn part_tag() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{}-{n}", std::process::id())
}

/// Why something could not be saved, in words for the operator.
fn why_not(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::NotFound => {
            "the folder is not there, or the network is not connected".into()
        }
        std::io::ErrorKind::PermissionDenied => "this PC's user may not save there".into(),
        _ => e.to_string(),
    }
}

/// Why a folder could not be read, in words for the operator.
pub(crate) fn read_problem(e: &std::io::Error) -> String {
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

/// `text` as the start of a file name: without what a name cannot hold.
pub(crate) fn safe_part(text: &str) -> String {
    let clean = safe_file_name(&format!("{text}x"));
    clean.strip_suffix('x').unwrap_or(&clean).to_string()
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

/// Copies `src` to `dir/name`, or `name (2)`, … when that is taken. The copy is complete before it
/// gets its name, so nobody reads half a file and a network that fails on the way leaves no file.
/// `tag` tells it from other copies on their way; `modified` is the time the file gets.
pub(crate) fn save_new(
    src: &Path,
    dir: &Path,
    name: &str,
    tag: &str,
    modified: Option<SystemTime>,
) -> std::io::Result<String> {
    let part = dir.join(format!(".{name}.{tag}.gembarq-partial"));
    let done = std::fs::copy(src, &part).and_then(|_| {
        if let Some(t) = modified {
            // Not every share lets a PC set the time.
            let _ = std::fs::File::options()
                .write(true)
                .open(&part)
                .and_then(|f| f.set_modified(t));
        }
        take_name(&part, dir, name)
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    done
}

/// Gives a finished copy the first free name. The name is reserved with an empty file first, so two
/// PCs never take the same one.
fn take_name(part: &Path, dir: &Path, name: &str) -> std::io::Result<String> {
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
        if let Err(e) = std::fs::rename(part, &dest) {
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
    use crate::outbox::OutboxOptions;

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
            Outbox::open(OutboxOptions {
                retry: Duration::from_millis(20),
                ..OutboxOptions::new(root.path().join("outbox"), 1024 * 1024)
            }),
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
        fn save(
            &self,
            id: &str,
            name: &str,
            into: &str,
            keep: bool,
        ) -> Result<FolderSaved, ScopeError> {
            self.folders.save(&FolderSaveSpec {
                folder: "logs".into(),
                file_id: Some(id.into()),
                line: None,
                name: name.into(),
                into: into.into(),
                keep,
            })
        }
        fn line(&self, line: &str, keep: bool) -> Result<FolderSaved, ScopeError> {
            self.folders.save(&FolderSaveSpec {
                folder: "logs".into(),
                file_id: None,
                line: Some(line.into()),
                name: "day.log".into(),
                into: String::new(),
                keep,
            })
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
        let e = s.save(&h.id, "r.csv", "", false).unwrap_err();
        assert!(e.to_string().contains("write = true"));

        let s = setup(true, true);
        s.file("usb/r.csv", 1);
        let src = s.root.path().join("usb/r.csv");
        let h = s.scopes.register_file("app", &src, None).unwrap();
        assert_eq!(s.save(&h.id, "", "", false).unwrap().name, "r.csv");
        assert_eq!(s.save(&h.id, "r.csv", "", false).unwrap().name, "r (2).csv");
        assert_eq!(
            s.save(&h.id, "../../up.csv", "", false).unwrap().name,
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
    fn folders_inside_are_made_and_lines_added() {
        let s = setup(true, true);
        s.file("usb/r.csv", 1);
        let src = s.root.path().join("usb/r.csv");
        let h = s.scopes.register_file("app", &src, None).unwrap();
        let got = s.save(&h.id, "r.csv", "2026-12-26/../OK:1/", false);
        assert_eq!(got.unwrap().name, "2026-12-26/OK_1/r.csv");
        assert!(s.root.path().join("logs/2026-12-26/OK_1/r.csv").is_file());
        assert_eq!(s.folders.make("logs", "a\\b").unwrap(), "a/b");
        assert_eq!(s.folders.make("logs", "a/b").unwrap(), "a/b");
        assert!(s.folders.make("logs", " / .. ").is_err());
        s.line("one", false).unwrap();
        assert_eq!(s.line("two\nhalves\n", true).unwrap().name, "day.log");
        let text = std::fs::read_to_string(s.root.path().join("logs/day.log")).unwrap();
        assert_eq!(text, "one\ntwo halves\n");
    }

    #[test]
    fn a_folder_that_is_away_is_told_and_kept_for() {
        let s = setup(true, true);
        s.file("usb/r.csv", 1);
        let src = s.root.path().join("usb/r.csv");
        let h = s.scopes.register_file("app", &src, None).unwrap();
        let logs = s.root.path().join("logs");
        assert!(s.folders.check("logs").reachable);
        std::fs::rename(&logs, s.root.path().join("unplugged")).unwrap();
        let state = s.folders.check("logs");
        assert!(!state.reachable && state.problem.unwrap().contains("network"));
        // Without `keep` the app is told at once, and no folder of that name is made here.
        let e = s.save(&h.id, "r.csv", "day", false).unwrap_err();
        assert!(e.to_string().contains("network"), "{e}");
        assert!(s.folders.make("logs", "day").is_err());
        assert!(!logs.exists());
        assert_eq!(s.save(&h.id, "r.csv", "day", true).unwrap().waiting, 1);
        assert_eq!(s.line("one", true).unwrap().waiting, 2);
        std::fs::rename(s.root.path().join("unplugged"), &logs).unwrap();
        let t = std::time::Instant::now();
        while s.folders.check("logs").waiting > 0 {
            assert!(t.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(logs.join("day/r.csv").is_file() && logs.join("day.log").is_file());
        assert!(!s.folders.check("other").reachable);
    }

    #[test]
    fn a_folder_that_may_not_be_written_is_never_kept_for() {
        let s = setup(false, true);
        assert!(s.line("one", true).is_err());
        assert_eq!(s.folders.outbox().waiting("logs"), 0);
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
