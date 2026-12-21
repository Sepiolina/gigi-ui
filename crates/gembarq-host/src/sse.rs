//! Server-sent events for `HttpStream` (RFC-001 §4.3, §10.3): a small parser over the transport's
//! byte stream, with reconnect, `retry:` and `Last-Event-ID`.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::http::{AuthSpec, HttpEngine, HttpError, lock, transport_error};

/// `SseSpec` from the webview.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SseSpec {
    /// Stream id, used by `sse_close`.
    pub stream_id: u64,
    /// Owning scope.
    pub scope_id: String,
    /// Scope epoch (informational).
    #[serde(default)]
    pub epoch: u64,
    /// Declared API name.
    pub api: String,
    /// Endpoint name (for logs).
    pub endpoint: String,
    /// Path relative to the API base.
    pub path: String,
    /// Query parameters.
    #[serde(default)]
    pub query: BTreeMap<String, String>,
    /// App-supplied headers.
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Authentication.
    pub auth: AuthSpec,
}

/// Event sent to the webview on the stream's channel.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SseEvent {
    /// Connected (sent again after every reconnect).
    Open,
    /// A dispatched event. `data` is parsed as JSON when possible, else kept as a string.
    Message {
        /// Payload.
        data: Value,
        /// `id:` field, if any.
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        /// `event:` field when it is not the default `message`.
        #[serde(skip_serializing_if = "Option::is_none")]
        event: Option<String>,
    },
    /// The connection failed or dropped; a reconnect follows unless the stream is closed.
    Error {
        /// The error.
        error: HttpError,
    },
    /// The stream ended for good (`sse_close`, scope close, or a non-retryable status).
    Closed,
}

/// Receives events for one stream (a Tauri `Channel` in Instancer, a closure in tests).
pub type SseSink = Arc<dyn Fn(SseEvent) + Send + Sync>;

/// Reconnect timing.
#[derive(Debug, Clone, Copy)]
pub struct SseOptions {
    /// Delay before reconnecting when the server sent no `retry:`.
    pub default_retry: Duration,
    /// Upper bound for the reconnect delay (server `retry:` included).
    pub max_retry: Duration,
}

impl Default for SseOptions {
    fn default() -> Self {
        Self {
            default_retry: Duration::from_secs(3),
            max_retry: Duration::from_secs(60),
        }
    }
}

/// One parsed event block.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParsedEvent {
    /// `event:` (default `message`).
    pub event: Option<String>,
    /// Joined `data:` lines.
    pub data: String,
    /// `id:` if present in this block.
    pub id: Option<String>,
}

/// Incremental SSE parser (WHATWG `text/event-stream` rules).
#[derive(Debug, Default)]
pub struct SseParser {
    buf: Vec<u8>,
    event: Option<String>,
    data: Vec<String>,
    id: Option<String>,
    saw_data: bool,
    /// Last `id:` seen on the connection (survives reconnects via `Last-Event-ID`).
    pub last_event_id: Option<String>,
    /// Last valid `retry:` value.
    pub retry: Option<Duration>,
}

impl SseParser {
    /// Feeds bytes and returns the events completed by them.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<ParsedEvent> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n' || b == b'\r') {
            // A lone `\r` at the end of the buffer may be the first half of `\r\n`.
            if self.buf[pos] == b'\r' && pos + 1 == self.buf.len() {
                break;
            }
            let line: Vec<u8> = self.buf[..pos].to_vec();
            let skip = if self.buf[pos] == b'\r' && self.buf.get(pos + 1) == Some(&b'\n') {
                2
            } else {
                1
            };
            self.buf.drain(..pos + skip);
            let line = String::from_utf8_lossy(&line).into_owned();
            if let Some(ev) = self.line(&line) {
                out.push(ev);
            }
        }
        out
    }

    fn line(&mut self, line: &str) -> Option<ParsedEvent> {
        if line.is_empty() {
            let ev = if self.saw_data {
                Some(ParsedEvent {
                    event: self.event.take(),
                    data: self.data.join("\n"),
                    id: self.id.take(),
                })
            } else {
                None
            };
            self.event = None;
            self.data.clear();
            self.id = None;
            self.saw_data = false;
            return ev;
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "event" => self.event = Some(value.to_string()).filter(|v| v != "message"),
            "data" => {
                self.data.push(value.to_string());
                self.saw_data = true;
            }
            "id" if !value.contains('\0') => {
                self.id = Some(value.to_string());
                self.last_event_id = Some(value.to_string()).filter(|v| !v.is_empty());
            }
            "retry" => {
                if let Ok(ms) = value.parse::<u64>() {
                    self.retry = Some(Duration::from_millis(ms));
                }
            }
            _ => {}
        }
        None
    }

    /// Clears a partially received event (after a disconnect). Keeps `last_event_id`/`retry`.
    pub fn reset_connection(&mut self) {
        self.buf.clear();
        self.event = None;
        self.data.clear();
        self.id = None;
        self.saw_data = false;
    }
}

fn to_message(ev: ParsedEvent) -> SseEvent {
    let data = serde_json::from_str(&ev.data).unwrap_or(Value::String(ev.data));
    SseEvent::Message {
        data,
        id: ev.id,
        event: ev.event,
    }
}

impl HttpEngine {
    /// `sse_open`: validates the request against the allowlist, then runs the stream in a
    /// background task until `sse_close`, scope close, or a non-retryable status. Validation
    /// errors are returned directly and nothing is spawned.
    pub fn sse_open(
        self: &Arc<Self>,
        spec: SseSpec,
        sink: SseSink,
        opts: SseOptions,
    ) -> Result<(), HttpError> {
        let cancel = self
            .scopes
            .child_token(&spec.scope_id)
            .map_err(|e| HttpError::Denied {
                message: e.to_string(),
            })?;
        let mut head = self.prepare_head(
            "GET",
            &spec.api,
            &spec.path,
            &spec.query,
            &spec.headers,
            &spec.auth,
        )?;
        head.headers
            .push(("Accept".to_string(), "text/event-stream".to_string()));
        head.headers
            .push(("Cache-Control".to_string(), "no-cache".to_string()));
        static GENERATION: AtomicU64 = AtomicU64::new(0);
        let generation = GENERATION.fetch_add(1, Ordering::Relaxed);
        if let Some((_, old)) =
            lock(&self.streams).insert(spec.stream_id, (generation, cancel.clone()))
        {
            old.cancel();
        }
        let engine = Arc::clone(self);
        tokio::spawn(async move {
            engine.run_sse(head, &sink, &cancel, opts).await;
            sink(SseEvent::Closed);
            let mut streams = lock(&engine.streams);
            if streams
                .get(&spec.stream_id)
                .is_some_and(|(g, _)| *g == generation)
            {
                streams.remove(&spec.stream_id);
            }
        });
        Ok(())
    }

    /// `sse_close`: stops a stream; the sink receives `Closed`. Unknown ids are ignored.
    pub fn sse_close(&self, stream_id: u64) {
        if let Some((_, t)) = lock(&self.streams).remove(&stream_id) {
            t.cancel();
        }
    }

    /// Number of open streams (for tests and diagnostics).
    #[must_use]
    pub fn stream_count(&self) -> usize {
        lock(&self.streams).len()
    }

    async fn run_sse(
        &self,
        head: crate::transport::PreparedRequest,
        sink: &SseSink,
        cancel: &CancellationToken,
        opts: SseOptions,
    ) {
        let mut parser = SseParser::default();
        let mut failures = 0u32;
        loop {
            let mut req = head.clone();
            if let Some(id) = &parser.last_event_id {
                req.headers.push(("Last-Event-ID".to_string(), id.clone()));
            }
            let outcome = self.transport.send(req, cancel.child_token()).await;
            if cancel.is_cancelled() {
                return;
            }
            let retry_after_error = match outcome {
                Err(e) => {
                    sink(SseEvent::Error {
                        error: transport_error(e),
                    });
                    true
                }
                Ok(resp) if resp.status == 204 => return,
                Ok(resp) if !(200..300).contains(&resp.status) => {
                    let code = resp.status;
                    sink(SseEvent::Error {
                        error: HttpError::Status {
                            code,
                            body: String::new(),
                        },
                    });
                    // Client errors are permanent, except timeouts and rate limits.
                    if (400..500).contains(&code) && code != 408 && code != 429 {
                        return;
                    }
                    true
                }
                Ok(mut resp) => {
                    failures = 0;
                    sink(SseEvent::Open);
                    parser.reset_connection();
                    let mut error = None;
                    while let Some(chunk) = resp.body.next().await {
                        match chunk {
                            Ok(bytes) => {
                                for ev in parser.feed(&bytes) {
                                    sink(to_message(ev));
                                }
                            }
                            Err(e) => {
                                error = Some(e);
                                break;
                            }
                        }
                    }
                    if cancel.is_cancelled() {
                        return;
                    }
                    sink(SseEvent::Error {
                        error: error.map_or(
                            HttpError::Network {
                                message: "event stream ended".to_string(),
                            },
                            transport_error,
                        ),
                    });
                    false
                }
            };
            if retry_after_error {
                failures = failures.saturating_add(1);
            }
            let base = parser.retry.unwrap_or(opts.default_retry);
            let delay = base
                .checked_mul(1u32 << failures.saturating_sub(1).min(6))
                .unwrap_or(opts.max_retry)
                .min(opts.max_retry);
            tokio::select! {
                () = tokio::time::sleep(delay) => {}
                () = cancel.cancelled() => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fields_and_line_endings() {
        let mut p = SseParser::default();
        let evs = p.feed(b": comment\nretry: 250\nid: 1\ndata: {\"a\":1}\n\nevent: ping\r\ndata: x\r\ndata: y\r\n\r");
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].data, "{\"a\":1}");
        assert_eq!(evs[0].id.as_deref(), Some("1"));
        assert_eq!(p.retry, Some(Duration::from_millis(250)));
        // The trailing `\r` may be half of `\r\n`; the event completes on the next byte.
        let evs = p.feed(b"\n");
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].event.as_deref(), Some("ping"));
        assert_eq!(evs[0].data, "x\ny");
        assert_eq!(p.last_event_id.as_deref(), Some("1"));
        // Split across chunks; blocks without data are not dispatched.
        assert!(p.feed(b"id: 2\n\ndata: hel").is_empty());
        let evs = p.feed(b"lo\n\n");
        assert_eq!(evs[0].data, "hello");
        assert_eq!(p.last_event_id.as_deref(), Some("2"));
        assert_eq!(
            to_message(evs[0].clone()),
            SseEvent::Message {
                data: Value::String("hello".into()),
                id: None,
                event: None
            }
        );
    }

    #[test]
    fn event_wire_shape() {
        assert_eq!(
            serde_json::to_value(SseEvent::Message {
                data: serde_json::json!({"n": 1}),
                id: Some("9".into()),
                event: None
            })
            .unwrap(),
            serde_json::json!({ "kind": "message", "data": { "n": 1 }, "id": "9" })
        );
        assert_eq!(
            serde_json::to_value(SseEvent::Closed).unwrap(),
            serde_json::json!({ "kind": "closed" })
        );
    }
}
