//! Golden IR snapshot and determinism tests for both reference apps (PR-06, RFC-001 §7.1, §13.3).

use std::fs;
use std::path::PathBuf;

use gembarq_ir::{IrApp, compile, ir_digest, ir_json_schema, to_canonical_json};

fn workspace_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn snapshot_settings() -> insta::Settings {
    let mut settings = insta::Settings::clone_current();
    settings.set_snapshot_path(workspace_root().join("tests").join("fixtures").join("ir"));
    settings.set_prepend_module_to_snapshot(false);
    settings
}

fn compile_example(rel_path: &str) -> (IrApp, String, String) {
    let full_path = workspace_root().join(rel_path);
    let src = fs::read_to_string(&full_path).expect("read reference app");
    let res = compile(&src, rel_path);
    assert!(
        res.syntax_errors.is_empty(),
        "syntax errors in {rel_path}: {:?}",
        res.syntax_errors
    );
    assert!(
        res.diagnostics.is_empty(),
        "expected 0 diagnostics in {rel_path}, got:\n{}",
        gembarq_sema::render_diagnostics(&src, &res.diagnostics)
    );
    let ir = res.ir.expect("IR must be produced");
    let canonical = res.canonical_json.expect("canonical JSON");
    let digest = res.digest.expect("digest");

    // Round-trip through serde_json and re-canonicalize to guarantee bit-exact stability.
    let roundtripped: IrApp = serde_json::from_str(&canonical).expect("IR deserializes cleanly");
    assert_eq!(roundtripped, ir);
    assert_eq!(to_canonical_json(&roundtripped).unwrap(), canonical);
    assert_eq!(ir_digest(&roundtripped).unwrap(), digest);

    // Cross-OS path normalization produces identical digest.
    let win_path = rel_path.replace('/', "\\");
    let res_win = compile(&src, &win_path);
    assert_eq!(res_win.digest.as_deref(), Some(digest.as_str()));

    (ir, canonical, digest)
}

#[test]
fn golden_ir_mes_station_rest() {
    let (ir, _canonical, digest) = compile_example("examples/mes_station_rest.gembarq");
    assert_eq!(ir.app.name, "MES Station (REST)");
    assert_eq!(ir.app.theme.as_deref(), Some("industrial-dark"));
    assert_eq!(ir.stations.len(), 2);
    assert!(ir.requires.behaviors.contains(&"HttpClient@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"KeyInput@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"Timer@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"AudioCue@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"Toast@1".to_string()));
    let items_ep = ir.apis[0]
        .endpoints
        .iter()
        .find(|e| e.name == "items")
        .expect("Mes.items endpoint");
    assert!(
        items_ep
            .path
            .iter()
            .any(|s| matches!(s, gembarq_ir::IrPathSegment::Param { name } if name == "line")),
        "Mes.items must preserve {{line}} path placeholder: {:?}",
        items_ep.path
    );
    assert_eq!(items_ep.params[0].kind, gembarq_ir::IrParamKind::Path);
    assert_eq!(items_ep.params[1].kind, gembarq_ir::IrParamKind::Query);

    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("mes_station_rest", doc);
    });
}

#[test]
fn golden_ir_tool_batch_processor() {
    let (ir, _canonical, digest) = compile_example("examples/tool_batch_processor.gembarq");
    assert_eq!(ir.app.name, "Batch Processor");
    assert_eq!(ir.app.theme.as_deref(), Some("industrial-light"));
    assert_eq!(ir.stations.len(), 2);
    assert!(ir.requires.behaviors.contains(&"HttpClient@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"HttpStream@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"FilePicker@1".to_string()));
    assert!(ir.requires.behaviors.contains(&"Toast@1".to_string()));
    let log_ep = ir.apis[0]
        .endpoints
        .iter()
        .find(|e| e.name == "log")
        .expect("Tools.log endpoint");
    assert!(
        log_ep
            .path
            .iter()
            .any(|s| matches!(s, gembarq_ir::IrPathSegment::Param { name } if name == "id")),
        "Tools.log must preserve {{id}} path placeholder: {:?}",
        log_ep.path
    );
    assert_eq!(log_ep.params[0].kind, gembarq_ir::IrParamKind::Path);

    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("tool_batch_processor", doc);
    });
}

#[test]
fn json_schema_contains_all_top_level_properties() {
    let schema = ir_json_schema();
    let props = schema["properties"].as_object().unwrap();
    for key in [
        "ir_version",
        "app",
        "requires",
        "config",
        "types",
        "enums",
        "globals",
        "apis",
        "app_scope",
        "stations",
        "source_map",
    ] {
        assert!(props.contains_key(key), "missing schema property `{key}`");
    }
}

#[test]
fn input_flow_steps_lower_to_widget_refs() {
    let (ir, _canonical, digest) = compile_example("tests/fixtures/sema/pass_input_flow.gembarq");
    let st = &ir.stations[0];
    let flow = st
        .behaviors
        .iter()
        .find(|b| b.kind == "InputFlow" && b.name == "sign_in")
        .expect("sign_in flow");
    let widget_id = |name: &str| {
        fn find(ws: &[gembarq_ir::IrWidget], name: &str) -> Option<u32> {
            ws.iter().find_map(|w| {
                if w.name.as_deref() == Some(name) {
                    Some(w.id)
                } else {
                    find(&w.children, name)
                }
            })
        }
        find(&st.layout, name).expect("widget exists")
    };
    let expected: Vec<gembarq_ir::IrExpr> = ["badge", "line", "pin", "go"]
        .iter()
        .map(|n| gembarq_ir::IrExpr::WidgetRef {
            widget: widget_id(n),
        })
        .collect();
    match &flow.props["steps"] {
        gembarq_ir::IrExpr::List { items } => assert_eq!(items, &expected),
        other => panic!("steps should lower to a list, got {other:?}"),
    }

    // Golden IR consumed by the TypeScript runtime tests (`input-flow.test.ts`).
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("input_flow", doc);
    });
}

#[test]
fn record_store_rows_lower_to_a_bind() {
    let (ir, _canonical, digest) = compile_example("examples/torque_log.gembarq");
    let st = &ir.stations[0];
    let store = st
        .behaviors
        .iter()
        .find(|b| b.kind == "RecordStore")
        .expect("record store");
    let slot = st
        .locals
        .iter()
        .position(|l| l.name == "records")
        .expect("records local") as u32;
    assert_eq!(
        store.binds.get("rows"),
        Some(&gembarq_ir::IrPlace::Local {
            slot,
            fields: Vec::new()
        })
    );
    assert!(
        !store.props.contains_key("rows"),
        "a bound prop is not also a value"
    );
    assert!(ir.requires.host_capabilities.iter().any(|c| c == "records"));

    // Golden IR consumed by the TypeScript runtime tests (`record-store.test.ts`).
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("record_store", doc);
    });
}

/// A-56: the document is asked of the host, so a client PC that cannot show one refuses the app.
#[test]
fn pdf_view_asks_for_the_pdf_capability() {
    let (ir, _canonical, digest) =
        compile_example("examples/work_instructions/work_instructions.gembarq");
    assert_eq!(ir.requires.behaviors, ["KeyInput@1", "Log@1", "Toast@1"]);
    assert!(ir.requires.host_capabilities.iter().any(|c| c == "pdf"));
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("work_instructions", doc);
    });
}

#[test]
fn alerts_lower_to_awaited_singleton_calls() {
    let (ir, _canonical, digest) = compile_example("examples/packing_alerts.gembarq");
    assert_eq!(
        ir.requires.behaviors,
        ["Alert@1", "AudioCue@1", "KeyInput@1", "Log@1", "Toast@1"]
    );
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    for action in ["show", "ask", "hold", "unlock"] {
        assert!(
            pretty.contains(&format!("\"action\": \"{action}\"")),
            "{action}"
        );
    }

    // Golden IR consumed by the TypeScript runtime tests (`alerts.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("alerts", doc);
    });
}

/// A-60: a client PC that knows no folders refuses the app, and widgets name the folder they show.
#[test]
fn folders_ask_for_the_files_capability() {
    let (ir, _canonical, digest) = compile_example("examples/log_files.gembarq");
    for b in ["CsvReader@1", "Folder@1"] {
        assert!(ir.requires.behaviors.iter().any(|x| x == b), "{b}");
    }
    assert!(ir.requires.host_capabilities.iter().any(|c| c == "files"));
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    assert!(pretty.contains("\"op\": \"behavior_ref\""));

    // Golden IR consumed by the TypeScript runtime tests (`log-files.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("log_files", doc);
    });
}

/// A-76: only an app that depends on a folder that can be away asks for an Instancer that knows it.
#[test]
fn only_apps_that_use_a_folder_that_can_be_away_ask_for_it() {
    let asks = |ir: &IrApp| ir.requires.host_capabilities.iter().any(|c| c == "away");
    let (ir, _canonical, digest) = compile_example("examples/shared_results.gembarq");
    assert!(asks(&ir));
    // It saves files as well, the way every Instancer with folders does.
    let (old, _, _) = compile_example("examples/log_files.gembarq");
    assert!(!asks(&old));

    let app = |props: &str, action: &str| {
        let src = format!(
            "app \"A\" version \"0.1.0\" start S {{ lang = 1 }}\nstation S {{\n  behaviors {{ Folder f {{ folder: \"x\"{props} }} }}\n  layout {{ Button#go(text: \"Go\") }}\n  events {{ on go.click {{ {action} }} }}\n}}\n"
        );
        let res = compile(&src, "a.gembarq");
        assert!(res.syntax_errors.is_empty(), "{props} {action}");
        asks(
            &res.ir
                .unwrap_or_else(|| panic!("{action}: {:?}", res.diagnostics)),
        )
    };
    assert!(!app("", "let _r = await f.save_text(\"a\", \"b.txt\")"));
    for (props, action) in [
        (", when_away: \"keep\"", "let _r = await f.refresh()"),
        (", prefix: \"L1_\"", "let _r = await f.refresh()"),
        ("", "let _r = await f.save_text(\"a\", \"b.txt\", \"new\")"),
        ("", "let _r = await f.add_line(\"a\", \"b.txt\")"),
        ("", "let _r = await f.check()"),
        ("", "when f.reachable { stop }"),
    ] {
        assert!(app(props, action), "{props} {action}");
    }

    let doc = format!(
        "digest: {digest}\n\n{}\n",
        serde_json::to_string_pretty(&ir).unwrap()
    );
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("shared_results", doc);
    });
}

/// A-62: an Instancer that does not know the text functions refuses the app.
#[test]
fn text_functions_ask_for_the_text_capability() {
    let (ir, _canonical, digest) = compile_example("examples/report_reader.gembarq");
    assert!(ir.requires.host_capabilities.iter().any(|c| c == "text"));
    // `contains` and the other old ones ask for nothing.
    let (old, _, _) = compile_example("examples/log_files.gembarq");
    assert!(!old.requires.host_capabilities.iter().any(|c| c == "text"));
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    // Golden IR consumed by the TypeScript runtime tests (`report-reader.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("report_reader", doc);
    });
}

/// A-64: an Instancer that would send these requests wrongly refuses the app.
#[test]
fn server_names_lists_and_left_out_fields_ask_for_the_rest_capability() {
    let (ir, _canonical, digest) = compile_example("examples/rest_orders.gembarq");
    assert!(ir.requires.host_capabilities.iter().any(|c| c == "rest"));
    let wires: Vec<_> = ir.apis[0]
        .endpoints
        .iter()
        .flat_map(|e| &e.params)
        .filter_map(|p| p.wire.as_deref())
        .collect();
    assert_eq!(wires, ["pageSize", "If-Match"]);
    let omits: Vec<_> = ir.apis[0]
        .endpoints
        .iter()
        .filter(|e| e.omit_none)
        .map(|e| e.name.as_str())
        .collect();
    assert_eq!(omits, ["update"]);
    // The requests that worked before ask for nothing.
    let (old, _, _) = compile_example("examples/mes_station_rest.gembarq");
    assert!(!old.requires.host_capabilities.iter().any(|c| c == "rest"));
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    // Golden IR consumed by the TypeScript runtime tests (`rest-orders.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("rest_orders", doc);
    });
}

/// A-68: an Instancer that knows one language only refuses the app, and other apps ask for nothing.
#[test]
fn translations_ask_for_the_languages_capability() {
    let (ir, _canonical, digest) = compile_example("examples/count_boxes.gembarq");
    assert!(
        ir.requires
            .host_capabilities
            .iter()
            .any(|c| c == "languages")
    );
    let th = &ir.languages[0];
    assert_eq!(th.code, "th");
    assert_eq!(th.texts["Box damaged"], "กล่องเสียหาย");
    assert_eq!(th.templates["{1} of {2} boxes"].len(), 4);
    let (old, _, _) = compile_example("examples/packing_alerts.gembarq");
    assert!(old.languages.is_empty());
    assert!(
        !old.requires
            .host_capabilities
            .iter()
            .any(|c| c == "languages")
    );
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    // Golden IR consumed by the TypeScript runtime tests (`languages.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("count_boxes", doc);
    });
}

/// A-81, A-82: popups and the parts of a record station. An Instancer that does not know them
/// refuses the app.
#[test]
fn a_record_station_asks_for_popups_and_blocks() {
    let (ir, _canonical, digest) = compile_example("examples/batch_record.gembarq");
    for cap in ["blocks", "popup"] {
        assert!(
            ir.requires.host_capabilities.iter().any(|c| c == cap),
            "{cap}"
        );
    }
    let ok_when = ir.apis[0].endpoints[1].ok_when.as_ref().unwrap();
    assert_eq!(
        (ok_when.field.as_str(), ok_when.text.as_str()),
        ("message", "saved")
    );
    let (old, _, _) = compile_example("examples/torque_log.gembarq");
    assert!(
        !old.requires
            .host_capabilities
            .iter()
            .any(|c| c == "blocks" || c == "popup")
    );
    let pretty = serde_json::to_string_pretty(&ir).unwrap();
    // Golden IR consumed by the TypeScript runtime tests (`screen-parts.test.ts`).
    let doc = format!("digest: {digest}\n\n{pretty}\n");
    snapshot_settings().bind(|| {
        insta::assert_snapshot!("batch_record", doc);
    });
}
