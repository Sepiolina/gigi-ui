//! Test servers (A-52): real answers in Studio, from a server the author named on this computer.
//!
//! An app's source can come from anyone, so it never decides where a request goes or which key is
//! sent. Both belong together in `test-servers.json` in the user's own folder, per app file and
//! connection. The page names a connection and a relative path, as on a client PC (RFC-001 §10.4);
//! the key goes in once and is never given back. Bodies and addresses are not logged.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use base64::Engine as _;
use gembarq_host::config::{BasicAuth, ProfileConfig};
use gembarq_host::http::{AuthSpec, ResponseKind, result_to_wire};
use gembarq_host::{
    DirectHttp, HttpEngine, HttpError, HttpLimits, HttpRequestSpec, NetworkPolicy, ScopeRegistry,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// File in the user's Gembarq folder, next to `keys/`.
pub const FILE_NAME: &str = "test-servers.json";
/// The one credential profile an engine here has.
const PROFILE: &str = "test";
/// The one scope requests run in.
const SCOPE: &str = "studio";
/// Answers are looked at and saved as mock data, so a smaller limit than on a client PC.
const MAX_ANSWER: u64 = 4 * 1024 * 1024;
/// Shorter keys are not looked for in answers: they would match by accident.
const MIN_HIDDEN: usize = 6;

/// How the key is sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SignIn {
    /// No key.
    None,
    /// In a header of this name.
    Header {
        /// Header name, such as `X-Api-Key`.
        name: String,
    },
    /// `Authorization: Bearer …`.
    Bearer,
    /// A user name; the key is the password (`Authorization: Basic …`).
    Basic {
        /// User name.
        user: String,
    },
}

/// What the page may know about a test server: everything but the key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestServer {
    /// Connection name in the app.
    pub api: String,
    /// Address the requests go to.
    pub address: String,
    /// How the key is sent.
    pub sign_in: SignIn,
    /// A key is saved.
    pub has_key: bool,
}

/// The form's values.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestServerInput {
    /// Connection name in the app.
    pub api: String,
    /// Address the requests go to.
    pub address: String,
    /// How the key is sent.
    pub sign_in: SignIn,
    /// A new key; `None` keeps the saved one if the address still names the same server.
    #[serde(default)]
    pub key: Option<String>,
    /// The author said that this is not the server real work runs on.
    #[serde(default)]
    pub is_test: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    source: String,
    api: String,
    address: String,
    sign_in: SignIn,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key: Option<String>,
}

impl Entry {
    fn shown(&self) -> TestServer {
        TestServer {
            api: self.api.clone(),
            address: self.address.clone(),
            sign_in: self.sign_in.clone(),
            has_key: self.key.is_some(),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    servers: Vec<Entry>,
}

/// The engine of one test server; closing its scope stops its requests.
struct Live {
    entry: Entry,
    engine: Arc<HttpEngine>,
    scopes: Arc<ScopeRegistry>,
}

impl Live {
    fn close(&self) {
        self.scopes.close(SCOPE);
    }
}

type Engines = HashMap<(String, String), Live>;

/// The saved test servers and the requests on their way to them.
#[derive(Default)]
pub struct TestServers {
    file: Option<PathBuf>,
    /// Held while the file is read and written.
    disk: Mutex<()>,
    engines: Mutex<Engines>,
}

impl std::fmt::Debug for TestServers {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TestServers").finish_non_exhaustive()
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Test servers belong to a file on disk; an unsaved app has no path yet.
fn source_key(source: &Path) -> Result<String, String> {
    if !source.is_absolute() {
        return Err("Save the app first. A test server belongs to the app's file.".into());
    }
    Ok(source.to_string_lossy().into_owned())
}

fn sign_in_problem(s: &SignIn) -> Option<String> {
    let name = match s {
        SignIn::Header { name } => name,
        // A colon ends the user name on its way to the server.
        SignIn::Basic { user } if user.trim().is_empty() || user.contains(':') => {
            return Some("Type a user name without a colon.".to_string());
        }
        _ => return None,
    };
    let ok = !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    // These belong to the connection itself.
    let taken = [
        "host",
        "connection",
        "content-length",
        "content-type",
        "transfer-encoding",
        "upgrade",
    ];
    if taken.contains(&name.to_ascii_lowercase().as_str()) {
        return Some(format!("A key can't go in the header `{name}`."));
    }
    (!ok).then(|| "Use letters, digits, _ and - only for the header's name.".to_string())
}

/// Whether two addresses are the same server (scheme, host and port).
fn same_server(a: &str, b: &str) -> bool {
    match (url::Url::parse(a), url::Url::parse(b)) {
        (Ok(a), Ok(b)) => a.origin() == b.origin(),
        _ => false,
    }
}

/// Replaces `key` wherever an answer repeats it, so it cannot end up in saved mock data.
fn hide_key(v: &mut Value, key: &str) {
    match v {
        Value::String(s) if s.contains(key) => *s = s.replace(key, "(hidden)"),
        Value::Array(items) => items.iter_mut().for_each(|x| hide_key(x, key)),
        Value::Object(o) => {
            for (name, mut value) in std::mem::take(o) {
                hide_key(&mut value, key);
                o.insert(name.replace(key, "(hidden)"), value);
            }
        }
        _ => {}
    }
}

impl TestServers {
    /// Test servers kept in `file`; `None` when the user has no profile folder.
    #[must_use]
    pub fn new(file: Option<PathBuf>) -> Self {
        Self {
            file,
            ..Self::default()
        }
    }

    /// `test-servers.json` next to the user's key folder.
    #[must_use]
    pub fn default_file() -> Option<PathBuf> {
        let keys = gembarq_pkg::keys::default_key_dir()?;
        Some(keys.parent()?.join(FILE_NAME))
    }

    fn path(&self) -> Result<&Path, String> {
        self.file
            .as_deref()
            .ok_or_else(|| "Cannot find your user profile folder.".to_string())
    }

    fn read(&self) -> Result<Saved, String> {
        let path = self.path()?;
        match std::fs::read_to_string(path) {
            // The parser's message can repeat the text, and so a key: leave it out.
            Ok(text) => serde_json::from_str(&text)
                .map_err(|_| format!("`{}` is damaged. Fix or delete it.", path.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Saved::default()),
            Err(e) => Err(format!("cannot read `{}`: {e}", path.display())),
        }
    }

    fn write(&self, saved: &Saved) -> Result<(), String> {
        let path = self.path()?;
        let text = serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?;
        write_private(path, text.as_bytes())
            .map_err(|e| format!("cannot write `{}`: {e}", path.display()))
    }

    /// The test servers of the app at `source`.
    pub fn list(&self, source: &Path) -> Result<Vec<TestServer>, String> {
        let Ok(source) = source_key(source) else {
            return Ok(Vec::new());
        };
        let _disk = lock(&self.disk);
        Ok(self
            .read()?
            .servers
            .iter()
            .filter(|e| e.source == source)
            .map(Entry::shown)
            .collect())
    }

    /// Saves a test server, replacing the connection's earlier one.
    pub fn set(&self, source: &Path, input: TestServerInput) -> Result<TestServer, String> {
        let source = source_key(source)?;
        if !input.is_test {
            return Err("Confirm that this is a test server.".into());
        }
        let address = input.address.trim().trim_end_matches('/').to_string();
        NetworkPolicy::new([(input.api.as_str(), address.as_str())])?;
        if let Some(p) = sign_in_problem(&input.sign_in) {
            return Err(p);
        }
        let _disk = lock(&self.disk);
        let mut saved = self.read()?;
        let at = saved
            .servers
            .iter()
            .position(|e| e.source == source && e.api == input.api);
        let new_key = input
            .key
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty());
        if new_key
            .as_ref()
            .is_some_and(|k| !k.bytes().all(|b| (b' '..=b'~').contains(&b)))
        {
            return Err("The key has characters that cannot be sent. Copy it again.".into());
        }
        // The transport reads these from the PC (D-17); a typed key is always the key itself.
        if new_key
            .as_ref()
            .is_some_and(|k| k.starts_with("file:") || k.starts_with("env:"))
        {
            return Err("Type the key itself, not where it is kept.".into());
        }
        // A key is only ever sent to the server it was typed for.
        let kept = || {
            at.map(|i| &saved.servers[i])
                .filter(|old| same_server(&old.address, &address))
                .and_then(|old| old.key.clone())
        };
        let key = match input.sign_in {
            SignIn::None => None,
            _ => match new_key.or_else(kept) {
                Some(k) => Some(k),
                None => return Err("Type the key for this server.".into()),
            },
        };
        let entry = Entry {
            source,
            api: input.api,
            address,
            sign_in: input.sign_in,
            key,
        };
        let shown = entry.shown();
        match at {
            Some(i) => saved.servers[i] = entry,
            None => saved.servers.push(entry),
        }
        self.write(&saved)?;
        Ok(shown)
    }

    /// Forgets a test server and its key, and stops its requests.
    pub fn remove(&self, source: &Path, api: &str) -> Result<(), String> {
        let source = source_key(source)?;
        let _disk = lock(&self.disk);
        let mut saved = self.read()?;
        saved
            .servers
            .retain(|e| !(e.source == source && e.api == api));
        self.write(&saved)?;
        if let Some(live) = lock(&self.engines).remove(&(source, api.to_string())) {
            live.close();
        }
        Ok(())
    }

    fn entry(&self, source: &Path, api: &str) -> Result<Entry, String> {
        let source = source_key(source)?;
        let _disk = lock(&self.disk);
        self.read()?
            .servers
            .into_iter()
            .find(|e| e.source == source && e.api == api)
            .ok_or_else(|| format!("{api} has no test server."))
    }

    /// The engine of `entry`, kept while the entry stays the same.
    fn engine(&self, entry: &Entry) -> Result<Arc<HttpEngine>, String> {
        let id = (entry.source.clone(), entry.api.clone());
        let mut engines = lock(&self.engines);
        if let Some(live) = engines.get(&id)
            && live.entry == *entry
        {
            return Ok(Arc::clone(&live.engine));
        }
        let mut profile = ProfileConfig::default();
        match (&entry.sign_in, &entry.key) {
            (SignIn::Header { name }, Some(k)) => {
                profile.headers.insert(name.clone(), k.clone());
            }
            (SignIn::Bearer, Some(k)) => profile.bearer = Some(k.clone()),
            (SignIn::Basic { user }, Some(k)) => {
                profile.basic = Some(BasicAuth {
                    user: user.clone(),
                    password: k.clone(),
                });
            }
            _ => {}
        }
        let transport = DirectHttp::new(&BTreeMap::from([(PROFILE.to_string(), profile)]))
            .map_err(|e| e.to_string())?;
        let scopes = Arc::new(ScopeRegistry::new(
            std::env::temp_dir().join("gembarq-studio"),
        ));
        scopes.open(SCOPE, None).map_err(|e| e.to_string())?;
        let engine = Arc::new(HttpEngine::new(
            NetworkPolicy::new([(entry.api.as_str(), entry.address.as_str())])?,
            Arc::new(transport),
            Arc::clone(&scopes),
            BTreeSet::from([PROFILE.to_string()]),
            HttpLimits {
                max_json_bytes: MAX_ANSWER,
                max_bytes: MAX_ANSWER,
                ..HttpLimits::default()
            },
        ));
        let live = Live {
            entry: entry.clone(),
            engine: Arc::clone(&engine),
            scopes,
        };
        if let Some(old) = engines.insert(id, live) {
            old.close();
        }
        Ok(engine)
    }

    /// Sends one request to the connection's test server and returns the `HttpResponse` the
    /// runtime expects. Requests that can change data need `allow_changes`.
    pub async fn request(
        &self,
        source: &Path,
        mut spec: HttpRequestSpec,
        allow_changes: bool,
    ) -> Value {
        let deny = |message: String| result_to_wire(&Err(HttpError::Denied { message }));
        let method = spec.method.to_ascii_uppercase();
        if !allow_changes && method != "GET" && method != "HEAD" {
            return deny("Sending changes to the test server is turned off.".into());
        }
        if spec.response_kind == ResponseKind::File {
            return deny("Studio does not download files from a test server.".into());
        }
        let made = self
            .entry(source, &spec.api)
            .and_then(|e| Ok((self.engine(&e)?, e)));
        let (engine, entry) = match made {
            Ok(x) => x,
            Err(e) => return deny(e),
        };
        spec.scope_id = SCOPE.to_string();
        // Whatever sign-in the app names, only this server's own key is used.
        if matches!(spec.auth, AuthSpec::Profile { .. }) {
            spec.auth = if entry.key.is_some() {
                AuthSpec::Profile {
                    name: PROFILE.to_string(),
                }
            } else {
                AuthSpec::None
            };
        }
        let name = format!("{}.{}", spec.api, spec.endpoint);
        let result = engine.request(spec).await;
        match &result {
            Ok(ok) => log::info!("test server: {name} answered {}", ok.status),
            Err(HttpError::Status { code, .. }) => {
                log::info!("test server: {name} answered {code}");
            }
            Err(_) => log::info!("test server: {name} got no answer"),
        }
        let mut wire = result_to_wire(&result);
        if let Some(k) = entry.key.as_deref().filter(|k| k.len() >= MIN_HIDDEN) {
            hide_key(&mut wire, k);
        }
        // How a user name and password travel: anyone can read them back from it.
        if let (SignIn::Basic { user }, Some(k)) = (&entry.sign_in, &entry.key) {
            let sent = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{k}"));
            hide_key(&mut wire, &sent);
        }
        wire
    }

    /// Stops a request on its way (the ids are Studio's own, unique over all servers).
    pub fn cancel(&self, req_id: u64) {
        for live in lock(&self.engines).values() {
            live.engine.cancel(req_id);
        }
    }
}

/// Writes a file only its owner can read, whole or not at all.
fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    // A leftover could have wider permissions.
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        o.mode(0o600);
    }
    let mut f = o.open(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "s3cret-test-key";

    fn input(address: &str, key: Option<&str>) -> TestServerInput {
        TestServerInput {
            api: "Mes".into(),
            address: address.into(),
            sign_in: SignIn::Header {
                name: "X-Api-Key".into(),
            },
            key: key.map(Into::into),
            is_test: true,
        }
    }

    fn spec(method: &str, path: &str) -> HttpRequestSpec {
        serde_json::from_value(json!({
            "reqId": 1, "scopeId": "x", "api": "Mes", "endpoint": "items", "method": method,
            "path": path, "body": { "kind": "none" }, "responseKind": "json",
            "auth": { "kind": "profile", "name": "erp" }, "timeoutMs": 5000,
        }))
        .unwrap()
    }

    fn store() -> (tempfile::TempDir, TestServers, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("line7.gembarq");
        let t = TestServers::new(Some(dir.path().join("cfg").join(FILE_NAME)));
        (dir, t, source)
    }

    #[test]
    fn the_key_is_kept_but_never_shown() {
        let (dir, t, source) = store();
        let shown = t
            .set(&source, input("http://test.local:8080/", Some(KEY)))
            .unwrap();
        assert!(shown.has_key);
        assert_eq!(shown.address, "http://test.local:8080");
        let listed = serde_json::to_string(&t.list(&source).unwrap()).unwrap();
        assert!(listed.contains("test.local") && !listed.contains(KEY));
        // Another app, or one that is not saved, has none.
        assert!(
            t.list(&dir.path().join("other.gembarq"))
                .unwrap()
                .is_empty()
        );
        assert!(t.list(Path::new("app.gembarq")).unwrap().is_empty());
        let file = dir.path().join("cfg").join(FILE_NAME);
        assert!(std::fs::read_to_string(&file).unwrap().contains(KEY));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = std::fs::metadata(&file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        t.remove(&source, "Mes").unwrap();
        assert!(!std::fs::read_to_string(&file).unwrap().contains(KEY));
    }

    #[test]
    fn a_key_stays_with_the_server_it_was_typed_for() {
        let (_dir, t, source) = store();
        t.set(&source, input("http://test.local/a", Some(KEY)))
            .unwrap();
        // Another path on the same server keeps it; another server, port or scheme does not.
        assert!(
            t.set(&source, input("http://test.local/b", None))
                .unwrap()
                .has_key
        );
        for other in [
            "http://evil.local/b",
            "http://test.local:81/b",
            "https://test.local/b",
        ] {
            let e = t.set(&source, input(other, None)).unwrap_err();
            assert_eq!(e, "Type the key for this server.");
        }
        assert_eq!(
            t.list(&source).unwrap()[0].address,
            "http://test.local/b",
            "a refused change saves nothing"
        );
    }

    #[test]
    fn refuses_what_is_not_a_confirmed_test_server() {
        let (_dir, t, source) = store();
        let mut unconfirmed = input("http://test.local", Some(KEY));
        unconfirmed.is_test = false;
        assert!(t.set(&source, unconfirmed).is_err());
        for bad in [
            "ftp://x",
            "file:///etc/passwd",
            "http://me:pw@test.local",
            "http://test.local?x=1",
            "test.local",
        ] {
            assert!(t.set(&source, input(bad, Some(KEY))).is_err(), "{bad}");
        }
        for key in ["file:/etc/passwd", "env:HOME", "a\r\nX-Other: 1"] {
            assert!(
                t.set(&source, input("http://test.local", Some(key)))
                    .is_err(),
                "{key}"
            );
        }
        assert!(
            t.set(Path::new("app.gembarq"), input("http://t.local", Some(KEY)))
                .is_err()
        );
        let mut host = input("http://test.local", Some(KEY));
        host.sign_in = SignIn::Header {
            name: "Host".into(),
        };
        assert!(t.set(&source, host).is_err());
        assert!(t.list(&source).unwrap().is_empty());
    }

    #[test]
    fn a_key_is_hidden_wherever_an_answer_repeats_it() {
        let mut v = json!({ KEY: [format!("Bearer {KEY}"), 1, null], "ok": { "a": KEY } });
        hide_key(&mut v, KEY);
        assert_eq!(
            v,
            json!({ "(hidden)": ["Bearer (hidden)", 1, null], "ok": { "a": "(hidden)" } })
        );
    }

    #[test]
    fn a_damaged_file_is_reported_without_its_text_and_left_alone() {
        let (dir, t, source) = store();
        let file = dir.path().join("cfg").join(FILE_NAME);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, format!("{{ \"servers\": \"{KEY}\" }}")).unwrap();
        let e = t
            .set(&source, input("http://test.local", Some(KEY)))
            .unwrap_err();
        assert!(e.contains("damaged") && !e.contains(KEY));
        assert!(std::fs::read_to_string(&file).unwrap().contains(KEY));
    }

    #[tokio::test]
    async fn sends_the_key_to_the_test_server_and_hides_it_in_the_answer() {
        let server = gembarq_mock_server::spawn().await;
        let (_dir, t, source) = store();
        t.set(
            &source,
            input(&format!("{}/api", server.url()), Some("k-123456")),
        )
        .unwrap();
        let wire = t.request(&source, spec("GET", "/echo"), false).await;
        assert_eq!(wire["ok"], true, "{wire}");
        // The echo server repeats the header: it arrived, and the page does not see it.
        assert_eq!(wire["body"]["headers"]["x-api-key"], "(hidden)");
        assert!(!wire.to_string().contains("k-123456"));
        // A user name and password travel as one text, which is hidden too, however short they are.
        let mut basic = input(&format!("{}/api", server.url()), Some("pw"));
        basic.sign_in = SignIn::Basic { user: "ann".into() };
        t.set(&source, basic.clone()).unwrap();
        let wire = t.request(&source, spec("GET", "/echo"), false).await;
        assert_eq!(wire["body"]["headers"]["authorization"], "Basic (hidden)");
        basic.sign_in = SignIn::Basic { user: "a:b".into() };
        assert!(t.set(&source, basic).is_err());
        // Without a test server nothing is sent.
        let other = t
            .request(Path::new("/other/app.gembarq"), spec("GET", "/echo"), false)
            .await;
        assert_eq!(other["error"]["tag"], "Denied");
    }

    #[tokio::test]
    async fn sends_changes_only_when_allowed_and_stays_on_the_server() {
        let server = gembarq_mock_server::spawn().await;
        let (_dir, t, source) = store();
        t.set(&source, input(&format!("{}/api", server.url()), Some(KEY)))
            .unwrap();
        for method in ["POST", "PUT", "PATCH", "DELETE", "post"] {
            let wire = t.request(&source, spec(method, "/flaky/w"), false).await;
            assert_eq!(wire["error"]["tag"], "Denied", "{method}");
        }
        assert_eq!(server.state.count("w"), 0);
        let sent = t.request(&source, spec("POST", "/echo"), true).await;
        assert_eq!(sent["ok"], true, "{sent}");
        // Outside the address, and a redirect to another host.
        for path in [
            "/../pkg/app.gembarq.pkg",
            "//evil.local/x",
            "http://evil.local/x",
        ] {
            let wire = t.request(&source, spec("GET", path), false).await;
            assert_eq!(wire["error"]["tag"], "Denied", "{path}");
        }
        let moved = t.request(&source, spec("GET", "/redirect"), false).await;
        assert_eq!(moved["error"]["tag"], "Status", "{moved}");
        assert_eq!(moved["error"]["code"], 302);
    }

    #[tokio::test]
    async fn stops_a_request() {
        let server = gembarq_mock_server::spawn().await;
        let (_dir, t, source) = store();
        t.set(&source, input(&format!("{}/api", server.url()), Some(KEY)))
            .unwrap();
        let mut slow = spec("GET", "/slow");
        slow.query.insert("ms".into(), "20000".into());
        let t = Arc::new(t);
        let (t2, s2) = (Arc::clone(&t), source.clone());
        let job = tokio::spawn(async move { t2.request(&s2, slow, false).await });
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        t.cancel(1);
        let wire = tokio::time::timeout(std::time::Duration::from_secs(5), job)
            .await
            .expect("stopped")
            .unwrap();
        assert_eq!(wire["error"]["tag"], "Cancelled");
    }
}
