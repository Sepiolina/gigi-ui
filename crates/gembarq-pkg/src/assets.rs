//! The `assets` folder of a project (A-56): pictures and documents packed with the app. Studio's
//! Publish and `gembarq-c pack` read it with the same code, so both pack the same files.

use std::collections::BTreeMap;
use std::path::Path;

/// Most bytes of assets a package takes; the rest of the 256 MB payload limit is for the app.
pub const MAX_ASSETS: u64 = 250 * 1024 * 1024;

/// Files an operating system leaves in folders; never packed.
const LEFTOVERS: [&str; 2] = ["Thumbs.db", "desktop.ini"];

/// Whether `path` names a file inside an assets folder: forward slashes, no empty, `.` or `..`
/// part, no drive or scheme, and no hidden part.
#[must_use]
pub fn is_asset_path(path: &str) -> bool {
    !path.contains(['\\', ':', '\0'])
        && path
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.'))
}

/// Paths and sizes of the files in `dir`, sorted by path. A folder that does not exist has none.
pub fn list_assets(dir: &Path) -> std::io::Result<BTreeMap<String, u64>> {
    let mut out = BTreeMap::new();
    match walk(dir, "", &mut out) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !dir.exists() => Ok(out),
        r => r.map(|()| out),
    }
}

fn walk(dir: &Path, prefix: &str, out: &mut BTreeMap<String, u64>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if !is_asset_path(&name) || LEFTOVERS.contains(&name.as_str()) {
            continue;
        }
        let kind = entry.file_type()?;
        if kind.is_dir() {
            walk(&entry.path(), &rel, out)?;
        } else if kind.is_file() {
            // A link could point anywhere on the author's disk, so links are left out.
            out.insert(rel, entry.metadata()?.len());
        }
    }
    Ok(())
}

/// Reads every file [`list_assets`] finds. Fails when they are larger than `max` bytes together.
pub fn read_assets(dir: &Path, max: u64) -> std::io::Result<BTreeMap<String, Vec<u8>>> {
    let files = list_assets(dir)?;
    let total: u64 = files.values().sum();
    if total > max {
        return Err(std::io::Error::other(format!(
            "the files in it are {} MB together; a package holds at most {} MB",
            total.div_ceil(1024 * 1024),
            max / (1024 * 1024)
        )));
    }
    files
        .into_keys()
        .map(|p| std::fs::read(dir.join(&p)).map(|b| (p, b)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_folder_without_hidden_files_and_links() {
        let dir = std::env::temp_dir().join(format!("gembarq-assets-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("wi")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        for (f, b) in [
            ("wi/a 100.pdf", "%PDF-"),
            ("logo.png", "png"),
            (".git/x", "x"),
            (".hidden", "x"),
            ("Thumbs.db", "x"),
        ] {
            std::fs::write(dir.join(f), b).unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hostname", dir.join("link.txt")).unwrap();
        let got = list_assets(&dir).unwrap();
        assert_eq!(
            got.into_iter().collect::<Vec<_>>(),
            [("logo.png".to_string(), 3), ("wi/a 100.pdf".to_string(), 5)]
        );
        assert_eq!(read_assets(&dir, 8).unwrap()["logo.png"], b"png");
        assert!(read_assets(&dir, 7).is_err());
        assert!(list_assets(&dir.join("none")).unwrap().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
        for bad in [
            "", "/a", "a/", "a//b", "../a", "a/./b", "c:/a", "a\\b", ".a",
        ] {
            assert!(!is_asset_path(bad), "{bad}");
        }
    }
}
