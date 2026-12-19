//! Golden test vectors shared with the CECI team (RFC-001 §11.4).
//!
//! Regenerate with `GEMBARQ_BLESS=1 cargo test -p gembarq-pkg --test golden_vectors`.

mod common;

use std::path::PathBuf;

use gembarq_pkg::framing::signatures_json;
use gembarq_pkg::{
    DevKeyEd25519, MemorySequenceStore, TrustLevel, TrustedKeys, VerifyOptions, verify,
};

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("vectors")
}

fn check(name: &str, actual: &[u8]) {
    let path = dir().join(name);
    if std::env::var_os("GEMBARQ_BLESS").is_some() {
        std::fs::write(&path, actual).unwrap();
        return;
    }
    let expected = std::fs::read(&path).unwrap_or_else(|e| {
        panic!(
            "missing vector {}: {e} (run with GEMBARQ_BLESS=1)",
            path.display()
        )
    });
    assert!(
        expected == actual,
        "golden vector {name} changed; the envelope must stay byte-stable"
    );
}

#[test]
fn vector1_bytes_are_stable() {
    let pkg = common::vector_package();
    let key = common::test_key();
    check("vector1.manifest.jcs", &pkg.manifest);
    check("vector1.payload.tar", &pkg.payload);
    check("vector1.signatures.json", &signatures_json(&pkg.signatures));
    check("vector1.pkg", &pkg.to_bytes());
    let mut trusted = TrustedKeys {
        keys: vec![key.trusted_key()],
    }
    .to_toml();
    trusted.insert_str(0, "# TEST ONLY: RFC 8032 §7.1 TEST 1 public key.\n");
    check("vector1.trusted_keys.toml", trusted.as_bytes());
}

#[test]
fn vector1_verifies_from_disk() {
    if std::env::var_os("GEMBARQ_BLESS").is_some() {
        return; // files are being rewritten by the other test
    }
    let bytes = std::fs::read(dir().join("vector1.pkg")).unwrap();
    let toml = std::fs::read_to_string(dir().join("vector1.trusted_keys.toml")).unwrap();
    let policy = DevKeyEd25519::new(TrustedKeys::from_toml(&toml).unwrap());
    let opts = VerifyOptions {
        now_unix: common::NOW,
        ..VerifyOptions::default()
    };
    let verified = verify(&bytes, &policy, &MemorySequenceStore::default(), &opts).unwrap();
    assert_eq!(verified.trust_level, TrustLevel::DevSigned);
    assert_eq!(verified.manifest.sequence, 12);
    assert_eq!(verified.valid_signatures.len(), 1);
    assert_eq!(
        verified.valid_signatures[0].key_id,
        common::test_key().key_id
    );
}
