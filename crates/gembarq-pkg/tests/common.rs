//! Shared fixtures for gembarq-pkg integration tests.

#![allow(dead_code, missing_docs)]

use std::collections::BTreeMap;

use gembarq_pkg::manifest::{
    ManifestApi, ManifestBaseUrl, ManifestCompiler, ManifestNetwork, ManifestPayload,
    ManifestRequires, ManifestTargets,
};
use gembarq_pkg::{DevKeyPair, Manifest, PackageFile, sign_package, tar};

/// RFC 8032 §7.1 TEST 1 secret key. Public test data, never a real key.
pub const TEST_SEED_HEX: &str = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";

/// A second, untrusted test seed.
pub const OTHER_SEED: [u8; 32] = [0x42; 32];

/// Fixed "now" for expiry checks: 2026-12-17T00:00:00Z.
pub const NOW: i64 = 1_797_465_600;

pub fn seed(hex: &str) -> [u8; 32] {
    let bytes: Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    bytes.try_into().unwrap()
}

pub fn test_key() -> DevKeyPair {
    DevKeyPair::from_seed("dev", &seed(TEST_SEED_HEX))
}

pub fn other_key() -> DevKeyPair {
    DevKeyPair::from_seed("dev", &OTHER_SEED)
}

/// Fixed payload: a tiny deterministic tar.
pub fn vector_payload() -> Vec<u8> {
    let mut entries = BTreeMap::new();
    entries.insert("ir.json".to_string(), br#"{"ir_version":1}"#.to_vec());
    entries.insert(
        "source/demo.gembarq".to_string(),
        b"app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n".to_vec(),
    );
    tar::write(&entries).unwrap()
}

/// Fixed manifest for `payload`.
pub fn vector_manifest(payload: &[u8], sequence: u64) -> Manifest {
    Manifest {
        context: "gembarq-pkg-v1".into(),
        artifact_type: "gembarq.app-bundle".into(),
        schema_version: 1,
        name: "demo".into(),
        version: "0.1.0".into(),
        sequence,
        created_at: "2026-12-16T08:53:05Z".into(),
        expires_at: None,
        payload: ManifestPayload {
            digest: gembarq_ir::blake3_digest(payload),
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
            behaviors: vec!["Timer@1".into()],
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
    }
}

/// Golden vector 1: fixed manifest + payload, signed with the RFC 8032 test key.
pub fn vector_package() -> PackageFile {
    let payload = vector_payload();
    let manifest = vector_manifest(&payload, 12);
    let mut pkg = PackageFile {
        manifest: manifest.to_canonical_bytes(),
        signatures: vec![],
        payload,
    };
    sign_package(&mut pkg, &test_key()).unwrap();
    pkg
}

/// Signs arbitrary manifest bytes (used to build hostile packages with valid signatures).
pub fn signed_raw(manifest: Vec<u8>, payload: Vec<u8>) -> PackageFile {
    let mut pkg = PackageFile {
        manifest,
        signatures: vec![],
        payload,
    };
    sign_package(&mut pkg, &test_key()).unwrap();
    pkg
}
