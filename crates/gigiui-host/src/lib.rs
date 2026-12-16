//! Tauri-agnostic host services for GIGI Station (`ApiTransport`, `PackageSource`, `ScopeRegistry`,
//! HTTP client, file handles, folder watcher, and audio playback).
//!
//! Implemented in PR-11 (RFC-001 §10).

/// Returns the expected package envelope context verified by the host on boot.
#[must_use]
pub fn expected_envelope_context() -> &'static str {
    gigiui_pkg::ENVELOPE_CONTEXT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_uses_ceci_artifact_v1_context() {
        assert_eq!(expected_envelope_context(), "ceci-artifact-v1");
    }
}
