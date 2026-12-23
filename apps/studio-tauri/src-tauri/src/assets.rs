//! The `assets` folder next to the open app (A-56): the PDFs and pictures its screens show.
//! The page names files only by their path in that folder.

use std::path::{Path, PathBuf};

use gembarq_pkg::assets::{is_asset_path, list_assets};
use serde::Serialize;

use crate::files::atomic_write;

/// Largest file Studio adds or reads.
pub const MAX_ASSET: u64 = 200 * 1024 * 1024;

/// One file of the folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AssetFile {
    /// Path in the folder, such as `wi/a100.pdf`.
    pub path: String,
    /// Size in bytes.
    pub size: u64,
}

/// `assets` next to `source`.
#[must_use]
pub fn dir(source: &Path) -> PathBuf {
    source
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
        .join("assets")
}

fn file(source: &Path, path: &str) -> Result<PathBuf, String> {
    if !is_asset_path(path) {
        return Err(format!(
            "`{path}` is not a file name for the assets folder."
        ));
    }
    Ok(dir(source).join(path))
}

/// Files of the folder; none when there is no folder yet.
pub fn list(source: &Path) -> Result<Vec<AssetFile>, String> {
    list_assets(&dir(source))
        .map(|m| {
            m.into_iter()
                .map(|(path, size)| AssetFile { path, size })
                .collect()
        })
        .map_err(|e| format!("Cannot read the assets folder: {e}"))
}

/// Bytes of one file, or `None` if it is not there.
pub fn read(source: &Path, path: &str) -> Result<Option<Vec<u8>>, String> {
    // Only what `list` shows, so a link in the folder is not followed.
    let Some(found) = list(source)?.into_iter().find(|f| f.path == path) else {
        return Ok(None);
    };
    if found.size > MAX_ASSET {
        return Err(format!("{path} is too large."));
    }
    std::fs::read(file(source, path)?)
        .map(Some)
        .map_err(|e| format!("Cannot read {path}: {e}"))
}

/// Adds a new file, making the folder if needed. A file already there is never replaced.
pub fn add(source: &Path, path: &str, bytes: &[u8]) -> Result<(), String> {
    let to = file(source, path)?;
    if bytes.len() as u64 > MAX_ASSET {
        return Err(format!("{path} is larger than 200 MB."));
    }
    if to.exists() {
        return Err(format!("{path} is already in the assets folder."));
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    atomic_write(&to, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_lists_and_reads_files_next_to_the_app() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("line7.gembarq");
        assert_eq!(list(&src).unwrap(), []);
        assert_eq!(read(&src, "wi/a.pdf").unwrap(), None);
        add(&src, "wi/a.pdf", b"%PDF-").unwrap();
        assert_eq!(
            list(&src).unwrap(),
            [AssetFile {
                path: "wi/a.pdf".into(),
                size: 5
            }]
        );
        assert_eq!(read(&src, "wi/a.pdf").unwrap().unwrap(), b"%PDF-");
        assert!(add(&src, "wi/a.pdf", b"other").is_err());
        assert_eq!(read(&src, "wi/a.pdf").unwrap().unwrap(), b"%PDF-");
        for bad in ["../line7.gembarq", "/etc/passwd", "a\\b.pdf", ".hidden", ""] {
            assert!(add(&src, bad, b"x").is_err(), "{bad}");
            assert_eq!(read(&src, bad).unwrap(), None, "{bad}");
        }
    }
}
