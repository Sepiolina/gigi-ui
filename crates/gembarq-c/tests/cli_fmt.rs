//! CLI integration tests for `gembarq-c fmt [--check] [--stdout]`.

use std::fs;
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
fn cli_fmt_check_passes_on_reference_apps() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let out = Command::new(bin)
        .args(["fmt", "--check"])
        .arg(repo_root().join("examples/mes_station_rest.gembarq"))
        .arg(repo_root().join("examples/tool_batch_processor.gembarq"))
        .output()
        .expect("run gembarq-c fmt --check");
    assert!(
        out.status.success(),
        "gembarq-c fmt --check failed:\nstderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn cli_fmt_formats_temp_file_in_place_and_then_checks_clean() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let tmp = std::env::temp_dir().join(format!("gembarq_fmt_test_{}.gembarq", std::process::id()));
    fs::write(
        &tmp,
        "app  \"Tmp\"  version  \"0.1.0\"  start  Main\nstation  Main  {  title=\"Hi\";  }\n",
    )
    .expect("write temp file");

    // 1. --check should report unformatted (exit non-zero)
    let check1 = Command::new(bin)
        .args(["fmt", "--check"])
        .arg(&tmp)
        .output()
        .expect("fmt --check 1");
    assert!(!check1.status.success());

    // 2. fmt in-place should succeed
    let fmt = Command::new(bin)
        .arg("fmt")
        .arg(&tmp)
        .output()
        .expect("fmt in-place");
    assert!(fmt.status.success());

    // 3. --check should now pass
    let check2 = Command::new(bin)
        .args(["fmt", "--check"])
        .arg(&tmp)
        .output()
        .expect("fmt --check 2");
    assert!(check2.status.success());

    let _ = fs::remove_file(&tmp);
}
