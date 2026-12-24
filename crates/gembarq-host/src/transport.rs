//! The `ApiTransport` seam (RFC-001 §3.2, §11.7) and `DirectHttp`, its v1 implementation.
//!
//! The HTTP engine decides *what* to send (URL from the allowlist, body, retries). A transport
//! decides *how*: TLS, proxy and credential profile. `CeciMtls` will be another implementation
//! selected from `instancer.toml`, with no app change.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use futures_util::stream::BoxStream;
use futures_util::{StreamExt, TryStreamExt};
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::config::{ProfileConfig, TransportKind, resolve_secret};

/// A request ready to go on the wire. The URL has already passed the allowlist.
#[derive(Debug, Clone)]
pub struct PreparedRequest {
    /// HTTP method (upper case).
    pub method: String,
    /// Absolute URL.
    pub url: Url,
    /// Headers set by the app (already validated) and by the engine.
    pub headers: Vec<(String, String)>,
    /// Request body.
    pub body: PreparedBody,
    /// Credential profile to apply, if any.
    pub profile: Option<String>,
}

/// Request body. Files are referenced by path and streamed from disk when sent.
#[derive(Debug, Clone)]
pub enum PreparedBody {
    /// No body.
    Empty,
    /// In-memory body with its content type.
    Bytes {
        /// `Content-Type` header value.
        content_type: String,
        /// Body bytes.
        data: Bytes,
    },
    /// `multipart/form-data`.
    Multipart(Vec<MultipartPart>),
}

/// One `multipart/form-data` part.
#[derive(Debug, Clone)]
pub enum MultipartPart {
    /// A JSON part (`application/json`).
    Json {
        /// Field name.
        name: String,
        /// Serialized JSON.
        data: Bytes,
    },
    /// A plain value, sent as text without a content type, as a browser's form does (A-64).
    Text {
        /// Field name.
        name: String,
        /// The text.
        value: String,
    },
    /// A file part streamed from disk; its bytes never cross IPC (§10.4).
    File {
        /// Field name.
        name: String,
        /// File name sent in `Content-Disposition`.
        file_name: String,
        /// Host path.
        path: PathBuf,
        /// MIME type (default `application/octet-stream`).
        mime: Option<String>,
    },
}

/// Response head plus a streaming body.
pub struct TransportResponse {
    /// HTTP status code.
    pub status: u16,
    /// Response headers (lower-case names, repeated headers joined with `, `).
    pub headers: BTreeMap<String, String>,
    /// Body chunks.
    pub body: BoxStream<'static, Result<Bytes, TransportError>>,
}

impl std::fmt::Debug for TransportResponse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TransportResponse")
            .field("status", &self.status)
            .field("headers", &self.headers)
            .finish_non_exhaustive()
    }
}

/// Transport failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportError {
    /// Connect or read timed out.
    Timeout,
    /// Connection, TLS or protocol error.
    Network(String),
    /// The cancellation token fired.
    Cancelled,
    /// Instancer misconfiguration (unknown profile, missing secret, unreadable CA file).
    Config(String),
}

impl std::fmt::Display for TransportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Timeout => write!(f, "timed out"),
            Self::Network(m) | Self::Config(m) => write!(f, "{m}"),
            Self::Cancelled => write!(f, "cancelled"),
        }
    }
}

impl std::error::Error for TransportError {}

/// Sends prepared requests. Implementations must stop work when `cancel` fires.
#[async_trait]
pub trait ApiTransport: Send + Sync {
    /// Short description for logs and the Instancer "About" page.
    fn describe(&self) -> String;

    /// Sends `req` and returns the response head with a streaming body. Non-2xx statuses are
    /// responses, not errors. Redirects are not followed (a redirect could leave the allowlist).
    async fn send(
        &self,
        req: PreparedRequest,
        cancel: CancellationToken,
    ) -> Result<TransportResponse, TransportError>;
}

/// `DirectHttp`: reqwest + rustls (aws-lc-rs provider) with the OS trust store (`rustls-platform-verifier`, D-14),
/// direct connections unless a profile sets `proxy` (D-15), static headers, a bearer token or a user name and password from the
/// credential profile (D-17). There is no option to skip certificate verification.
#[derive(Debug, Clone)]
pub struct DirectHttp {
    default_client: reqwest::Client,
    profiles: BTreeMap<String, (ProfileConfig, reqwest::Client)>,
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("gembarq-instancer/", env!("CARGO_PKG_VERSION")))
}

impl DirectHttp {
    /// Builds one client per profile. Fails on an unreadable `ca_file` or an invalid proxy.
    pub fn new(profiles: &BTreeMap<String, ProfileConfig>) -> Result<Self, TransportError> {
        let default_client = client_builder()
            .build()
            .map_err(|e| TransportError::Config(format!("HTTP client: {e}")))?;
        let mut out = BTreeMap::new();
        for (name, p) in profiles {
            match p.transport {
                TransportKind::Direct => {}
            }
            let mut b = client_builder();
            if let Some(ca) = &p.ca_file {
                let pem = std::fs::read(ca).map_err(|e| {
                    TransportError::Config(format!(
                        "profile `{name}`: cannot read ca_file `{}`: {e}",
                        ca.display()
                    ))
                })?;
                let certs = reqwest::Certificate::from_pem_bundle(&pem).map_err(|e| {
                    TransportError::Config(format!("profile `{name}`: invalid ca_file: {e}"))
                })?;
                b = b.tls_certs_merge(certs);
            }
            if let Some(proxy) = &p.proxy {
                let px = reqwest::Proxy::all(proxy).map_err(|e| {
                    TransportError::Config(format!("profile `{name}`: invalid proxy: {e}"))
                })?;
                b = b.proxy(px);
            }
            let client = b
                .build()
                .map_err(|e| TransportError::Config(format!("profile `{name}`: {e}")))?;
            out.insert(name.clone(), (p.clone(), client));
        }
        Ok(Self {
            default_client,
            profiles: out,
        })
    }

    fn build(&self, req: PreparedRequest) -> Result<reqwest::RequestBuilder, TransportError> {
        let (client, profile) = match &req.profile {
            None => (&self.default_client, None),
            Some(name) => {
                let (p, c) = self.profiles.get(name).ok_or_else(|| {
                    TransportError::Config(format!("credential profile `{name}` is not defined"))
                })?;
                (c, Some((name, p)))
            }
        };
        let method = reqwest::Method::from_bytes(req.method.as_bytes())
            .map_err(|_| TransportError::Config(format!("invalid method `{}`", req.method)))?;
        let mut rb = client.request(method, req.url);
        for (k, v) in &req.headers {
            rb = rb.header(k, v);
        }
        if let Some((name, p)) = profile {
            for (k, v) in &p.headers {
                let value = resolve_secret(v)
                    .map_err(|e| TransportError::Config(format!("profile `{name}`: {e}")))?;
                rb = rb.header(k, value);
            }
            if let Some(b) = &p.bearer {
                let token = resolve_secret(b)
                    .map_err(|e| TransportError::Config(format!("profile `{name}`: {e}")))?;
                rb = rb.bearer_auth(token);
            }
            if let Some(b) = &p.basic {
                let secret = |v: &str| {
                    resolve_secret(v)
                        .map_err(|e| TransportError::Config(format!("profile `{name}`: {e}")))
                };
                rb = rb.basic_auth(secret(&b.user)?, Some(secret(&b.password)?));
            }
        }
        Ok(rb)
    }
}

async fn multipart_form(
    parts: Vec<MultipartPart>,
) -> Result<reqwest::multipart::Form, TransportError> {
    let mut form = reqwest::multipart::Form::new();
    for part in parts {
        form = match part {
            MultipartPart::Json { name, data } => {
                let p = reqwest::multipart::Part::stream(data)
                    .mime_str("application/json")
                    .map_err(|e| TransportError::Config(e.to_string()))?;
                form.part(name, p)
            }
            MultipartPart::Text { name, value } => form.text(name, value),
            MultipartPart::File {
                name,
                file_name,
                path,
                mime,
            } => {
                let file = tokio::fs::File::open(&path)
                    .await
                    .map_err(|e| TransportError::Network(format!("cannot open upload: {e}")))?;
                let len = file
                    .metadata()
                    .await
                    .map_err(|e| TransportError::Network(format!("cannot stat upload: {e}")))?
                    .len();
                let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(file));
                let p = reqwest::multipart::Part::stream_with_length(body, len)
                    .file_name(file_name)
                    .mime_str(mime.as_deref().unwrap_or("application/octet-stream"))
                    .map_err(|e| TransportError::Config(e.to_string()))?;
                form.part(name, p)
            }
        };
    }
    Ok(form)
}

fn map_reqwest(e: &reqwest::Error) -> TransportError {
    if e.is_timeout() {
        TransportError::Timeout
    } else {
        // Include the source chain: reqwest's top-level message is often just "error sending request".
        let mut msg = e.to_string();
        let mut src = std::error::Error::source(e);
        while let Some(s) = src {
            msg.push_str(": ");
            msg.push_str(&s.to_string());
            src = s.source();
        }
        TransportError::Network(msg)
    }
}

#[async_trait]
impl ApiTransport for DirectHttp {
    fn describe(&self) -> String {
        "direct (rustls, OS trust store)".to_string()
    }

    async fn send(
        &self,
        req: PreparedRequest,
        cancel: CancellationToken,
    ) -> Result<TransportResponse, TransportError> {
        let body = req.body.clone();
        let mut rb = self.build(req)?;
        rb = match body {
            PreparedBody::Empty => rb,
            PreparedBody::Bytes { content_type, data } => rb
                .header(reqwest::header::CONTENT_TYPE, content_type)
                .body(data),
            PreparedBody::Multipart(parts) => rb.multipart(multipart_form(parts).await?),
        };
        let resp = tokio::select! {
            r = rb.send() => r.map_err(|e| map_reqwest(&e))?,
            () = cancel.cancelled() => return Err(TransportError::Cancelled),
        };
        let mut headers: BTreeMap<String, String> = BTreeMap::new();
        for (k, v) in resp.headers() {
            let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
            headers
                .entry(k.as_str().to_string())
                .and_modify(|e| {
                    e.push_str(", ");
                    e.push_str(&v);
                })
                .or_insert(v);
        }
        let status = resp.status().as_u16();
        let body = resp
            .bytes_stream()
            .map_err(|e| map_reqwest(&e))
            .take_until(cancel.cancelled_owned())
            .boxed();
        Ok(TransportResponse {
            status,
            headers,
            body,
        })
    }
}

/// Shared transport handle.
pub type SharedTransport = Arc<dyn ApiTransport>;
