//! Shared fixtures for gembarq-host integration tests.

#![allow(dead_code, missing_docs)]

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use gembarq_host::http::{AuthSpec, HttpBodySpec, ResponseKind};
use gembarq_host::transport::{PreparedRequest, TransportError, TransportResponse};
use gembarq_host::{
    ApiTransport, DirectHttp, HttpEngine, HttpLimits, HttpRequestSpec, NetworkPolicy, ScopeRegistry,
};
use gembarq_mock_server::MockServer;
use gembarq_pkg::manifest::{
    ManifestApi, ManifestBaseUrl, ManifestCompiler, ManifestNetwork, ManifestPayload,
    ManifestRequires, ManifestTargets,
};
use gembarq_pkg::{DevKeyPair, Manifest, PackageFile, sign_package, tar};
use tokio_util::sync::CancellationToken;

/// RFC 8032 §7.1 TEST 1 secret key. Public test data, never a real key.
pub const TEST_SEED: [u8; 32] = [
    0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60, 0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c, 0xc4,
    0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19, 0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae, 0x7f, 0x60,
];

/// Counts how transport `send` futures ended.
#[derive(Debug, Default)]
pub struct SendProbe {
    /// Returned a response or a non-cancellation error.
    pub completed: AtomicU32,
    /// Returned `TransportError::Cancelled` (the transport dropped its request future).
    pub cancelled: AtomicU32,
    /// Dropped by the engine before returning.
    pub dropped: AtomicU32,
}

/// Wraps a transport and records what happens to each `send` future.
pub struct ProbeTransport {
    inner: Arc<dyn ApiTransport>,
    pub probe: Arc<SendProbe>,
}

struct Guard {
    probe: Arc<SendProbe>,
    done: bool,
}

impl Drop for Guard {
    fn drop(&mut self) {
        if !self.done {
            self.probe.dropped.fetch_add(1, Ordering::SeqCst);
        }
    }
}

#[async_trait::async_trait]
impl ApiTransport for ProbeTransport {
    fn describe(&self) -> String {
        self.inner.describe()
    }

    async fn send(
        &self,
        req: PreparedRequest,
        cancel: CancellationToken,
    ) -> Result<TransportResponse, TransportError> {
        let mut guard = Guard {
            probe: Arc::clone(&self.probe),
            done: false,
        };
        let r = self.inner.send(req, cancel).await;
        guard.done = true;
        if matches!(r, Err(TransportError::Cancelled)) {
            self.probe.cancelled.fetch_add(1, Ordering::SeqCst);
        } else {
            self.probe.completed.fetch_add(1, Ordering::SeqCst);
        }
        r
    }
}

pub struct Harness {
    pub probe: Arc<SendProbe>,
    pub server: MockServer,
    pub scopes: Arc<ScopeRegistry>,
    pub engine: Arc<HttpEngine>,
    pub temp: tempfile::TempDir,
}

/// Mock server + engine with API `Mock` at `<server>/api` and profile `mes`
/// (`X-Api-Key` from `GEMBARQ_HOST_TEST_KEY`, set by the harness).
pub async fn harness() -> Harness {
    harness_with(HttpLimits::default()).await
}

pub async fn harness_with(limits: HttpLimits) -> Harness {
    let server = gembarq_mock_server::spawn().await;
    let temp = tempfile::tempdir().unwrap();
    let scopes = Arc::new(ScopeRegistry::new(temp.path().join("scopes")));
    scopes.open("app", None).unwrap();
    let policy = NetworkPolicy::new([("Mock", format!("{}/api", server.url()))]).unwrap();
    let key_file = temp.path().join("mes.key");
    std::fs::write(&key_file, "k-123\n").unwrap();
    let mut profiles = BTreeMap::new();
    profiles.insert(
        "mes".to_string(),
        gembarq_host::config::ProfileConfig {
            headers: [(
                "X-Api-Key".to_string(),
                format!("file:{}", key_file.display()),
            )]
            .into(),
            ..Default::default()
        },
    );
    profiles.insert(
        "with_basic".to_string(),
        gembarq_host::config::ProfileConfig {
            basic: Some(gembarq_host::config::BasicAuth {
                user: "station-7".into(),
                password: format!("file:{}", key_file.display()),
            }),
            ..Default::default()
        },
    );
    let probe = Arc::new(SendProbe::default());
    let transport = Arc::new(ProbeTransport {
        inner: Arc::new(DirectHttp::new(&profiles).unwrap()),
        probe: Arc::clone(&probe),
    });
    let engine = Arc::new(HttpEngine::new(
        policy,
        transport,
        Arc::clone(&scopes),
        BTreeSet::from(["mes".to_string(), "with_basic".to_string()]),
        limits,
    ));
    Harness {
        probe,
        server,
        scopes,
        engine,
        temp,
    }
}

pub fn get(req_id: u64, path: &str) -> HttpRequestSpec {
    HttpRequestSpec {
        req_id,
        scope_id: "app".into(),
        epoch: 0,
        run_id: 0,
        api: "Mock".into(),
        endpoint: "test".into(),
        method: "GET".into(),
        path: path.into(),
        query: BTreeMap::new(),
        headers: BTreeMap::new(),
        body: HttpBodySpec::None,
        response_kind: ResponseKind::Json,
        timeout_ms: 5_000,
        idempotent: false,
        retry: None,
        auth: AuthSpec::None,
    }
}

/// Collects events from a sink closure.
#[derive(Clone)]
pub struct Collector<T>(pub Arc<Mutex<Vec<T>>>);

impl<T> Default for Collector<T> {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(Vec::new())))
    }
}

impl<T: Clone + Send + 'static> Collector<T> {
    pub fn sink(&self) -> Arc<dyn Fn(T) + Send + Sync> {
        let v = Arc::clone(&self.0);
        Arc::new(move |e| v.lock().unwrap().push(e))
    }

    pub fn items(&self) -> Vec<T> {
        self.0.lock().unwrap().clone()
    }

    /// Waits until `pred` holds for the collected items (or panics after `secs`).
    pub async fn wait_for(&self, secs: u64, what: &str, pred: impl Fn(&[T]) -> bool) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
        loop {
            if pred(&self.items()) {
                return;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "timed out waiting for {what}"
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
}

pub fn test_key() -> DevKeyPair {
    DevKeyPair::from_seed("dev", &TEST_SEED)
}

/// A signed package named `demo` with the given sequence and a marker in the payload.
pub fn package(sequence: u64, marker: &str) -> Vec<u8> {
    let mut entries = BTreeMap::new();
    entries.insert("ir.json".to_string(), br#"{"ir_version":1}"#.to_vec());
    entries.insert("assets/marker.txt".to_string(), marker.as_bytes().to_vec());
    package_with(sequence, &entries, |_| {})
}

/// A signed package named `demo` with the given payload entries; `edit` adjusts the manifest
/// before signing.
pub fn package_with(
    sequence: u64,
    entries: &BTreeMap<String, Vec<u8>>,
    edit: impl FnOnce(&mut Manifest),
) -> Vec<u8> {
    let payload = tar::write(entries).unwrap();
    let mut manifest = Manifest {
        context: "gembarq-pkg-v1".into(),
        artifact_type: "gembarq.app-bundle".into(),
        schema_version: 1,
        name: "demo".into(),
        version: "0.1.0".into(),
        sequence,
        created_at: "2026-12-16T08:53:05Z".into(),
        expires_at: None,
        payload: ManifestPayload {
            digest: gembarq_ir::blake3_digest(&payload),
            size: payload.len() as u64,
            media_type: "application/vnd.gembarq.bundle.v1+tar".into(),
        },
        compiler: ManifestCompiler {
            name: "gembarq-c".into(),
            version: "0.1.0".into(),
            ir_version: 1,
        },
        requires: ManifestRequires {
            runtime: ">=0.1.0, <0.2.0".into(),
            behaviors: vec![],
            host_capabilities: vec!["http".into()],
            config_keys: vec!["mes_base_url".into()],
            profiles: vec!["mes".into()],
        },
        network: ManifestNetwork {
            apis: vec![ManifestApi {
                name: "Mes".into(),
                base_url: ManifestBaseUrl::Config("mes_base_url".into()),
            }],
        },
        targets: ManifestTargets::default(),
    };
    edit(&mut manifest);
    let mut pkg = PackageFile {
        manifest: manifest.to_canonical_bytes(),
        signatures: vec![],
        payload,
    };
    sign_package(&mut pkg, &test_key()).unwrap();
    pkg.to_bytes()
}

pub fn marker(pkg: &gembarq_pkg::VerifiedPackage) -> String {
    let entries = tar::read(&pkg.payload).unwrap();
    String::from_utf8(entries["assets/marker.txt"].clone()).unwrap()
}
