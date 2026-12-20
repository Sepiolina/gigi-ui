//! Signing setup (RFC-001 §11.5, A-34): create a dev key in the user's key folder, describe its
//! public half, and write or extend a station's `trusted_keys.toml`. Plain file I/O so it is
//! tested without a window; `commands.rs` adds the folder picker.

use std::path::{Path, PathBuf};

use gembarq_pkg::DevKeyPair;
use gembarq_pkg::keys::TrustedKeys;
use serde::Serialize;

use crate::files::atomic_write;

/// Namespace of keys Studio creates (`dev:<16 hex>`), the same as `gembarq-c keygen`'s default.
pub const NAMESPACE: &str = "dev";

/// A key and what a station needs to trust it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyTrust {
    /// File stem (`dev`, `line7`).
    pub name: String,
    /// `dev:<16 hex>`.
    pub key_id: String,
    /// The secret key file (stays on this computer).
    pub key_file: String,
    /// `<name>.trusted_keys.toml` next to it (safe to copy to stations).
    pub public_file: String,
    /// The `trusted_keys.toml` text with only this key.
    pub trusted_keys_toml: String,
}

/// Result of [`add_to_trust_file`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TrustFileWrite {
    /// The `trusted_keys.toml` written.
    pub path: String,
    /// `false` when the file already listed the key.
    pub added: bool,
    /// Keys in the file now.
    pub keys: usize,
}

/// `true` for a key name `gembarq-c keygen` accepts (`[a-z0-9][a-z0-9._-]*`, at most 64).
#[must_use]
pub fn is_valid_key_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-')
        })
}

fn secret_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.ed25519"))
}

fn public_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.trusted_keys.toml"))
}

fn describe(dir: &Path, name: &str, kp: &DevKeyPair) -> KeyTrust {
    KeyTrust {
        name: name.to_string(),
        key_id: kp.key_id.clone(),
        key_file: secret_path(dir, name).display().to_string(),
        public_file: public_path(dir, name).display().to_string(),
        trusted_keys_toml: TrustedKeys {
            keys: vec![kp.trusted_key()],
        }
        .to_toml(),
    }
}

fn load(dir: &Path, name: &str) -> Result<DevKeyPair, String> {
    if !is_valid_key_name(name) {
        return Err(format!("`{name}` is not a key name"));
    }
    let path = secret_path(dir, name);
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read `{}`: {e}", path.display()))?;
    DevKeyPair::from_json(&text).map_err(|e| format!("`{}`: {e}", path.display()))
}

/// The key `<name>.ed25519` in `dir` and its public half.
pub fn key_trust(dir: &Path, name: &str) -> Result<KeyTrust, String> {
    Ok(describe(dir, name, &load(dir, name)?))
}

/// Creates `<name>.ed25519` (owner-only on Unix) and `<name>.trusted_keys.toml` in `dir`, as
/// `gembarq-c keygen --name <name>` does. Refuses a name already in use.
pub fn create_signing_key(dir: &Path, name: &str) -> Result<KeyTrust, String> {
    if !is_valid_key_name(name) {
        return Err(
            "Use lower-case letters, digits, `.`, `_` and `-`, starting with a letter or digit."
                .into(),
        );
    }
    let secret = secret_path(dir, name);
    if secret.exists() {
        return Err(format!(
            "A key named `{name}` already exists. Pick another name."
        ));
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create `{}`: {e}", dir.display()))?;
    let kp = DevKeyPair::generate(NAMESPACE).map_err(|e| e.to_string())?;
    atomic_write(&secret, kp.to_json().as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::set_permissions(&secret, std::fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("cannot restrict `{}`: {e}", secret.display()))?;
    }
    let info = describe(dir, name, &kp);
    atomic_write(&public_path(dir, name), info.trusted_keys_toml.as_bytes())?;
    Ok(info)
}

/// Adds the public half of key `name` to `<dest>/trusted_keys.toml`, creating the file or keeping
/// the keys it already lists. Refuses a file that is not a valid `trusted_keys.toml`.
pub fn add_to_trust_file(
    key_dir: &Path,
    name: &str,
    dest: &Path,
) -> Result<TrustFileWrite, String> {
    let kp = load(key_dir, name)?;
    let path = dest.join("trusted_keys.toml");
    let mut tk = match std::fs::read_to_string(&path) {
        Ok(text) => {
            TrustedKeys::from_toml(&text).map_err(|e| format!("`{}`: {e}", path.display()))?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => TrustedKeys::default(),
        Err(e) => return Err(format!("cannot read `{}`: {e}", path.display())),
    };
    let added = !tk.keys.iter().any(|k| k.key_id == kp.key_id);
    if added {
        tk.keys.push(kp.trusted_key());
        atomic_write(&path, tk.to_toml().as_bytes())?;
    }
    Ok(TrustFileWrite {
        path: path.display().to_string(),
        added,
        keys: tk.keys.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::publish::signing_keys;

    #[test]
    fn creates_a_key_the_publish_list_finds() {
        let dir = tempfile::tempdir().unwrap();
        let keys = dir.path().join("keys");
        let made = create_signing_key(&keys, "line7").unwrap();
        assert!(made.key_id.starts_with("dev:"));
        assert_eq!(made.key_id.len(), 4 + 16);
        let listed = signing_keys(&keys);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "line7");
        assert_eq!(listed[0].key_id, made.key_id);
        // The public file parses and holds only the public half.
        let public = std::fs::read_to_string(&made.public_file).unwrap();
        assert_eq!(public, made.trusted_keys_toml);
        let tk = TrustedKeys::from_toml(&public).unwrap();
        assert_eq!(tk.keys[0].key_id, made.key_id);
        assert!(!public.contains("secret"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = std::fs::metadata(&made.key_file)
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        assert_eq!(key_trust(&keys, "line7").unwrap(), made);
    }

    #[test]
    fn refuses_bad_or_taken_names() {
        let dir = tempfile::tempdir().unwrap();
        create_signing_key(dir.path(), "dev").unwrap();
        assert!(
            create_signing_key(dir.path(), "dev")
                .unwrap_err()
                .contains("already exists")
        );
        for bad in ["", "Line7", "-x", "a/b", "..", "a b"] {
            assert!(create_signing_key(dir.path(), bad).is_err(), "{bad:?}");
        }
        assert!(key_trust(dir.path(), "missing").is_err());
        assert!(key_trust(dir.path(), "../dev").is_err());
    }

    #[test]
    fn trust_file_is_created_then_extended_once() {
        let dir = tempfile::tempdir().unwrap();
        let keys = dir.path().join("keys");
        let station = dir.path().join("usb");
        std::fs::create_dir_all(&station).unwrap();
        let a = create_signing_key(&keys, "a").unwrap();
        let b = create_signing_key(&keys, "b").unwrap();

        let w = add_to_trust_file(&keys, "a", &station).unwrap();
        assert!(w.added);
        assert_eq!(w.keys, 1);
        let w = add_to_trust_file(&keys, "b", &station).unwrap();
        assert_eq!((w.added, w.keys), (true, 2));
        let w = add_to_trust_file(&keys, "a", &station).unwrap();
        assert_eq!((w.added, w.keys), (false, 2));

        let tk = TrustedKeys::from_toml(
            &std::fs::read_to_string(station.join("trusted_keys.toml")).unwrap(),
        )
        .unwrap();
        let ids: Vec<_> = tk.keys.iter().map(|k| k.key_id.as_str()).collect();
        assert_eq!(ids, [a.key_id.as_str(), b.key_id.as_str()]);

        std::fs::write(station.join("trusted_keys.toml"), "not toml [").unwrap();
        assert!(add_to_trust_file(&keys, "a", &station).is_err());
    }
}
