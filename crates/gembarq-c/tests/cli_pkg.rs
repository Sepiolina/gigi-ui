//! CLI integration tests for `keygen`, `pack`, `sign`, `verify` and `inspect` (PR-10).

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_gembarq-c"))
        .current_dir(repo_root())
        .env("SOURCE_DATE_EPOCH", "1797411185")
        .env_remove("GEMBARQ_ENV")
        .args(args)
        .output()
        .expect("run gembarq-c")
}

fn ok(args: &[&str]) -> String {
    let out = run(args);
    assert!(
        out.status.success(),
        "gembarq-c {args:?} failed:\n{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("gembarq-cli-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn s(p: &Path) -> &str {
    p.to_str().unwrap()
}

#[test]
fn keygen_pack_sign_verify_round_trip() {
    let dir = temp_dir("roundtrip");
    let keys = dir.join("keys");
    let out = ok(&["keygen", "--out-dir", s(&keys), "--name", "ci"]);
    assert!(out.contains("key_id  dev:"));
    let secret = keys.join("ci.ed25519");
    let trusted = keys.join("ci.trusted_keys.toml");
    assert!(
        run(&["keygen", "--out-dir", s(&keys), "--name", "ci"])
            .status
            .code()
            == Some(1)
    );

    let pkg = dir.join("mes.gembarq.pkg");
    ok(&[
        "pack",
        "--sequence",
        "5",
        "--out",
        s(&pkg),
        "examples/mes_station_rest.gembarq",
    ]);
    // Unsigned package fails the dev-key policy, then passes once signed.
    assert_eq!(
        run(&["verify", "--trusted-keys", s(&trusted), s(&pkg)])
            .status
            .code(),
        Some(1)
    );
    ok(&["sign", "--key", s(&secret), s(&pkg)]);
    let store = dir.join("seq.json");
    let out = ok(&[
        "verify",
        "--trusted-keys",
        s(&trusted),
        "--sequence-store",
        s(&store),
        "--record",
        s(&pkg),
    ]);
    assert!(
        out.starts_with("OK mes_station_rest 0.1.0 sequence=5 [DEV-SIGNED"),
        "{out}"
    );

    // Lower sequence is rejected against the recorded high-water mark.
    let old = dir.join("old.gembarq.pkg");
    ok(&[
        "pack",
        "--sequence",
        "4",
        "--key",
        s(&secret),
        "--out",
        s(&old),
        "examples/mes_station_rest.gembarq",
    ]);
    let rejected = run(&[
        "verify",
        "--trusted-keys",
        s(&trusted),
        "--sequence-store",
        s(&store),
        s(&old),
    ]);
    assert_eq!(rejected.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&rejected.stderr).contains("downgrade rejected"));
    ok(&[
        "verify",
        "--trusted-keys",
        s(&trusted),
        "--sequence-store",
        s(&store),
        "--allow-downgrade",
        s(&old),
    ]);

    let json = ok(&["inspect", "--json", s(&pkg)]);
    let doc: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(doc["verified"], false);
    assert_eq!(doc["manifest"]["context"], "gembarq-pkg-v1");
    let paths: Vec<&str> = doc["payload_entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["ir.json", "source/mes_station_rest.gembarq"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn pack_is_reproducible_and_respects_no_source() {
    let dir = temp_dir("repro");
    let a = dir.join("a.gembarq.pkg");
    let b = dir.join("b.gembarq.pkg");
    for out in [&a, &b] {
        ok(&[
            "pack",
            "--sequence",
            "1",
            "--no-source",
            "--out",
            s(out),
            "examples/tool_batch_processor.gembarq",
        ]);
    }
    assert_eq!(std::fs::read(&a).unwrap(), std::fs::read(&b).unwrap());
    let doc: serde_json::Value = serde_json::from_str(&ok(&["inspect", "--json", s(&a)])).unwrap();
    assert_eq!(doc["payload_entries"].as_array().unwrap().len(), 1);
    assert_eq!(doc["manifest"]["created_at"], "2026-12-16T08:53:05Z");
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(feature = "dev-unsigned")]
/// A-56: the `assets` folder next to the app goes along without asking; `--assets` names another.
#[test]
fn pack_takes_the_assets_folder_next_to_the_app() {
    let dir = temp_dir("assets");
    let app = "examples/work_instructions/work_instructions.gembarq";
    let pkg = dir.join("a.gembarq.pkg");
    let out = ok(&["pack", "--sequence", "1", "--out", s(&pkg), app]);
    assert!(out.contains(" assets=2 "), "{out}");
    let other = dir.join("other");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("logo.png"), b"x").unwrap();
    std::fs::write(other.join(".hidden"), b"x").unwrap();
    let out = ok(&[
        "pack",
        "--sequence",
        "1",
        "--assets",
        s(&other),
        "--out",
        s(&pkg),
        app,
    ]);
    assert!(out.contains(" assets=1 "), "{out}");
    let missing = dir.join("nowhere");
    let out = run(&[
        "pack",
        "--sequence",
        "1",
        "--assets",
        s(&missing),
        "--out",
        s(&pkg),
        app,
    ]);
    assert!(!out.status.success());
}

#[test]
fn verify_dev_unsigned_is_refused_in_production() {
    let dir = temp_dir("prod");
    let pkg = dir.join("t.gembarq.pkg");
    ok(&[
        "pack",
        "--sequence",
        "1",
        "--out",
        s(&pkg),
        "examples/tool_batch_processor.gembarq",
    ]);
    let out = ok(&["verify", "--dev-unsigned", s(&pkg)]);
    assert!(out.contains("[UNSIGNED DEV PACKAGE]"), "{out}");
    let prod = Command::new(env!("CARGO_BIN_EXE_gembarq-c"))
        .current_dir(repo_root())
        .env("GEMBARQ_ENV", "production")
        .args(["verify", "--dev-unsigned", s(&pkg)])
        .output()
        .unwrap();
    assert_eq!(prod.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&prod.stderr).contains("GEMBARQ_ENV=production"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn pack_requires_sequence_and_valid_name() {
    assert_eq!(
        run(&["pack", "examples/tool_batch_processor.gembarq"])
            .status
            .code(),
        Some(2)
    );
    let bad = run(&[
        "pack",
        "--sequence",
        "1",
        "--name",
        "Bad Name",
        "examples/tool_batch_processor.gembarq",
    ]);
    assert_eq!(bad.status.code(), Some(1));
}
