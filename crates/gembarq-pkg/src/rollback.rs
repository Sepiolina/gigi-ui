//! Anti-rollback `sequence` high-water marks per package name (RFC-001 §11.4 step 7, §11.6).

use std::collections::BTreeMap;
use std::path::PathBuf;

/// Stores the highest accepted `sequence` per package name.
pub trait SequenceStore {
    /// Highest accepted sequence for `name`, if any.
    fn last_accepted(&self, name: &str) -> Result<Option<u64>, String>;
    /// Records `sequence` for `name` if it is higher than the stored value.
    fn record(&mut self, name: &str, sequence: u64) -> Result<(), String>;
}

/// In-memory store (tests, Studio preview).
#[derive(Debug, Clone, Default)]
pub struct MemorySequenceStore {
    marks: BTreeMap<String, u64>,
}

impl SequenceStore for MemorySequenceStore {
    fn last_accepted(&self, name: &str) -> Result<Option<u64>, String> {
        Ok(self.marks.get(name).copied())
    }

    fn record(&mut self, name: &str, sequence: u64) -> Result<(), String> {
        let e = self.marks.entry(name.to_string()).or_insert(sequence);
        *e = (*e).max(sequence);
        Ok(())
    }
}

/// JSON file store (`{ "<name>": <sequence> }`), written atomically (temp file + rename).
/// Gembarq Instancer keeps it next to the last-known-good cache.
#[derive(Debug, Clone)]
pub struct FileSequenceStore {
    path: PathBuf,
}

impl FileSequenceStore {
    /// Uses `path`; the file is created on first [`SequenceStore::record`].
    #[must_use]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    fn load(&self) -> Result<BTreeMap<String, u64>, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| format!("corrupt sequence store `{}`: {e}", self.path.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(format!(
                "cannot read sequence store `{}`: {e}",
                self.path.display()
            )),
        }
    }
}

impl SequenceStore for FileSequenceStore {
    fn last_accepted(&self, name: &str) -> Result<Option<u64>, String> {
        Ok(self.load()?.get(name).copied())
    }

    fn record(&mut self, name: &str, sequence: u64) -> Result<(), String> {
        let mut marks = self.load()?;
        let e = marks.entry(name.to_string()).or_insert(sequence);
        *e = (*e).max(sequence);
        let mut text = serde_json::to_string_pretty(&marks).map_err(|e| e.to_string())?;
        text.push('\n');
        if let Some(parent) = self.path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp = self.path.with_extension("tmp");
        std::fs::write(&tmp, text).map_err(|e| format!("cannot write `{}`: {e}", tmp.display()))?;
        std::fs::rename(&tmp, &self.path)
            .map_err(|e| format!("cannot replace `{}`: {e}", self.path.display()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_store_keeps_high_water_mark() {
        let dir = std::env::temp_dir().join(format!("gembarq-seq-{}", std::process::id()));
        let path = dir.join("sequence.json");
        let _ = std::fs::remove_dir_all(&dir);
        let mut store = FileSequenceStore::new(&path);
        assert_eq!(store.last_accepted("app"), Ok(None));
        store.record("app", 5).unwrap();
        store.record("app", 3).unwrap();
        store.record("other", 1).unwrap();
        let reopened = FileSequenceStore::new(&path);
        assert_eq!(reopened.last_accepted("app"), Ok(Some(5)));
        assert_eq!(reopened.last_accepted("other"), Ok(Some(1)));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
