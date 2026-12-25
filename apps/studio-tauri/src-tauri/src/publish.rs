//! Publish (RFC-001 §8.5, §11): build + pack + sign the current text, then write the package to
//! a folder or to the LAN share stations poll (`LanFolder`, §11.6). Everything here is plain
//! file I/O so it is tested without a window; `commands.rs` adds the folder picker.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use gembarq_pkg::assets::{MAX_ASSETS, read_assets};
use gembarq_pkg::{
    DevKeyPair, PackOptions, PackageFile, PackageLimits, build_package, sign_package,
};
use serde::{Deserialize, Serialize};

use crate::files::atomic_write;

/// Where the package goes.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum PublishTarget {
    /// Any folder.
    Folder {
        /// The folder.
        dir: PathBuf,
    },
    /// The LAN share stations poll: the sequence must beat every package of the same name.
    Lan {
        /// The share folder.
        dir: PathBuf,
    },
}

impl PublishTarget {
    fn dir(&self) -> &Path {
        match self {
            Self::Folder { dir } | Self::Lan { dir } => dir,
        }
    }
}

/// `StudioHost.publish` request (camelCase on the wire).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRequest {
    /// Current source text (saved or not).
    pub source: String,
    /// Where the app is saved; its `assets` folder goes into the package (A-56). `None` or empty for an
    /// app that is not saved yet.
    #[serde(default)]
    pub source_path: Option<PathBuf>,
    /// Source file name (`line7.gembarq`), recorded under `source/` in the payload.
    pub source_name: String,
    /// Package name (`[a-z0-9][a-z0-9._-]*`).
    pub name: String,
    /// Where the package goes.
    pub target: PublishTarget,
    /// `None`: one more than the highest sequence of `name` in the target folder.
    pub sequence: Option<u64>,
    /// Key file name in the key folder (`<key>.ed25519`); `None` = unsigned.
    pub key: Option<String>,
    /// Include `source/<file>` in the payload (D-16).
    pub include_source: bool,
}

/// `StudioHost.publish` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum PublishOutcome {
    /// The package was written.
    Published {
        /// Always `true`.
        ok: bool,
        /// Full path of the written `.gembarq.pkg`.
        path: String,
        /// Manifest `sequence`.
        sequence: u64,
        /// App version.
        version: String,
        /// `blake3:…` payload digest.
        digest: String,
        /// Key id of the signature, if signed.
        #[serde(rename = "keyId")]
        key_id: Option<String>,
        /// Compiler warnings.
        warnings: usize,
    },
    /// Nothing was written.
    Failed {
        /// Always `false`.
        ok: bool,
        /// Why, for the author.
        message: String,
    },
}

impl PublishOutcome {
    fn failed(message: impl Into<String>) -> Self {
        Self::Failed {
            ok: false,
            message: message.into(),
        }
    }
}

/// A dev key in the key folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SigningKey {
    /// File stem (`dev`, `line7`).
    pub name: String,
    /// `namespace:16-hex` key id.
    #[serde(rename = "keyId")]
    pub key_id: String,
}

const KEY_EXT: &str = "ed25519";
const PKG_SUFFIX: &str = ".gembarq.pkg";

/// Keys `gembarq-c keygen` wrote to `dir` (`<name>.ed25519`), sorted by name. Unreadable or
/// invalid files are skipped.
#[must_use]
pub fn signing_keys(dir: &Path) -> Vec<SigningKey> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut keys: Vec<SigningKey> = rd
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == KEY_EXT))
        .filter_map(|p| {
            let name = p.file_stem()?.to_str()?.to_string();
            let kp = DevKeyPair::from_json(&std::fs::read_to_string(&p).ok()?).ok()?;
            Some(SigningKey {
                name,
                key_id: kp.key_id,
            })
        })
        .collect();
    keys.sort_by(|a, b| a.name.cmp(&b.name));
    keys
}

/// Highest manifest `sequence` among the packages named `name` in `dir` (`None` if none).
fn highest_sequence(dir: &Path, name: &str) -> Result<Option<u64>, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let mut best = None;
    for entry in rd.filter_map(Result::ok) {
        let path = entry.path();
        let is_pkg = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.to_ascii_lowercase().ends_with(PKG_SUFFIX));
        if !is_pkg {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let Ok(pkg) = PackageFile::parse(&bytes, &PackageLimits::default()) else {
            continue;
        };
        let Ok(m) = serde_json::from_slice::<serde_json::Value>(&pkg.manifest) else {
            continue;
        };
        if m.get("name").and_then(|v| v.as_str()) != Some(name) {
            continue;
        }
        if let Some(seq) = m.get("sequence").and_then(serde_json::Value::as_u64) {
            best = Some(best.map_or(seq, |b: u64| b.max(seq)));
        }
    }
    Ok(best)
}

/// Builds, packs, signs and writes the package. `key_dir` holds the dev keys; `created_at`
/// is the RFC 3339 UTC time recorded in the manifest.
#[must_use]
pub fn publish(req: &PublishRequest, key_dir: Option<&Path>, created_at: &str) -> PublishOutcome {
    match run(req, key_dir, created_at) {
        Ok(o) => o,
        Err(m) => PublishOutcome::failed(m),
    }
}

fn run(
    req: &PublishRequest,
    key_dir: Option<&Path>,
    created_at: &str,
) -> Result<PublishOutcome, String> {
    if !gembarq_pkg::manifest::is_valid_name(&req.name) {
        return Err(format!(
            "Package name `{}` must use lower-case letters, digits, `.`, `_` and `-`.",
            req.name
        ));
    }
    let dir = req.target.dir();
    if !dir.is_dir() {
        return Err(format!("{} is not a folder.", dir.display()));
    }

    let res = gembarq_ir::compile(&req.source, &req.source_name);
    if let Some(e) = res.syntax_errors.first() {
        return Err(format!("The text has syntax errors: {}", e.message));
    }
    let errors = res
        .diagnostics
        .iter()
        .filter(|d| d.severity == gembarq_sema::Severity::Error)
        .count();
    let warnings = res
        .diagnostics
        .iter()
        .filter(|d| d.severity == gembarq_sema::Severity::Warning)
        .count();
    let (Some(ir), Some(canonical)) = (res.ir.as_ref(), res.canonical_json.as_deref()) else {
        // Two whole sentences, because Studio translates them.
        return Err(if errors == 1 {
            "The app does not compile (1 error).".into()
        } else {
            format!("The app does not compile ({errors} errors).")
        });
    };

    let highest = highest_sequence(dir, &req.name)?;
    let sequence = match (req.sequence, highest) {
        (None, h) => h.map_or(1, |h| h + 1),
        (Some(s), Some(h)) if s <= h && matches!(req.target, PublishTarget::Lan { .. }) => {
            return Err(format!(
                "Sequence {s} is not higher than {h}, the newest `{}` on the share; stations would refuse it as a rollback.",
                req.name
            ));
        }
        (Some(s), _) => s,
    };
    let out = dir.join(format!("{}-{sequence}{PKG_SUFFIX}", req.name));
    if out.exists() {
        return Err(format!("{} already exists.", out.display()));
    }

    let assets = match &req.source_path {
        None => BTreeMap::new(),
        Some(p) if p.as_os_str().is_empty() => BTreeMap::new(),
        Some(p) => read_assets(&crate::assets::dir(p), MAX_ASSETS)
            .map_err(|e| format!("Cannot pack the assets folder: {e}"))?,
    };
    let opts = PackOptions {
        name: req.name.clone(),
        sequence,
        created_at: created_at.to_string(),
        expires_at: None,
        compiler_version: env!("CARGO_PKG_VERSION").to_string(),
        source: req
            .include_source
            .then(|| (req.source_name.clone(), req.source.clone())),
        assets,
    };
    let (manifest, mut pkg) = build_package(ir, canonical, &opts).map_err(|e| e.to_string())?;

    let key_id = match &req.key {
        None => None,
        Some(name) => {
            if name.is_empty() || name.contains(['/', '\\']) || name.contains("..") {
                return Err(format!("Invalid key name `{name}`."));
            }
            let dir = key_dir.ok_or("No key folder (set APPDATA or HOME).")?;
            let path = dir.join(format!("{name}.{KEY_EXT}"));
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("Cannot read key {}: {e}", path.display()))?;
            let key =
                DevKeyPair::from_json(&text).map_err(|e| format!("{}: {e}", path.display()))?;
            sign_package(&mut pkg, &key).map_err(|e| e.to_string())?;
            Some(key.key_id)
        }
    };

    // Atomic: a station polling the share never sees half a package (the temporary file does
    // not end in `.gembarq.pkg`).
    atomic_write(&out, &pkg.to_bytes())?;
    log::info!(
        "published {} {} sequence={sequence} -> {}",
        manifest.name,
        manifest.version,
        out.display()
    );
    Ok(PublishOutcome::Published {
        ok: true,
        path: out.display().to_string(),
        sequence,
        version: manifest.version,
        digest: manifest.payload.digest,
        key_id,
        warnings,
    })
}

/// Reads `file_name` next to `source` (`<app>.mocks.json`, `<app>.tests.json`); `None` if it does not exist.
pub fn read_companion(source: &Path, file_name: &str) -> Result<Option<String>, String> {
    let path = companion(source, file_name)?;
    match std::fs::read_to_string(&path) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Writes `file_name` next to `source`.
pub fn write_companion(source: &Path, file_name: &str, text: &str) -> Result<(), String> {
    atomic_write(&companion(source, file_name)?, text.as_bytes())
}

/// Only scenarios (`<stem>.mocks.json`) and tests (`<stem>.tests.json`, A-66) next to the source:
/// no other names, no paths.
fn companion(source: &Path, file_name: &str) -> Result<PathBuf, String> {
    let ok = (file_name.ends_with(".mocks.json") || file_name.ends_with(".tests.json"))
        && !file_name.contains(['/', '\\'])
        && !file_name.starts_with('.');
    if !ok {
        return Err(format!(
            "`{file_name}` is not the name of a scenario or tests file."
        ));
    }
    let dir = source
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    Ok(dir.join(file_name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use gembarq_pkg::verify::{DevKeyEd25519, VerifyOptions, verify};
    use gembarq_pkg::{MemorySequenceStore, TrustedKeys};

    const SRC: &str = include_str!("../../../../examples/mes_station_rest.gembarq");

    fn req(dir: &Path, lan: bool, sequence: Option<u64>, key: Option<&str>) -> PublishRequest {
        PublishRequest {
            source: SRC.to_string(),
            source_path: None,
            source_name: "mes_station_rest.gembarq".into(),
            name: "mes-line7".into(),
            target: if lan {
                PublishTarget::Lan { dir: dir.into() }
            } else {
                PublishTarget::Folder { dir: dir.into() }
            },
            sequence,
            key: key.map(Into::into),
            include_source: true,
        }
    }

    fn ok(o: PublishOutcome) -> (String, u64, Option<String>) {
        match o {
            PublishOutcome::Published {
                path,
                sequence,
                key_id,
                ..
            } => (path, sequence, key_id),
            PublishOutcome::Failed { message, .. } => panic!("publish failed: {message}"),
        }
    }

    fn err(o: PublishOutcome) -> String {
        match o {
            PublishOutcome::Failed { message, .. } => message,
            PublishOutcome::Published { path, .. } => panic!("unexpectedly published {path}"),
        }
    }

    #[test]
    fn publishes_signed_packages_with_rising_sequences_to_the_lan_share() {
        let keys = tempfile::tempdir().unwrap();
        let share = tempfile::tempdir().unwrap();
        let kp = DevKeyPair::from_seed("line7", &[9u8; 32]);
        std::fs::write(keys.path().join("line7.ed25519"), kp.to_json()).unwrap();
        std::fs::write(keys.path().join("notes.txt"), "not a key").unwrap();
        assert_eq!(
            signing_keys(keys.path()),
            vec![SigningKey {
                name: "line7".into(),
                key_id: kp.key_id.clone()
            }]
        );

        let now = "2026-12-18T08:00:00Z";
        let (p1, s1, k1) = ok(publish(
            &req(share.path(), true, None, Some("line7")),
            Some(keys.path()),
            now,
        ));
        assert_eq!((s1, k1.as_deref()), (1, Some(kp.key_id.as_str())));
        assert!(p1.ends_with("mes-line7-1.gembarq.pkg"), "{p1}");
        let (_, s2, _) = ok(publish(
            &req(share.path(), true, None, Some("line7")),
            Some(keys.path()),
            now,
        ));
        assert_eq!(s2, 2);

        // The station's verifier accepts it with the matching trusted key.
        let bytes = std::fs::read(&p1).unwrap();
        let policy = DevKeyEd25519::new(TrustedKeys {
            keys: vec![kp.trusted_key()],
        });
        let opts = VerifyOptions {
            now_unix: 1_800_000_000,
            ..VerifyOptions::default()
        };
        let v = verify(&bytes, &policy, &MemorySequenceStore::default(), &opts).expect("verifies");
        assert_eq!(
            (v.manifest.name.as_str(), v.manifest.sequence),
            ("mes-line7", 1)
        );

        // A rollback onto the share is refused; an explicit higher one is fine.
        assert!(
            err(publish(
                &req(share.path(), true, Some(2), Some("line7")),
                Some(keys.path()),
                now
            ))
            .contains("rollback")
        );
        let (_, s9, _) = ok(publish(
            &req(share.path(), true, Some(9), None),
            Some(keys.path()),
            now,
        ));
        assert_eq!(s9, 9);
        // No temporary files left behind.
        let mut names: Vec<String> = std::fs::read_dir(share.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "mes-line7-1.gembarq.pkg",
                "mes-line7-2.gembarq.pkg",
                "mes-line7-9.gembarq.pkg"
            ]
        );
    }

    /// A-56: the documents and pictures of the app go with it.
    #[test]
    fn packs_the_assets_folder_next_to_the_app() {
        let (app, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let source = app.path().join("line7.gembarq");
        crate::assets::add(&source, "wi/a100.pdf", b"%PDF-1.7").unwrap();
        let mut r = req(out.path(), false, None, None);
        r.source_path = Some(source);
        ok(publish(&r, None, "2026-12-18T08:00:00Z"));
        let bytes = std::fs::read(out.path().join("mes-line7-1.gembarq.pkg")).unwrap();
        let pkg = PackageFile::parse(&bytes, &PackageLimits::default()).unwrap();
        let payload = gembarq_pkg::tar::read(&pkg.payload).unwrap();
        assert_eq!(payload["assets/wi/a100.pdf"], b"%PDF-1.7");
    }

    #[test]
    fn refuses_bad_input_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        let now = "2026-12-18T08:00:00Z";
        let mut r = req(dir.path(), false, None, None);
        r.name = "Line 7".into();
        assert!(err(publish(&r, None, now)).contains("lower-case"));
        let mut r = req(dir.path(), false, None, None);
        r.source = "app \"x\" version \"1\" start Nope".into();
        assert!(err(publish(&r, None, now)).contains("does not compile"));
        let r = req(dir.path(), false, None, Some("missing"));
        assert!(err(publish(&r, Some(dir.path()), now)).contains("Cannot read key"));
        let r = req(dir.path(), false, None, Some("../evil"));
        assert!(err(publish(&r, Some(dir.path()), now)).contains("Invalid key name"));
        let r = req(&dir.path().join("nope"), false, None, None);
        assert!(err(publish(&r, None, now)).contains("is not a folder"));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        // A folder target accepts any sequence, but never overwrites.
        let r = req(dir.path(), false, Some(5), None);
        ok(publish(&r, None, now));
        assert!(err(publish(&r, None, now)).contains("already exists"));
    }

    #[test]
    fn companion_files_stay_next_to_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("line.gembarq");
        assert_eq!(read_companion(&src, "line.mocks.json").unwrap(), None);
        write_companion(&src, "line.mocks.json", "{}").unwrap();
        assert_eq!(
            read_companion(&src, "line.mocks.json").unwrap().as_deref(),
            Some("{}")
        );
        write_companion(&src, "line.tests.json", "{}").unwrap();
        assert!(dir.path().join("line.tests.json").exists());
        assert!(write_companion(&src, "../x.mocks.json", "{}").is_err());
        assert!(write_companion(&src, "../x.tests.json", "{}").is_err());
        assert!(read_companion(&src, "secrets.toml").is_err());
    }
}
