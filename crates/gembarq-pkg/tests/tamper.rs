//! Tamper tests (RFC-001 §13.5, PR-10).

mod common;

use gembarq_pkg::framing::FramingError;
use gembarq_pkg::verify::accept;
use gembarq_pkg::{
    DevKeyEd25519, MemorySequenceStore, PackageFile, SignatureEntry, TrustedKeys, VerifyError,
    VerifyOptions, sign_package, verify,
};

fn policy() -> DevKeyEd25519 {
    DevKeyEd25519::new(TrustedKeys {
        keys: vec![common::test_key().trusted_key()],
    })
}

fn opts() -> VerifyOptions {
    VerifyOptions {
        now_unix: common::NOW,
        ..VerifyOptions::default()
    }
}

fn run(pkg: &PackageFile) -> Result<gembarq_pkg::VerifiedPackage, VerifyError> {
    verify(
        &pkg.to_bytes(),
        &policy(),
        &MemorySequenceStore::default(),
        &opts(),
    )
}

fn manifest_value(pkg: &PackageFile) -> serde_json::Value {
    serde_json::from_slice(&pkg.manifest).unwrap()
}

#[test]
fn accepts_untouched_package() {
    assert!(run(&common::vector_package()).is_ok());
}

#[test]
fn manifest_byte_flip_breaks_signature() {
    let mut pkg = common::vector_package();
    let pos = pkg.manifest.windows(4).position(|w| w == b"demo").unwrap();
    pkg.manifest[pos] = b'D';
    assert!(matches!(run(&pkg), Err(VerifyError::PolicyNotMet(_))));
}

#[test]
fn payload_byte_flip_breaks_digest() {
    let mut pkg = common::vector_package();
    pkg.payload[600] ^= 0x01;
    assert_eq!(run(&pkg).unwrap_err(), VerifyError::PayloadDigestMismatch);
    let mut pkg = common::vector_package();
    pkg.payload.push(0);
    assert_eq!(run(&pkg).unwrap_err(), VerifyError::PayloadSizeMismatch);
}

#[test]
fn non_canonical_manifest_is_rejected_even_when_signed() {
    let good = common::vector_package();
    // Whitespace, reordered keys, escaped characters, duplicate keys and floats.
    let pretty = serde_json::to_vec_pretty(&manifest_value(&good)).unwrap();
    let text = String::from_utf8(good.manifest.clone()).unwrap();
    let escaped = text.replacen("\"demo\"", "\"d\\u0065mo\"", 1);
    let duplicate = text.replacen(
        "{\"artifact_type\"",
        "{\"name\":\"evil\",\"artifact_type\"",
        1,
    );
    let float = text.replacen("\"sequence\":12", "\"sequence\":12.0", 1);
    for bytes in [
        pretty,
        escaped.into_bytes(),
        duplicate.into_bytes(),
        float.into_bytes(),
    ] {
        let pkg = common::signed_raw(bytes, good.payload.clone());
        assert!(
            matches!(run(&pkg), Err(VerifyError::NonCanonicalManifest(_))),
            "{}",
            String::from_utf8_lossy(&pkg.manifest)
        );
    }
}

#[test]
fn wrong_context_or_type_is_rejected_even_when_signed() {
    let good = common::vector_package();
    for (field, value) in [
        ("context", "gembarq-pkg-v2"),
        ("artifact_type", "other.bundle"),
    ] {
        let mut v = manifest_value(&good);
        v[field] = serde_json::Value::String(value.into());
        let bytes = gembarq_ir::to_jcs_value(&v).unwrap().into_bytes();
        let err = run(&common::signed_raw(bytes, good.payload.clone())).unwrap_err();
        match field {
            "context" => assert_eq!(err, VerifyError::WrongContext(value.into())),
            _ => assert_eq!(err, VerifyError::WrongArtifactType(value.into())),
        }
    }
}

#[test]
fn unknown_alg_and_unknown_key_are_skipped() {
    let mut pkg = common::vector_package();
    pkg.signatures.insert(
        0,
        SignatureEntry {
            alg: "ML-DSA-65".into(),
            key_id: "ceci:0011223344556677".into(),
            sig: "AAAA".into(),
        },
    );
    sign_package(&mut pkg, &common::other_key()).unwrap();
    let verified = run(&pkg).unwrap();
    assert_eq!(verified.valid_signatures.len(), 1);

    // Only skipped signatures left: the policy fails.
    pkg.signatures
        .retain(|s| s.key_id != common::test_key().key_id);
    assert!(matches!(run(&pkg), Err(VerifyError::PolicyNotMet(_))));
}

#[test]
fn signature_from_other_key_under_trusted_id_fails() {
    let mut pkg = common::vector_package();
    let forged = common::other_key().sign_b64(&pkg.manifest).unwrap();
    pkg.signatures[0].sig = forged;
    assert!(matches!(run(&pkg), Err(VerifyError::PolicyNotMet(_))));
}

#[test]
fn downgrade_is_rejected_unless_allowed() {
    let payload = common::vector_payload();
    let make = |seq| {
        let m = common::vector_manifest(&payload, seq);
        common::signed_raw(m.to_canonical_bytes(), payload.clone()).to_bytes()
    };
    let mut store = MemorySequenceStore::default();
    let v12 = verify(&make(12), &policy(), &store, &opts()).unwrap();
    accept(&mut store, &v12).unwrap();
    assert!(
        verify(&make(12), &policy(), &store, &opts()).is_ok(),
        "same sequence is allowed"
    );
    assert!(verify(&make(13), &policy(), &store, &opts()).is_ok());
    assert_eq!(
        verify(&make(11), &policy(), &store, &opts()).unwrap_err(),
        VerifyError::Downgrade {
            name: "demo".into(),
            sequence: 11,
            last_accepted: 12
        }
    );
    let allow = VerifyOptions {
        allow_downgrade: true,
        ..opts()
    };
    assert!(verify(&make(11), &policy(), &store, &allow).is_ok());
}

#[test]
fn expired_package_is_rejected() {
    let payload = common::vector_payload();
    let mut m = common::vector_manifest(&payload, 1);
    m.expires_at = Some("2026-12-16T00:00:00Z".into());
    let pkg = common::signed_raw(m.to_canonical_bytes(), payload.clone());
    assert_eq!(
        run(&pkg).unwrap_err(),
        VerifyError::Expired("2026-12-16T00:00:00Z".into())
    );
    m.expires_at = Some("2027-01-01T00:00:00Z".into());
    assert!(run(&common::signed_raw(m.to_canonical_bytes(), payload)).is_ok());
}

#[test]
fn truncated_file_is_rejected() {
    let bytes = common::vector_package().to_bytes();
    let err = verify(
        &bytes[..bytes.len() - 3],
        &policy(),
        &MemorySequenceStore::default(),
        &opts(),
    );
    assert_eq!(
        err.unwrap_err(),
        VerifyError::Framing(FramingError::Truncated("payload"))
    );
}

#[cfg(feature = "dev-unsigned")]
#[test]
fn dev_unsigned_accepts_zero_signatures_but_still_checks_the_rest() {
    use gembarq_pkg::{DevUnsigned, TrustLevel};
    let policy = DevUnsigned::for_env(None).unwrap();
    let mut pkg = common::vector_package();
    pkg.signatures.clear();
    let store = MemorySequenceStore::default();
    let ok = verify(&pkg.to_bytes(), &policy, &store, &opts()).unwrap();
    assert_eq!(ok.trust_level, TrustLevel::DevUnsigned);
    pkg.payload[600] ^= 1;
    assert_eq!(
        verify(&pkg.to_bytes(), &policy, &store, &opts()).unwrap_err(),
        VerifyError::PayloadDigestMismatch
    );
    assert_eq!(
        DevUnsigned::for_env(Some("production")).unwrap_err(),
        VerifyError::DevUnsignedRefused
    );
    assert!(DevUnsigned::for_env(Some("dev")).is_ok());
}
