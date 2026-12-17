//! CLI integration tests for `gigiui-c check [--deny-warnings]`.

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
fn cli_check_reference_apps_zero_errors_zero_warnings() {
    let bin = env!("CARGO_BIN_EXE_gigiui-c");
    let out = Command::new(bin)
        .args(["check", "--deny-warnings"])
        .arg(repo_root().join("examples/mes_station_rest.gigiui"))
        .arg(repo_root().join("examples/tool_batch_processor.gigiui"))
        .output()
        .expect("run gigiui-c check");
    assert!(
        out.status.success(),
        "gigiui-c check --deny-warnings failed on reference apps:\nstderr:\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn cli_check_fails_on_invalid_sema_fixture() {
    let bin = env!("CARGO_BIN_EXE_gigiui-c");
    let out = Command::new(bin)
        .arg("check")
        .arg(repo_root().join("tests/fixtures/sema/fail_e3001_exhaustiveness.gigiui"))
        .output()
        .expect("run gigiui-c check on failing fixture");
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("error[E3001]"), "stderr was:\n{stderr}");
}
