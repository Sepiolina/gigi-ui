//! Instancer logging (A-38): the `[log]` section of `instancer.toml`, levels per category, secret
//! redaction and the line formats written to the rotating log files.
//!
//! Log entries come from two places: the host itself (package loading, config, audio) and the
//! app running in the webview, which sends `{ level, fields }` through the `log` command. App
//! entries carry a `category`:
//!
//! | Category | What |
//! |---|---|
//! | `app` | the author's own `log.info(…)` lines |
//! | `screen` | app start, screens opened, package updates |
//! | `event` | events that ran, were dropped or failed |
//! | `api` | API calls: endpoint, status and time (never bodies) |
//! | `host` | the Instancer itself |
//!
//! This module has no logging dependency; the Instancer shell maps [`LogLevel`] onto its logger.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Map, Value};

use crate::config::ConfigError;

/// A log level, from quietest to most detailed. `Off` turns a category off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    /// Nothing is written.
    Off,
    /// Failures only.
    Error,
    /// Failures and things that look wrong.
    Warn,
    /// Normal operation (the default).
    Info,
    /// Detail for finding a problem.
    Debug,
    /// Everything.
    Trace,
}

impl LogLevel {
    /// Every level, quietest first.
    pub const ALL: [LogLevel; 6] = [
        LogLevel::Off,
        LogLevel::Error,
        LogLevel::Warn,
        LogLevel::Info,
        LogLevel::Debug,
        LogLevel::Trace,
    ];

    /// The level's name in `instancer.toml` and in the webview.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            LogLevel::Off => "off",
            LogLevel::Error => "error",
            LogLevel::Warn => "warn",
            LogLevel::Info => "info",
            LogLevel::Debug => "debug",
            LogLevel::Trace => "trace",
        }
    }

    /// Parses a level name (`info`, `warn`, …); `warning` is accepted for `warn`.
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "warning" => Some(LogLevel::Warn),
            other => Self::ALL.into_iter().find(|l| l.as_str() == other),
        }
    }
}

/// Line format of the log files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogFormat {
    /// `2026-12-20T14:55:01.123Z INFO  [api] message key=value` (the default).
    #[default]
    Text,
    /// One JSON object per line, for log collectors.
    Json,
}

/// Categories an entry can belong to (see the module docs).
pub const CATEGORIES: [&str; 5] = ["app", "screen", "event", "api", "host"];

/// `[log]` section of `instancer.toml`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogConfig {
    /// Level for every category without its own.
    pub level: LogLevel,
    /// Folder for the log files; `None` uses the Instancer's default log folder.
    pub folder: Option<PathBuf>,
    /// Size at which a file is rotated, in MiB.
    pub max_file_mb: u64,
    /// Rotated files kept besides the current one.
    pub keep_files: usize,
    /// Line format.
    pub format: LogFormat,
    /// Levels per category (`[log.categories]`), overriding `level`.
    pub categories: BTreeMap<String, LogLevel>,
    /// Folder that gets every line as well (`[log.send]`, A-76).
    pub send: Option<LogSend>,
}

/// A folder for each day, month or year.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NewFolder {
    /// No folders by date.
    #[default]
    None,
    /// `2026-12-26`
    Day,
    /// `2026-12`
    Month,
    /// `2026`
    Year,
}

impl NewFolder {
    /// The folder for `day`, such as `2026-12-26`.
    #[must_use]
    pub fn name_for(self, day: &str) -> Option<&str> {
        match self {
            Self::None => None,
            Self::Day => Some(day),
            Self::Month => day.get(..7),
            Self::Year => day.get(..4),
        }
    }
}

/// `[log.send]`: a folder, usually on the network, that gets a copy of the log lines. They wait on
/// this PC while it is away.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogSend {
    /// The part of `to` that must be there already. It is never made: a share that is not connected
    /// must not become a folder of this PC.
    pub root: PathBuf,
    /// Folders inside `root` that are made when they are needed.
    pub into: Vec<String>,
    /// Goes in front of every file name.
    pub prefix: String,
    /// A folder for each day, month or year.
    pub new_folder: NewFolder,
}

/// The raw `[log.send]` table.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawSend {
    to: String,
    #[serde(default)]
    prefix: String,
    #[serde(default)]
    new_folder: NewFolder,
}

impl LogSend {
    fn from_raw(
        raw: &RawSend,
        instancer_id: &str,
        resolve: impl Fn(&str) -> PathBuf,
    ) -> Result<Self, ConfigError> {
        let to = raw.to.trim();
        // What comes before a folder with `{instancer_id}` in it has to be there.
        let split = to.find('{').and_then(|i| to[..i].rfind(['/', '\\']));
        let (root, rest) = split.map_or((to, ""), |i| to.split_at(i + 1));
        if root.is_empty() || root.contains(['{', '}']) {
            return Err(ConfigError(format!(
                "[log.send] to = `{to}`: write the folder on the network, such as `\\\\server\\logs\\{{instancer_id}}`"
            )));
        }
        let rest = fill_in("[log.send] to", rest, instancer_id)?;
        let prefix = fill_in("[log.send] prefix", &raw.prefix, instancer_id)?;
        Ok(Self {
            root: resolve(root),
            into: crate::folders::inside(&rest),
            prefix: if prefix.trim().is_empty() {
                String::new()
            } else {
                crate::folders::safe_part(&prefix)
            },
            new_folder: raw.new_folder,
        })
    }
}

impl Default for LogConfig {
    fn default() -> Self {
        Self {
            level: LogLevel::Info,
            folder: None,
            max_file_mb: 10,
            keep_files: 10,
            format: LogFormat::Text,
            categories: BTreeMap::new(),
            send: None,
        }
    }
}

/// The raw `[log]` table.
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawLog {
    level: Option<String>,
    folder: Option<String>,
    max_file_mb: Option<u64>,
    keep_files: Option<usize>,
    format: Option<LogFormat>,
    #[serde(default)]
    categories: BTreeMap<String, String>,
    send: Option<RawSend>,
}

fn level_of(where_: &str, s: &str) -> Result<LogLevel, ConfigError> {
    LogLevel::parse(s).ok_or_else(|| {
        ConfigError(format!(
            "{where_}: unknown level `{s}`; use one of {}",
            LogLevel::ALL.map(LogLevel::as_str).join(", ")
        ))
    })
}

impl LogConfig {
    /// Validates the raw table; `resolve` turns a relative folder into a path next to the file, and
    /// `instancer_id` stands in for `{instancer_id}` in it (A-75).
    pub(crate) fn from_raw(
        raw: RawLog,
        instancer_id: &str,
        resolve: impl Fn(&str) -> PathBuf,
    ) -> Result<Self, ConfigError> {
        let d = Self::default();
        let level = match raw.level.as_deref() {
            Some(s) if !s.trim().is_empty() => level_of("[log] level", s)?,
            _ => d.level,
        };
        let max_file_mb = raw.max_file_mb.unwrap_or(d.max_file_mb);
        if !(1..=1024).contains(&max_file_mb) {
            return Err(ConfigError(format!(
                "[log] max_file_mb must be between 1 and 1024, not {max_file_mb}"
            )));
        }
        let keep_files = raw.keep_files.unwrap_or(d.keep_files);
        if !(1..=1000).contains(&keep_files) {
            return Err(ConfigError(format!(
                "[log] keep_files must be between 1 and 1000, not {keep_files}"
            )));
        }
        let mut categories = BTreeMap::new();
        for (name, lvl) in raw.categories {
            if !CATEGORIES.contains(&name.as_str()) {
                return Err(ConfigError(format!(
                    "[log.categories] unknown category `{name}`; use one of {}",
                    CATEGORIES.join(", ")
                )));
            }
            let lvl = level_of(&format!("[log.categories] {name}"), &lvl)?;
            categories.insert(name, lvl);
        }
        let folder = raw
            .folder
            .filter(|s| !s.trim().is_empty())
            .map(|s| fill_in("[log] folder", &s, instancer_id))
            .transpose()?;
        let send = raw
            .send
            .map(|s| LogSend::from_raw(&s, instancer_id, &resolve))
            .transpose()?;
        Ok(Self {
            level,
            folder: folder.map(|s| resolve(&s)),
            max_file_mb,
            keep_files,
            format: raw.format.unwrap_or_default(),
            categories,
            send,
        })
    }

    /// The level that applies to `category`.
    #[must_use]
    pub fn level_for(&self, category: &str) -> LogLevel {
        self.categories.get(category).copied().unwrap_or(self.level)
    }

    /// Levels of the categories the webview writes, sent at boot so the app drops entries the
    /// files would not keep before they cross the IPC boundary.
    #[must_use]
    pub fn webview_levels(&self) -> BTreeMap<String, String> {
        CATEGORIES
            .iter()
            .filter(|c| **c != "host")
            .map(|c| ((*c).to_string(), self.level_for(c).as_str().to_string()))
            .collect()
    }
}

/// Puts the PC's id where `text` says `{instancer_id}`, so PCs that share a folder on the network
/// each write in their own. What a folder name cannot hold becomes `_`.
fn fill_in(setting: &str, text: &str, instancer_id: &str) -> Result<String, ConfigError> {
    let id: String = instancer_id
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    // Windows drops dots at the end, and `..` would lead out of the folder.
    let id = id.trim_matches(['.', ' ']);
    let id = if id.is_empty() { "_" } else { id };
    let filled = text.replace("{instancer_id}", id);
    if filled.contains(['{', '}']) {
        return Err(ConfigError(format!(
            "{setting} `{text}`: only {{instancer_id}} can stand in braces"
        )));
    }
    Ok(filled)
}

/// Name of the log file, without `.log`.
pub const LOG_FILE: &str = "instancer";

/// Where the log files really go (A-75).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogPlace {
    /// The folder in use; `None` when no folder can be written.
    pub folder: Option<PathBuf>,
    /// Why it is not the folder from `[log] folder`.
    pub problem: Option<String>,
}

impl LogPlace {
    /// The folder from `instancer.toml` when files can be written there, else the usual one. A drive
    /// or a share that is away must not keep an app from starting.
    #[must_use]
    pub fn choose(configured: Option<&Path>, usual: Option<&Path>) -> Self {
        let mut problem = None;
        for (folder, name) in [(configured, "[log] folder"), (usual, "usual log folder")] {
            let Some(folder) = folder else { continue };
            match try_folder(folder) {
                Ok(()) => {
                    return Self {
                        folder: Some(folder.to_path_buf()),
                        problem,
                    };
                }
                Err(e) => {
                    let text = format!("{name} `{}` cannot be written: {e}", folder.display());
                    problem = Some(match problem {
                        Some(first) => format!("{first}; {text}"),
                        None => text,
                    });
                }
            }
        }
        Self {
            folder: None,
            problem,
        }
    }
}

/// Makes the folder and opens the log file in it, as the logger will.
fn try_folder(folder: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(folder.join(LOG_FILE).with_extension("log"))
        .map(|_| ())
}

/// `true` for field names that usually hold a secret.
#[must_use]
pub fn is_secret_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase().replace(['-', '_'], "");
    [
        "password",
        "passwd",
        "secret",
        "token",
        "apikey",
        "authorization",
        "cookie",
        "credential",
        "privatekey",
    ]
    .iter()
    .any(|s| n.contains(s))
}

/// Replaces values of secret-looking fields (at any depth) with `"[redacted]"`.
pub fn redact(fields: &mut Map<String, Value>) {
    for (k, v) in fields.iter_mut() {
        if is_secret_name(k) {
            *v = Value::String("[redacted]".into());
        } else if let Value::Object(inner) = v {
            redact(inner);
        }
    }
}

/// An entry from the webview, ready to write.
#[derive(Debug, Clone, PartialEq)]
pub struct AppEntry {
    /// Its level (unknown names count as `info`).
    pub level: LogLevel,
    /// Its category (`app` when missing or unknown).
    pub category: &'static str,
    /// Its message (`msg`, or the empty string).
    pub message: String,
    /// The other fields, redacted.
    pub fields: Map<String, Value>,
}

impl AppEntry {
    /// Splits the `log` command's arguments into an entry.
    #[must_use]
    pub fn new(level: &str, mut fields: Map<String, Value>) -> Self {
        let level = match LogLevel::parse(level) {
            Some(LogLevel::Off) | None => LogLevel::Info,
            Some(l) => l,
        };
        let category = match fields.remove("category") {
            Some(Value::String(c)) => CATEGORIES
                .iter()
                .copied()
                .find(|k| *k == c && *k != "host")
                .unwrap_or("app"),
            _ => "app",
        };
        let message = match fields.remove("msg") {
            Some(Value::String(s)) => s,
            Some(other) => other.to_string(),
            None => String::new(),
        };
        redact(&mut fields);
        Self {
            level,
            category,
            message,
            fields,
        }
    }

    /// The logger target for this entry (`gembarq::api`, …).
    #[must_use]
    pub fn target(&self) -> &'static str {
        target_of(self.category)
    }

    /// The message line: for `text`, the message then `key=value` pairs; for `json`, one object.
    #[must_use]
    pub fn render(&self, format: LogFormat) -> String {
        match format {
            LogFormat::Text => {
                let mut out = self.message.clone();
                // Sorted, so a line never depends on how the map keeps its keys.
                let mut fields: Vec<_> = self.fields.iter().collect();
                fields.sort_by(|a, b| a.0.cmp(b.0));
                for (k, v) in fields {
                    let v = match v {
                        Value::String(s) if !s.contains(char::is_whitespace) && !s.is_empty() => {
                            s.clone()
                        }
                        other => other.to_string(),
                    };
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(&format!("{k}={v}"));
                }
                out
            }
            LogFormat::Json => {
                let mut obj = Map::new();
                obj.insert("msg".into(), Value::String(self.message.clone()));
                obj.extend(self.fields.clone());
                Value::Object(obj).to_string()
            }
        }
    }
}

/// The logger target of a category.
#[must_use]
pub fn target_of(category: &str) -> &'static str {
    match category {
        "screen" => "gembarq::screen",
        "event" => "gembarq::event",
        "api" => "gembarq::api",
        "host" => "gembarq::host",
        _ => "gembarq::app",
    }
}

/// The category of a logger target: `gembarq::<category>`, anything else is the Instancer itself.
#[must_use]
pub fn category_of(target: &str) -> &'static str {
    target
        .strip_prefix("gembarq::")
        .and_then(|c| CATEGORIES.iter().copied().find(|k| *k == c))
        .unwrap_or("host")
}

/// A whole line of a log file. `time` is an RFC 3339 UTC time ([`utc_timestamp`]); `message` is
/// what [`AppEntry::render`] gave, or a plain message from the host.
#[must_use]
pub fn format_line(
    format: LogFormat,
    time: &str,
    level: LogLevel,
    target: &str,
    message: &str,
) -> String {
    let category = category_of(target);
    match format {
        LogFormat::Text => format!(
            "{time} {:<5} [{category}] {message}",
            level.as_str().to_ascii_uppercase()
        ),
        LogFormat::Json => {
            let mut obj = Map::new();
            obj.insert("time".into(), Value::String(time.into()));
            obj.insert("level".into(), Value::String(level.as_str().into()));
            obj.insert("category".into(), Value::String(category.into()));
            // App entries are already JSON objects; host messages become `msg`.
            match serde_json::from_str::<Value>(message) {
                Ok(Value::Object(m)) if category != "host" => obj.extend(m),
                _ => {
                    obj.insert("msg".into(), Value::String(message.into()));
                }
            }
            Value::Object(obj).to_string()
        }
    }
}

/// `YYYY-MM-DDTHH:MM:SS.mmmZ` for a time in milliseconds since the Unix epoch.
#[must_use]
pub fn utc_timestamp(unix_ms: u128) -> String {
    let ms = (unix_ms % 1000) as u32;
    let secs = (unix_ms / 1000) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{ms:03}Z",
        rem / 3600,
        (rem / 60) % 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(text: &str) -> Result<LogConfig, ConfigError> {
        let raw: RawLog = toml::from_str(text).map_err(|e| ConfigError(e.to_string()))?;
        LogConfig::from_raw(raw, "LINE01/ST:07", |p| {
            PathBuf::from("/etc/gembarq").join(p)
        })
    }

    #[test]
    fn each_pc_gets_its_own_folder_on_a_share() {
        let c = parse("folder = 'logs/{instancer_id}'").unwrap();
        assert_eq!(
            c.folder,
            Some(PathBuf::from("/etc/gembarq/logs/LINE01_ST_07"))
        );
        assert_eq!(
            fill_in("[log] folder", "x/{instancer_id}", "..").unwrap(),
            "x/_"
        );
        let e = parse("folder = 'logs/{pc}'").unwrap_err().0;
        assert!(e.contains("{instancer_id}") && e.contains("{pc}"), "{e}");
    }

    #[test]
    fn lines_can_be_sent_to_a_folder_as_well() {
        let send = |to: &str| parse(&format!("[send]\nto = '{to}'\n")).map(|c| c.send.unwrap());
        let s = send("nas/logs/{instancer_id}/x").unwrap();
        assert_eq!(s.root, PathBuf::from("/etc/gembarq/nas/logs/"));
        assert_eq!(s.into, ["LINE01_ST_07", "x"]);
        assert_eq!((s.prefix.as_str(), s.new_folder), ("", NewFolder::None));
        // A share as Windows writes it, and a name that is made of the id only in part.
        let s = send(r"\\nas01\logs\pc-{instancer_id}").unwrap();
        assert!(s.root.to_string_lossy().ends_with(r"\\nas01\logs\"));
        assert_eq!(s.into, ["pc-LINE01_ST_07"]);
        let s = send("nas/logs").unwrap();
        assert_eq!((s.root.ends_with("nas/logs"), s.into.len()), (true, 0));

        let all = "[send]\nto = 'nas'\nprefix = '{instancer_id}: '\nnew_folder = 'month'\n";
        let s = parse(all).unwrap().send.unwrap();
        assert_eq!(s.prefix, "LINE01_ST_07_ ");
        assert_eq!(s.new_folder.name_for("2026-12-26"), Some("2026-12"));
        for (bad, says) in [
            ("[send]\nto = ''", "server"),
            ("[send]\nto = '{instancer_id}'", "server"),
            ("[send]\nto = 'a/{pc}'", "{instancer_id}"),
            ("[send]\nto = 'a'\nnew_folder = 'week'", "month"),
        ] {
            let e = parse(bad).unwrap_err().0;
            assert!(e.contains(says), "{bad}: {e}");
        }
    }

    #[test]
    fn a_folder_that_is_away_gives_way_to_the_usual_one() {
        let dir = tempfile::tempdir().unwrap();
        let (wanted, usual) = (dir.path().join("a/logs"), dir.path().join("usual"));
        let place = LogPlace::choose(Some(&wanted), Some(&usual));
        assert_eq!((place.folder, place.problem), (Some(wanted), None));
        assert!(!usual.exists());

        // A file stands where the folder should be: like a missing drive, it cannot be made.
        std::fs::write(dir.path().join("file"), "").unwrap();
        let away = dir.path().join("file/logs");
        let place = LogPlace::choose(Some(&away), Some(&usual));
        assert_eq!(place.folder, Some(usual));
        let problem = place.problem.unwrap();
        assert!(
            problem.contains("[log] folder") && problem.contains("logs"),
            "{problem}"
        );

        let place = LogPlace::choose(Some(&away), Some(&away));
        assert_eq!(place.folder, None);
        assert!(place.problem.unwrap().contains("usual log folder"));
    }

    #[test]
    fn defaults_and_overrides() {
        let c = parse("").unwrap();
        assert_eq!(c, LogConfig::default());
        let c = parse(
            "level = \"warn\"\nfolder = \"logs\"\nmax_file_mb = 5\nkeep_files = 3\nformat = \"json\"\n[categories]\napi = \"debug\"\n",
        )
        .unwrap();
        assert_eq!(c.level, LogLevel::Warn);
        assert_eq!(c.folder, Some(PathBuf::from("/etc/gembarq/logs")));
        assert_eq!(c.format, LogFormat::Json);
        assert_eq!(c.level_for("api"), LogLevel::Debug);
        assert_eq!(c.level_for("app"), LogLevel::Warn);
        assert_eq!(c.webview_levels()["api"], "debug");
        assert!(!c.webview_levels().contains_key("host"));
    }

    #[test]
    fn rejects_bad_values_with_the_choices() {
        let e = parse("level = \"loud\"").unwrap_err().0;
        assert!(
            e.contains("unknown level `loud`") && e.contains("debug"),
            "{e}"
        );
        let e = parse("[categories]\nnetwork = \"debug\"").unwrap_err().0;
        assert!(
            e.contains("unknown category `network`") && e.contains("api"),
            "{e}"
        );
        assert!(
            parse("max_file_mb = 0")
                .unwrap_err()
                .0
                .contains("max_file_mb")
        );
        assert!(
            parse("keep_files = 0")
                .unwrap_err()
                .0
                .contains("keep_files")
        );
        assert!(parse("colour = true").is_err());
    }

    #[test]
    fn redacts_secret_fields_at_any_depth() {
        let mut m = json!({ "user": "ana", "api_key": "k", "headers": { "Authorization": "Bearer x", "x": 1 } })
            .as_object()
            .unwrap()
            .clone();
        redact(&mut m);
        assert_eq!(
            Value::Object(m),
            json!({ "user": "ana", "api_key": "[redacted]", "headers": { "Authorization": "[redacted]", "x": 1 } })
        );
    }

    #[test]
    fn app_entries_render_as_text_and_json() {
        let fields = json!({ "category": "api", "msg": "Mes.login answered 200", "ms": 42, "station": "Login", "token": "t" });
        let e = AppEntry::new("debug", fields.as_object().unwrap().clone());
        assert_eq!(e.level, LogLevel::Debug);
        assert_eq!(e.target(), "gembarq::api");
        assert_eq!(
            e.render(LogFormat::Text),
            "Mes.login answered 200 ms=42 station=Login token=[redacted]"
        );
        let line = format_line(
            LogFormat::Json,
            "2026-12-20T14:55:01.123Z",
            e.level,
            e.target(),
            &e.render(LogFormat::Json),
        );
        let v: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["category"], "api");
        assert_eq!(v["level"], "debug");
        assert_eq!(v["ms"], 42);
        assert_eq!(v["token"], "[redacted]");
        // Unknown categories and levels fall back; the webview cannot claim `host`.
        let e = AppEntry::new(
            "loud",
            json!({ "category": "host" }).as_object().unwrap().clone(),
        );
        assert_eq!((e.level, e.category), (LogLevel::Info, "app"));
    }

    #[test]
    fn text_lines_and_timestamps() {
        assert_eq!(
            format_line(
                LogFormat::Text,
                "2026-12-20T14:55:01.123Z",
                LogLevel::Warn,
                "gembarq_host::instancer",
                "no audio output"
            ),
            "2026-12-20T14:55:01.123Z WARN  [host] no audio output"
        );
        assert_eq!(utc_timestamp(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(utc_timestamp(1_798_210_501_123), "2026-12-25T14:55:01.123Z");
        assert_eq!(utc_timestamp(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }
}
