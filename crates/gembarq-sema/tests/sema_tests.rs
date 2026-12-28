//! Golden diagnostic snapshot tests for HIR name resolution, station isolation (R1–R6),
//! `writable_by` write guards (R7), and both RFC-001 reference apps.

use std::fs;
use std::path::PathBuf;

use gembarq_sema::{DiagnosticCode, analyze, render_diagnostics};
use gembarq_syntax::parse;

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
    let path = sema_fixtures_dir().join(format!("{name}.gembarq"));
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
    for (rel, stations) in [
        ("examples/mes_station_rest.gembarq", 2),
        ("examples/tool_batch_processor.gembarq", 2),
        ("examples/guided_entry.gembarq", 2),
        ("examples/torque_log.gembarq", 1),
        ("examples/batch_record.gembarq", 1),
        ("examples/packing_alerts.gembarq", 1),
        ("examples/log_files.gembarq", 1),
        ("examples/report_reader.gembarq", 1),
        ("examples/shared_results.gembarq", 1),
        ("examples/rest_orders.gembarq", 3),
        ("examples/count_boxes.gembarq", 1),
        ("examples/work_instructions/work_instructions.gembarq", 1),
        ("examples/part_picker/part_picker.gembarq", 1),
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
        assert_eq!(res.hir.stations.len(), stations, "{rel} station count");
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
            DiagnosticCode::E4003,
        ],
    );
}

#[test]
fn fixture_fail_e1001_did_you_mean() {
    run_sema_fixture(
        "fail_e1001_did_you_mean",
        &[DiagnosticCode::E1001, DiagnosticCode::E4003],
    );
    // Each unknown name gets a suggestion and a quick fix (A-36).
    let src = fs::read_to_string(sema_fixtures_dir().join("fail_e1001_did_you_mean.gembarq"))
        .unwrap()
        .replace("\r\n", "\n");
    let res = analyze(&parse(&src));
    let helps: Vec<&str> = res
        .diagnostics
        .iter()
        .filter_map(|d| d.help.as_deref())
        .collect();
    for want in [
        "`Login`",
        "`Idle`",
        "`Button`",
        "`badge`",
        "`operator`",
        "`ShopFloor`",
    ] {
        assert!(
            helps.iter().any(|h| h.contains(want)),
            "no suggestion {want}: {helps:?}"
        );
    }
    let fixed = res
        .diagnostics
        .iter()
        .filter(|d| d.fixits.iter().any(|f| f.title.starts_with("Change to")))
        .count();
    assert!(fixed >= 5, "{fixed} quick fixes");
}

#[test]
fn fixture_warn_w50xx_strict() {
    run_sema_fixture(
        "warn_w50xx_strict",
        &[
            DiagnosticCode::W5001,
            DiagnosticCode::W5002,
            DiagnosticCode::W5003,
            DiagnosticCode::W5004,
            DiagnosticCode::W5005,
        ],
    );
    // Strict checks are warnings; `apply_strict` makes them errors (A-36).
    let src = fs::read_to_string(sema_fixtures_dir().join("warn_w50xx_strict.gembarq"))
        .unwrap()
        .replace("\r\n", "\n");
    let mut res = analyze(&parse(&src));
    assert!(res.is_ok(), "strict checks must not be errors by default");
    gembarq_sema::lint::apply_strict(&mut res.diagnostics);
    assert!(!res.is_ok());
}

#[test]
fn fixture_fail_e2001_types() {
    run_sema_fixture(
        "fail_e2001_types",
        &[
            DiagnosticCode::E2001,
            DiagnosticCode::E2011,
            DiagnosticCode::E2012,
            DiagnosticCode::E2013,
            DiagnosticCode::W2030,
        ],
    );
}

#[test]
fn fixture_fail_e202x_api() {
    run_sema_fixture(
        "fail_e202x_api",
        &[
            DiagnosticCode::E2020,
            DiagnosticCode::E2021,
            DiagnosticCode::E2022,
            DiagnosticCode::E2024,
            DiagnosticCode::E2025,
            DiagnosticCode::W2026,
            DiagnosticCode::E2027,
            DiagnosticCode::E2028,
        ],
    );
}

#[test]
fn fixture_pass_rest_api() {
    run_sema_fixture("pass_rest_api", &[]);
}

#[test]
fn fixture_fail_e2029_server_names() {
    run_sema_fixture(
        "fail_e2029_server_names",
        &[DiagnosticCode::E2029, DiagnosticCode::W2057],
    );
}

#[test]
fn fixture_fail_e3001_exhaustiveness() {
    run_sema_fixture(
        "fail_e3001_exhaustiveness",
        &[DiagnosticCode::E3001, DiagnosticCode::W3002],
    );
}

#[test]
fn fixture_fail_e40xx_lifecycle() {
    run_sema_fixture(
        "fail_e40xx_lifecycle",
        &[
            DiagnosticCode::E4001,
            DiagnosticCode::E4002,
            DiagnosticCode::E4003,
            DiagnosticCode::W4004,
            DiagnosticCode::W4005,
            DiagnosticCode::W4006,
            DiagnosticCode::E4007,
            DiagnosticCode::E4008,
            DiagnosticCode::W4009,
            DiagnosticCode::E4010,
            DiagnosticCode::W4011,
        ],
    );
}

#[test]
fn fixture_pass_input_flow() {
    run_sema_fixture("pass_input_flow", &[]);
}

#[test]
fn fixture_fail_e204x_input_flow() {
    run_sema_fixture(
        "fail_e204x_input_flow",
        &[
            DiagnosticCode::E2040,
            DiagnosticCode::E2041,
            DiagnosticCode::E2042,
            DiagnosticCode::E2043,
            DiagnosticCode::E2044,
            DiagnosticCode::W2045,
        ],
    );
}

#[test]
fn fixture_pass_record_store() {
    run_sema_fixture("pass_record_store", &[]);
}

#[test]
fn fixture_fail_e2050_record_store() {
    run_sema_fixture("fail_e2050_record_store", &[DiagnosticCode::E2050]);
}

#[test]
fn fixture_pass_alert() {
    run_sema_fixture("pass_alert", &[]);
}

#[test]
fn fixture_fail_e2051_alert() {
    run_sema_fixture(
        "fail_e2051_alert",
        &[
            DiagnosticCode::E2051,
            DiagnosticCode::E3001,
            DiagnosticCode::E2003,
            DiagnosticCode::E2005,
        ],
    );
}

#[test]
fn fixture_pass_names() {
    run_sema_fixture("pass_names", &[]);
}

#[test]
fn fixture_fail_e2002_names_as_values() {
    run_sema_fixture(
        "fail_e2002_names_as_values",
        &[
            DiagnosticCode::E1002,
            DiagnosticCode::E2001,
            DiagnosticCode::E2002,
        ],
    );
}

#[test]
fn fixture_warn_w205x_settings() {
    run_sema_fixture(
        "warn_w205x_settings",
        &[DiagnosticCode::W2054, DiagnosticCode::W2055],
    );
}

#[test]
fn fixture_pass_folder() {
    run_sema_fixture("pass_folder", &[]);
}

#[test]
fn fixture_fail_e2053_folder() {
    run_sema_fixture(
        "fail_e2053_folder",
        &[DiagnosticCode::E2053, DiagnosticCode::E2001],
    );
}

#[test]
fn fixture_pass_text_patterns() {
    run_sema_fixture("pass_text_patterns", &[]);
}

#[test]
fn fixture_fail_e2043_text_patterns() {
    run_sema_fixture(
        "fail_e2043_text_patterns",
        &[
            DiagnosticCode::E2043,
            DiagnosticCode::W2056,
            DiagnosticCode::E2001,
            DiagnosticCode::E2003,
            DiagnosticCode::E1001,
        ],
    );
}

#[test]
fn fixture_pass_theme() {
    run_sema_fixture("pass_theme", &[]);
}

#[test]
fn fixture_pass_own_look() {
    run_sema_fixture("pass_own_look", &[]);
}

#[test]
fn fixture_warn_w2054_own_look() {
    run_sema_fixture("warn_w2054_own_look", &[DiagnosticCode::W2054]);
}

#[test]
fn fixture_fail_w2052_theme() {
    run_sema_fixture("fail_w2052_theme", &[DiagnosticCode::W2052]);
}

#[test]
fn exhaustiveness_fixit_adds_missing_arms_and_makes_match_exhaustive() {
    let src = concat!(
        "app \"FixIt\" version \"0.1.0\" start Main\n",
        "enum Phase { Idle, Busy, Fail }\n",
        "station Main {\n",
        "  local { p: Phase = Phase.Idle }\n",
        "  events {\n",
        "    on station.enter {\n",
        "      match local.p {\n",
        "        Phase.Idle => stop\n",
        "      }\n",
        "    }\n",
        "  }\n",
        "}\n",
    );
    let parsed = parse(src);
    assert!(parsed.is_ok());
    let res = analyze(&parsed);
    let e3001 = res
        .diagnostics
        .iter()
        .find(|d| d.code == DiagnosticCode::E3001)
        .expect("expected E3001");
    assert!(e3001.message.contains("Phase.Busy"));
    assert!(e3001.message.contains("Phase.Fail"));
    assert_eq!(e3001.fixits.len(), 1);

    let fix = &e3001.fixits[0];
    let start: usize = usize::from(fix.range.start());
    let end: usize = usize::from(fix.range.end());
    let mut patched = src.to_string();
    patched.replace_range(start..end, &fix.replacement);

    let reparsed = parse(&patched);
    assert!(
        reparsed.is_ok(),
        "patched source failed to parse:\n{patched}"
    );
    let rechecked = analyze(&reparsed);
    assert!(
        rechecked.is_ok() && rechecked.diagnostics.is_empty(),
        "patched source still has diagnostics:\n{}\npatched:\n{patched}",
        render_diagnostics(&patched, &rechecked.diagnostics)
    );
}

#[test]
fn fixture_pass_pdf_view() {
    run_sema_fixture("pass_pdf_view", &[]);
}

#[test]
fn fixture_fail_pdf_view_file_is_not_a_name() {
    run_sema_fixture("fail_e2001_pdf_file", &[DiagnosticCode::E2001]);
}

#[test]
fn fixture_pass_languages() {
    run_sema_fixture("pass_languages", &[]);
}

#[test]
fn fixture_fail_e2058_languages() {
    run_sema_fixture("fail_e2058_languages", &[DiagnosticCode::E2058]);
}

#[test]
fn fixture_warn_w2059_w2060_languages() {
    run_sema_fixture(
        "warn_w205x_languages",
        &[DiagnosticCode::W2059, DiagnosticCode::W2060],
    );
}

#[test]
fn fixture_pass_blocks() {
    run_sema_fixture("pass_blocks", &[]);
}

#[test]
fn fixture_fail_e206x_blocks() {
    run_sema_fixture(
        "fail_e206x_blocks",
        &[
            DiagnosticCode::E1002,
            DiagnosticCode::E2001,
            DiagnosticCode::E2002,
            DiagnosticCode::E2003,
            DiagnosticCode::E2005,
            DiagnosticCode::E2050,
            DiagnosticCode::E2051,
            DiagnosticCode::E2061,
        ],
    );
}
