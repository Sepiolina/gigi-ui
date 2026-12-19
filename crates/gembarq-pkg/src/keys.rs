//! Dev key files, `key_id` derivation and `trusted_keys.toml` (RFC-001 §11.4, §11.5).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::alg::Ed25519;
use crate::b64;

/// Derives `<namespace>:<first 16 hex chars of blake3(public_key)>`.
#[must_use]
pub fn key_id_for(namespace: &str, public_key: &[u8]) -> String {
    let hex = blake3::hash(public_key).to_hex();
    format!("{namespace}:{}", &hex.as_str()[..16])
}

/// Returns `true` if `ns` is a valid key namespace (`[a-z0-9-]+`).
#[must_use]
pub fn is_valid_namespace(ns: &str) -> bool {
    !ns.is_empty()
        && ns
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// An Ed25519 dev key pair, stored as a JSON `*.ed25519` file (never committed).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DevKeyPair {
    /// Always `"Ed25519"`.
    pub alg: String,
    /// `<namespace>:<16 hex>`.
    pub key_id: String,
    /// Unpadded base64url 32-byte public key.
    pub public_key: String,
    /// Unpadded base64url 32-byte RFC 8032 secret seed.
    pub secret_seed: String,
}

impl std::fmt::Debug for DevKeyPair {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DevKeyPair")
            .field("alg", &self.alg)
            .field("key_id", &self.key_id)
            .field("public_key", &self.public_key)
            .finish_non_exhaustive()
    }
}

/// Key loading error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyError(pub String);

impl std::fmt::Display for KeyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for KeyError {}

impl DevKeyPair {
    /// Builds a key pair from a 32-byte seed.
    #[must_use]
    pub fn from_seed(namespace: &str, seed: &[u8; 32]) -> Self {
        let pk = Ed25519::public_key(seed);
        Self {
            alg: Ed25519::NAME.to_string(),
            key_id: key_id_for(namespace, &pk),
            public_key: b64::encode(&pk),
            secret_seed: b64::encode(seed),
        }
    }

    /// Generates a new key pair from the OS random number generator.
    pub fn generate(namespace: &str) -> Result<Self, KeyError> {
        let mut seed = [0u8; 32];
        getrandom::fill(&mut seed).map_err(|e| KeyError(format!("OS RNG failed: {e}")))?;
        Ok(Self::from_seed(namespace, &seed))
    }

    /// Parses a `*.ed25519` key file and checks it is self-consistent.
    pub fn from_json(text: &str) -> Result<Self, KeyError> {
        let kp: Self =
            serde_json::from_str(text).map_err(|e| KeyError(format!("invalid key file: {e}")))?;
        if kp.alg != Ed25519::NAME {
            return Err(KeyError(format!("unsupported key algorithm `{}`", kp.alg)));
        }
        let seed = kp.seed()?;
        let ns = kp
            .key_id
            .split_once(':')
            .map(|(ns, _)| ns)
            .unwrap_or_default();
        if Self::from_seed(ns, &seed) != kp {
            return Err(KeyError(
                "key file is inconsistent (public key or key_id mismatch)".into(),
            ));
        }
        Ok(kp)
    }

    /// Serializes as pretty JSON.
    #[must_use]
    pub fn to_json(&self) -> String {
        let mut s = serde_json::to_string_pretty(self).expect("key pair serializes");
        s.push('\n');
        s
    }

    /// The 32-byte secret seed.
    pub fn seed(&self) -> Result<[u8; 32], KeyError> {
        b64::decode(&self.secret_seed)
            .and_then(|v| <[u8; 32]>::try_from(v).ok())
            .ok_or_else(|| KeyError("secret_seed must be 32 bytes of base64url".into()))
    }

    /// Signs `message` (the exact manifest bytes) and returns the base64url signature.
    pub fn sign_b64(&self, message: &[u8]) -> Result<String, KeyError> {
        Ok(b64::encode(&Ed25519::sign(&self.seed()?, message)))
    }

    /// The public half as a [`TrustedKey`].
    #[must_use]
    pub fn trusted_key(&self) -> TrustedKey {
        TrustedKey {
            key_id: self.key_id.clone(),
            alg: self.alg.clone(),
            public_key: self.public_key.clone(),
        }
    }
}

/// One `[[keys]]` entry of `trusted_keys.toml`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrustedKey {
    /// `<namespace>:<16 hex>`; must match the public key.
    pub key_id: String,
    /// Algorithm identifier.
    pub alg: String,
    /// Unpadded base64url public key.
    pub public_key: String,
}

/// Parsed `trusted_keys.toml`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrustedKeys {
    /// Trusted public keys.
    #[serde(default)]
    pub keys: Vec<TrustedKey>,
}

impl TrustedKeys {
    /// Parses TOML, checking that every `key_id` matches its public key.
    pub fn from_toml(text: &str) -> Result<Self, KeyError> {
        let tk: Self = toml::from_str(text)
            .map_err(|e| KeyError(format!("invalid trusted_keys.toml: {e}")))?;
        for k in &tk.keys {
            let pk = b64::decode(&k.public_key)
                .ok_or_else(|| KeyError(format!("{}: public_key is not base64url", k.key_id)))?;
            let ns = k
                .key_id
                .split_once(':')
                .map(|(ns, _)| ns)
                .unwrap_or_default();
            if !is_valid_namespace(ns) || key_id_for(ns, &pk) != k.key_id {
                return Err(KeyError(format!(
                    "{}: key_id does not match public_key",
                    k.key_id
                )));
            }
        }
        Ok(tk)
    }

    /// Serializes to TOML.
    #[must_use]
    pub fn to_toml(&self) -> String {
        toml::to_string(self).expect("trusted keys serialize")
    }

    /// Finds a trusted key by `key_id` and `alg`; returns the decoded public key.
    #[must_use]
    pub fn find(&self, key_id: &str, alg: &str) -> Option<Vec<u8>> {
        self.keys
            .iter()
            .find(|k| k.key_id == key_id && k.alg == alg)
            .and_then(|k| b64::decode(&k.public_key))
    }
}

/// Default dev key directory: `%APPDATA%\gembarq\keys` or `~/.config/gembarq/keys` (§11.5).
#[must_use]
pub fn default_key_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(|p| Path::new(&p).join("gembarq").join("keys"))
    } else if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        Some(Path::new(&xdg).join("gembarq").join("keys"))
    } else {
        std::env::var_os("HOME").map(|h| Path::new(&h).join(".config").join("gembarq").join("keys"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_files_round_trip_and_detect_tampering() {
        let kp = DevKeyPair::from_seed("dev", &[7u8; 32]);
        assert!(kp.key_id.starts_with("dev:"));
        assert_eq!(kp.key_id.len(), "dev:".len() + 16);
        assert_eq!(DevKeyPair::from_json(&kp.to_json()), Ok(kp.clone()));
        let mut bad = kp.clone();
        bad.key_id = "dev:0000000000000000".into();
        assert!(DevKeyPair::from_json(&bad.to_json()).is_err());
        assert!(!format!("{kp:?}").contains(&kp.secret_seed));
    }

    #[test]
    fn trusted_keys_toml_round_trips() {
        let kp = DevKeyPair::from_seed("dev", &[7u8; 32]);
        let tk = TrustedKeys {
            keys: vec![kp.trusted_key()],
        };
        let text = tk.to_toml();
        assert_eq!(TrustedKeys::from_toml(&text), Ok(tk.clone()));
        assert!(tk.find(&kp.key_id, "Ed25519").is_some());
        assert!(tk.find(&kp.key_id, "ML-DSA-65").is_none());
        let forged = text.replace(&kp.key_id, "dev:0000000000000000");
        assert!(TrustedKeys::from_toml(&forged).is_err());
    }
}
