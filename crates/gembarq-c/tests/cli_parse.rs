//! CLI integration tests for `gembarq-c parse [--dump-cst]`.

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
fn cli_parse_dump_cst_succeeds_on_reference_apps() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    for example in [
        "examples/mes_station_rest.gembarq",
        "examples/tool_batch_processor.gembarq",
    ] {
        let path = repo_root().join(example);
        let out = Command::new(bin)
            .args(["parse", "--dump-cst"])
            .arg(&path)
            .output()
            .expect("run gembarq-c");
        assert!(
            out.status.success(),
            "gembarq-c parse failed for {example}:\nstderr: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.starts_with("SOURCE_FILE@0.."));
        assert!(!stdout.contains("--- errors ---"));
    }
}

#[test]
fn cli_parse_exits_nonzero_on_invalid_fixture() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let path = repo_root().join("tests/fixtures/parse/05_error_recovery.gembarq");
    let out = Command::new(bin)
        .args(["parse", "--dump-cst"])
        .arg(&path)
        .output()
        .expect("run gembarq-c");
    assert!(!out.status.success());
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.contains("--- errors ---"));
}
