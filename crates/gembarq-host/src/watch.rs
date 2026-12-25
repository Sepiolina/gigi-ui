//! `FileWatcher` host part (RFC-001 §10.6, D-20).
//!
//! The webview names a `watch_key`; the folder comes from `instancer.toml` `[watch] allowed_dirs`.
//! A file is reported once its size and mtime have been unchanged for `stable_ms` and (on
//! Windows) it can be opened without a sharing violation. `native` mode wakes on `notify` events;
//! `poll` mode rescans on an interval; `auto` picks `poll` for network shares.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::config::is_unc;
use crate::scope::{FileHandle, ScopeRegistry};

/// Watch mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WatchMode {
    /// `poll` on network shares, `native` elsewhere.
    #[default]
    Auto,
    /// OS notifications (`notify`) plus a slow safety rescan.
    Native,
    /// Rescan every poll interval.
    Poll,
}

/// `WatchSpec` from the webview.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchSpec {
    /// Watch id, used by `watch_stop`.
    pub watch_id: u64,
    /// Owning scope.
    pub scope_id: String,
    /// Scope epoch (informational).
    #[serde(default)]
    pub epoch: u64,
    /// Key into `[watch] allowed_dirs`.
    pub watch_key: String,
    /// File name glob (`*`, `?`); all files when absent.
    #[serde(default)]
    pub pattern: Option<String>,
    /// Stability window in ms.
    pub stable_ms: u64,
    /// Requested mode.
    #[serde(default)]
    pub mode: WatchMode,
}

/// Event sent to the webview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WatchEvent {
    /// A file is complete and registered under the watcher's scope.
    FileReady {
        /// The handle.
        file: FileHandle,
    },
    /// A recoverable error (folder missing, permission denied, …). Watching continues.
    Error {
        /// Message.
        message: String,
    },
}

/// Receives events for one watcher.
pub type WatchSink = Arc<dyn Fn(WatchEvent) + Send + Sync>;

/// Watch service failure at start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WatchError(pub String);

impl std::fmt::Display for WatchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for WatchError {}

/// Manages watchers for one loaded package.
#[derive(Debug)]
pub struct WatchService {
    scopes: Arc<ScopeRegistry>,
    allowed: BTreeMap<String, PathBuf>,
    poll_interval: Duration,
    active: Mutex<HashMap<u64, CancellationToken>>,
}

impl WatchService {
    /// Creates the service. `poll_interval` is used by `poll` mode and as the stability check
    /// cadence (it is lowered to `stable_ms / 2` when that is shorter).
    #[must_use]
    pub fn new(
        scopes: Arc<ScopeRegistry>,
        allowed: BTreeMap<String, PathBuf>,
        poll_interval: Duration,
    ) -> Self {
        Self {
            scopes,
            allowed,
            poll_interval,
            active: Mutex::new(HashMap::new()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, CancellationToken>> {
        self.active
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// `watch_start`: returns the effective mode (`native` or `poll`).
    pub fn start(&self, spec: WatchSpec, sink: WatchSink) -> Result<WatchMode, WatchError> {
        let dir = self.allowed.get(&spec.watch_key).cloned().ok_or_else(|| {
            WatchError(format!(
                "watch key `{}` is not in instancer.toml [watch] allowed_dirs",
                spec.watch_key
            ))
        })?;
        let cancel = self
            .scopes
            .child_token(&spec.scope_id)
            .map_err(|e| WatchError(e.to_string()))?;
        let mode = match spec.mode {
            WatchMode::Auto if is_network_path(&dir) => WatchMode::Poll,
            WatchMode::Auto => WatchMode::Native,
            m => m,
        };
        if let Some(old) = self.lock().insert(spec.watch_id, cancel.clone()) {
            old.cancel();
        }
        let stable = Duration::from_millis(spec.stable_ms);
        let tick = self
            .poll_interval
            .min(stable / 2)
            .max(Duration::from_millis(10));
        let pattern = spec.pattern.filter(|p| !p.is_empty());
        let scopes = Arc::clone(&self.scopes);
        let scope_id = spec.scope_id;
        tokio::spawn(async move {
            let mut w = Watcher {
                dir,
                pattern,
                stable,
                scopes,
                scope_id,
                sink,
                seen: HashMap::new(),
                last_error: None,
            };
            w.run(mode, tick, cancel).await;
        });
        Ok(mode)
    }

    /// `watch_stop`. Unknown ids are ignored.
    pub fn stop(&self, watch_id: u64) {
        if let Some(t) = self.lock().remove(&watch_id) {
            t.cancel();
        }
    }
}

/// Watches the files of `dir` with the watcher of the operating system, until the returned
/// watcher is dropped.
///
/// `on_event` runs when something changes, not when something is only opened or read: whoever
/// watches a folder also reads it, and would wake itself up again without end (Linux reports
/// opening a file or a folder).
pub fn watch_folder(
    dir: &Path,
    on_event: impl Fn(notify::Result<notify::Event>) + Send + 'static,
) -> notify::Result<notify::RecommendedWatcher> {
    use notify::{EventKindMask, Watcher as _};
    // `ACCESS_CLOSE` is closing after a write.
    let kinds = EventKindMask::CORE | EventKindMask::ACCESS_CLOSE;
    let config = notify::Config::default().with_event_kinds(kinds);
    let mut watcher = notify::RecommendedWatcher::new(on_event, config)?;
    watcher.watch(dir, notify::RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    size: u64,
    mtime: Option<SystemTime>,
}

#[derive(Debug)]
struct Seen {
    stamp: Stamp,
    since: Instant,
    reported: bool,
}

struct Watcher {
    dir: PathBuf,
    pattern: Option<String>,
    stable: Duration,
    scopes: Arc<ScopeRegistry>,
    scope_id: String,
    sink: WatchSink,
    seen: HashMap<PathBuf, Seen>,
    last_error: Option<String>,
}

impl Watcher {
    async fn run(&mut self, mode: WatchMode, tick: Duration, cancel: CancellationToken) {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
        let mut _native = None;
        let mut fallback = tick;
        if mode == WatchMode::Native {
            let tx = tx.clone();
            match watch_folder(&self.dir, move |_res| {
                let _ = tx.send(());
            }) {
                Ok(w) => {
                    _native = Some(w);
                    // Events drive discovery; the rescan only checks stability and is a
                    // safety net for missed events.
                    fallback = tick.max(Duration::from_secs(5));
                }
                Err(e) => self.error(format!("native watch failed, polling instead: {e}")),
            }
        }
        drop(tx);
        loop {
            if cancel.is_cancelled() {
                return;
            }
            let next = self.scan().await;
            let wait = next.map_or(fallback, |d| d.min(fallback));
            tokio::select! {
                () = cancel.cancelled() => return,
                () = tokio::time::sleep(wait) => {}
                Some(()) = rx.recv() => {
                    // Coalesce bursts of events.
                    while rx.try_recv().is_ok() {}
                }
            }
        }
    }

    fn error(&mut self, message: String) {
        if self.last_error.as_deref() != Some(&message) {
            (self.sink)(WatchEvent::Error {
                message: message.clone(),
            });
            self.last_error = Some(message);
        }
    }

    /// Scans once. Returns how long until the earliest pending file becomes stable.
    async fn scan(&mut self) -> Option<Duration> {
        let entries = match read_dir_files(&self.dir).await {
            Ok(e) => {
                self.last_error = None;
                e
            }
            Err(e) => {
                self.error(format!("cannot read `{}`: {e}", self.dir.display()));
                return None;
            }
        };
        let now = Instant::now();
        let mut present = Vec::with_capacity(entries.len());
        let mut next: Option<Duration> = None;
        for (path, name, stamp) in entries {
            if let Some(p) = &self.pattern
                && !glob_match(p, &name)
            {
                continue;
            }
            present.push(path.clone());
            let seen = self.seen.entry(path.clone()).or_insert(Seen {
                stamp,
                since: now,
                reported: false,
            });
            if seen.stamp != stamp {
                *seen = Seen {
                    stamp,
                    since: now,
                    reported: false,
                };
            }
            if seen.reported {
                continue;
            }
            let age = now.duration_since(seen.since);
            if age < self.stable {
                let left = self.stable - age;
                next = Some(next.map_or(left, |n| n.min(left)));
                continue;
            }
            if !can_open_exclusively(&path) {
                // The writer still has it open (Windows sharing violation); try again later.
                seen.since = now;
                next = Some(next.map_or(self.stable, |n| n.min(self.stable)));
                continue;
            }
            seen.reported = true;
            match self
                .scopes
                .register_file(&self.scope_id, &path, Some(&name))
            {
                Ok(file) => (self.sink)(WatchEvent::FileReady { file }),
                Err(e) => self.error(e.to_string()),
            }
        }
        self.seen.retain(|p, _| present.contains(p));
        next
    }
}

async fn read_dir_files(dir: &Path) -> std::io::Result<Vec<(PathBuf, String, Stamp)>> {
    let mut rd = tokio::fs::read_dir(dir).await?;
    let mut out = Vec::new();
    while let Some(e) = rd.next_entry().await? {
        let Ok(meta) = e.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        out.push((
            e.path(),
            name,
            Stamp {
                size: meta.len(),
                mtime: meta.modified().ok(),
            },
        ));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

#[cfg(windows)]
fn can_open_exclusively(path: &Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(path)
        .is_ok()
}

#[cfg(not(windows))]
fn can_open_exclusively(path: &Path) -> bool {
    std::fs::File::open(path).is_ok()
}

/// Case-insensitive glob with `*` and `?` (file names only). `;` separates several patterns, as in
/// `*.csv;*.txt` (A-60).
#[must_use]
pub fn glob_match(patterns: &str, name: &str) -> bool {
    let mut all = patterns.split(';').map(str::trim).filter(|p| !p.is_empty());
    all.any(|p| glob_one(p, name))
}

fn glob_one(pattern: &str, name: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let n: Vec<char> = name.to_lowercase().chars().collect();
    let (mut pi, mut ni) = (0, 0);
    let (mut star, mut mark) = (None, 0);
    while ni < n.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
            pi += 1;
            ni += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ni;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ni = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// `true` for UNC paths and, on Linux, folders on SMB/NFS/SSHFS mounts (`/proc/mounts`).
/// Mapped drive letters on Windows are not detected: use the UNC path or `mode: poll`.
#[must_use]
pub fn is_network_path(path: &Path) -> bool {
    if is_unc(path) {
        return true;
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(mounts) = std::fs::read_to_string("/proc/mounts") {
            let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
            return network_mount_for(&mounts, &target);
        }
    }
    false
}

/// Finds the longest mount point containing `target` and checks its file system type.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn network_mount_for(mounts: &str, target: &Path) -> bool {
    let mut best: Option<(usize, bool)> = None;
    for line in mounts.lines() {
        let mut f = line.split_whitespace();
        let (Some(_dev), Some(mnt), Some(fstype)) = (f.next(), f.next(), f.next()) else {
            continue;
        };
        let mnt = mnt.replace("\\040", " ");
        if target.starts_with(&mnt) && best.is_none_or(|(len, _)| mnt.len() >= len) {
            let net = matches!(
                fstype,
                "cifs"
                    | "smb3"
                    | "smbfs"
                    | "nfs"
                    | "nfs4"
                    | "fuse.sshfs"
                    | "sshfs"
                    | "9p"
                    | "afs"
                    | "ncpfs"
                    | "davfs"
                    | "fuse.davfs2"
                    | "fuse.rclone"
            );
            best = Some((mnt.len(), net));
        }
    }
    best.is_some_and(|(_, net)| net)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_a_watched_folder_is_not_a_change() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("report.csv");
        std::fs::write(&file, "one").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _watcher = watch_folder(dir.path(), move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        // What was written before the start may still be reported (macOS).
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}

        for _ in 0..3 {
            assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
            assert_eq!(std::fs::read(&file).unwrap(), b"one");
        }
        let woke = rx.recv_timeout(Duration::from_millis(500));
        assert!(woke.is_err(), "reading was reported: {woke:?}");

        std::fs::write(&file, "two").unwrap();
        assert!(
            rx.recv_timeout(Duration::from_secs(10)).is_ok(),
            "a change was not reported"
        );
    }

    #[test]
    fn globs() {
        assert!(glob_match("*.csv", "Batch_01.CSV"));
        assert!(glob_match("batch_??.csv", "batch_01.csv"));
        assert!(!glob_match("batch_??.csv", "batch_001.csv"));
        assert!(glob_match("*", "anything"));
        assert!(glob_match("a*b*c", "aXXbYYc"));
        assert!(!glob_match("*.csv", "x.csv.tmp"));
    }

    #[test]
    fn detects_network_mounts() {
        let mounts = "/dev/sda1 / ext4 rw 0 0\n//srv/share /mnt/inbox cifs rw 0 0\nsrv:/x /mnt/nfs\\040dir nfs4 rw 0 0\n";
        assert!(network_mount_for(mounts, Path::new("/mnt/inbox/a")));
        assert!(network_mount_for(mounts, Path::new("/mnt/nfs dir")));
        assert!(!network_mount_for(mounts, Path::new("/home/x")));
        assert!(is_network_path(Path::new("\\\\fileserver\\gembarq\\inbox")));
    }
}
