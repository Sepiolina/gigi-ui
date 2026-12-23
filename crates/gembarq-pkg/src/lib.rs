//! Signed `.gembarq.pkg` envelope for `gembarq` application bundles (RFC-001 §11).
//!
//! - [`framing`]: binary file layout (§11.2) with size limits.
//! - [`manifest`]: the signed manifest (§11.3), built from compiled IR and stored as exact JCS bytes.
//! - [`tar`]: deterministic payload tar writer/reader (§11.3).
//! - [`alg`]: algorithm-agile signature registry (`Ed25519` now, `ML-DSA-65` later).
//! - [`keys`]: dev key files, `key_id` derivation and `trusted_keys.toml`.
//! - [`verify`]: the eight-step verifier (§11.4) and `TrustVerifier` policies (§11.5).
//! - [`rollback`]: anti-rollback `sequence` high-water-mark store (§11.6).

pub mod alg;
pub mod assets;
pub mod b64;
pub mod framing;
pub mod keys;
pub mod manifest;
pub mod rollback;
pub mod tar;
pub mod time;
pub mod verify;

pub use crate::alg::{AlgorithmRegistry, Ed25519, SignatureAlgorithm};
pub use crate::framing::{PackageFile, PackageLimits, SignatureEntry};
pub use crate::keys::{DevKeyPair, TrustedKey, TrustedKeys, key_id_for};
pub use crate::manifest::{Manifest, PackOptions, build_package, build_payload, sign_package};
pub use crate::rollback::{FileSequenceStore, MemorySequenceStore, SequenceStore};
#[cfg(feature = "dev-unsigned")]
pub use crate::verify::DevUnsigned;
pub use crate::verify::{
    DevKeyEd25519, TrustLevel, TrustVerifier, ValidSignature, VerifiedPackage, VerifyError,
    VerifyOptions, accept, verify,
};

/// Binary magic header prefix for `.gembarq.pkg` files.
pub const PKG_MAGIC: &[u8; 8] = b"GEMBARQ\0";

/// Binary framing format version.
pub const FORMAT_VERSION: u16 = 1;

/// Domain-separation context string embedded in every canonical signed manifest.
pub const ENVELOPE_CONTEXT: &str = "gembarq-pkg-v1";

/// Artifact type identifier for `gembarq` application bundles.
pub const ARTIFACT_TYPE: &str = "gembarq.app-bundle";

/// Manifest schema version.
pub const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Payload media type (deterministic tar).
pub const PAYLOAD_MEDIA_TYPE: &str = "application/vnd.gembarq.bundle.v1+tar";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_constants_match_contract() {
        assert_eq!(PKG_MAGIC, b"GEMBARQ\0");
        assert_eq!(ENVELOPE_CONTEXT, "gembarq-pkg-v1");
        assert_eq!(ARTIFACT_TYPE, "gembarq.app-bundle");
    }
}
