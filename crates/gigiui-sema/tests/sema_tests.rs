//! Golden diagnostic snapshot tests for HIR name resolution, station isolation (R1–R6),
//! `writable_by` write guards (R7), and both RFC-001 reference apps.

use std::fs;
use std::path::PathBuf;

use gigiui_sema::{DiagnosticCode, analyze, render_diagnostics};
use gigiui_syntax::parse;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn sema_fixtures_dir() -> PathBuf {
    repo_root().join("tests").join("fixtures").join("sema")
}

fn run_sema_fixture(name: &str, expected_codes: &[DiagnosticCode]) {
    let path = sema_fixtures_dir().join(format!("{name}.gigiui"));
    let src = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
        .replace("\r\n", "\n");

    let parsed = parse(&src);
    assert!(
        parsed.is_ok(),
        "fixture `{name}` had syntax errors: {:?}",
        parsed.errors()
    );

    let result = analyze(&parsed);
    let actual_codes: Vec<DiagnosticCode> = result.diagnostics.iter().map(|d| d.code).collect();

    if expected_codes.is_empty() {
        assert!(
            result.is_ok(),
            "fixture `{name}` expected 0 diagnostics, got:\n{}",
            render_diagnostics(&src, &result.diagnostics)
        );
    } else {
        for &code in expected_codes {
            assert!(
                actual_codes.contains(&code),
                "fixture `{name}` missing expected diagnostic {code}; actual:\n{}",
                render_diagnostics(&src, &result.diagnostics)
            );
        }
    }

    let rendered = render_diagnostics(&src, &result.diagnostics);
    let mut settings = insta::Settings::clone_current();
    settings.set_snapshot_path(sema_fixtures_dir());
    settings.set_prepend_module_to_snapshot(false);
    settings.bind(|| {
        insta::assert_snapshot!(name, rendered);
    });
}

#[test]
fn reference_apps_resolve_with_zero_diagnostics() {
    for rel in [
        "examples/mes_station_rest.gigiui",
        "examples/tool_batch_processor.gigiui",
    ] {
        let src = fs::read_to_string(repo_root().join(rel))
            .expect("read reference app")
            .replace("\r\n", "\n");
        let parsed = parse(&src);
        assert!(parsed.is_ok(), "{rel} parse errors: {:?}", parsed.errors());
        let res = analyze(&parsed);
        assert!(
            res.is_ok() && res.diagnostics.is_empty(),
            "{rel} expected 0 sema diagnostics, got:\n{}",
            render_diagnostics(&src, &res.diagnostics)
        );
        assert!(res.hir.start_station.is_some());
        assert_eq!(res.hir.stations.len(), 2);
    }
}

#[test]
fn fixture_pass_isolation() {
    run_sema_fixture("pass_isolation", &[]);
}

#[test]
fn fixture_fail_e1101_local_in_app() {
    run_sema_fixture("fail_e1101_local_in_app", &[DiagnosticCode::E1101]);
}

#[test]
fn fixture_fail_e1102_other_station_symbol() {
    run_sema_fixture("fail_e1102_other_station_symbol", &[DiagnosticCode::E1102]);
}

#[test]
fn fixture_fail_e1103_cross_station_ref() {
    run_sema_fixture("fail_e1103_cross_station_ref", &[DiagnosticCode::E1103]);
}

#[test]
fn fixture_fail_e1104_global_init() {
    run_sema_fixture("fail_e1104_global_init", &[DiagnosticCode::E1104]);
}

#[test]
fn fixture_fail_e1105_local_init_order() {
    run_sema_fixture("fail_e1105_local_init_order", &[DiagnosticCode::E1105]);
}

#[test]
fn fixture_fail_e1106_app_subscribes_station() {
    run_sema_fixture(
        "fail_e1106_app_subscribes_station",
        &[DiagnosticCode::E1106],
    );
}

#[test]
fn fixture_fail_e1201_writable_by_set() {
    run_sema_fixture("fail_e1201_writable_by_set", &[DiagnosticCode::E1201]);
}

#[test]
fn fixture_fail_e1202_writable_by_bind() {
    run_sema_fixture("fail_e1202_writable_by_bind", &[DiagnosticCode::E1202]);
}

#[test]
fn fixture_fail_e10xx_resolution() {
    run_sema_fixture(
        "fail_e10xx_resolution",
        &[
            DiagnosticCode::E1001,
            DiagnosticCode::E1002,
            DiagnosticCode::E1003,
            DiagnosticCode::E1004,
            DiagnosticCode::E1005,
        ],
    );
}
