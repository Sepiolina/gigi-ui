//! CLI integration tests for `gembarq-c build` and `gembarq-c schema`.

use std::path::PathBuf;
use std::process::Command;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

#[test]
fn cli_build_emits_canonical_ir_and_digest_for_reference_apps() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    for rel in [
        "examples/mes_station_rest.gembarq",
        "examples/tool_batch_processor.gembarq",
    ] {
        let json_out = Command::new(bin)
            .current_dir(repo_root())
            .args(["build", "--deny-warnings", rel])
            .output()
            .expect("run gembarq-c build");
        assert!(
            json_out.status.success(),
            "gembarq-c build failed on {rel}:\n{}",
            String::from_utf8_lossy(&json_out.stderr)
        );
        let canonical = String::from_utf8(json_out.stdout).expect("UTF-8 IR JSON");
        assert!(canonical.starts_with('{') && canonical.ends_with('}'));
        assert!(!canonical.contains('\n'), "JCS must be single-line");

        let digest_out = Command::new(bin)
            .current_dir(repo_root())
            .args(["build", "--deny-warnings", "--digest", rel])
            .output()
            .expect("run gembarq-c build --digest");
        assert!(digest_out.status.success());
        let digest = String::from_utf8(digest_out.stdout)
            .expect("UTF-8 digest")
            .trim()
            .to_string();
        assert_eq!(digest, gembarq_ir::blake3_digest(canonical.as_bytes()));
    }
}

#[test]
fn cli_build_fails_on_invalid_fixture() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let out = Command::new(bin)
        .current_dir(repo_root())
        .args([
            "build",
            "tests/fixtures/sema/fail_e3001_exhaustiveness.gembarq",
        ])
        .output()
        .expect("run gembarq-c build on failing fixture");
    assert!(!out.status.success());
    assert!(out.stdout.is_empty());
}

#[test]
fn cli_schema_emits_valid_json_schema() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let out = Command::new(bin)
        .arg("schema")
        .output()
        .expect("run gembarq-c schema");
    assert!(out.status.success());
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).expect("valid JSON schema");
    assert_eq!(val["title"], "IrApp");
}
