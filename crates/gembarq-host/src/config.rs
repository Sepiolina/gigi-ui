//! `station.toml`: machine configuration owned by the station admin (RFC-001 §10.11).
//!
//! The file is the only place where URLs, credentials, watch folders and the package source
//! are configured. Nothing here comes from the webview or from the package.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

use crate::duration::parse_duration;
use crate::logging::{LogConfig, RawLog};

/// Configuration error with a message suitable for the Station boot error screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError(pub String);

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "station.toml: {}", self.0)
    }
}

impl std::error::Error for ConfigError {}

/// Parsed and validated `station.toml`.
#[derive(Debug, Clone, PartialEq)]
pub struct StationConfig {
    /// Station identifier, e.g. `LINE01-ST07`.
    pub station_id: String,
    /// Fullscreen kiosk mode (used by the Tauri shell).
    pub kiosk: bool,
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
    /// Logging (`[log]`, A-38).
    pub log: LogConfig,
    /// Where `RecordStore` keeps its files (`[records] dir`, A-44).
    pub records_dir: PathBuf,
    /// Directory that relative paths in this file are resolved against.
    pub base_dir: PathBuf,
}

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
    /// Extra PEM CA bundle trusted in addition to the OS store (D-14).
    pub ca_file: Option<PathBuf>,
    /// Explicit proxy URL. Without it connections are direct (D-15).
    pub proxy: Option<String>,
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
    station_id: String,
    #[serde(default)]
    kiosk: bool,
    package: RawPackage,
    trust: RawTrust,
    #[serde(default)]
    config: BTreeMap<String, toml::Value>,
    #[serde(default)]
    profiles: BTreeMap<String, RawProfile>,
    #[serde(default)]
    watch: RawWatch,
    #[serde(default)]
    log: RawLog,
    #[serde(default)]
    records: RawRecords,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawRecords {
    dir: Option<String>,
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
    ca_file: Option<String>,
    proxy: Option<String>,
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

impl StationConfig {
    /// Default location: `%ProgramData%\Gembarq\station.toml` on Windows, `/etc/gembarq/station.toml`
    /// elsewhere. `GEMBARQ_STATION_TOML` overrides it.
    #[must_use]
    pub fn default_path() -> PathBuf {
        if let Some(p) = std::env::var_os("GEMBARQ_STATION_TOML").filter(|p| !p.is_empty()) {
            return PathBuf::from(p);
        }
        if cfg!(windows) {
            let base = std::env::var_os("ProgramData").unwrap_or_else(|| "C:\\ProgramData".into());
            Path::new(&base).join("Gembarq").join("station.toml")
        } else {
            PathBuf::from("/etc/gembarq/station.toml")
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

        if raw.station_id.trim().is_empty() {
            return Err(ConfigError("`station_id` must not be empty".into()));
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
            profiles.insert(
                name,
                ProfileConfig {
                    transport: p.transport,
                    headers: p.headers,
                    bearer: non_empty(p.bearer),
                    ca_file: non_empty(p.ca_file).map(|p| resolve(&p)),
                    proxy: non_empty(p.proxy),
                },
            );
        }

        let log = LogConfig::from_raw(raw.log, |p| resolve(p))?;
        let watch = WatchConfig {
            allowed_dirs: raw
                .watch
                .allowed_dirs
                .into_iter()
                .map(|(k, v)| (k, resolve(&v)))
                .collect(),
        };

        Ok(Self {
            station_id: raw.station_id,
            kiosk: raw.kiosk,
            package,
            trust,
            config: raw.config,
            profiles,
            watch,
            log,
            records_dir: non_empty(raw.records.dir)
                .map(|p| resolve(&p))
                .unwrap_or_else(Self::default_records_dir),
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
station_id = "LINE01-ST07"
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
        let c = StationConfig::parse(RFC_EXAMPLE, base).unwrap();
        assert_eq!(c.station_id, "LINE01-ST07");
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
    fn rejects_invalid_files() {
        let base = Path::new(".");
        let cases = [
            (
                "station_id = \"\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_unsigned\"",
                "station_id",
            ),
            (
                "station_id = \"a\"\n[package]\nsource=\"local_file\"\n[trust]\nmode=\"dev_unsigned\"",
                "path",
            ),
            (
                "station_id = \"a\"\n[package]\nsource=\"static_http\"\nurl=\"ftp://x\"\n[trust]\nmode=\"dev_unsigned\"",
                "http",
            ),
            (
                "station_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_key\"",
                "keystore",
            ),
            (
                "station_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\npoll=\"often\"\n[trust]\nmode=\"dev_unsigned\"",
                "poll",
            ),
            (
                "station_id = \"a\"\nbogus = 1\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"dev_unsigned\"",
                "unknown field",
            ),
            (
                "station_id = \"a\"\n[package]\nsource=\"local_file\"\npath=\"a\"\n[trust]\nmode=\"insecure\"",
                "unknown variant",
            ),
        ];
        for (text, needle) in cases {
            let err = StationConfig::parse(text, base).unwrap_err();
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
