//! `instancer.toml`: machine configuration owned by the PC's administrator (RFC-001 §10.11).
//!
//! The file is the only place where URLs, credentials, watch folders and the package source
//! are configured. Nothing here comes from the webview or from the package.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

use crate::duration::parse_duration;
use crate::folders::FolderConfig;
use crate::logging::{LogConfig, RawLog};

/// Configuration error with a message suitable for the Instancer boot error screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError(pub String);

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "instancer.toml: {}", self.0)
    }
}

impl std::error::Error for ConfigError {}

/// Parsed and validated `instancer.toml`.
#[derive(Debug, Clone, PartialEq)]
pub struct InstancerConfig {
    /// Instancer identifier, e.g. `LINE01-ST07`.
    pub instancer_id: String,
    /// Fullscreen kiosk mode (used by the Tauri shell).
    pub kiosk: bool,
    /// Language of the operators on this PC, such as `th` (A-68); the app's own when not set.
    pub language: Option<String>,
    /// How large the program's window opens when it is not a kiosk.
    pub window: WindowConfig,
    /// Where the package comes from.
    pub package: PackageConfig,
    /// Trust policy.
    pub trust: TrustConfig,
    /// Values for the app's `config { }` block.
    pub config: BTreeMap<String, toml::Value>,
    /// Credential and transport profiles, referenced by `auth = profile("name")`.
    pub profiles: BTreeMap<String, ProfileConfig>,
    /// Folders that `FileWatcher` may watch, by `config` key.
    pub watch: WatchConfig,
    /// Folders the app may list, by name (`[folders]`, A-60).
    pub folders: BTreeMap<String, FolderConfig>,
    /// Logging (`[log]`, A-38).
    pub log: LogConfig,
    /// Where `RecordStore` keeps its files (`[records] dir`, A-44).
    pub records_dir: PathBuf,
    /// Where files wait until their folder can be reached (`[outbox] dir`, A-76).
    pub outbox_dir: PathBuf,
    /// Most megabytes that wait there (`[outbox] max_mb`).
    pub outbox_max_mb: u64,
    /// Directory that relative paths in this file are resolved against.
    pub base_dir: PathBuf,
}

/// `[outbox] max_mb` when it is not set.
const DEFAULT_OUTBOX_MB: u64 = 1024;

/// Package source kind (§11.6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    /// A single `.gembarq.pkg` file.
    LocalFile,
    /// The newest `*.gembarq.pkg` (by `sequence`) in a folder, often an SMB share.
    LanFolder,
    /// `GET <url>` with `ETag`.
    StaticHttp,
}

/// `[package]` section.
#[derive(Debug, Clone, PartialEq)]
pub struct PackageConfig {
    /// Source kind.
    pub source: SourceKind,
    /// File or folder path (`local_file`, `lan_folder`).
    pub path: Option<PathBuf>,
    /// URL (`static_http`).
    pub url: Option<String>,
    /// Poll interval for updates (`lan_folder`, `static_http`); `None` disables polling.
    pub poll: Option<Duration>,
    /// Last-known-good cache directory.
    pub cache_dir: PathBuf,
    /// Credential profile used for `static_http` (optional).
    pub profile: Option<String>,
}

/// Trust mode (§11.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrustMode {
    /// `DevUnsigned`: accepts unsigned packages, with the persistent pill (D-27).
    DevUnsigned,
    /// `DevKeyEd25519`: at least one valid signature from the keystore.
    DevKey,
}

/// `[trust]` section.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustConfig {
    /// Trust mode.
    pub mode: TrustMode,
    /// If not empty, only these `key_id`s from the keystore are trusted.
    pub keys: Vec<String>,
    /// Path to `trusted_keys.toml` (required for `dev_key`).
    pub keystore: Option<PathBuf>,
}

/// Transport used by a profile (§11.7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransportKind {
    /// `DirectHttp` (reqwest + rustls + platform verifier).
    #[default]
    Direct,
}

/// `[profiles.<name>]`: a credential and transport profile (D-17).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ProfileConfig {
    /// Transport kind.
    pub transport: TransportKind,
    /// Static headers. Values may be secret references (`env:NAME`, `file:PATH`).
    pub headers: BTreeMap<String, String>,
    /// Bearer token (secret reference allowed); sent as `Authorization: Bearer …`.
    pub bearer: Option<String>,
    /// User name and password (secret references allowed); sent as `Authorization: Basic …` (A-64).
    pub basic: Option<BasicAuth>,
    /// Extra PEM CA bundle trusted in addition to the OS store (D-14).
    pub ca_file: Option<PathBuf>,
    /// Explicit proxy URL. Without it connections are direct (D-15).
    pub proxy: Option<String>,
}

/// `basic = { user = "…", password = "env:NAME" }` of a profile: HTTP Basic sign-in (A-64).
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BasicAuth {
    /// User name.
    pub user: String,
    /// Password.
    pub password: String,
}

impl std::fmt::Debug for BasicAuth {
    /// Leaves the password out, so that it never ends up in a log.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BasicAuth")
            .field("user", &self.user)
            .finish_non_exhaustive()
    }
}

/// `[window]` section (A-56): the size the program's window opens with on this PC, and how large the
/// app is drawn in it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct WindowConfig {
    /// Width in pixels, before the system's scaling.
    pub width: u32,
    /// Height in pixels, before the system's scaling.
    pub height: u32,
    /// Opens filling the screen, with the title bar and the taskbar in reach. Without it the app
    /// decides (`window = "…"` in its header, A-80).
    pub maximized: Option<bool>,
    /// Opens on the whole screen, without a title bar or the taskbar. F11 leaves it, unlike `kiosk`.
    /// Without it the app decides.
    pub fullscreen: Option<bool>,
    /// How large the app is drawn, in percent (A-58): 125 for operators who stand further away. It
    /// comes on top of what the app does for the size of the screen itself.
    pub zoom: u32,
}

/// How the window of an app opens (A-80).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowShape {
    /// A window of the size in `[window]`.
    Window,
    /// Fills the screen; the title bar and the taskbar stay.
    Maximized,
    /// The whole screen and nothing else.
    Fullscreen,
}

impl WindowConfig {
    /// How the window opens on this PC for an app that asks for `app` in its header
    /// (`"fullscreen"`, `"maximized"` or `"window"`). What `instancer.toml` says counts more.
    #[must_use]
    pub fn shape(self, app: Option<&str>) -> WindowShape {
        match (self.fullscreen, self.maximized, app) {
            (Some(true), _, _) => WindowShape::Fullscreen,
            (_, Some(true), _) => WindowShape::Maximized,
            (None, None, Some("fullscreen")) => WindowShape::Fullscreen,
            // An app that wants the whole screen gets the most this PC allows.
            (_, None, Some("fullscreen" | "maximized")) => WindowShape::Maximized,
            _ => WindowShape::Window,
        }
    }

    /// Smallest width and height a window can be asked to open with.
    pub const SMALLEST: (u32, u32) = (480, 360);
    /// Smallest and largest `zoom`, in percent.
    pub const ZOOM: (u32, u32) = (50, 300);

    fn check(self) -> Result<Self, ConfigError> {
        let (w, h) = Self::SMALLEST;
        if !(w..=16_384).contains(&self.width) || !(h..=16_384).contains(&self.height) {
            return Err(ConfigError(format!(
                "[window] {} x {} is not a usable size: use at least {w} x {h}",
                self.width, self.height
            )));
        }
        let (least, most) = Self::ZOOM;
        if !(least..=most).contains(&self.zoom) {
            return Err(ConfigError(format!(
                "[window] zoom = {} is not usable: it is a percentage from {least} to {most}",
                self.zoom
            )));
        }
        Ok(self)
    }

    /// The size to open with on a screen that is `screen` large: never larger than the screen.
    #[must_use]
    pub fn fitted(self, screen: Option<(f64, f64)>) -> (f64, f64) {
        let (w, h) = (f64::from(self.width), f64::from(self.height));
        screen.map_or((w, h), |(sw, sh)| (w.min(sw), h.min(sh)))
    }
}

/// Whether `code` looks like `th`, `pt-BR` or `zh_Hant_TW`.
fn is_language(code: &str) -> bool {
    let mut parts = code.split(['-', '_']);
    parts
        .next()
        .is_some_and(|p| (2..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphabetic()))
        && parts.all(|p| (2..=8).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphanumeric()))
}

impl Default for WindowConfig {
    fn default() -> Self {
        Self {
            width: 1280,
            height: 800,
            maximized: None,
            fullscreen: None,
            zoom: 100,
        }
    }
}

/// `[watch]` section.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct WatchConfig {
    /// Allowed folders by `config` key (§10.6).
    pub allowed_dirs: BTreeMap<String, PathBuf>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    /// `station_id` is the name used before A-46; files written for it still load.
    #[serde(alias = "station_id")]
    instancer_id: String,
    #[serde(default)]
    kiosk: bool,
    language: Option<String>,
    #[serde(default)]
    window: WindowConfig,
    package: RawPackage,
    trust: RawTrust,
    #[serde(default)]
    config: BTreeMap<String, toml::Value>,
    #[serde(default)]
    profiles: BTreeMap<String, RawProfile>,
    #[serde(default)]
    watch: RawWatch,
    #[serde(default)]
    folders: BTreeMap<String, RawFolder>,
    #[serde(default)]
    log: RawLog,
    #[serde(default)]
    records: RawRecords,
    #[serde(default)]
    outbox: RawOutbox,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawRecords {
    dir: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawOutbox {
    dir: Option<String>,
    max_mb: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawPackage {
    source: SourceKind,
    path: Option<String>,
    url: Option<String>,
    poll: Option<String>,
    cache_dir: Option<String>,
    profile: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawTrust {
    mode: TrustMode,
    #[serde(default)]
    keys: Vec<String>,
    keystore: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawProfile {
    #[serde(default)]
    transport: TransportKind,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    bearer: Option<String>,
    basic: Option<BasicAuth>,
    ca_file: Option<String>,
    proxy: Option<String>,
}

/// `name = 'D:\Logs'`, or a table to also set what is allowed there.
#[derive(Deserialize)]
#[serde(
    untagged,
    expecting = "a folder in quotes, or { path = '…', write = true, choose = false }"
)]
enum RawFolder {
    Path(String),
    Full(RawFolderTable),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawFolderTable {
    path: String,
    #[serde(default)]
    write: bool,
    #[serde(default = "yes")]
    choose: bool,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawWatch {
    #[serde(default)]
    allowed_dirs: BTreeMap<String, String>,
}

fn non_empty(v: Option<String>) -> Option<String> {
    v.filter(|s| !s.trim().is_empty())
}

impl InstancerConfig {
    /// Default location: `%ProgramData%\Gembarq\instancer.toml` on Windows,
    /// `/etc/gembarq/instancer.toml` elsewhere. `GEMBARQ_INSTANCER_TOML` overrides it. PCs set up
    /// before A-46 keep working: the old `GEMBARQ_STATION_TOML` is still read, and so is a
    /// `station.toml` next to where `instancer.toml` would be, when there is no `instancer.toml`.
    #[must_use]
    pub fn default_path() -> PathBuf {
        for var in ["GEMBARQ_INSTANCER_TOML", "GEMBARQ_STATION_TOML"] {
            if let Some(p) = std::env::var_os(var).filter(|p| !p.is_empty()) {
                return PathBuf::from(p);
            }
        }
        let dir = if cfg!(windows) {
            let base = std::env::var_os("ProgramData").unwrap_or_else(|| "C:\\ProgramData".into());
            Path::new(&base).join("Gembarq")
        } else {
            PathBuf::from("/etc/gembarq")
        };
        Self::path_in(&dir)
    }

    /// `instancer.toml` in `dir`, or the older `station.toml` there if only that one exists.
    #[must_use]
    pub fn path_in(dir: &Path) -> PathBuf {
        let new = dir.join("instancer.toml");
        let old = dir.join("station.toml");
        if !new.exists() && old.exists() {
            old
        } else {
            new
        }
    }

    /// Default last-known-good cache directory, used when `[package] cache_dir` is not set.
    #[must_use]
    pub fn default_cache_dir() -> PathBuf {
        if cfg!(windows) {
            let base = std::env::var_os("ProgramData").unwrap_or_else(|| "C:\\ProgramData".into());
            Path::new(&base).join("Gembarq").join("cache")
        } else {
            PathBuf::from("/var/lib/gembarq/cache")
        }
    }

    /// Default folder for `RecordStore` files (A-44), used when `[records] dir` is not set:
    /// `%ProgramData%\Gembarq\records` on Windows, `/var/lib/gembarq/records` elsewhere.
    #[must_use]
    pub fn default_records_dir() -> PathBuf {
        if cfg!(windows) {
            let base = std::env::var_os("ProgramData").unwrap_or_else(|| "C:\\ProgramData".into());
            Path::new(&base).join("Gembarq").join("records")
        } else {
            PathBuf::from("/var/lib/gembarq/records")
        }
    }

    /// Default folder for files that wait to be sent (A-76), used when `[outbox] dir` is not set:
    /// `%ProgramData%\Gembarq\outbox` on Windows, `/var/lib/gembarq/outbox` elsewhere.
    #[must_use]
    pub fn default_outbox_dir() -> PathBuf {
        Self::default_records_dir().with_file_name("outbox")
    }

    /// Reads and validates the file at `path`.
    pub fn load(path: &Path) -> Result<Self, ConfigError> {
        let text = std::fs::read_to_string(path)
            .map_err(|e| ConfigError(format!("cannot read `{}`: {e}", path.display())))?;
        let base = path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        Self::parse(&text, &base)
    }

    /// Parses TOML text; relative paths resolve against `base_dir`.
    pub fn parse(text: &str, base_dir: &Path) -> Result<Self, ConfigError> {
        let raw: RawConfig = toml::from_str(text).map_err(|e| ConfigError(e.to_string()))?;
        let resolve = |p: &str| -> PathBuf {
            let p = PathBuf::from(p);
            if p.is_absolute() || is_unc(&p) {
                p
            } else {
                base_dir.join(p)
            }
        };

        if raw.instancer_id.trim().is_empty() {
            return Err(ConfigError("`instancer_id` must not be empty".into()));
        }
        if let Some(l) = raw.language.as_deref().filter(|l| !is_language(l)) {
            return Err(ConfigError(format!(
                "language = \"{l}\" is not the code of a language: use one such as \"th\", \"en\" or \"pt-BR\""
            )));
        }

        let pkg = raw.package;
        let poll = non_empty(pkg.poll)
            .map(|p| parse_duration(&p).map_err(|e| ConfigError(format!("[package] poll: {e}"))))
            .transpose()?;
        let path = non_empty(pkg.path).map(|p| resolve(&p));
        let url = non_empty(pkg.url);
        match pkg.source {
            SourceKind::LocalFile | SourceKind::LanFolder if path.is_none() => {
                return Err(ConfigError(
                    "[package] `path` is required for this source".into(),
                ));
            }
            SourceKind::StaticHttp => {
                let u = url.as_deref().ok_or_else(|| {
                    ConfigError("[package] `url` is required for `static_http`".into())
                })?;
                let parsed = url::Url::parse(u)
                    .map_err(|e| ConfigError(format!("[package] url `{u}`: {e}")))?;
                if !matches!(parsed.scheme(), "http" | "https") {
                    return Err(ConfigError(format!(
                        "[package] url `{u}` must be http or https"
                    )));
                }
            }
            _ => {}
        }
        let profile = non_empty(pkg.profile);
        if let Some(p) = &profile
            && !raw.profiles.contains_key(p)
        {
            return Err(ConfigError(format!(
                "[package] profile `{p}` is not defined"
            )));
        }
        let package = PackageConfig {
            source: pkg.source,
            path,
            url,
            poll,
            cache_dir: non_empty(pkg.cache_dir)
                .map(|p| resolve(&p))
                .unwrap_or_else(Self::default_cache_dir),
            profile,
        };

        let keystore = non_empty(raw.trust.keystore).map(|p| resolve(&p));
        if raw.trust.mode == TrustMode::DevKey && keystore.is_none() {
            return Err(ConfigError(
                "[trust] `keystore` is required for `dev_key`".into(),
            ));
        }
        let trust = TrustConfig {
            mode: raw.trust.mode,
            keys: raw.trust.keys,
            keystore,
        };

        let mut profiles = BTreeMap::new();
        for (name, p) in raw.profiles {
            if let Some(proxy) = non_empty(p.proxy.clone()) {
                url::Url::parse(&proxy)
                    .map_err(|e| ConfigError(format!("[profiles.{name}] proxy `{proxy}`: {e}")))?;
            }
            for h in p.headers.keys() {
                if h.is_empty() || !h.bytes().all(|b| b.is_ascii_graphic() && b != b':') {
                    return Err(ConfigError(format!(
                        "[profiles.{name}] invalid header name `{h}`"
                    )));
                }
            }
            let bearer = non_empty(p.bearer);
            if bearer.is_some() && p.basic.is_some() {
                return Err(ConfigError(format!(
                    "[profiles.{name}] has both `bearer` and `basic`: a server takes one of them"
                )));
            }
            if p.basic.as_ref().is_some_and(|b| b.user.contains(':')) {
                return Err(ConfigError(format!(
                    "[profiles.{name}] basic: a user name cannot contain `:`"
                )));
            }
            profiles.insert(
                name,
                ProfileConfig {
                    transport: p.transport,
                    headers: p.headers,
                    bearer,
                    basic: p.basic,
                    ca_file: non_empty(p.ca_file).map(|p| resolve(&p)),
                    proxy: non_empty(p.proxy),
                },
            );
        }

        let log = LogConfig::from_raw(raw.log, &raw.instancer_id, |p| resolve(p))?;
        let watch = WatchConfig {
            allowed_dirs: raw
                .watch
                .allowed_dirs
                .into_iter()
                .map(|(k, v)| (k, resolve(&v)))
                .collect(),
        };

        let mut folders = BTreeMap::new();
        for (name, f) in raw.folders {
            let (path, write, choose) = match f {
                RawFolder::Path(p) => (p, false, true),
                RawFolder::Full(t) => (t.path, t.write, t.choose),
            };
            if path.trim().is_empty() {
                return Err(ConfigError(format!("[folders] {name}: the path is empty")));
            }
            let path = resolve(&path);
            folders.insert(
                name,
                FolderConfig {
                    path,
                    write,
                    choose,
                },
            );
        }

        let outbox_max_mb = raw.outbox.max_mb.unwrap_or(DEFAULT_OUTBOX_MB);
        if !(1..=1_000_000).contains(&outbox_max_mb) {
            return Err(ConfigError(format!(
                "[outbox] max_mb must be between 1 and 1000000, not {outbox_max_mb}"
            )));
        }

        Ok(Self {
            instancer_id: raw.instancer_id,
            kiosk: raw.kiosk,
            language: raw.language,
            window: raw.window.check()?,
            package,
            trust,
            config: raw.config,
            profiles,
            watch,
            folders,
            log,
            records_dir: non_empty(raw.records.dir)
                .map(|p| resolve(&p))
                .unwrap_or_else(Self::default_records_dir),
            outbox_dir: non_empty(raw.outbox.dir)
                .map(|p| resolve(&p))
                .unwrap_or_else(Self::default_outbox_dir),
            outbox_max_mb,
            base_dir: base_dir.to_path_buf(),
        })
    }

    /// A `[config]` value as a string (strings verbatim; numbers and booleans formatted).
    #[must_use]
    pub fn config_string(&self, key: &str) -> Option<String> {
        match self.config.get(key)? {
            toml::Value::String(s) => Some(s.clone()),
            toml::Value::Integer(i) => Some(i.to_string()),
            toml::Value::Boolean(b) => Some(b.to_string()),
            toml::Value::Float(f) => Some(f.to_string()),
            _ => None,
        }
    }

    /// `[config]` as JSON, for the read-only `config_view` handed to the runtime at boot.
    #[must_use]
    pub fn config_json(&self) -> serde_json::Value {
        serde_json::to_value(&self.config).unwrap_or(serde_json::Value::Null)
    }
}

/// `true` for Windows UNC paths (`\\server\share\…` or `//server/share/…`).
#[must_use]
pub fn is_unc(path: &Path) -> bool {
    let s = path.to_string_lossy();
    s.starts_with("\\\\") || s.starts_with("//")
}

/// Resolves a secret reference: `env:NAME` reads an environment variable, `file:PATH` reads a
/// file (trailing newline stripped); anything else is returned as is (D-17).
pub fn resolve_secret(value: &str) -> Result<String, String> {
    if let Some(name) = value.strip_prefix("env:") {
        std::env::var(name).map_err(|_| format!("environment variable `{name}` is not set"))
    } else if let Some(path) = value.strip_prefix("file:") {
        let text = std::fs::read_to_string(path)
            .map_err(|e| format!("cannot read secret file `{path}`: {e}"))?;
        Ok(text.trim_end_matches(['\r', '\n']).to_string())
    } else {
        Ok(value.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RFC_EXAMPLE: &str = r#"
instancer_id = "LINE01-ST07"
kiosk      = false

[package]
source = "lan_folder"
path   = '\\fileserver\gembarq\packages\mes_station_rest'
poll   = "30s"

[trust]
mode     = "dev_key"
keys     = ["dev:3f9a1c0e5b7d2a44"]
keystore = "trusted_keys.toml"

[config]
mes_base_url  = "http://mes.local:8080"
refresh_every = "5s"

[profiles.mes]
transport = "direct"
headers   = { "X-Api-Key" = "env:GEMBARQ_MES_KEY" }
ca_file   = ""

[watch]
allowed_dirs = { drop_dir = 'D:\Gembarq\inbox' }
"#;

    #[test]
    fn parses_rfc_example() {
        let base = Path::new("/etc/gembarq");
        let c = InstancerConfig::parse(RFC_EXAMPLE, base).unwrap();
        assert_eq!(c.instancer_id, "LINE01-ST07");
        assert_eq!(c.package.source, SourceKind::LanFolder);
        assert_eq!(c.package.poll, Some(Duration::from_secs(30)));
        assert!(is_unc(c.package.path.as_deref().unwrap()));
        assert_eq!(c.trust.mode, TrustMode::DevKey);
        assert_eq!(c.trust.keystore, Some(base.join("trusted_keys.toml")));
        assert_eq!(
            c.config_string("mes_base_url").as_deref(),
            Some("http://mes.local:8080")
        );
        let mes = &c.profiles["mes"];
        assert_eq!(mes.ca_file, None, "empty ca_file means none");
        assert_eq!(mes.headers["X-Api-Key"], "env:GEMBARQ_MES_KEY");
        assert!(c.watch.allowed_dirs.contains_key("drop_dir"));
        assert_eq!(c.config_json()["refresh_every"], "5s");
    }

    #[test]
    fn folders_are_a_path_or_a_table() {
        let base = Path::new("/etc/gembarq");
        let with =
            |section: &str| InstancerConfig::parse(&format!("{RFC_EXAMPLE}\n{section}"), base);
        assert!(with("").unwrap().folders.is_empty());
        let c = with(
            "[folders]\nlogs = 'logs'\narchive = { path = '/srv/archive', write = true, choose = false }",
        )
        .unwrap();
        let logs = &c.folders["logs"];
        assert_eq!((logs.write, logs.choose), (false, true));
        assert!(logs.path.starts_with(base), "relative to the config file");
        let archive = &c.folders["archive"];
        assert_eq!((archive.write, archive.choose), (true, false));
        let err = with("[folders]\nlogs = ' '").unwrap_err().to_string();
        assert!(err.contains("[folders] logs: the path is empty"), "{err}");
        assert!(with("[folders]\nlogs = { path = 'x', writes = true }").is_err());
    }

    #[test]
    fn a_profile_signs_in_with_a_user_name_and_password() {
        let with = |section: &str| {
            InstancerConfig::parse(&format!("{RFC_EXAMPLE}\n{section}"), Path::new("/etc"))
        };
        let c = with(
            "[profiles.erp]\nbasic = { user = 'station7', password = 'env:GEMBARQ_ERP_PASSWORD' }",
        )
        .unwrap();
        let basic = c.profiles["erp"].basic.as_ref().unwrap();
        assert_eq!(basic.password, "env:GEMBARQ_ERP_PASSWORD");
        assert!(!format!("{:?}", c.profiles["erp"]).contains("GEMBARQ_ERP_PASSWORD"));
        for (bad, why) in [
            (
                "bearer = 'x'\nbasic = { user = 'a', password = 'b' }",
                "both",
            ),
            ("basic = { user = 'a:b', password = 'c' }", "cannot contain"),
            ("basic = { user = 'a' }", "password"),
        ] {
            let err = with(&format!("[profiles.erp]\n{bad}"))
                .unwrap_err()
                .to_string();
            assert!(err.contains(why), "{err}");
        }
    }

    #[test]
    fn the_pc_counts_more_than_the_app_for_how_the_window_opens() {
        use WindowShape::{Fullscreen, Maximized, Window};
        let of = |section: &str| {
            InstancerConfig::parse(&format!("{RFC_EXAMPLE}\n{section}"), Path::new("/etc"))
                .unwrap()
                .window
        };
        for (toml, app, shape) in [
            ("", None, Window),
            ("", Some("window"), Window),
            ("", Some("maximized"), Maximized),
            ("", Some("fullscreen"), Fullscreen),
            ("[window]\nmaximized = true", Some("fullscreen"), Maximized),
            ("[window]\nmaximized = false", Some("fullscreen"), Window),
            ("[window]\nfullscreen = true", None, Fullscreen),
            (
                "[window]\nfullscreen = false",
                Some("fullscreen"),
                Maximized,
            ),
            ("[window]\nfullscreen = false", Some("maximized"), Maximized),
        ] {
            assert_eq!(of(toml).shape(app), shape, "{toml:?} {app:?}");
        }
    }

    #[test]
    fn window_size_is_optional_checked_and_fits_the_screen() {
        let base = Path::new("/etc/gembarq");
        let with =
            |section: &str| InstancerConfig::parse(&format!("{RFC_EXAMPLE}\n{section}"), base);
        assert_eq!(with("").unwrap().window, WindowConfig::default());

        // What is left out keeps its standard value.
        let c = with("[window]\nwidth = 1920\nmaximized = true")
            .unwrap()
            .window;
        assert_eq!((c.width, c.height, c.maximized), (1920, 800, Some(true)));
        assert_eq!(c.fitted(Some((1024.0, 740.0))), (1024.0, 740.0));
        assert_eq!(c.fitted(Some((2560.0, 1400.0))), (1920.0, 800.0));
        assert_eq!(c.fitted(None), (1920.0, 800.0));

        let err = with("[window]\nheight = 80").unwrap_err().to_string();
        assert!(err.contains("at least 480 x 360"), "{err}");
        assert!(with("[window]\nwide = 900").is_err());

        assert_eq!(with("").unwrap().window.zoom, 100);
        assert_eq!(with("[window]\nzoom = 125").unwrap().window.zoom, 125);
        let err = with("[window]\nzoom = 1").unwrap_err().to_string();
        assert!(err.contains("a percentage from 50 to 300"), "{err}");
    }

    #[test]
    fn outbox_has_a_usual_place_and_size() {
        let base = Path::new("/etc/gembarq");
        let with = |more: &str| InstancerConfig::parse(&format!("{RFC_EXAMPLE}\n{more}"), base);
        let c = with("").unwrap();
        assert_eq!(c.outbox_dir, InstancerConfig::default_outbox_dir());
        assert_eq!(c.outbox_max_mb, DEFAULT_OUTBOX_MB);

        let c = with("[outbox]\ndir = \"waiting\"\nmax_mb = 50").unwrap();
        assert_eq!((c.outbox_dir, c.outbox_max_mb), (base.join("waiting"), 50));
        assert!(with("[outbox]\nmax_mb = 0").is_err());
        assert!(with("[outbox]\nfolder = \"x\"").is_err());
    }

    #[test]
    fn language_is_optional_and_a_code() {
        let base = Path::new("/etc/gembarq");
        let with = |line: &str| InstancerConfig::parse(&format!("{line}\n{RFC_EXAMPLE}"), base);
        assert_eq!(with("").unwrap().language, None);
        for code in ["th", "pt-BR", "zh_Hant_TW"] {
            let c = with(&format!("language = \"{code}\"")).unwrap();
            assert_eq!(c.language.as_deref(), Some(code));
        }
        for bad in ["", "Thai", "t", "th-"] {
            let err = with(&format!("language = \"{bad}\""))
                .unwrap_err()
                .to_string();
            assert!(err.contains("not the code of a language"), "{err}");
        }
    }

    #[test]
    fn reads_files_written_before_the_rename() {
        // A-46: `station_id` and `station.toml` still work on PCs set up for the preview release.
        let c = InstancerConfig::parse(
            "station_id = \"LINE01-ST07\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_unsigned\"",
            Path::new("."),
        )
        .unwrap();
        assert_eq!(c.instancer_id, "LINE01-ST07");

        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            InstancerConfig::path_in(dir.path()),
            dir.path().join("instancer.toml")
        );
        std::fs::write(dir.path().join("station.toml"), "").unwrap();
        assert_eq!(
            InstancerConfig::path_in(dir.path()),
            dir.path().join("station.toml")
        );
        std::fs::write(dir.path().join("instancer.toml"), "").unwrap();
        assert_eq!(
            InstancerConfig::path_in(dir.path()),
            dir.path().join("instancer.toml")
        );
    }

    #[test]
    fn rejects_invalid_files() {
        let base = Path::new(".");
        let cases = [
            (
                "instancer_id = \"\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_unsigned\"",
                "instancer_id",
            ),
            (
                "instancer_id = \"a\"\n[package]\nsource=\"local_file\"\n[trust]\nmode=\"dev_unsigned\"",
                "path",
            ),
            (
                "instancer_id = \"a\"\n[package]\nsource=\"static_http\"\nurl=\"ftp://x\"\n[trust]\nmode=\"dev_unsigned\"",
                "http",
            ),
            (
                "instancer_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_key\"",
                "keystore",
            ),
            (
                "instancer_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\npoll=\"often\"\n[trust]\nmode=\"dev_unsigned\"",
                "poll",
            ),
            (
                "instancer_id = \"a\"\nbogus = 1\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_unsigned\"",
                "unknown field",
            ),
            (
                "instancer_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"insecure\"",
                "unknown variant",
            ),
        ];
        for (text, needle) in cases {
            let err = InstancerConfig::parse(text, base).unwrap_err();
            assert!(err.0.contains(needle), "{needle}: {err}");
        }
    }

    #[test]
    fn resolves_secret_references() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("token");
        std::fs::write(&f, "s3cret\r\n").unwrap();
        assert_eq!(
            resolve_secret(&format!("file:{}", f.display())).unwrap(),
            "s3cret"
        );
        assert_eq!(resolve_secret("plain").unwrap(), "plain");
        assert!(resolve_secret("env:GEMBARQ_TEST_SURELY_UNSET_VAR").is_err());
    }
}
