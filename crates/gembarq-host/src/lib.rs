//! Tauri-agnostic host services for Gembarq Instancer (RFC-001 §10, §11.6, §11.7).
//!
//! The Tauri app (`apps/instancer-tauri`, PR-12) is a thin adapter over this crate. Everything here
//! is tested with plain `cargo test` against `examples/mock-server`.
//!
//! - [`config`]: `instancer.toml` (§10.11), secret references (D-17).
//! - [`scope`]: `ScopeRegistry`, cancellation tokens, file handles, per-scope temp dirs (§10.3).
//! - [`net`]: network allowlist and safe URL joining (§10.4).
//! - [`transport`]: the `ApiTransport` seam and `DirectHttp` (rustls + OS trust store; D-14, D-15).
//! - [`http`]: the HttpClient engine (auth, retries, timeouts, multipart, downloads).
//! - [`sse`]: server-sent events with reconnect and `Last-Event-ID`.
//! - [`watch`]: `FileWatcher` (`auto`/`native`/`poll` + stability; D-20).
//! - [`audio`]: `AudioCue` (`rodio` behind the `audio-rodio` feature, null sink otherwise; D-11).
//! - [`package`]: `PackageSource` impls, trust policy from config, last-known-good cache (§11.6).
//! - [`instancer`]: boot sequence, `BootInfo`, OS drops, Save As, package updates (§10.2, §9.9).

pub mod audio;
pub mod config;
pub mod duration;
pub mod http;
pub mod instancer;
pub mod logging;
pub mod net;
pub mod package;
pub mod records;
pub mod scope;
pub mod sse;
pub mod transport;
pub mod watch;

pub use crate::audio::{AudioService, AudioSink, NullSink};
pub use crate::config::InstancerConfig;
pub use crate::http::{HttpEngine, HttpError, HttpLimits, HttpOk, HttpRequestSpec, HttpResult};
pub use crate::instancer::{BootError, BootInfo, BootOptions, Instancer, InstancerHost};
pub use crate::net::NetworkPolicy;
pub use crate::package::{
    LanFolder, LoadOrigin, LoadedPackage, LocalFile, PackageCache, PackageSource, StaticHttp,
};
pub use crate::scope::{FileHandle, ScopeRegistry};
pub use crate::sse::{SseEvent, SseOptions, SseSpec};
pub use crate::transport::{ApiTransport, DirectHttp};
pub use crate::watch::{WatchEvent, WatchMode, WatchService, WatchSpec};

/// Returns the expected package envelope context verified by the host on boot.
#[must_use]
pub fn expected_envelope_context() -> &'static str {
    gembarq_pkg::ENVELOPE_CONTEXT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_uses_gembarq_pkg_v1_context() {
        assert_eq!(expected_envelope_context(), "gembarq-pkg-v1");
    }
}
