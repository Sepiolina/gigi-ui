//! Tiny REST/SSE mock server for `gembarq-host` integration tests (RFC-001 §4.1, §13.5).
//!
//! Every route lives under `/api` (so tests can check the allowlist's path prefix) except the
//! package route `/pkg/app.gembarq.pkg`. State is shared so tests can assert what the server saw.
//!
//! | Route | Behavior |
//! |---|---|
//! | `ANY /api/echo` | JSON echo of method, path, query, selected headers and body |
//! | `POST /api/upload` | multipart summary: `[{name, file_name, content_type, size}]` |
//! | `ANY /api/flaky/{key}?fail=N&status=S` | first `N` calls per key return `S` (default 503) |
//! | `GET /api/count/{key}` | calls seen for a flaky key |
//! | `GET /api/slow?ms=N` | sleeps; counts completed vs dropped handler futures |
//! | `GET /api/status/{code}` | returns that status with body `status <code>` |
//! | `GET /api/redirect` | `302` to another host |
//! | `GET /api/download/{name}` | `attachment` bytes |
//! | `GET /api/big?bytes=N` | `N` bytes |
//! | `GET /api/sse?drop_after=N` | event stream from `Last-Event-ID + 1`; closes after `N` events |
//! | `/api/orders`, `/api/orders/{id}` | a normal REST resource that remembers changes, see [`orders`] |
//! | `GET /pkg/app.gembarq.pkg` | the package set with [`MockState::set_package`], with `ETag` |

mod orders;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{Multipart, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use serde_json::{Value, json};

/// What the server has seen, for assertions.
#[derive(Debug, Default)]
pub struct MockState {
    counts: Mutex<HashMap<String, u32>>,
    sse_last_ids: Mutex<Vec<Option<String>>>,
    orders: Mutex<orders::Orders>,
    package: Mutex<Option<(String, Vec<u8>)>>,
    package_gets: AtomicU32,
    /// `/api/slow` handlers that ran to completion.
    pub slow_completed: AtomicU32,
    /// `/api/slow` handlers dropped before completion (client went away).
    pub slow_dropped: AtomicU32,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl MockState {
    /// Calls seen for a flaky key.
    #[must_use]
    pub fn count(&self, key: &str) -> u32 {
        lock(&self.counts).get(key).copied().unwrap_or(0)
    }

    /// `Last-Event-ID` header of every SSE connection, in order.
    #[must_use]
    pub fn sse_last_ids(&self) -> Vec<Option<String>> {
        lock(&self.sse_last_ids).clone()
    }

    /// Serves `bytes` at `/pkg/app.gembarq.pkg` with `etag`.
    pub fn set_package(&self, etag: &str, bytes: Vec<u8>) {
        *lock(&self.package) = Some((etag.to_string(), bytes));
    }

    /// Package `GET`s served with a body (`200`).
    #[must_use]
    pub fn package_gets(&self) -> u32 {
        self.package_gets.load(Ordering::SeqCst)
    }
}

/// A running server.
#[derive(Debug, Clone)]
pub struct MockServer {
    /// Bound address.
    pub addr: SocketAddr,
    /// Shared state.
    pub state: Arc<MockState>,
}

impl MockServer {
    /// `http://127.0.0.1:<port>`.
    #[must_use]
    pub fn url(&self) -> String {
        format!("http://{}", self.addr)
    }
}

/// Starts the server on `127.0.0.1:0` in the current Tokio runtime.
pub async fn spawn() -> MockServer {
    spawn_on("127.0.0.1:0".parse().expect("valid addr")).await
}

/// Starts the server on `addr` in the current Tokio runtime.
pub async fn spawn_on(addr: SocketAddr) -> MockServer {
    let state = Arc::new(MockState::default());
    let app = router(Arc::clone(&state));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind mock server");
    let addr = listener.local_addr().expect("local addr");
    tokio::spawn(async move {
        axum::serve(listener, app).await.expect("mock server");
    });
    MockServer { addr, state }
}

/// The router (exposed for embedding).
pub fn router(state: Arc<MockState>) -> Router {
    Router::new()
        .route("/api/echo", any(echo))
        .route("/api/upload", post(upload))
        .route("/api/flaky/{key}", any(flaky))
        .route("/api/count/{key}", get(count))
        .route("/api/slow", get(slow))
        .route("/api/status/{code}", get(status))
        .route("/api/redirect", get(redirect))
        .route("/api/download/{name}", get(download))
        .route("/api/big", get(big))
        .route("/api/sse", get(sse))
        .route("/api/orders", get(orders::list).post(orders::add))
        .route(
            "/api/orders/{id}",
            get(orders::one)
                .patch(orders::change)
                .put(orders::change)
                .delete(orders::remove),
        )
        .route("/pkg/app.gembarq.pkg", get(package))
        .with_state(state)
}

const ECHO_HEADERS: [&str; 7] = [
    "if-match",
    "authorization",
    "x-api-key",
    "idempotency-key",
    "last-event-id",
    "content-type",
    "x-trace",
];

async fn echo(req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let bytes = axum::body::to_bytes(body, 1 << 20)
        .await
        .unwrap_or_default();
    let mut headers = serde_json::Map::new();
    for h in ECHO_HEADERS {
        if let Some(v) = parts.headers.get(h) {
            headers.insert(h.into(), Value::String(v.to_str().unwrap_or("").into()));
        }
    }
    let body: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    axum::Json(json!({
        "method": parts.method.as_str(),
        "path": parts.uri.path(),
        "query": parts.uri.query(),
        "headers": headers,
        "body": body,
    }))
    .into_response()
}

async fn upload(mut mp: Multipart) -> Response {
    let mut parts = Vec::new();
    while let Ok(Some(field)) = mp.next_field().await {
        let name = field.name().map(str::to_string);
        let file_name = field.file_name().map(str::to_string);
        let content_type = field.content_type().map(str::to_string);
        let data = field.bytes().await.unwrap_or_default();
        parts.push(json!({
            "name": name, "file_name": file_name, "content_type": content_type,
            "size": data.len(),
            "text": file_name.is_none().then(|| String::from_utf8_lossy(&data).into_owned()),
        }));
    }
    axum::Json(Value::Array(parts)).into_response()
}

async fn flaky(
    State(st): State<Arc<MockState>>,
    Path(key): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let n = {
        let mut c = lock(&st.counts);
        let e = c.entry(key).or_insert(0);
        *e += 1;
        *e
    };
    let fail: u32 = q.get("fail").and_then(|v| v.parse().ok()).unwrap_or(0);
    let code: u16 = q.get("status").and_then(|v| v.parse().ok()).unwrap_or(503);
    if n <= fail {
        let code = StatusCode::from_u16(code).unwrap_or(StatusCode::SERVICE_UNAVAILABLE);
        return (code, format!("failure {n}")).into_response();
    }
    axum::Json(json!({ "attempt": n })).into_response()
}

async fn count(State(st): State<Arc<MockState>>, Path(key): Path<String>) -> Response {
    axum::Json(json!({ "count": st.count(&key) })).into_response()
}

struct DropProbe {
    st: Arc<MockState>,
    done: bool,
}

impl Drop for DropProbe {
    fn drop(&mut self) {
        let counter = if self.done {
            &self.st.slow_completed
        } else {
            &self.st.slow_dropped
        };
        counter.fetch_add(1, Ordering::SeqCst);
    }
}

async fn slow(State(st): State<Arc<MockState>>, Query(q): Query<HashMap<String, u64>>) -> Response {
    let mut probe = DropProbe { st, done: false };
    tokio::time::sleep(Duration::from_millis(q.get("ms").copied().unwrap_or(1000))).await;
    probe.done = true;
    axum::Json(json!({ "slow": true })).into_response()
}

async fn status(Path(code): Path<u16>) -> Response {
    let sc = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_REQUEST);
    (sc, format!("status {code}")).into_response()
}

async fn redirect() -> Response {
    (
        StatusCode::FOUND,
        [(header::LOCATION, "http://evil.invalid/steal")],
    )
        .into_response()
}

async fn download(Path(name): Path<String>) -> Response {
    let body = format!("serial,result\nSN-1,PASS\n# {name}\n");
    (
        [
            (header::CONTENT_TYPE, "text/csv".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{name}\""),
            ),
        ],
        body,
    )
        .into_response()
}

async fn big(Query(q): Query<HashMap<String, usize>>) -> Response {
    let n = q.get("bytes").copied().unwrap_or(1024);
    Bytes::from(vec![b'x'; n]).into_response()
}

async fn sse(
    State(st): State<Arc<MockState>>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, u64>>,
) -> Response {
    let last = headers
        .get("last-event-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    lock(&st.sse_last_ids).push(last.clone());
    let start = last
        .and_then(|v| v.parse::<u64>().ok())
        .map_or(1, |v| v + 1);
    let drop_after = q.get("drop_after").copied().unwrap_or(3);
    let interval = Duration::from_millis(q.get("interval_ms").copied().unwrap_or(5));
    let stream = futures_util::stream::unfold(0u64, move |i| async move {
        if i > drop_after {
            return None;
        }
        let chunk = if i == 0 {
            "retry: 50\n: connected\n\n".to_string()
        } else {
            tokio::time::sleep(interval).await;
            let id = start + i - 1;
            format!("id: {id}\ndata: {{\"n\":{id}}}\n\n")
        };
        Some((Ok::<_, std::convert::Infallible>(Bytes::from(chunk)), i + 1))
    });
    (
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/event-stream"),
            ),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
        ],
        Body::from_stream(stream),
    )
        .into_response()
}

async fn package(State(st): State<Arc<MockState>>, headers: HeaderMap) -> Response {
    let Some((etag, bytes)) = lock(&st.package).clone() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let quoted = format!("\"{etag}\"");
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == quoted)
    {
        return StatusCode::NOT_MODIFIED.into_response();
    }
    st.package_gets.fetch_add(1, Ordering::SeqCst);
    (
        [
            (header::ETAG, quoted),
            (header::CONTENT_TYPE, "application/octet-stream".into()),
        ],
        bytes,
    )
        .into_response()
}
