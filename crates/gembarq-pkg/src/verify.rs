//! Package verification (RFC-001 §11.4) and `TrustVerifier` policies (§11.5).

use gembarq_ir::{blake3_digest, to_jcs_value};
use serde_json::Value;

use crate::alg::{AlgorithmRegistry, Ed25519};
use crate::b64;
use crate::framing::{FramingError, PackageFile, PackageLimits};
use crate::keys::TrustedKeys;
use crate::manifest::Manifest;
use crate::rollback::SequenceStore;
use crate::time::parse_rfc3339;
use crate::{ARTIFACT_TYPE, ENVELOPE_CONTEXT, MANIFEST_SCHEMA_VERSION};

/// How much a verified package is trusted; drives the Instancer UI (§11.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrustLevel {
    /// Accepted without signatures; Gembarq Instancer shows the persistent "UNSIGNED DEV PACKAGE" pill.
    DevUnsigned,
    /// At least one valid signature from a trusted dev key.
    DevSigned,
}

/// A signature that verified against a trusted key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidSignature {
    /// Algorithm identifier.
    pub alg: String,
    /// Signer key identifier.
    pub key_id: String,
}

/// A trust policy: which keys are trusted and which signature sets are enough.
pub trait TrustVerifier {
    /// Trust level reported on success.
    fn trust_level(&self) -> TrustLevel;
    /// The public key for (`key_id`, `alg`), if trusted.
    fn trusted_key(&self, key_id: &str, alg: &str) -> Option<Vec<u8>>;
    /// Decides whether the valid signatures satisfy the policy.
    fn check_policy(&self, valid: &[ValidSignature]) -> Result<(), VerifyError>;
}

/// Accepts packages with zero signatures. Still checks framing, canonical form, context and
/// digest. Refused when `GEMBARQ_ENV=production` (D-27); compiled out without `dev-unsigned`.
#[cfg(feature = "dev-unsigned")]
#[derive(Debug, Clone, Copy)]
pub struct DevUnsigned {
    _private: (),
}

#[cfg(feature = "dev-unsigned")]
impl DevUnsigned {
    /// Creates the policy, reading `GEMBARQ_ENV` from the process environment.
    pub fn new() -> Result<Self, VerifyError> {
        Self::for_env(std::env::var("GEMBARQ_ENV").ok().as_deref())
    }

    /// Creates the policy for an explicit `GEMBARQ_ENV` value.
    pub fn for_env(gembarq_env: Option<&str>) -> Result<Self, VerifyError> {
        if gembarq_env.is_some_and(|v| v.trim().eq_ignore_ascii_case("production")) {
            return Err(VerifyError::DevUnsignedRefused);
        }
        Ok(Self { _private: () })
    }
}

#[cfg(feature = "dev-unsigned")]
impl TrustVerifier for DevUnsigned {
    fn trust_level(&self) -> TrustLevel {
        TrustLevel::DevUnsigned
    }

    fn trusted_key(&self, _key_id: &str, _alg: &str) -> Option<Vec<u8>> {
        None
    }

    fn check_policy(&self, _valid: &[ValidSignature]) -> Result<(), VerifyError> {
        Ok(())
    }
}

/// Requires at least one valid Ed25519 signature from `trusted_keys.toml`.
#[derive(Debug, Clone)]
pub struct DevKeyEd25519 {
    keys: TrustedKeys,
}

impl DevKeyEd25519 {
    /// Uses `keys` as the trust store.
    #[must_use]
    pub fn new(keys: TrustedKeys) -> Self {
        Self { keys }
    }
}

impl TrustVerifier for DevKeyEd25519 {
    fn trust_level(&self) -> TrustLevel {
        TrustLevel::DevSigned
    }

    fn trusted_key(&self, key_id: &str, alg: &str) -> Option<Vec<u8>> {
        self.keys.find(key_id, alg)
    }

    fn check_policy(&self, valid: &[ValidSignature]) -> Result<(), VerifyError> {
        if valid.iter().any(|v| v.alg == Ed25519::NAME) {
            Ok(())
        } else {
            Err(VerifyError::PolicyNotMet(
                "no valid Ed25519 signature from a trusted key".to_string(),
            ))
        }
    }
}

/// Verification options.
#[derive(Debug)]
pub struct VerifyOptions {
    /// Size limits (step 1).
    pub limits: PackageLimits,
    /// Known signature algorithms (step 2).
    pub registry: AlgorithmRegistry,
    /// Current time as Unix seconds (step 7).
    pub now_unix: i64,
    /// Accept a `sequence` lower than the stored high-water mark.
    pub allow_downgrade: bool,
}

impl Default for VerifyOptions {
    fn default() -> Self {
        Self {
            limits: PackageLimits::default(),
            registry: AlgorithmRegistry::v1(),
            now_unix: crate::time::now_unix(),
            allow_downgrade: false,
        }
    }
}

/// A package that passed every check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedPackage {
    /// Parsed manifest.
    pub manifest: Manifest,
    /// Exact signed manifest bytes.
    pub manifest_bytes: Vec<u8>,
    /// Payload bytes (digest and size checked).
    pub payload: Vec<u8>,
    /// Trust level from the policy.
    pub trust_level: TrustLevel,
    /// Signatures that verified against trusted keys.
    pub valid_signatures: Vec<ValidSignature>,
}

/// Verification failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyError {
    /// Step 1: framing or size limits.
    Framing(FramingError),
    /// Step 3: the trust policy is not satisfied.
    PolicyNotMet(String),
    /// Step 4: manifest bytes are not RFC 8785 canonical (or contain floats).
    NonCanonicalManifest(String),
    /// Step 4/5: manifest does not match the schema.
    InvalidManifest(String),
    /// Step 5: `context` is not `gembarq-pkg-v1`.
    WrongContext(String),
    /// Step 5: `artifact_type` is not `gembarq.app-bundle`.
    WrongArtifactType(String),
    /// Step 6: payload digest mismatch.
    PayloadDigestMismatch,
    /// Step 6: payload size mismatch.
    PayloadSizeMismatch,
    /// Step 7: `expires_at` is in the past.
    Expired(String),
    /// Step 7: `sequence` is below the accepted high-water mark.
    Downgrade {
        /// Package name.
        name: String,
        /// Sequence in this package.
        sequence: u64,
        /// Highest accepted sequence.
        last_accepted: u64,
    },
    /// Sequence store I/O failure.
    Store(String),
    /// `DevUnsigned` requested while `GEMBARQ_ENV=production`.
    DevUnsignedRefused,
}

impl std::fmt::Display for VerifyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Framing(e) => write!(f, "{e}"),
            Self::PolicyNotMet(m) => write!(f, "trust policy not met: {m}"),
            Self::NonCanonicalManifest(m) => write!(f, "manifest is not canonical: {m}"),
            Self::InvalidManifest(m) => write!(f, "invalid manifest: {m}"),
            Self::WrongContext(c) => {
                write!(f, "wrong context `{c}`, expected `{ENVELOPE_CONTEXT}`")
            }
            Self::WrongArtifactType(t) => {
                write!(f, "wrong artifact_type `{t}`, expected `{ARTIFACT_TYPE}`")
            }
            Self::PayloadDigestMismatch => write!(f, "payload digest does not match the manifest"),
            Self::PayloadSizeMismatch => write!(f, "payload size does not match the manifest"),
            Self::Expired(at) => write!(f, "package expired at {at}"),
            Self::Downgrade {
                name,
                sequence,
                last_accepted,
            } => write!(
                f,
                "downgrade rejected: `{name}` sequence {sequence} < last accepted {last_accepted}"
            ),
            Self::Store(m) => write!(f, "sequence store: {m}"),
            Self::DevUnsignedRefused => {
                write!(
                    f,
                    "unsigned dev packages are refused when GEMBARQ_ENV=production"
                )
            }
        }
    }
}

impl std::error::Error for VerifyError {}

/// Runs the eight verification steps of RFC-001 §11.4 on raw package bytes.
pub fn verify(
    bytes: &[u8],
    policy: &dyn TrustVerifier,
    store: &dyn SequenceStore,
    opts: &VerifyOptions,
) -> Result<VerifiedPackage, VerifyError> {
    // 1. Framing and size limits.
    let pkg = PackageFile::parse(bytes, &opts.limits).map_err(VerifyError::Framing)?;
    verify_parsed(pkg, policy, store, opts)
}

/// Steps 2–8 on an already parsed package.
pub fn verify_parsed(
    pkg: PackageFile,
    policy: &dyn TrustVerifier,
    store: &dyn SequenceStore,
    opts: &VerifyOptions,
) -> Result<VerifiedPackage, VerifyError> {
    // 2. Signatures over the exact stored bytes; unknown algorithms or keys are skipped.
    let mut valid = Vec::new();
    for entry in &pkg.signatures {
        let Some(alg) = opts.registry.get(&entry.alg) else {
            continue;
        };
        let Some(pk) = policy.trusted_key(&entry.key_id, &entry.alg) else {
            continue;
        };
        let Some(sig) = b64::decode(&entry.sig) else {
            continue;
        };
        if alg.verify(&pk, &pkg.manifest, &sig)
            && !valid
                .iter()
                .any(|v: &ValidSignature| v.key_id == entry.key_id && v.alg == entry.alg)
        {
            valid.push(ValidSignature {
                alg: entry.alg.clone(),
                key_id: entry.key_id.clone(),
            });
        }
    }

    // 3. Policy.
    policy.check_policy(&valid)?;

    // 4. Canonical form: JCS(parse(bytes)) must reproduce the bytes; no floats.
    let value: Value = serde_json::from_slice(&pkg.manifest)
        .map_err(|e| VerifyError::NonCanonicalManifest(format!("not JSON: {e}")))?;
    if contains_float(&value) {
        return Err(VerifyError::NonCanonicalManifest(
            "contains a floating-point number".into(),
        ));
    }
    let canonical =
        to_jcs_value(&value).map_err(|e| VerifyError::NonCanonicalManifest(e.to_string()))?;
    if canonical.as_bytes() != pkg.manifest.as_slice() {
        return Err(VerifyError::NonCanonicalManifest(
            "re-encoding with RFC 8785 JCS does not reproduce the stored bytes".into(),
        ));
    }

    // 5. Context and artifact type (checked on the raw value so the errors are precise).
    let context = value
        .get("context")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if context != ENVELOPE_CONTEXT {
        return Err(VerifyError::WrongContext(context.to_string()));
    }
    let artifact_type = value
        .get("artifact_type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if artifact_type != ARTIFACT_TYPE {
        return Err(VerifyError::WrongArtifactType(artifact_type.to_string()));
    }
    let manifest: Manifest =
        serde_json::from_value(value).map_err(|e| VerifyError::InvalidManifest(e.to_string()))?;
    if manifest.schema_version != MANIFEST_SCHEMA_VERSION {
        return Err(VerifyError::InvalidManifest(format!(
            "unsupported schema_version {}",
            manifest.schema_version
        )));
    }
    if parse_rfc3339(&manifest.created_at).is_none() {
        return Err(VerifyError::InvalidManifest(
            "created_at is not RFC 3339 UTC".into(),
        ));
    }

    // 6. Payload digest and size.
    if pkg.payload.len() as u64 != manifest.payload.size {
        return Err(VerifyError::PayloadSizeMismatch);
    }
    if blake3_digest(&pkg.payload) != manifest.payload.digest {
        return Err(VerifyError::PayloadDigestMismatch);
    }

    // 7. Expiry and anti-rollback.
    if let Some(exp) = &manifest.expires_at {
        let at = parse_rfc3339(exp)
            .ok_or_else(|| VerifyError::InvalidManifest("expires_at is not RFC 3339 UTC".into()))?;
        if at <= opts.now_unix {
            return Err(VerifyError::Expired(exp.clone()));
        }
    }
    if let Some(last) = store
        .last_accepted(&manifest.name)
        .map_err(VerifyError::Store)?
        && manifest.sequence < last
        && !opts.allow_downgrade
    {
        return Err(VerifyError::Downgrade {
            name: manifest.name.clone(),
            sequence: manifest.sequence,
            last_accepted: last,
        });
    }

    // 8. Done.
    Ok(VerifiedPackage {
        manifest,
        manifest_bytes: pkg.manifest,
        payload: pkg.payload,
        trust_level: policy.trust_level(),
        valid_signatures: valid,
    })
}

/// Records a verified package's `sequence` as the new high-water mark.
pub fn accept(store: &mut dyn SequenceStore, pkg: &VerifiedPackage) -> Result<(), VerifyError> {
    store
        .record(&pkg.manifest.name, pkg.manifest.sequence)
        .map_err(VerifyError::Store)
}

fn contains_float(v: &Value) -> bool {
    match v {
        Value::Number(n) => !(n.is_i64() || n.is_u64()),
        Value::Array(items) => items.iter().any(contains_float),
        Value::Object(map) => map.values().any(contains_float),
        _ => false,
    }
}
