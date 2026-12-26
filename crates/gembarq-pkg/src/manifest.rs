//! Signed manifest (RFC-001 §11.3) and package assembly.

use std::collections::BTreeMap;

use gembarq_ir::{IrApp, IrAuth, IrBaseUrl, blake3_digest, to_jcs};
use serde::{Deserialize, Serialize};

use crate::framing::{PackageFile, SignatureEntry};
use crate::keys::{DevKeyPair, KeyError};
use crate::tar::{self, TarError};
use crate::{ARTIFACT_TYPE, ENVELOPE_CONTEXT, MANIFEST_SCHEMA_VERSION, PAYLOAD_MEDIA_TYPE};

/// The signed manifest. Integers and strings only (no floats), so JCS is unambiguous.
///
/// Unknown fields are ignored on parse but remain covered by the signature, because
/// verification works on the exact stored bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    /// Always `"gembarq-pkg-v1"` (domain separation).
    pub context: String,
    /// Always `"gembarq.app-bundle"`.
    pub artifact_type: String,
    /// Manifest schema version (`1`).
    pub schema_version: u32,
    /// Package name; the anti-rollback `sequence` is tracked per name.
    pub name: String,
    /// Application version from the `app` header.
    pub version: String,
    /// Monotonic per `name` (anti-rollback).
    pub sequence: u64,
    /// RFC 3339 UTC creation time.
    pub created_at: String,
    /// Optional RFC 3339 UTC expiry.
    pub expires_at: Option<String>,
    /// Payload descriptor.
    pub payload: ManifestPayload,
    /// Compiler that produced the IR.
    pub compiler: ManifestCompiler,
    /// What Gembarq Instancer must provide.
    pub requires: ManifestRequires,
    /// Statically known network endpoints (for allowlisting).
    pub network: ManifestNetwork,
    /// Reserved for CECI targeting.
    pub targets: ManifestTargets,
}

/// Payload descriptor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestPayload {
    /// `blake3:<64 lowercase hex>` of the payload bytes.
    pub digest: String,
    /// Payload size in bytes.
    pub size: u64,
    /// Always `application/vnd.gembarq.bundle.v1+tar`.
    pub media_type: String,
}

/// Compiler identity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestCompiler {
    /// `"gembarq-c"`.
    pub name: String,
    /// Compiler version.
    pub version: String,
    /// IR format version.
    pub ir_version: u32,
}

/// Requirements on the Instancer that runs the package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestRequires {
    /// Compatible runtime range, e.g. `>=0.1.0, <0.2.0`.
    pub runtime: String,
    /// Behavior contracts (`Kind@version`).
    pub behaviors: Vec<String>,
    /// Host capabilities.
    pub host_capabilities: Vec<String>,
    /// `instancer.toml` `[config]` keys the app reads.
    pub config_keys: Vec<String>,
    /// Credential profiles referenced by `auth = profile("…")`.
    pub profiles: Vec<String>,
}

/// Network summary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestNetwork {
    /// One entry per `api` block.
    pub apis: Vec<ManifestApi>,
}

/// One `api` block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestApi {
    /// API name.
    pub name: String,
    /// `{ "config": "<key>" }` or `{ "literal": "<url>" }`.
    pub base_url: ManifestBaseUrl,
}

/// Base URL source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ManifestBaseUrl {
    /// Resolved from `instancer.toml` `[config]`.
    Config(String),
    /// Static URL.
    Literal(String),
}

/// Reserved targeting block.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestTargets {
    /// Reserved for CECI; always `null` for now.
    pub station_selector: Option<String>,
}

impl Manifest {
    /// Exact signed bytes: RFC 8785 JCS of the manifest.
    #[must_use]
    pub fn to_canonical_bytes(&self) -> Vec<u8> {
        to_jcs(self)
            .expect("manifest has no floats and serializes to JCS")
            .into_bytes()
    }
}

/// Inputs for [`build_package`] besides the compiled IR.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackOptions {
    /// Package name (defaults to the source file stem in the CLI).
    pub name: String,
    /// Anti-rollback sequence number.
    pub sequence: u64,
    /// RFC 3339 UTC creation time.
    pub created_at: String,
    /// Optional RFC 3339 UTC expiry.
    pub expires_at: Option<String>,
    /// Compiler version recorded in the manifest.
    pub compiler_version: String,
    /// `source/<file name>` and its text, unless `--no-source` (D-16).
    pub source: Option<(String, String)>,
    /// Extra files under `assets/` (path relative to `assets/`).
    pub assets: BTreeMap<String, Vec<u8>>,
}

/// Package assembly error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackError {
    /// Invalid option (name, timestamp, …).
    Invalid(String),
    /// Payload tar could not be written.
    Tar(TarError),
    /// Signing failed.
    Key(KeyError),
}

impl std::fmt::Display for PackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(m) => f.write_str(m),
            Self::Tar(e) => write!(f, "{e}"),
            Self::Key(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for PackError {}

/// Returns `true` for a valid package name: `[a-z0-9][a-z0-9._-]*`, at most 128 bytes.
#[must_use]
pub fn is_valid_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 128
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c))
}

/// Builds the deterministic payload tar: `ir.json`, optional `source/…`, optional `assets/…`.
pub fn build_payload(canonical_ir: &str, opts: &PackOptions) -> Result<Vec<u8>, PackError> {
    let mut entries = BTreeMap::new();
    entries.insert("ir.json".to_string(), canonical_ir.as_bytes().to_vec());
    if let Some((file, text)) = &opts.source {
        entries.insert(format!("source/{file}"), text.as_bytes().to_vec());
    }
    for (path, data) in &opts.assets {
        entries.insert(format!("assets/{path}"), data.clone());
    }
    tar::write(&entries).map_err(PackError::Tar)
}

/// Builds the manifest for `ir` and `payload`.
pub fn build_manifest(
    ir: &IrApp,
    payload: &[u8],
    opts: &PackOptions,
) -> Result<Manifest, PackError> {
    if !is_valid_name(&opts.name) {
        return Err(PackError::Invalid(format!(
            "package name `{}` must match [a-z0-9][a-z0-9._-]* (use --name)",
            opts.name
        )));
    }
    if crate::time::parse_rfc3339(&opts.created_at).is_none() {
        return Err(PackError::Invalid(format!(
            "created_at `{}` is not RFC 3339 UTC",
            opts.created_at
        )));
    }
    if let Some(exp) = &opts.expires_at
        && crate::time::parse_rfc3339(exp).is_none()
    {
        return Err(PackError::Invalid(format!(
            "expires_at `{exp}` is not RFC 3339 UTC"
        )));
    }
    let mut profiles: Vec<String> = ir
        .apis
        .iter()
        .filter_map(|a| match &a.auth {
            IrAuth::Profile { name } => Some(name.clone()),
            _ => None,
        })
        .collect();
    profiles.sort();
    profiles.dedup();
    let mut config_keys: Vec<String> = ir.config.iter().map(|c| c.key.clone()).collect();
    config_keys.sort();
    config_keys.dedup();
    let apis = ir
        .apis
        .iter()
        .map(|a| ManifestApi {
            name: a.name.clone(),
            base_url: match &a.base_url {
                IrBaseUrl::Config { key, .. } => ManifestBaseUrl::Config(key.clone()),
                IrBaseUrl::Literal { value } => ManifestBaseUrl::Literal(value.clone()),
            },
        })
        .collect();
    Ok(Manifest {
        context: ENVELOPE_CONTEXT.to_string(),
        artifact_type: ARTIFACT_TYPE.to_string(),
        schema_version: MANIFEST_SCHEMA_VERSION,
        name: opts.name.clone(),
        version: ir.app.version.clone(),
        sequence: opts.sequence,
        created_at: opts.created_at.clone(),
        expires_at: opts.expires_at.clone(),
        payload: ManifestPayload {
            digest: blake3_digest(payload),
            size: payload.len() as u64,
            media_type: PAYLOAD_MEDIA_TYPE.to_string(),
        },
        compiler: ManifestCompiler {
            name: "gembarq-c".to_string(),
            version: opts.compiler_version.clone(),
            ir_version: ir.ir_version,
        },
        requires: ManifestRequires {
            runtime: runtime_range(&opts.compiler_version),
            behaviors: ir.requires.behaviors.clone(),
            host_capabilities: ir.requires.host_capabilities.clone(),
            config_keys,
            profiles,
        },
        network: ManifestNetwork { apis },
        targets: ManifestTargets::default(),
    })
}

/// Builds an unsigned package from compiled IR.
pub fn build_package(
    ir: &IrApp,
    canonical_ir: &str,
    opts: &PackOptions,
) -> Result<(Manifest, PackageFile), PackError> {
    let payload = build_payload(canonical_ir, opts)?;
    let manifest = build_manifest(ir, &payload, opts)?;
    let pkg = PackageFile {
        manifest: manifest.to_canonical_bytes(),
        signatures: Vec::new(),
        payload,
    };
    Ok((manifest, pkg))
}

/// Adds (or replaces) `key`'s signature over the exact stored manifest bytes.
pub fn sign_package(pkg: &mut PackageFile, key: &DevKeyPair) -> Result<(), PackError> {
    let sig = key.sign_b64(&pkg.manifest).map_err(PackError::Key)?;
    pkg.signatures
        .retain(|s| !(s.key_id == key.key_id && s.alg == key.alg));
    pkg.signatures.push(SignatureEntry {
        alg: key.alg.clone(),
        key_id: key.key_id.clone(),
        sig,
    });
    Ok(())
}

/// The Instancers that can run a package made by compiler `version`: `>=X.Y.0, <(X+1).0.0`, and
/// `>=0.Y.0, <0.(Y+1).0` for 0.x. The last number is left out on purpose (A-77): Studio updates
/// itself, and a small fix of Studio must not ask for new Instancers on every client PC. What a
/// package really needs is listed next to it, as behaviors and host capabilities.
fn runtime_range(version: &str) -> String {
    let parts: Vec<u64> = version.split('.').filter_map(|p| p.parse().ok()).collect();
    match parts.as_slice() {
        [0, minor, ..] => format!(">=0.{minor}.0, <0.{}.0", minor + 1),
        [major, minor, ..] => format!(">={major}.{minor}.0, <{}.0.0", major + 1),
        _ => format!(">={version}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_range_follows_semver_zero_rules() {
        assert_eq!(runtime_range("0.1.0"), ">=0.1.0, <0.2.0");
        assert_eq!(runtime_range("0.1.3"), ">=0.1.0, <0.2.0");
        assert_eq!(runtime_range("1.4.2"), ">=1.4.0, <2.0.0");
    }

    #[test]
    fn validates_names() {
        assert!(is_valid_name("mes_station_rest"));
        assert!(is_valid_name("tool-1.2"));
        assert!(!is_valid_name("MES Station"));
        assert!(!is_valid_name(".hidden"));
        assert!(!is_valid_name(""));
    }
}
