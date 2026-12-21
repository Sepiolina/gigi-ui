//! CLI integration tests for `gembarq-c check [--deny-warnings]`.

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
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let out = Command::new(bin)
        .args(["check", "--deny-warnings"])
        .arg(repo_root().join("examples/mes_station_rest.gembarq"))
        .arg(repo_root().join("examples/tool_batch_processor.gembarq"))
        .output()
        .expect("run gembarq-c check");
    assert!(
        out.status.success(),
        "gembarq-c check --deny-warnings failed on reference apps:\nstderr:\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn cli_check_fails_on_invalid_sema_fixture() {
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    let out = Command::new(bin)
        .arg("check")
        .arg(repo_root().join("tests/fixtures/sema/fail_e3001_exhaustiveness.gembarq"))
        .output()
        .expect("run gembarq-c check on failing fixture");
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("error[E3001]"), "stderr was:\n{stderr}");
}

/// The app guide that Studio puts into new project folders (`templates/project/AGENTS.md`)
/// teaches AI assistants by example, so every complete app in it must compile cleanly.
#[test]
fn cli_check_project_guide_examples_compile_strict() {
    let guide = std::fs::read_to_string(repo_root().join("templates/project/AGENTS.md"))
        .expect("read templates/project/AGENTS.md");
    let mut apps = Vec::new();
    let mut rest = guide.as_str();
    while let Some(start) = rest.find("```gembarq\n") {
        let body = &rest[start + "```gembarq\n".len()..];
        let end = body.find("\n```").expect("closed gembarq block");
        let code = &body[..end];
        if code.lines().any(|l| l.starts_with("app \"")) {
            apps.push(code.to_string());
        }
        rest = &body[end..];
    }
    assert!(
        !apps.is_empty(),
        "the guide should hold a complete example app"
    );

    let dir = std::env::temp_dir().join(format!("gembarq-guide-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let bin = env!("CARGO_BIN_EXE_gembarq-c");
    for (i, code) in apps.iter().enumerate() {
        let file = dir.join(format!("guide_{i}.gembarq"));
        std::fs::write(&file, format!("{code}\n")).expect("write example");
        let out = Command::new(bin)
            .args(["check", "--strict", "--deny-warnings"])
            .arg(&file)
            .output()
            .expect("run gembarq-c check");
        assert!(
            out.status.success(),
            "example {i} in templates/project/AGENTS.md does not compile:\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let fmt = Command::new(bin)
            .args(["fmt", "--check"])
            .arg(&file)
            .output()
            .expect("run gembarq-c fmt");
        assert!(
            fmt.status.success(),
            "example {i} in templates/project/AGENTS.md is not formatted (run gembarq-c fmt)"
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}
