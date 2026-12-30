//! Instancer boot and the per-package service bundle (RFC-001 §10.2, §10.3, §10.5, §9.9).
//!
//! `apps/instancer-tauri` is a thin Tauri adapter over [`InstancerHost`]: each `plugin:gembarq-host|…`
//! command forwards its wire arguments here. Everything Tauri-specific (windows, native dialogs,
//! `Channel`s, the asset URI scheme) stays in the adapter; everything else is tested here with
//! plain `cargo test`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use futures_util::StreamExt;
use gembarq_pkg::verify::{TrustLevel, VerifyOptions, verify};
use serde::Serialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::audio::{AudioService, AudioSink};
use crate::config::InstancerConfig;
use crate::folders::FolderService;
use crate::http::{HttpEngine, HttpLimits};
use crate::logging::LogPlace;
use crate::net::NetworkPolicy;
use crate::outbox::{Outbox, OutboxOptions};
use crate::package::{
    LoadOrigin, PackageCache, PackageSource, SharedVerifier, source_from_config,
    verifier_from_config,
};
use crate::records::RecordFiles;
use crate::scope::{FileHandle, ScopeError, ScopeRegistry};
use crate::transport::{DirectHttp, SharedTransport};
use crate::watch::WatchService;

/// IR format this Instancer runs (must match `gembarq-ir`'s `IR_VERSION`).
pub const SUPPORTED_IR_VERSION: u32 = 1;

/// Behavior contracts compiled into this Instancer (§10.9: static linking only).
pub const SUPPORTED_BEHAVIORS: [&str; 14] = [
    "Alert@1",
    "AudioCue@1",
    "CsvReader@1",
    "FilePicker@1",
    "FileWatcher@1",
    "Folder@1",
    "HttpClient@1",
    "HttpStream@1",
    "InputFlow@1",
    "KeyInput@1",
    "Log@1",
    "RecordStore@1",
    "Timer@1",
    "Toast@1",
];

/// Host capabilities this Instancer provides.
pub const SUPPORTED_CAPABILITIES: [&str; 14] = [
    "audio",
    "away",
    "blocks",
    "dialog",
    "files",
    "http",
    "languages",
    "pdf",
    "popup",
    "records",
    "rest",
    "text",
    "visibility",
    "watch",
];

/// Start of a [`DocumentInfo::id`] that names a package asset.
const ASSET_ID: &str = "asset:";

/// What to open for reading in pieces (A-56).
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum DocumentSource {
    /// A file packed with the app, by its path under `assets/`.
    Asset {
        /// Such as `wi/a100.pdf`.
        path: String,
    },
    /// A file handle of an open scope.
    File {
        /// Handle id.
        file_id: String,
    },
}

/// An opened document: pass `id` to `document_read`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    /// Id for reads.
    pub id: String,
    /// File name without folders.
    pub name: String,
    /// Size in bytes.
    pub size: u64,
}

/// Runtime version checked against the manifest's `requires.runtime` range.
pub const RUNTIME_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Older versions whose packages run here unchanged. 1.0 is what 0.1 became (A-77), so packages
/// from the previews (`>=0.1.0, <0.2.0`) need no new build.
const ALSO_RUNS: [&str; 1] = ["0.1.0"];

/// Whether this Instancer runs packages for `range`.
fn runs(range: &str) -> Result<bool, String> {
    for version in std::iter::once(RUNTIME_VERSION).chain(ALSO_RUNS) {
        if version_in_range(version, range)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Boot stage that failed, shown on the Instancer error screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BootStage {
    /// `instancer.toml` missing or invalid.
    Config,
    /// Trust policy or transport could not be built from `instancer.toml`.
    Setup,
    /// Neither the source nor the last-known-good cache gave a verified package.
    Package,
    /// The package needs a runtime, behavior, capability, profile or config key this Instancer
    /// does not have.
    Requirements,
}

/// Boot failure: the Instancer shows an error screen instead of crashing (§10.2 step 3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootError {
    /// Failed stage.
    pub stage: BootStage,
    /// Human-readable reason.
    pub message: String,
    /// Instancer id, when `instancer.toml` was readable.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instancer_id: Option<String>,
    /// Path of the `instancer.toml` that was used.
    pub config_path: String,
    /// Folder with the log files, filled in by the shell (A-75).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log_folder: Option<String>,
    /// Why the log is not in the folder that `instancer.toml` names.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log_problem: Option<String>,
}

impl std::fmt::Display for BootError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "boot failed ({:?}): {}", self.stage, self.message)
    }
}

impl std::error::Error for BootError {}

/// Trust summary for the chrome (the `DevUnsigned` pill cannot be hidden by the app).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustInfo {
    /// `dev_unsigned` or `dev_signed`.
    pub level: &'static str,
    /// Key ids of the signatures that verified.
    pub key_ids: Vec<String>,
}

/// Package summary (Instancer "About" and logs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageInfo {
    /// Package name.
    pub name: String,
    /// App version.
    pub version: String,
    /// Anti-rollback sequence.
    pub sequence: u64,
    /// Payload digest (`blake3:<hex>`).
    pub digest: String,
    /// Source kind (`local_file`, `lan_folder`, `static_http`).
    pub source_kind: &'static str,
    /// Where the package was read from.
    pub origin: String,
    /// `Some(reason)` when the source failed and the last-known-good cache was used.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_reason: Option<String>,
}

/// `boot` result (§10.2 step 5).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootInfo {
    /// The app IR (`ir.json` from the payload).
    pub ir: Value,
    /// Trust level and key ids.
    pub trust: TrustInfo,
    /// Read-only `[config]` values for the app's `config { }` block.
    pub config_view: Value,
    /// Base URL for package assets; filled in by the adapter (it depends on the platform).
    pub assets_base: String,
    /// Package summary.
    pub package: PackageInfo,
    /// Instancer id from `instancer.toml`.
    pub instancer_id: String,
    /// Kiosk mode.
    pub kiosk: bool,
    /// How large the app is drawn on this PC, in percent (`[window] zoom`).
    pub zoom: u32,
    /// Language of the operators on this PC (`language`, A-68).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// `ApiTransport` description.
    pub transport: String,
    /// Log level per category the app writes (`app`, `screen`, `event`, `api`; A-38), so the
    /// webview drops entries the files would not keep.
    pub log_levels: std::collections::BTreeMap<String, String>,
    /// Folder with the log files, filled in by the shell (A-75).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log_folder: Option<String>,
}

/// `pkg_status` events (§9.9, D-21).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PkgUpdate {
    /// A newer verified package is available; the webview applies it at the next safe point.
    UpdateAvailable {
        /// New app version.
        version: String,
        /// New sequence.
        sequence: u64,
    },
    /// A newer package was seen but failed verification; the current one keeps running.
    Rejected {
        /// Why.
        message: String,
    },
}

/// Receives package update events (a Tauri `Channel` in Instancer).
pub type PkgSink = Arc<dyn Fn(PkgUpdate) + Send + Sync>;

/// `dialog_save_as` result (`SaveOutcome` in `@gembarq/host-bridge`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "tag")]
pub enum SaveOutcome {
    /// Copied to the chosen file; `name` is its file name (never the full path).
    Saved {
        /// File name.
        name: String,
    },
    /// The user cancelled the dialog.
    Cancelled,
}

/// An OS file drop delivered to the webview (§10.5). Coordinates are physical pixels relative
/// to the window's client area; `runtime-svelte` hit-tests them against `FileDropZone` bounds.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DropEvent {
    /// X in physical pixels.
    pub x: f64,
    /// Y in physical pixels.
    pub y: f64,
    /// Handles registered under the current station scope.
    pub files: Vec<FileHandle>,
}

/// Options that do not come from `instancer.toml`.
#[derive(Clone)]
pub struct BootOptions {
    /// Path of `instancer.toml`.
    pub config_path: PathBuf,
    /// `GEMBARQ_ENV` (D-27).
    pub gembarq_env: Option<String>,
    /// Root for per-scope temp directories.
    pub temp_root: PathBuf,
    /// Audio output (a `RodioSink` in release builds, `NullSink` in tests).
    pub audio: Arc<dyn AudioSink>,
    /// HTTP limits.
    pub limits: HttpLimits,
    /// `FileWatcher` poll interval.
    pub watch_poll: Duration,
}

impl std::fmt::Debug for BootOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BootOptions")
            .field("config_path", &self.config_path)
            .field("gembarq_env", &self.gembarq_env)
            .field("temp_root", &self.temp_root)
            .finish_non_exhaustive()
    }
}

impl BootOptions {
    /// Defaults: `instancer.toml` from [`InstancerConfig::default_path`], `GEMBARQ_ENV` from the
    /// environment, temp files under the OS temp dir.
    #[must_use]
    pub fn from_env(audio: Arc<dyn AudioSink>) -> Self {
        Self {
            config_path: InstancerConfig::default_path(),
            gembarq_env: std::env::var("GEMBARQ_ENV").ok(),
            temp_root: std::env::temp_dir().join("gembarq-instancer"),
            audio,
            limits: HttpLimits::default(),
            watch_poll: Duration::from_secs(1),
        }
    }
}

/// Services for one loaded package. Replaced as a whole on package reload.
pub struct Instancer {
    /// Parsed `instancer.toml`.
    pub config: InstancerConfig,
    /// Scope registry.
    pub scopes: Arc<ScopeRegistry>,
    /// HTTP + SSE engine.
    pub http: Arc<HttpEngine>,
    /// Folder watchers.
    pub watch: WatchService,
    /// Audio cues.
    pub audio: AudioService,
    /// `RecordStore` files of the running app (A-44).
    pub records: RecordFiles,
    /// `Folder` listings and saving (A-60).
    pub folders: FolderService,
    info: BootInfo,
    payload: BTreeMap<String, Vec<u8>>,
    source: Box<dyn PackageSource>,
    verifier: SharedVerifier,
    cache: PackageCache,
    /// Open scopes in opening order; OS drops go to the newest one (the current station).
    scope_stack: Mutex<Vec<String>>,
    /// Cancels the update watcher.
    shutdown: CancellationToken,
}

impl std::fmt::Debug for Instancer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Instancer")
            .field("instancer_id", &self.config.instancer_id)
            .field("package", &self.info.package)
            .finish_non_exhaustive()
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Instancer {
    /// Runs the boot sequence (§10.2 steps 1–4).
    pub async fn boot(opts: &BootOptions) -> Result<Self, BootError> {
        let config_path = opts.config_path.display().to_string();
        let fail = |stage, message: String, instancer_id: Option<&str>| BootError {
            stage,
            message,
            instancer_id: instancer_id.map(str::to_string),
            config_path: config_path.clone(),
            log_folder: None,
            log_problem: None,
        };
        let config = InstancerConfig::load(&opts.config_path)
            .map_err(|e| fail(BootStage::Config, e.to_string(), None))?;
        let sid = Some(config.instancer_id.as_str());
        let transport: SharedTransport = Arc::new(
            DirectHttp::new(&config.profiles)
                .map_err(|e| fail(BootStage::Setup, e.to_string(), sid))?,
        );
        let source = source_from_config(&config.package, Arc::clone(&transport))
            .map_err(|e| fail(BootStage::Setup, e.to_string(), sid))?;
        let verifier = verifier_from_config(&config.trust, opts.gembarq_env.as_deref())
            .map_err(|e| fail(BootStage::Setup, e.to_string(), sid))?;
        let cache = PackageCache::new(&config.package.cache_dir);
        let loaded = cache
            .load(
                source.as_ref(),
                verifier.as_ref(),
                &config.instancer_id,
                &VerifyOptions::default(),
            )
            .await
            .map_err(|e| fail(BootStage::Package, e.to_string(), sid))?;
        let pkg = loaded.package;
        let payload = gembarq_pkg::tar::read(&pkg.payload)
            .map_err(|e| fail(BootStage::Package, format!("payload: {e}"), sid))?;
        let ir: Value = payload
            .get("ir.json")
            .ok_or_else(|| "payload has no ir.json".to_string())
            .and_then(|b| serde_json::from_slice(b).map_err(|e| format!("ir.json: {e}")))
            .map_err(|m| fail(BootStage::Package, m, sid))?;
        check_requires(&pkg.manifest, &ir, &config)
            .map_err(|m| fail(BootStage::Requirements, m, sid))?;
        let policy = NetworkPolicy::from_manifest(&pkg.manifest, &config)
            .map_err(|m| fail(BootStage::Requirements, m, sid))?;

        let temp_root = opts.temp_root.join(sanitize_id(&config.instancer_id));
        let _ = std::fs::remove_dir_all(&temp_root);
        let scopes = Arc::new(ScopeRegistry::new(temp_root));
        let profiles: BTreeSet<String> = config.profiles.keys().cloned().collect();
        let http = Arc::new(HttpEngine::new(
            policy,
            Arc::clone(&transport),
            Arc::clone(&scopes),
            profiles,
            opts.limits,
        ));
        let watch = WatchService::new(Arc::clone(&scopes), watched_dirs(&config), opts.watch_poll);
        let audio = AudioService::new(Arc::clone(&opts.audio)).with_package_assets(&payload);
        let app_name = ir
            .pointer("/app/name")
            .and_then(Value::as_str)
            .unwrap_or(&pkg.manifest.name)
            .to_string();
        let folders = FolderService::new(
            Arc::clone(&scopes),
            config.folders.clone(),
            Outbox::shared(OutboxOptions::new(
                config.outbox_dir.clone(),
                config.outbox_max_mb * 1024 * 1024,
            )),
        );
        let records = RecordFiles::new(&config.records_dir, &app_name);
        let (origin, cache_reason) = match loaded.origin {
            LoadOrigin::Source(o) => (o, None),
            LoadOrigin::Cache { reason } => {
                (cache.package_path().display().to_string(), Some(reason))
            }
        };
        let info = BootInfo {
            ir,
            trust: TrustInfo {
                level: match pkg.trust_level {
                    TrustLevel::DevUnsigned => "dev_unsigned",
                    TrustLevel::DevSigned => "dev_signed",
                },
                key_ids: pkg
                    .valid_signatures
                    .iter()
                    .map(|s| s.key_id.clone())
                    .collect(),
            },
            config_view: config.config_json(),
            assets_base: String::new(),
            package: PackageInfo {
                name: pkg.manifest.name.clone(),
                version: pkg.manifest.version.clone(),
                sequence: pkg.manifest.sequence,
                digest: pkg.manifest.payload.digest.clone(),
                source_kind: source.describe().kind,
                origin,
                cache_reason,
            },
            instancer_id: config.instancer_id.clone(),
            kiosk: config.kiosk,
            zoom: config.window.zoom,
            language: config.language.clone(),
            transport: transport.describe(),
            log_levels: config.log.webview_levels(),
            log_folder: None,
        };
        Ok(Self {
            config,
            scopes,
            http,
            watch,
            audio,
            records,
            folders,
            info,
            payload,
            source,
            verifier,
            cache,
            scope_stack: Mutex::new(Vec::new()),
            shutdown: CancellationToken::new(),
        })
    }

    /// The `boot` result.
    #[must_use]
    pub fn info(&self) -> &BootInfo {
        &self.info
    }

    /// `scope_open`.
    pub fn scope_open(&self, scope_id: &str, parent: Option<&str>) -> Result<(), ScopeError> {
        self.scopes.open(scope_id, parent)?;
        lock(&self.scope_stack).push(scope_id.to_string());
        Ok(())
    }

    /// `scope_close`: also cancels everything the scope owns (requests, streams, watchers).
    pub fn scope_close(&self, scope_id: &str) {
        self.scopes.close(scope_id);
        let scopes = &self.scopes;
        lock(&self.scope_stack).retain(|s| scopes.is_open(s));
    }

    /// The scope that receives OS drops: the most recently opened scope that is still open.
    #[must_use]
    pub fn drop_scope(&self) -> Option<String> {
        let mut stack = lock(&self.scope_stack);
        stack.retain(|s| self.scopes.is_open(s));
        stack.last().cloned()
    }

    /// Registers picked or dropped files under `scope_id`. Directories and unreadable entries
    /// are skipped.
    pub fn register_paths(
        &self,
        scope_id: &str,
        paths: &[PathBuf],
    ) -> Result<Vec<FileHandle>, ScopeError> {
        if !self.scopes.is_open(scope_id) {
            return Err(ScopeError::UnknownScope(scope_id.to_string()));
        }
        let mut out = Vec::new();
        for p in paths {
            if p.is_file() {
                out.push(self.scopes.register_file(scope_id, p, None)?);
            }
        }
        Ok(out)
    }

    /// An OS drop: registers the files under [`Self::drop_scope`]. `None` when no scope is
    /// open or no dropped entry is a file.
    #[must_use]
    pub fn os_drop(&self, x: f64, y: f64, paths: &[PathBuf]) -> Option<DropEvent> {
        let scope = self.drop_scope()?;
        let files = self.register_paths(&scope, paths).ok()?;
        (!files.is_empty()).then_some(DropEvent { x, y, files })
    }

    /// Checks a `dialog_save_as` request before the dialog opens; returns the handle's name.
    pub fn save_as_source(&self, scope_id: &str, file_id: &str) -> Result<String, ScopeError> {
        if !self.scopes.is_open(scope_id) {
            return Err(ScopeError::UnknownScope(scope_id.to_string()));
        }
        Ok(self.scopes.file_path(file_id)?.1.name)
    }

    /// Writes `text` into the scope's temp folder and registers it as a file handle, so a
    /// `dialog_save_as` can save it (record exports, A-44). Only the file name part of `name` is
    /// used; the file is deleted when the scope closes.
    pub fn create_text_file(
        &self,
        scope_id: &str,
        name: &str,
        text: &str,
    ) -> Result<FileHandle, ScopeError> {
        if !self.scopes.is_open(scope_id) {
            return Err(ScopeError::UnknownScope(scope_id.to_string()));
        }
        let display = Path::new(name)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "export.csv".to_string());
        let dir = self.scopes.temp_dir(scope_id)?;
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = dir.join(format!("export-{n}-{}", sanitize_id(&display)));
        std::fs::write(&path, text.as_bytes())
            .map_err(|e| ScopeError::Io(format!("cannot write `{display}`: {e}")))?;
        self.scopes.register_file(scope_id, &path, Some(&display))
    }

    /// Copies the handle's file to `dest` (chosen in the native Save dialog).
    pub async fn save_copy(&self, file_id: &str, dest: &Path) -> Result<SaveOutcome, ScopeError> {
        let (src, _) = self.scopes.file_path(file_id)?;
        let tmp = dest.with_extension("gembarq-partial");
        tokio::fs::copy(&src, &tmp).await.map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            ScopeError::Io(format!("cannot save file: {e}"))
        })?;
        tokio::fs::rename(&tmp, dest).await.map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            ScopeError::Io(format!("cannot save file: {e}"))
        })?;
        Ok(SaveOutcome::Saved {
            name: dest
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
        })
    }

    /// A package asset for the `gembarq-asset` URI scheme: `<digest hex>/<path under assets/>`.
    /// The digest must be the running package's, so a stale page cannot read a newer package.
    #[must_use]
    pub fn asset(&self, request_path: &str) -> Option<(&[u8], &'static str)> {
        let (digest, path) = request_path.trim_start_matches('/').split_once('/')?;
        let own = self.info.package.digest.strip_prefix("blake3:")?;
        if digest != own {
            return None;
        }
        Some((self.asset_bytes(path)?, asset_mime(path)))
    }

    /// Bytes of a package asset by its path under `assets/`.
    fn asset_bytes(&self, path: &str) -> Option<&[u8]> {
        if path
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == "..")
        {
            return None;
        }
        self.payload
            .get(&format!("assets/{path}"))
            .map(Vec::as_slice)
    }

    /// Opens a package asset or a file handle for reading in pieces (A-56). The id of an asset is
    /// `asset:<path>`, which no file handle can have.
    pub async fn document_open(&self, source: &DocumentSource) -> Result<DocumentInfo, ScopeError> {
        match source {
            DocumentSource::Asset { path } => {
                let bytes = self
                    .asset_bytes(path)
                    .ok_or_else(|| ScopeError::UnknownFile(path.clone()))?;
                Ok(DocumentInfo {
                    id: format!("{ASSET_ID}{path}"),
                    name: path.rsplit('/').next().unwrap_or(path).to_string(),
                    size: bytes.len() as u64,
                })
            }
            DocumentSource::File { file_id } => {
                let size = self.scopes.file_size(file_id).await?;
                let (_, handle) = self.scopes.file_path(file_id)?;
                Ok(DocumentInfo {
                    id: handle.id,
                    name: handle.name,
                    size,
                })
            }
        }
    }

    /// Up to `length` bytes from `offset` of what [`Self::document_open`] opened.
    pub async fn document_read(
        &self,
        id: &str,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>, ScopeError> {
        let Some(path) = id.strip_prefix(ASSET_ID) else {
            return self.scopes.read_range(id, offset, length).await;
        };
        let bytes = self
            .asset_bytes(path)
            .ok_or_else(|| ScopeError::UnknownFile(path.to_string()))?;
        let size = bytes.len() as u64;
        let from = offset.min(size);
        let to = from
            .saturating_add(length.min(crate::scope::MAX_READ_PIECE))
            .min(size);
        // Both are at most the length of a slice in memory.
        Ok(bytes[from as usize..to as usize].to_vec())
    }

    /// `pkg_status` updates: watches the source and reports newer verified packages. Ends on
    /// [`Self::shutdown`].
    pub fn watch_updates(self: &Arc<Self>, sink: PkgSink) {
        let Some(mut updates) = self.source.updates(&self.config.instancer_id) else {
            return;
        };
        let me = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                let notice = tokio::select! {
                    () = me.shutdown.cancelled() => return,
                    n = updates.next() => n,
                };
                if notice.is_none() {
                    return;
                }
                if let Some(ev) = me.check_update().await {
                    sink(ev);
                }
            }
        });
    }

    /// Fetches and verifies the source's package without accepting it.
    async fn check_update(&self) -> Option<PkgUpdate> {
        let raw = self.source.fetch(&self.config.instancer_id).await.ok()?;
        let store = self.cache.sequence_store();
        match verify(
            &raw.bytes,
            self.verifier.as_ref(),
            &store,
            &VerifyOptions::default(),
        ) {
            Ok(p) if p.manifest.sequence > self.info.package.sequence => {
                Some(PkgUpdate::UpdateAvailable {
                    version: p.manifest.version,
                    sequence: p.manifest.sequence,
                })
            }
            Ok(_) => None,
            Err(e) => Some(PkgUpdate::Rejected {
                message: format!("{}: {e}", raw.origin),
            }),
        }
    }

    /// Closes every scope and stops the update watcher (app shutdown or reload).
    pub fn shutdown(&self) {
        self.shutdown.cancel();
        self.scopes.close_all();
        lock(&self.scope_stack).clear();
    }
}

/// Owns the current [`Instancer`] and boots or reboots it.
#[derive(Debug)]
pub struct InstancerHost {
    opts: BootOptions,
    /// Serializes boots; holds the last result.
    boot: tokio::sync::Mutex<Option<Result<Arc<Instancer>, BootError>>>,
    current: RwLock<Option<Arc<Instancer>>>,
    log_place: std::sync::OnceLock<LogPlace>,
}

impl InstancerHost {
    /// Creates the host; nothing is loaded until [`Self::boot`].
    #[must_use]
    pub fn new(opts: BootOptions) -> Self {
        Self {
            opts,
            boot: tokio::sync::Mutex::new(None),
            current: RwLock::new(None),
            log_place: std::sync::OnceLock::new(),
        }
    }

    /// Remembers where the shell writes the log files, to say it in the app's window (A-75).
    pub fn set_log_place(&self, place: LogPlace) {
        let _ = self.log_place.set(place);
    }

    /// Where the log files are, once the shell has said so.
    #[must_use]
    pub fn log_place(&self) -> LogPlace {
        self.log_place.get().cloned().unwrap_or_default()
    }

    /// Boot options.
    #[must_use]
    pub fn options(&self) -> &BootOptions {
        &self.opts
    }

    /// `boot`: boots on the first call (and after [`Self::reload`] or a failed boot), then
    /// returns the cached result.
    pub async fn boot(&self) -> Result<Arc<Instancer>, BootError> {
        let mut slot = self.boot.lock().await;
        if let Some(Ok(st)) = slot.as_ref() {
            return Ok(Arc::clone(st));
        }
        let result = Instancer::boot(&self.opts).await.map(Arc::new);
        *self
            .current
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = result.as_ref().ok().cloned();
        *slot = Some(result.clone());
        result
    }

    /// The booted instance, if any.
    #[must_use]
    pub fn current(&self) -> Option<Arc<Instancer>> {
        self.current
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Shuts the running instance down; the next [`Self::boot`] loads the package again (D-21:
    /// the webview calls this at a safe point, then boots).
    pub async fn reload(&self) {
        let mut slot = self.boot.lock().await;
        if let Some(st) = self
            .current
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            st.shutdown();
        }
        *slot = None;
    }

    /// App exit.
    pub fn shutdown(&self) {
        if let Some(st) = self.current() {
            st.shutdown();
        }
    }
}

/// Folders `FileWatcher` may watch: `[watch] allowed_dirs`, and those of `[folders]`, so a folder
/// the app lists and watches is set up once (A-60).
fn watched_dirs(config: &InstancerConfig) -> std::collections::BTreeMap<String, PathBuf> {
    let mut dirs: std::collections::BTreeMap<_, _> = config
        .folders
        .iter()
        .map(|(k, f)| (k.clone(), f.path.clone()))
        .collect();
    dirs.extend(config.watch.allowed_dirs.clone());
    dirs
}

/// Checks `requires` (runtime range, IR version, behaviors, capabilities, profiles, config keys).
pub fn check_requires(
    manifest: &gembarq_pkg::Manifest,
    ir: &Value,
    config: &InstancerConfig,
) -> Result<(), String> {
    let mut problems = Vec::new();
    if manifest.compiler.ir_version != SUPPORTED_IR_VERSION {
        problems.push(format!(
            "IR version {} is not supported (this Instancer runs IR {SUPPORTED_IR_VERSION})",
            manifest.compiler.ir_version
        ));
    }
    match runs(&manifest.requires.runtime) {
        Ok(true) => {}
        Ok(false) => problems.push(format!(
            "the package needs Gembarq Instancer `{}`, and this one is {RUNTIME_VERSION}: install the Gembarq Instancer that fits, or publish the app again with Studio {RUNTIME_VERSION}",
            manifest.requires.runtime
        )),
        Err(e) => problems.push(format!("requires.runtime: {e}")),
    }
    let missing = |want: &[String], have: &[&str]| -> Vec<String> {
        want.iter()
            .filter(|w| !have.contains(&w.as_str()))
            .cloned()
            .collect()
    };
    let b = missing(&manifest.requires.behaviors, &SUPPORTED_BEHAVIORS);
    if !b.is_empty() {
        problems.push(format!("unsupported behaviors: {}", b.join(", ")));
    }
    let c = missing(
        &manifest.requires.host_capabilities,
        &SUPPORTED_CAPABILITIES,
    );
    if !c.is_empty() {
        problems.push(format!("unsupported host capabilities: {}", c.join(", ")));
    }
    let p: Vec<String> = manifest
        .requires
        .profiles
        .iter()
        .filter(|p| !config.profiles.contains_key(*p))
        .cloned()
        .collect();
    if !p.is_empty() {
        problems.push(format!(
            "instancer.toml has no [profiles.{}]",
            p.join("], [profiles.")
        ));
    }
    let required_keys: Vec<String> = ir
        .get("config")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|c| c.get("default").is_none_or(Value::is_null))
        .filter_map(|c| c.get("key").and_then(Value::as_str))
        .filter(|k| !config.config.contains_key(*k))
        .map(str::to_string)
        .collect();
    if !required_keys.is_empty() {
        problems.push(format!(
            "instancer.toml [config] is missing {}",
            required_keys.join(", ")
        ));
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("; "))
    }
}

fn parse_version(s: &str) -> Result<(u64, u64, u64), String> {
    let core = s.split(['-', '+']).next().unwrap_or(s);
    let mut it = core.split('.').map(|p| {
        p.trim()
            .parse::<u64>()
            .map_err(|_| format!("bad version `{s}`"))
    });
    let mut next = || it.next().unwrap_or(Ok(0));
    Ok((next()?, next()?, next()?))
}

/// `version` satisfies every comma-separated comparator (`>=`, `>`, `<=`, `<`, `=`) in `range`.
pub fn version_in_range(version: &str, range: &str) -> Result<bool, String> {
    let v = parse_version(version)?;
    for part in range.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let (op, rest) = ["<=", ">=", "<", ">", "="]
            .iter()
            .find_map(|op| part.strip_prefix(op).map(|r| (*op, r)))
            .unwrap_or(("=", part));
        let r = parse_version(rest.trim())?;
        let ok = match op {
            ">=" => v >= r,
            ">" => v > r,
            "<=" => v <= r,
            "<" => v < r,
            _ => v == r,
        };
        if !ok {
            return Ok(false);
        }
    }
    Ok(true)
}

fn sanitize_id(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn asset_mime(path: &str) -> &'static str {
    let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    match ext.as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("svg") => "image/svg+xml",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("pdf") => "application/pdf",
        Some("wav") => "audio/wav",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("css") => "text/css",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_ranges() {
        assert_eq!(version_in_range("0.1.0", ">=0.1.0, <0.2.0"), Ok(true));
        assert_eq!(version_in_range("0.2.0", ">=0.1.0, <0.2.0"), Ok(false));
        assert_eq!(version_in_range("0.1.5", ">0.1.0"), Ok(true));
        assert_eq!(version_in_range("1.0.0", "=1.0"), Ok(true));
        assert!(version_in_range("0.1.0", ">=x").is_err());
    }

    #[test]
    fn runs_packages_from_the_previews() {
        assert_eq!(runs(">=0.1.0, <0.2.0"), Ok(true));
        assert_eq!(runs(&format!(">={RUNTIME_VERSION}")), Ok(true));
        assert_eq!(runs(">=0.2.0, <0.3.0"), Ok(false));
        assert_eq!(runs(">=99.0.0"), Ok(false));
        assert!(runs(">=x").is_err());
    }

    #[test]
    fn asset_paths_need_the_digest() {
        assert_eq!(asset_mime("img/logo.PNG"), "image/png");
        assert_eq!(sanitize_id("LINE01/ST 07"), "LINE01_ST_07");
    }
}
