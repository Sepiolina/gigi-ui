//! Signed `.gigiui.pkg` envelope, JCS canonicalization, `blake3` digest, and `TrustVerifier` seam.
//!
//! Implemented in PR-10 aligned with the `ceci-artifact-v1` contract (RFC-001 §11).

/// Binary magic header prefix for `.gigiui.pkg` files.
pub const PKG_MAGIC: &[u8; 8] = b"GIGIPKG\0";

/// Domain-separation context string embedded in every canonical signed manifest.
pub const ENVELOPE_CONTEXT: &str = "ceci-artifact-v1";

/// Artifact type identifier for `gigi-ui` application bundles.
pub const ARTIFACT_TYPE: &str = "gigiui.app-bundle";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_constants_match_contract() {
        assert_eq!(PKG_MAGIC, b"GIGIPKG\0");
        assert_eq!(ENVELOPE_CONTEXT, "ceci-artifact-v1");
        assert_eq!(ARTIFACT_TYPE, "gigiui.app-bundle");
    }
}
