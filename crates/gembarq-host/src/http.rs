//! HttpClient engine (RFC-001 §10.4): allowlist, auth, body encoding, retries, timeouts,
//! cancellation and response decoding. Wire types mirror `@gembarq/host-bridge` (camelCase).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use bytes::{Bytes, BytesMut};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::net::NetworkPolicy;
use crate::scope::ScopeRegistry;
use crate::transport::{
    MultipartPart, PreparedBody, PreparedRequest, SharedTransport, TransportError,
    TransportResponse,
};

/// Values by name, as they follow `?` or fill a form.
pub type SentFields = BTreeMap<String, SentValue>;

/// One value, or a list whose name is repeated: `tag=a&tag=b` (A-64).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(untagged)]
pub enum SentValue {
    /// One value.
    One(String),
    /// Several values under the same name.
    Many(Vec<String>),
}

impl SentValue {
    /// The values in order.
    #[must_use]
    pub fn values(&self) -> &[String] {
        match self {
            Self::One(v) => std::slice::from_ref(v),
            Self::Many(v) => v,
        }
    }
}

impl From<&str> for SentValue {
    fn from(v: &str) -> Self {
        Self::One(v.to_string())
    }
}

impl From<String> for SentValue {
    fn from(v: String) -> Self {
        Self::One(v)
    }
}

/// `HttpRequestSpec` from the webview (`@gembarq/host-bridge`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestSpec {
    /// Request id, used by `http_cancel`.
    pub req_id: u64,
    /// Scope that owns the request.
    pub scope_id: String,
    /// Scope epoch (informational; logged).
    #[serde(default)]
    pub epoch: u64,
    /// Event-sheet run id (informational; logged).
    #[serde(default)]
    pub run_id: u64,
    /// Declared API name.
    pub api: String,
    /// Endpoint name (for logs).
    pub endpoint: String,
    /// HTTP method.
    pub method: String,
    /// Path relative to the API base URL.
    pub path: String,
    /// Query parameters.
    #[serde(default)]
    pub query: SentFields,
    /// App-supplied headers.
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Request body.
    pub body: HttpBodySpec,
    /// How to decode the response.
    pub response_kind: ResponseKind,
    /// Per-attempt timeout in ms (`0` = engine default).
    #[serde(default)]
    pub timeout_ms: u64,
    /// Endpoint is declared `idempotent = true`.
    #[serde(default)]
    pub idempotent: bool,
    /// Retry policy.
    #[serde(default)]
    pub retry: Option<RetrySpec>,
    /// Authentication.
    pub auth: AuthSpec,
}

/// Request body.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum HttpBodySpec {
    /// No body.
    None,
    /// JSON body.
    Json {
        /// The value.
        value: Value,
    },
    /// `application/x-www-form-urlencoded`.
    Form {
        /// Fields.
        fields: SentFields,
    },
    /// `multipart/form-data`; files are referenced by handle id.
    Multipart {
        /// Parts.
        parts: Vec<MultipartSpec>,
    },
}

/// One multipart part.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum MultipartSpec {
    /// JSON part.
    Json {
        /// Field name.
        name: String,
        /// Value.
        value: Value,
    },
    /// One plain value, sent as text (A-64).
    Text {
        /// Field name.
        name: String,
        /// The text.
        value: String,
    },
    /// One file handle.
    File {
        /// Field name.
        name: String,
        /// File handle id.
        file_id: String,
    },
    /// Several file handles under one field name.
    Files {
        /// Field name.
        name: String,
        /// File handle ids.
        file_ids: Vec<String>,
    },
}

/// Response decoding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResponseKind {
    /// JSON value (size capped).
    Json,
    /// Raw bytes, returned base64-encoded (size capped).
    Bytes,
    /// Streamed to the scope temp dir; returns a `FileHandle`.
    File,
    /// Body discarded.
    Unit,
}

/// Retry policy from the endpoint declaration.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetrySpec {
    /// Extra attempts after the first.
    pub max: u32,
    /// Base backoff in ms (doubles per attempt, with jitter).
    pub backoff_ms: u64,
}

/// Authentication for one request.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AuthSpec {
    /// No credentials.
    None,
    /// Host-side credential profile (D-17).
    Profile {
        /// Profile name.
        name: String,
    },
    /// Token from app state (`bearer(expr)`, W2026).
    Bearer {
        /// The token.
        token: String,
    },
}

/// `HttpError`, matching the DSL union.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "tag")]
pub enum HttpError {
    /// Non-2xx response.
    Status {
        /// Status code.
        code: u16,
        /// Body text (truncated).
        body: String,
    },
    /// Timed out.
    Timeout,
    /// Connection or I/O error.
    Network {
        /// Message.
        message: String,
    },
    /// Response could not be decoded or exceeded a size cap.
    Decode {
        /// Message.
        message: String,
    },
    /// Blocked by the allowlist or request validation.
    Denied {
        /// Message.
        message: String,
    },
    /// Cancelled by `http_cancel` or `scope_close`. The runtime has already dropped the run, so
    /// app code never sees this value.
    Cancelled,
}

/// A successful response.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HttpOk {
    /// Status code.
    pub status: u16,
    /// Response headers (lower-case names).
    pub headers: BTreeMap<String, String>,
    /// Decoded body: JSON value, base64 string, `FileHandle` object, or `null`.
    pub body: Value,
}

/// Result of `http_request`.
pub type HttpResult = Result<HttpOk, HttpError>;

/// Encodes a result as the `HttpResponse` wire union (`{ ok: true, … } | { ok: false, error }`).
#[must_use]
pub fn result_to_wire(r: &HttpResult) -> Value {
    match r {
        Ok(ok) => serde_json::json!({
            "ok": true, "status": ok.status, "headers": ok.headers, "body": ok.body,
        }),
        Err(e) => serde_json::json!({ "ok": false, "error": e }),
    }
}

/// Size caps and defaults.
#[derive(Debug, Clone, Copy)]
pub struct HttpLimits {
    /// Timeout when the spec says `0`.
    pub default_timeout: Duration,
    /// Max JSON response size.
    pub max_json_bytes: u64,
    /// Max `Bytes` response size.
    pub max_bytes: u64,
    /// Max downloaded file size.
    pub max_file_bytes: u64,
    /// Max error body kept in `HttpError::Status`.
    pub max_error_body: usize,
    /// Upper bound for a single backoff delay.
    pub max_backoff: Duration,
    /// Upper bound for `RetrySpec::max`.
    pub max_retries: u32,
}

impl Default for HttpLimits {
    fn default() -> Self {
        Self {
            default_timeout: Duration::from_secs(30),
            max_json_bytes: 16 * 1024 * 1024,
            max_bytes: 16 * 1024 * 1024,
            max_file_bytes: 2 * 1024 * 1024 * 1024,
            max_error_body: 8 * 1024,
            max_backoff: Duration::from_secs(30),
            max_retries: 10,
        }
    }
}

/// Headers the app may not set: the host owns framing, routing and credentials.
const FORBIDDEN_HEADERS: &[&str] = &[
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "upgrade",
    "te",
    "trailer",
    "keep-alive",
    "authorization",
    "proxy-authorization",
    "proxy-connection",
    "cookie",
];

/// The HTTP engine shared by all scopes of one loaded package.
pub struct HttpEngine {
    pub(crate) policy: NetworkPolicy,
    pub(crate) transport: SharedTransport,
    pub(crate) scopes: Arc<ScopeRegistry>,
    pub(crate) profiles: BTreeSet<String>,
    pub(crate) limits: HttpLimits,
    inflight: Mutex<HashMap<u64, CancellationToken>>,
    pub(crate) streams: Mutex<HashMap<u64, (u64, CancellationToken)>>,
}

impl std::fmt::Debug for HttpEngine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpEngine")
            .field("policy", &self.policy)
            .field("transport", &self.transport.describe())
            .field("profiles", &self.profiles)
            .finish_non_exhaustive()
    }
}

/// Removes a request from the in-flight table when the request ends, however it ends.
struct InflightGuard<'a> {
    engine: &'a HttpEngine,
    req_id: u64,
}

impl Drop for InflightGuard<'_> {
    fn drop(&mut self) {
        lock(&self.engine.inflight).remove(&self.req_id);
    }
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn is_idempotent_method(m: &str) -> bool {
    matches!(m, "GET" | "HEAD" | "PUT" | "DELETE" | "OPTIONS")
}

fn denied(message: impl Into<String>) -> HttpError {
    HttpError::Denied {
        message: message.into(),
    }
}

impl HttpEngine {
    /// Creates an engine. `profiles` are the credential profiles the app may use (those defined
    /// in `instancer.toml` and, when known, listed in the manifest's `requires.profiles`).
    #[must_use]
    pub fn new(
        policy: NetworkPolicy,
        transport: SharedTransport,
        scopes: Arc<ScopeRegistry>,
        profiles: BTreeSet<String>,
        limits: HttpLimits,
    ) -> Self {
        Self {
            policy,
            transport,
            scopes,
            profiles,
            limits,
            inflight: Mutex::new(HashMap::new()),
            streams: Mutex::new(HashMap::new()),
        }
    }

    /// `http_cancel`: cancels an in-flight request. Unknown ids are ignored.
    pub fn cancel(&self, req_id: u64) {
        if let Some(t) = lock(&self.inflight).get(&req_id) {
            t.cancel();
        }
    }

    /// Number of requests in flight (for tests and diagnostics).
    #[must_use]
    pub fn inflight_count(&self) -> usize {
        lock(&self.inflight).len()
    }

    /// Validates method, headers and auth, and resolves the URL. Shared with SSE.
    pub(crate) fn prepare_head(
        &self,
        method: &str,
        api: &str,
        path: &str,
        query: &SentFields,
        headers: &BTreeMap<String, String>,
        auth: &AuthSpec,
    ) -> Result<PreparedRequest, HttpError> {
        let method = method.to_ascii_uppercase();
        if !matches!(
            method.as_str(),
            "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
        ) {
            return Err(denied(format!("method `{method}` is not allowed")));
        }
        let url = self
            .policy
            .resolve(api, path, query)
            .map_err(|d| denied(d.0))?;
        let mut out = Vec::with_capacity(headers.len() + 1);
        for (k, v) in headers {
            let lk = k.to_ascii_lowercase();
            if FORBIDDEN_HEADERS.contains(&lk.as_str()) || lk.starts_with("proxy-") {
                return Err(denied(format!("header `{k}` is set by the host")));
            }
            if k.is_empty() || !k.bytes().all(|b| b.is_ascii_graphic() && b != b':') {
                return Err(denied(format!("invalid header name `{k}`")));
            }
            if v.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
                return Err(denied(format!("invalid value for header `{k}`")));
            }
            out.push((k.clone(), v.clone()));
        }
        let profile = match auth {
            AuthSpec::None => None,
            AuthSpec::Profile { name } => {
                if !self.profiles.contains(name) {
                    return Err(denied(format!(
                        "credential profile `{name}` is not available on this PC"
                    )));
                }
                Some(name.clone())
            }
            AuthSpec::Bearer { token } => {
                if token.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
                    return Err(denied("invalid bearer token"));
                }
                out.push(("Authorization".to_string(), format!("Bearer {token}")));
                None
            }
        };
        Ok(PreparedRequest {
            method,
            url,
            headers: out,
            body: PreparedBody::Empty,
            profile,
        })
    }

    fn prepare_body(&self, body: &HttpBodySpec) -> Result<PreparedBody, HttpError> {
        Ok(match body {
            HttpBodySpec::None => PreparedBody::Empty,
            HttpBodySpec::Json { value } => PreparedBody::Bytes {
                content_type: "application/json".to_string(),
                data: Bytes::from(serde_json::to_vec(value).unwrap_or_default()),
            },
            HttpBodySpec::Form { fields } => {
                let mut s = url::form_urlencoded::Serializer::new(String::new());
                for (k, v) in fields {
                    for v in v.values() {
                        s.append_pair(k, v);
                    }
                }
                PreparedBody::Bytes {
                    content_type: "application/x-www-form-urlencoded".to_string(),
                    data: Bytes::from(s.finish()),
                }
            }
            HttpBodySpec::Multipart { parts } => {
                let mut out = Vec::new();
                for p in parts {
                    match p {
                        MultipartSpec::Json { name, value } => out.push(MultipartPart::Json {
                            name: name.clone(),
                            data: Bytes::from(serde_json::to_vec(value).unwrap_or_default()),
                        }),
                        MultipartSpec::Text { name, value } => out.push(MultipartPart::Text {
                            name: name.clone(),
                            value: value.clone(),
                        }),
                        MultipartSpec::File { name, file_id } => {
                            out.push(self.file_part(name, file_id)?);
                        }
                        MultipartSpec::Files { name, file_ids } => {
                            for id in file_ids {
                                out.push(self.file_part(name, id)?);
                            }
                        }
                    }
                }
                PreparedBody::Multipart(out)
            }
        })
    }

    fn file_part(&self, name: &str, file_id: &str) -> Result<MultipartPart, HttpError> {
        let (path, handle) = self
            .scopes
            .file_path(file_id)
            .map_err(|e| denied(e.to_string()))?;
        Ok(MultipartPart::File {
            name: name.to_string(),
            file_name: handle.name,
            path,
            mime: handle.mime,
        })
    }

    /// `http_request`: runs the full pipeline. Never panics on bad input; every failure is an
    /// `HttpError`.
    pub async fn request(&self, spec: HttpRequestSpec) -> HttpResult {
        let cancel = self
            .scopes
            .child_token(&spec.scope_id)
            .map_err(|e| denied(e.to_string()))?;
        lock(&self.inflight).insert(spec.req_id, cancel.clone());
        let _guard = InflightGuard {
            engine: self,
            req_id: spec.req_id,
        };

        let mut head = self.prepare_head(
            &spec.method,
            &spec.api,
            &spec.path,
            &spec.query,
            &spec.headers,
            &spec.auth,
        )?;
        head.body = self.prepare_body(&spec.body)?;

        let idempotent = spec.idempotent || is_idempotent_method(&head.method);
        let retries = match spec.retry {
            Some(r) if idempotent => r.max.min(self.limits.max_retries),
            _ => 0,
        };
        let backoff = Duration::from_millis(spec.retry.map_or(0, |r| r.backoff_ms));
        if retries > 0 && !is_idempotent_method(&head.method) {
            // Same key on every attempt so the server can de-duplicate (§10.4).
            head.headers
                .push(("Idempotency-Key".to_string(), idempotency_key()));
        }
        let timeout = if spec.timeout_ms == 0 {
            self.limits.default_timeout
        } else {
            Duration::from_millis(spec.timeout_ms)
        };

        let mut attempt = 0u32;
        loop {
            let outcome = tokio::select! {
                r = tokio::time::timeout(timeout, self.attempt(&head, &spec, &cancel)) => {
                    r.unwrap_or(Err(HttpError::Timeout))
                }
                () = cancel.cancelled() => Err(HttpError::Cancelled),
            };
            if cancel.is_cancelled() {
                return Err(HttpError::Cancelled);
            }
            let retryable = match &outcome {
                Err(HttpError::Timeout | HttpError::Network { .. }) => true,
                Err(HttpError::Status { code, .. }) => matches!(code, 502..=504),
                _ => false,
            };
            if !retryable || attempt >= retries {
                return outcome;
            }
            let delay = backoff_delay(backoff, attempt, self.limits.max_backoff);
            tokio::select! {
                () = tokio::time::sleep(delay) => {}
                () = cancel.cancelled() => return Err(HttpError::Cancelled),
            }
            attempt += 1;
        }
    }

    async fn attempt(
        &self,
        head: &PreparedRequest,
        spec: &HttpRequestSpec,
        cancel: &CancellationToken,
    ) -> HttpResult {
        let resp = self
            .transport
            .send(head.clone(), cancel.child_token())
            .await
            .map_err(transport_error)?;
        if !(200..300).contains(&resp.status) {
            let code = resp.status;
            let body = read_capped(resp, self.limits.max_error_body as u64, true)
                .await
                .map(|b| String::from_utf8_lossy(&b).into_owned())
                .unwrap_or_default();
            return Err(HttpError::Status { code, body });
        }
        let status = resp.status;
        let headers = resp.headers.clone();
        let body = match spec.response_kind {
            ResponseKind::Unit => {
                drain(resp).await?;
                Value::Null
            }
            ResponseKind::Json => {
                let bytes = read_capped(resp, self.limits.max_json_bytes, false).await?;
                if bytes.iter().all(u8::is_ascii_whitespace) {
                    Value::Null
                } else {
                    serde_json::from_slice(&bytes).map_err(|e| HttpError::Decode {
                        message: format!("response is not valid JSON: {e}"),
                    })?
                }
            }
            ResponseKind::Bytes => {
                let bytes = read_capped(resp, self.limits.max_bytes, false).await?;
                Value::String(base64::engine::general_purpose::STANDARD.encode(&bytes))
            }
            ResponseKind::File => {
                let handle = self.download(resp, spec).await?;
                serde_json::to_value(handle).unwrap_or(Value::Null)
            }
        };
        Ok(HttpOk {
            status,
            headers,
            body,
        })
    }

    async fn download(
        &self,
        mut resp: TransportResponse,
        spec: &HttpRequestSpec,
    ) -> Result<crate::scope::FileHandle, HttpError> {
        let net = |e: std::io::Error| HttpError::Network {
            message: format!("download: {e}"),
        };
        let dir = self
            .scopes
            .temp_dir(&spec.scope_id)
            .map_err(|e| denied(e.to_string()))?;
        let name = resp
            .headers
            .get("content-disposition")
            .and_then(|cd| content_disposition_filename(cd))
            .or_else(|| {
                spec.path
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .map(|n| sanitize_file_name(&n))
            .unwrap_or_else(|| "download".to_string());
        let path = unique_path(&dir.join(format!("req-{}", spec.req_id)), &name);
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent).await.map_err(net)?;
        }
        let mut file = tokio::fs::File::create(&path).await.map_err(net)?;
        let mut written = 0u64;
        let result: Result<(), HttpError> = async {
            while let Some(chunk) = resp.body.next().await {
                let chunk = chunk.map_err(transport_error)?;
                written += chunk.len() as u64;
                if written > self.limits.max_file_bytes {
                    return Err(HttpError::Decode {
                        message: format!("download exceeds {} bytes", self.limits.max_file_bytes),
                    });
                }
                file.write_all(&chunk).await.map_err(net)?;
            }
            file.flush().await.map_err(net)?;
            Ok(())
        }
        .await;
        drop(file);
        if let Err(e) = result {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(e);
        }
        self.scopes
            .register_file(&spec.scope_id, &path, Some(&name))
            .map_err(|e| HttpError::Network {
                message: e.to_string(),
            })
    }
}

pub(crate) fn transport_error(e: TransportError) -> HttpError {
    match e {
        TransportError::Timeout => HttpError::Timeout,
        TransportError::Network(m) | TransportError::Config(m) => HttpError::Network { message: m },
        TransportError::Cancelled => HttpError::Cancelled,
    }
}

async fn read_capped(
    mut resp: TransportResponse,
    cap: u64,
    truncate: bool,
) -> Result<Bytes, HttpError> {
    let mut buf = BytesMut::new();
    while let Some(chunk) = resp.body.next().await {
        let chunk = chunk.map_err(transport_error)?;
        if (buf.len() + chunk.len()) as u64 > cap {
            if truncate {
                let room = usize::try_from(cap).unwrap_or(usize::MAX) - buf.len();
                buf.extend_from_slice(&chunk[..room.min(chunk.len())]);
                break;
            }
            return Err(HttpError::Decode {
                message: format!("response exceeds {cap} bytes"),
            });
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf.freeze())
}

async fn drain(mut resp: TransportResponse) -> Result<(), HttpError> {
    while let Some(chunk) = resp.body.next().await {
        chunk.map_err(transport_error)?;
    }
    Ok(())
}

/// `base * 2^attempt`, capped, with jitter in `[50%, 100%]`.
fn backoff_delay(base: Duration, attempt: u32, cap: Duration) -> Duration {
    let exp = base
        .checked_mul(1u32 << attempt.min(16))
        .unwrap_or(cap)
        .min(cap);
    let jitter = getrandom::u32().unwrap_or(0) % 501; // 0..=500 per mille
    exp.mul_f64(0.5 + f64::from(jitter) / 1000.0)
}

fn idempotency_key() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("OS random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Extracts `filename` from a `Content-Disposition` header (`filename*=UTF-8''…` preferred).
fn content_disposition_filename(cd: &str) -> Option<String> {
    let mut plain = None;
    for part in cd.split(';').map(str::trim) {
        let Some((k, v)) = part.split_once('=') else {
            continue;
        };
        let k = k.trim().to_ascii_lowercase();
        let v = v.trim();
        if k == "filename*" {
            let enc = v.split_once("''").map_or(v, |(_, rest)| rest);
            let decoded = url::form_urlencoded::parse(format!("x={enc}").as_bytes())
                .next()
                .map(|(_, v)| v.into_owned());
            if decoded.is_some() {
                return decoded;
            }
        } else if k == "filename" {
            plain = Some(v.trim_matches('"').to_string());
        }
    }
    plain
}

/// Keeps only the final path component and removes characters that are unsafe on Windows.
#[must_use]
pub fn sanitize_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches([' ', '.']).to_string();
    if cleaned.is_empty() {
        "download".to_string()
    } else {
        cleaned
    }
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    for i in 1.. {
        let candidate = dir.join(format!("{i}-{name}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_and_caps() {
        let base = Duration::from_millis(100);
        let cap = Duration::from_secs(1);
        let d0 = backoff_delay(base, 0, cap);
        assert!(d0 >= Duration::from_millis(50) && d0 <= Duration::from_millis(100));
        let d3 = backoff_delay(base, 3, cap);
        assert!(d3 >= Duration::from_millis(400) && d3 <= Duration::from_millis(800));
        assert!(backoff_delay(base, 30, cap) <= cap);
    }

    #[test]
    fn file_names_are_sanitized() {
        assert_eq!(sanitize_file_name("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_file_name("C:\\x\\a:b?.csv"), "a_b_.csv");
        assert_eq!(sanitize_file_name(".."), "download");
        assert_eq!(
            content_disposition_filename("attachment; filename=\"r.csv\""),
            Some("r.csv".into())
        );
        assert_eq!(
            content_disposition_filename(
                "attachment; filename=\"x\"; filename*=UTF-8''%E0%B8%9A.csv"
            ),
            Some("บ.csv".into())
        );
    }

    #[test]
    fn wire_encoding_matches_host_bridge() {
        let spec: HttpRequestSpec = serde_json::from_value(serde_json::json!({
            "reqId": 7, "scopeId": "s", "epoch": 1, "runId": 2, "api": "Mes", "endpoint": "scan",
            "method": "POST", "path": "/scans", "query": {}, "headers": {},
            "body": { "kind": "multipart", "parts": [
                { "kind": "json", "name": "meta", "value": { "a": 1 } },
                { "kind": "file", "name": "f", "fileId": "f-1" },
                { "kind": "files", "name": "g", "fileIds": ["f-2"] }
            ]},
            "responseKind": "json", "timeoutMs": 1000, "idempotent": false,
            "retry": { "max": 2, "backoffMs": 10 }, "auth": { "kind": "profile", "name": "mes" }
        }))
        .unwrap();
        assert_eq!(spec.req_id, 7);
        assert!(matches!(spec.body, HttpBodySpec::Multipart { ref parts } if parts.len() == 3));
        let err: HttpResult = Err(HttpError::Status {
            code: 503,
            body: "x".into(),
        });
        assert_eq!(
            result_to_wire(&err),
            serde_json::json!({ "ok": false, "error": { "tag": "Status", "code": 503, "body": "x" } })
        );
        assert_eq!(
            serde_json::to_value(HttpError::Timeout).unwrap(),
            serde_json::json!({ "tag": "Timeout" })
        );
    }
}
