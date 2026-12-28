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
//! - [`folders`]: `Folder`: the files of `[folders]` and of folders the operator points at (A-60).
//! - [`audio`]: `AudioCue` (`rodio` behind the `audio-rodio` feature, null sink otherwise; D-11).
//! - [`screen`]: sizes and places of windows on one or more screens (A-79).
//! - [`package`]: `PackageSource` impls, trust policy from config, last-known-good cache (§11.6).
//! - [`instancer`]: boot sequence, `BootInfo`, OS drops, Save As, package updates (§10.2, §9.9).

pub mod audio;
pub mod config;
pub mod duration;
pub mod folders;
pub mod http;
pub mod instancer;
pub mod logging;
pub mod net;
pub mod outbox;
pub mod package;
pub mod records;
pub mod scope;
pub mod screen;
pub mod sse;
pub mod text;
pub mod transport;
pub mod watch;

pub use crate::audio::{AudioService, AudioSink, NullSink};
pub use crate::config::InstancerConfig;
pub use crate::folders::{
    FolderConfig, FolderListSpec, FolderPage, FolderSaveSpec, FolderSaved, FolderService,
    FolderState,
};
pub use crate::http::{HttpEngine, HttpError, HttpLimits, HttpOk, HttpRequestSpec, HttpResult};
pub use crate::instancer::{BootError, BootInfo, BootOptions, Instancer, InstancerHost};
pub use crate::net::NetworkPolicy;
pub use crate::outbox::{LogSender, Outbox, OutboxEvent, OutboxOptions};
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

/// Undoes `encodeURIComponent` (asset addresses and header values from the page, A-56). `None`
/// when the result is not text.
#[must_use]
pub fn percent_decode(s: &str) -> Option<String> {
    let mut out = Vec::with_capacity(s.len());
    let mut rest = s.as_bytes();
    while let Some((&b, tail)) = rest.split_first() {
        let hex = tail.get(..2).and_then(|h| std::str::from_utf8(h).ok());
        match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(v) if b == b'%' => {
                out.push(v);
                rest = &tail[2..];
            }
            _ => {
                out.push(b);
                rest = tail;
            }
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_uses_gembarq_pkg_v1_context() {
        assert_eq!(expected_envelope_context(), "gembarq-pkg-v1");
    }

    #[test]
    fn percent_decoding() {
        let d = percent_decode;
        assert_eq!(d("wi/a%20b%E0%B8%81.pdf").unwrap(), "wi/a b\u{e01}.pdf");
        assert_eq!(d("50%").unwrap(), "50%");
        assert_eq!(d("%zz%2").unwrap(), "%zz%2");
        assert_eq!(d("%ff"), None);
    }
}
