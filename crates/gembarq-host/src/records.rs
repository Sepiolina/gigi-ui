//! `RecordStore` files on the station PC (Amendment A-44).
//!
//! Each store is one JSON Lines file, `<records dir>/<app folder>/<file>.jsonl`: one saved row
//! per line, appended and flushed to disk before `append` returns. Lines are never rewritten, so
//! a crash can at worst leave a half-written last line, which is skipped when reading and closed
//! off by the next append. The webview only ever names a store by its plain `file` name; it never
//! sees or chooses a path.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A records error with a message the app can show (`FileError.Io`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordsError(pub String);

impl std::fmt::Display for RecordsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for RecordsError {}

/// Newest rows of a store and its row count (`HostBridge.recordsLoad`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RecordsPage {
    /// Up to `limit` rows, newest first.
    pub rows: Vec<Value>,
    /// Rows in the file.
    pub count: u64,
}

/// `records_load` arguments.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordsLoadSpec {
    /// Scope asking (checked to be open).
    pub scope_id: String,
    /// Scope epoch (unused by the host; kept for symmetry with other specs).
    #[serde(default)]
    pub epoch: u64,
    /// Store name.
    pub file: String,
    /// Most rows to return.
    pub limit: u64,
}

/// Same rule as the compiler (`E2050`): 1–64 ASCII letters, digits, `-` and `_`.
#[must_use]
pub fn is_plain_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Folder name for an app: its name in lower case with anything but letters and digits turned
/// into `_` (`"Torque Log"` → `torque_log`), so two apps on one PC keep separate files.
#[must_use]
pub fn app_folder(app_name: &str) -> String {
    let mut out = String::new();
    for c in app_name.trim().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        "app".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// The store files of one app.
#[derive(Debug)]
pub struct RecordFiles {
    dir: PathBuf,
    /// Serializes writes, and caches row counts so `append` does not re-read the file.
    counts: Mutex<HashMap<String, u64>>,
}

impl RecordFiles {
    /// Stores under `root/<app folder>`; the folder is created on the first append.
    #[must_use]
    pub fn new(root: &Path, app_name: &str) -> Self {
        Self {
            dir: root.join(app_folder(app_name)),
            counts: Mutex::new(HashMap::new()),
        }
    }

    /// Folder holding this app's store files.
    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn path(&self, file: &str) -> Result<PathBuf, RecordsError> {
        if is_plain_file_name(file) {
            Ok(self.dir.join(format!("{file}.jsonl")))
        } else {
            Err(RecordsError(format!(
                "'{file}' is not a plain record file name"
            )))
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, u64>> {
        self.counts
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Every readable row, oldest first. A missing file has no rows.
    fn read_rows(&self, file: &str) -> Result<Vec<Value>, RecordsError> {
        let path = self.path(file)?;
        let text = match std::fs::read(&path) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(RecordsError(format!("cannot read the saved records: {e}"))),
        };
        Ok(text
            .lines()
            .filter(|l| !l.trim().is_empty())
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .collect())
    }

    /// The newest `limit` rows (newest first) and the row count.
    pub fn load(&self, file: &str, limit: u64) -> Result<RecordsPage, RecordsError> {
        let mut counts = self.lock();
        let rows = self.read_rows(file)?;
        let count = rows.len() as u64;
        counts.insert(file.to_string(), count);
        let take = usize::try_from(limit).unwrap_or(usize::MAX).min(rows.len());
        let newest = rows.into_iter().rev().take(take).collect();
        Ok(RecordsPage {
            rows: newest,
            count,
        })
    }

    /// Every row, oldest first (for export).
    pub fn read_all(&self, file: &str) -> Result<Vec<Value>, RecordsError> {
        let _guard = self.lock();
        self.read_rows(file)
    }

    /// Appends `row` as one line and syncs it to disk; returns the new row count.
    pub fn append(&self, file: &str, row: &Value) -> Result<u64, RecordsError> {
        let path = self.path(file)?;
        let line = serde_json::to_string(row)
            .map_err(|e| RecordsError(format!("cannot save the record: {e}")))?;
        let mut counts = self.lock();
        let known = match counts.get(file) {
            Some(n) => *n,
            None => self.read_rows(file)?.len() as u64,
        };
        std::fs::create_dir_all(&self.dir).map_err(|e| {
            RecordsError(format!(
                "cannot create the records folder `{}`: {e}",
                self.dir.display()
            ))
        })?;
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .read(true)
            .append(true)
            .open(&path)
            .map_err(|e| RecordsError(format!("cannot open the records file: {e}")))?;
        // Close off a half-written last line (a crash during an earlier append).
        let mut prefix = "";
        let len = f
            .metadata()
            .map_err(|e| RecordsError(format!("cannot read the records file: {e}")))?
            .len();
        if len > 0 {
            let mut last = [0u8; 1];
            f.seek(SeekFrom::Start(len - 1))
                .and_then(|_| f.read_exact(&mut last))
                .map_err(|e| RecordsError(format!("cannot read the records file: {e}")))?;
            if last[0] != b'\n' {
                prefix = "\n";
            }
        }
        f.write_all(format!("{prefix}{line}\n").as_bytes())
            .and_then(|()| f.sync_data())
            .map_err(|e| RecordsError(format!("cannot save the record: {e}")))?;
        let count = known + 1;
        counts.insert(file.to_string(), count);
        Ok(count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn appends_and_reads_back_newest_first() {
        let root = tempfile::tempdir().unwrap();
        let files = RecordFiles::new(root.path(), "Torque Log");
        assert_eq!(files.load("checks", 10).unwrap().count, 0);
        for n in 1..=3 {
            assert_eq!(files.append("checks", &json!({ "n": n })).unwrap(), n);
        }
        let page = files.load("checks", 2).unwrap();
        assert_eq!(page.count, 3);
        assert_eq!(page.rows, vec![json!({ "n": 3 }), json!({ "n": 2 })]);
        assert_eq!(
            files.read_all("checks").unwrap(),
            vec![json!({ "n": 1 }), json!({ "n": 2 }), json!({ "n": 3 })]
        );
        assert!(
            root.path()
                .join("torque_log")
                .join("checks.jsonl")
                .is_file()
        );
    }

    #[test]
    fn skips_a_half_written_line_and_closes_it_on_the_next_append() {
        let root = tempfile::tempdir().unwrap();
        let files = RecordFiles::new(root.path(), "app");
        files.append("checks", &json!({ "n": 1 })).unwrap();
        let path = files.dir().join("checks.jsonl");
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        f.write_all(b"{\"n\": 2, \"cut").unwrap();
        drop(f);

        let fresh = RecordFiles::new(root.path(), "app");
        assert_eq!(fresh.load("checks", 10).unwrap().count, 1);
        assert_eq!(fresh.append("checks", &json!({ "n": 3 })).unwrap(), 2);
        assert_eq!(
            fresh.read_all("checks").unwrap(),
            vec![json!({ "n": 1 }), json!({ "n": 3 })]
        );
    }

    #[test]
    fn refuses_names_that_could_leave_the_folder() {
        let root = tempfile::tempdir().unwrap();
        let files = RecordFiles::new(root.path(), "app");
        for bad in ["", "../x", "a/b", "a\\b", "a b", "x.jsonl", &"x".repeat(65)] {
            assert!(
                files.append(bad, &json!({})).is_err(),
                "{bad:?} must be refused"
            );
            assert!(files.load(bad, 1).is_err());
        }
    }

    #[test]
    fn app_folders_are_plain() {
        assert_eq!(app_folder("Torque Log"), "torque_log");
        assert_eq!(app_folder("  ../Line 7: Rework!  "), "line_7_rework");
        assert_eq!(app_folder("???"), "app");
    }
}
