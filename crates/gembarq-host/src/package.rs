//! `PackageSource` seam (RFC-001 §3.2, §11.6), the last-known-good cache, and the trust policy
//! built from `instancer.toml`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use async_trait::async_trait;
use bytes::BytesMut;
use futures_util::StreamExt;
use futures_util::stream::BoxStream;
use gembarq_pkg::framing::{PackageFile, PackageLimits};
use gembarq_pkg::rollback::FileSequenceStore;
use gembarq_pkg::verify::{TrustVerifier, VerifiedPackage, VerifyError, VerifyOptions};
use gembarq_pkg::{DevKeyEd25519, TrustedKeys, accept, verify};
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::config::{ConfigError, PackageConfig, SourceKind, TrustConfig, TrustMode};
use crate::transport::{PreparedBody, PreparedRequest, SharedTransport};

/// Raw, unverified package bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawPackage {
    /// The `.gembarq.pkg` bytes.
    pub bytes: Vec<u8>,
    /// Where they came from (file path or URL), for logs.
    pub origin: String,
}

/// Shown in Instancer "About" and logs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceInfo {
    /// `local_file`, `lan_folder` or `static_http`.
    pub kind: &'static str,
    /// Path or URL.
    pub location: String,
}

/// Fetch failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceError {
    /// The source is unreachable (share offline, HTTP error, I/O error).
    Unavailable(String),
    /// Reachable, but no package is there.
    NotFound(String),
}

impl std::fmt::Display for SourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unavailable(m) => write!(f, "package source unavailable: {m}"),
            Self::NotFound(m) => write!(f, "no package found: {m}"),
        }
    }
}

impl std::error::Error for SourceError {}

/// A newer package may be available; the Instancer reloads at the next safe point (D-21).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateNotice {
    /// Where the change was seen.
    pub origin: String,
}

/// Where packages come from. `CeciHub` will be another implementation (no app change).
#[async_trait]
pub trait PackageSource: Send + Sync {
    /// Describes the source.
    fn describe(&self) -> SourceInfo;
    /// Fetches the current package for `instancer_id`.
    async fn fetch(&self, instancer_id: &str) -> Result<RawPackage, SourceError>;
    /// A stream announcing that a newer package may be available, if the source supports it.
    fn updates(&self, instancer_id: &str) -> Option<BoxStream<'static, UpdateNotice>>;
}

/// `LocalFile`: one file on disk (dev, USB).
#[derive(Debug, Clone)]
pub struct LocalFile {
    path: PathBuf,
}

impl LocalFile {
    /// Uses the file at `path`.
    #[must_use]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }
}

#[async_trait]
impl PackageSource for LocalFile {
    fn describe(&self) -> SourceInfo {
        SourceInfo {
            kind: "local_file",
            location: self.path.display().to_string(),
        }
    }

    async fn fetch(&self, _instancer_id: &str) -> Result<RawPackage, SourceError> {
        match tokio::fs::read(&self.path).await {
            Ok(bytes) => Ok(RawPackage {
                bytes,
                origin: self.path.display().to_string(),
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                Err(SourceError::NotFound(self.path.display().to_string()))
            }
            Err(e) => Err(SourceError::Unavailable(format!(
                "{}: {e}",
                self.path.display()
            ))),
        }
    }

    fn updates(&self, _instancer_id: &str) -> Option<BoxStream<'static, UpdateNotice>> {
        None
    }
}

/// `LanFolder`: the `*.gembarq.pkg` with the highest manifest `sequence` in a folder (often an SMB
/// share). The file is read fully into memory (the local copy) before verification, and files
/// that do not parse (partial copies) are skipped and retried on the next poll.
#[derive(Debug, Clone)]
pub struct LanFolder {
    dir: PathBuf,
    poll: Option<Duration>,
    /// The candidate returned by the last `fetch`; updates are announced relative to it.
    fetched: Arc<Mutex<Option<Candidate>>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Candidate {
    path: PathBuf,
    sequence: u64,
    size: u64,
    mtime: Option<SystemTime>,
}

impl LanFolder {
    /// Watches `dir`, polling every `poll` for updates.
    #[must_use]
    pub fn new(dir: impl Into<PathBuf>, poll: Option<Duration>) -> Self {
        Self {
            dir: dir.into(),
            poll,
            fetched: Arc::new(Mutex::new(None)),
        }
    }

    /// Reads every package in the folder and returns the best one with its bytes.
    async fn best(dir: &Path) -> Result<(Candidate, Vec<u8>), SourceError> {
        let mut rd = tokio::fs::read_dir(dir)
            .await
            .map_err(|e| SourceError::Unavailable(format!("{}: {e}", dir.display())))?;
        let mut best: Option<(Candidate, Vec<u8>)> = None;
        while let Some(entry) = rd
            .next_entry()
            .await
            .map_err(|e| SourceError::Unavailable(format!("{}: {e}", dir.display())))?
        {
            let path = entry.path();
            let is_pkg = path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.to_ascii_lowercase().ends_with(".gembarq.pkg"));
            if !is_pkg {
                continue;
            }
            let Ok(meta) = entry.metadata().await else {
                continue;
            };
            let Ok(bytes) = tokio::fs::read(&path).await else {
                continue;
            };
            let Some(sequence) = peek_sequence(&bytes) else {
                continue;
            };
            let cand = Candidate {
                path,
                sequence,
                size: meta.len(),
                mtime: meta.modified().ok(),
            };
            let better = best.as_ref().is_none_or(|(b, _)| {
                (cand.sequence, cand.mtime, &cand.path) > (b.sequence, b.mtime, &b.path)
            });
            if better {
                best = Some((cand, bytes));
            }
        }
        best.ok_or_else(|| {
            SourceError::NotFound(format!("no valid *.gembarq.pkg in {}", dir.display()))
        })
    }
}

/// Reads the (unverified) manifest `sequence` to pick a candidate. Verification happens later.
fn peek_sequence(bytes: &[u8]) -> Option<u64> {
    let pkg = PackageFile::parse(bytes, &PackageLimits::default()).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&pkg.manifest).ok()?;
    v.get("sequence")?.as_u64()
}

#[async_trait]
impl PackageSource for LanFolder {
    fn describe(&self) -> SourceInfo {
        SourceInfo {
            kind: "lan_folder",
            location: self.dir.display().to_string(),
        }
    }

    async fn fetch(&self, _instancer_id: &str) -> Result<RawPackage, SourceError> {
        let (cand, bytes) = Self::best(&self.dir).await?;
        let origin = cand.path.display().to_string();
        *self
            .fetched
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(cand);
        Ok(RawPackage { bytes, origin })
    }

    /// Announces when the best package differs from the one last fetched (once per change).
    fn updates(&self, _instancer_id: &str) -> Option<BoxStream<'static, UpdateNotice>> {
        let poll = self.poll?;
        let dir = self.dir.clone();
        let fetched = Arc::clone(&self.fetched);
        Some(
            futures_util::stream::unfold(None::<Candidate>, move |mut notified| {
                let dir = dir.clone();
                let fetched = Arc::clone(&fetched);
                async move {
                    loop {
                        tokio::time::sleep(poll).await;
                        let Ok((cand, _)) = Self::best(&dir).await else {
                            continue;
                        };
                        let current = fetched
                            .lock()
                            .unwrap_or_else(std::sync::PoisonError::into_inner)
                            .clone();
                        if current.as_ref() == Some(&cand) || notified.as_ref() == Some(&cand) {
                            continue;
                        }
                        let origin = cand.path.display().to_string();
                        notified = Some(cand);
                        return Some((UpdateNotice { origin }, notified));
                    }
                }
            })
            .boxed(),
        )
    }
}

/// `StaticHttp`: `GET <url>` with `If-None-Match`, through the `ApiTransport` (so TLS, proxy and
/// credential profile rules are the same as for app requests).
pub struct StaticHttp {
    url: Url,
    profile: Option<String>,
    poll: Option<Duration>,
    transport: SharedTransport,
    max_bytes: u64,
    cached: Arc<EtagCache>,
}

impl std::fmt::Debug for StaticHttp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StaticHttp")
            .field("url", &self.url.as_str())
            .field("profile", &self.profile)
            .field("poll", &self.poll)
            .finish_non_exhaustive()
    }
}

/// Last `ETag` and the bytes it names.
type EtagCache = Mutex<Option<(String, Vec<u8>)>>;

#[derive(Debug)]
enum HttpFetch {
    NotModified(Vec<u8>),
    Fresh(Vec<u8>),
}

impl StaticHttp {
    /// Fetches `url` with `transport`, applying `profile` if set.
    #[must_use]
    pub fn new(
        url: Url,
        profile: Option<String>,
        poll: Option<Duration>,
        transport: SharedTransport,
    ) -> Self {
        Self {
            url,
            profile,
            poll,
            transport,
            max_bytes: PackageLimits::default().max_payload + 256 * 1024,
            cached: Arc::new(Mutex::new(None)),
        }
    }

    async fn get(
        url: &Url,
        profile: Option<String>,
        transport: &SharedTransport,
        cached: &EtagCache,
        max_bytes: u64,
    ) -> Result<HttpFetch, SourceError> {
        let etag = cached
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .map(|(e, _)| e.clone());
        let mut headers = vec![("Accept".to_string(), "application/octet-stream".to_string())];
        if let Some(e) = &etag {
            headers.push(("If-None-Match".to_string(), e.clone()));
        }
        let req = PreparedRequest {
            method: "GET".to_string(),
            url: url.clone(),
            headers,
            body: PreparedBody::Empty,
            profile,
        };
        let unavailable = |m: String| SourceError::Unavailable(format!("{url}: {m}"));
        let mut resp = tokio::time::timeout(
            Duration::from_secs(120),
            transport.send(req, CancellationToken::new()),
        )
        .await
        .map_err(|_| unavailable("timed out".into()))?
        .map_err(|e| unavailable(e.to_string()))?;
        if resp.status == 304 {
            let guard = cached
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some((_, bytes)) = guard.as_ref() {
                return Ok(HttpFetch::NotModified(bytes.clone()));
            }
            return Err(unavailable("304 without a cached copy".into()));
        }
        if resp.status == 404 {
            return Err(SourceError::NotFound(url.to_string()));
        }
        if !(200..300).contains(&resp.status) {
            return Err(unavailable(format!("HTTP {}", resp.status)));
        }
        let new_etag = resp.headers.get("etag").cloned();
        let mut buf = BytesMut::new();
        while let Some(chunk) = resp.body.next().await {
            let chunk = chunk.map_err(|e| unavailable(e.to_string()))?;
            if (buf.len() + chunk.len()) as u64 > max_bytes {
                return Err(unavailable(format!("package exceeds {max_bytes} bytes")));
            }
            buf.extend_from_slice(&chunk);
        }
        let bytes = buf.to_vec();
        if let Some(e) = new_etag {
            *cached
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = Some((e, bytes.clone()));
        }
        Ok(HttpFetch::Fresh(bytes))
    }
}

#[async_trait]
impl PackageSource for StaticHttp {
    fn describe(&self) -> SourceInfo {
        SourceInfo {
            kind: "static_http",
            location: self.url.to_string(),
        }
    }

    async fn fetch(&self, _instancer_id: &str) -> Result<RawPackage, SourceError> {
        let bytes = match Self::get(
            &self.url,
            self.profile.clone(),
            &self.transport,
            &self.cached,
            self.max_bytes,
        )
        .await?
        {
            HttpFetch::NotModified(b) | HttpFetch::Fresh(b) => b,
        };
        Ok(RawPackage {
            bytes,
            origin: self.url.to_string(),
        })
    }

    fn updates(&self, _instancer_id: &str) -> Option<BoxStream<'static, UpdateNotice>> {
        let poll = self.poll?;
        let url = self.url.clone();
        let profile = self.profile.clone();
        let transport = Arc::clone(&self.transport);
        let cached = Arc::clone(&self.cached);
        let max = self.max_bytes;
        Some(
            futures_util::stream::unfold((), move |()| {
                let (url, profile, transport, cached) = (
                    url.clone(),
                    profile.clone(),
                    transport.clone(),
                    cached.clone(),
                );
                async move {
                    loop {
                        tokio::time::sleep(poll).await;
                        if let Ok(HttpFetch::Fresh(_)) =
                            Self::get(&url, profile.clone(), &transport, &cached, max).await
                        {
                            return Some((
                                UpdateNotice {
                                    origin: url.to_string(),
                                },
                                (),
                            ));
                        }
                    }
                }
            })
            .boxed(),
        )
    }
}

/// Builds the configured source.
pub fn source_from_config(
    cfg: &PackageConfig,
    transport: SharedTransport,
) -> Result<Box<dyn PackageSource>, ConfigError> {
    let need_path = || {
        cfg.path
            .clone()
            .ok_or_else(|| ConfigError("[package] `path` is required".into()))
    };
    Ok(match cfg.source {
        SourceKind::LocalFile => Box::new(LocalFile::new(need_path()?)),
        SourceKind::LanFolder => Box::new(LanFolder::new(need_path()?, cfg.poll)),
        SourceKind::StaticHttp => {
            let u = cfg
                .url
                .as_deref()
                .ok_or_else(|| ConfigError("[package] `url` is required".into()))?;
            let url = Url::parse(u).map_err(|e| ConfigError(format!("[package] url: {e}")))?;
            Box::new(StaticHttp::new(
                url,
                cfg.profile.clone(),
                cfg.poll,
                transport,
            ))
        }
    })
}

/// Trust policy usable across threads.
pub type SharedVerifier = Box<dyn TrustVerifier + Send + Sync>;

/// Builds the trust policy from `[trust]` (§11.5). `gembarq_env` is the `GEMBARQ_ENV` value.
pub fn verifier_from_config(
    cfg: &TrustConfig,
    gembarq_env: Option<&str>,
) -> Result<SharedVerifier, ConfigError> {
    match cfg.mode {
        TrustMode::DevUnsigned => {
            #[cfg(feature = "dev-unsigned")]
            {
                gembarq_pkg::DevUnsigned::for_env(gembarq_env)
                    .map(|v| Box::new(v) as SharedVerifier)
                    .map_err(|e| ConfigError(format!("[trust] {e}")))
            }
            #[cfg(not(feature = "dev-unsigned"))]
            {
                let _ = gembarq_env;
                Err(ConfigError(
                    "[trust] `dev_unsigned` is not available in this build".into(),
                ))
            }
        }
        TrustMode::DevKey => {
            let path = cfg
                .keystore
                .as_ref()
                .ok_or_else(|| ConfigError("[trust] `keystore` is required".into()))?;
            let text = std::fs::read_to_string(path).map_err(|e| {
                ConfigError(format!("[trust] cannot read `{}`: {e}", path.display()))
            })?;
            let mut keys = TrustedKeys::from_toml(&text)
                .map_err(|e| ConfigError(format!("[trust] {}", e.0)))?;
            if !cfg.keys.is_empty() {
                keys.keys.retain(|k| cfg.keys.contains(&k.key_id));
                if keys.keys.is_empty() {
                    return Err(ConfigError(
                        "[trust] none of the listed `keys` are in the keystore".into(),
                    ));
                }
            }
            Ok(Box::new(DevKeyEd25519::new(keys)))
        }
    }
}

/// Last-known-good cache: `current.gembarq.pkg` plus the anti-rollback `sequence.json` next to it.
#[derive(Debug, Clone)]
pub struct PackageCache {
    dir: PathBuf,
}

/// Where a loaded package came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadOrigin {
    /// Fetched from the source and verified now; the cache was updated.
    Source(String),
    /// The source failed; booted from the cache. `reason` explains the source failure.
    Cache {
        /// Why the source was not used.
        reason: String,
    },
}

/// A verified package and where it came from.
#[derive(Debug, Clone)]
pub struct LoadedPackage {
    /// The verified package.
    pub package: VerifiedPackage,
    /// Origin.
    pub origin: LoadOrigin,
}

/// Neither the source nor the cache produced a valid package.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadError {
    /// Source failure (fetch or verification).
    pub source: String,
    /// Cache failure.
    pub cache: String,
}

impl std::fmt::Display for LoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}; last-known-good cache: {}", self.source, self.cache)
    }
}

impl std::error::Error for LoadError {}

impl PackageCache {
    /// Uses `dir` (created on first write).
    #[must_use]
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    /// Path of the cached package.
    #[must_use]
    pub fn package_path(&self) -> PathBuf {
        self.dir.join("current.gembarq.pkg")
    }

    /// The anti-rollback store kept next to the cache.
    #[must_use]
    pub fn sequence_store(&self) -> FileSequenceStore {
        FileSequenceStore::new(self.dir.join("sequence.json"))
    }

    fn write(&self, bytes: &[u8]) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        let tmp = self.dir.join("current.gembarq.pkg.tmp");
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, self.package_path())
    }

    /// Fetch → verify → accept → update cache. On any failure, verify and use the cached package.
    pub async fn load(
        &self,
        source: &dyn PackageSource,
        verifier: &(dyn TrustVerifier + Sync),
        instancer_id: &str,
        opts: &VerifyOptions,
    ) -> Result<LoadedPackage, LoadError> {
        let mut store = self.sequence_store();
        let fresh = match source.fetch(instancer_id).await {
            Ok(raw) => match verify(&raw.bytes, verifier, &store, opts) {
                Ok(pkg) => Ok((pkg, raw)),
                Err(e) => Err(format!("{} rejected: {e}", raw.origin)),
            },
            Err(e) => Err(e.to_string()),
        };
        let reason = match fresh {
            Ok((pkg, raw)) => {
                accept(&mut store, &pkg).map_err(|e| LoadError {
                    source: e.to_string(),
                    cache: "not tried".into(),
                })?;
                if let Err(e) = self.write(&raw.bytes) {
                    // The package is valid; a cache write failure only loses offline boot.
                    return Ok(LoadedPackage {
                        package: pkg,
                        origin: LoadOrigin::Source(format!(
                            "{} (cache not updated: {e})",
                            raw.origin
                        )),
                    });
                }
                return Ok(LoadedPackage {
                    package: pkg,
                    origin: LoadOrigin::Source(raw.origin),
                });
            }
            Err(reason) => reason,
        };
        let cached = std::fs::read(self.package_path()).map_err(|e| LoadError {
            source: reason.clone(),
            cache: format!("{}: {e}", self.package_path().display()),
        })?;
        let pkg = verify(&cached, verifier, &store, opts).map_err(|e: VerifyError| LoadError {
            source: reason.clone(),
            cache: e.to_string(),
        })?;
        Ok(LoadedPackage {
            package: pkg,
            origin: LoadOrigin::Cache { reason },
        })
    }
}
