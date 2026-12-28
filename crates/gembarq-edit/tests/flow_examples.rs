//! Flow model and diagrams on the reference apps (A-35).

use std::collections::BTreeSet;

use gembarq_edit::diagram::{Diagram, collapse, diagram, groups, index, mermaid};
use gembarq_edit::flow_model;

fn example(name: &str) -> String {
    let p = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/");
    std::fs::read_to_string(format!("{p}{name}.gembarq")).expect("example")
}

fn label<'d>(d: &'d Diagram, id: &str) -> &'d str {
    &d.nodes.iter().find(|n| n.id == id).expect("node").label
}

/// `from label -> to label` for every edge, for readable assertions.
fn edges(d: &Diagram) -> Vec<String> {
    d.edges
        .iter()
        .map(|e| match &e.label {
            Some(l) => format!("{} -[{l}]-> {}", label(d, &e.from), label(d, &e.to)),
            None => format!("{} -> {}", label(d, &e.from), label(d, &e.to)),
        })
        .collect()
}

#[test]
fn every_example_builds_every_diagram() {
    for name in [
        "mes_station_rest",
        "tool_batch_processor",
        "guided_entry",
        "torque_log",
        "batch_record",
        "packing_alerts",
        "log_files",
        "report_reader",
        "shared_results",
        "rest_orders",
        "count_boxes",
        "work_instructions/work_instructions",
        "part_picker/part_picker",
    ] {
        let m = flow_model(&example(name));
        let refs = index(&m);
        assert!(refs.iter().any(|r| r.id == "map"), "{name}: no app map");
        for r in refs {
            let d = diagram(&m, &r.id).unwrap_or_else(|| panic!("{name}: {} missing", r.id));
            let ids: BTreeSet<&str> = d.nodes.iter().map(|n| n.id.as_str()).collect();
            assert_eq!(
                ids.len(),
                d.nodes.len(),
                "{name} {}: duplicate node ids",
                r.id
            );
            for e in &d.edges {
                assert!(
                    ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()),
                    "{name} {}: dangling edge {e:?}",
                    r.id
                );
            }
            for n in &d.nodes {
                if let Some(l) = &n.lane {
                    assert!(
                        d.lanes.iter().any(|x| &x.id == l),
                        "{name} {}: node in unknown lane {l}",
                        r.id
                    );
                }
            }
            let text = mermaid(&d);
            assert!(text.starts_with("flowchart "), "{name} {}", r.id);
            assert!(!text.contains("\"\""), "{name} {}: empty label", r.id);
        }
    }
}

#[test]
fn mes_app_map_follows_the_screens() {
    let m = flow_model(&example("mes_station_rest"));
    assert_eq!(m.start.as_deref(), Some("Login"));
    assert!(
        m.doc
            .as_deref()
            .unwrap_or("")
            .starts_with("Reference App 1")
    );
    let d = diagram(&m, "map").unwrap();
    let e = edges(&d);
    assert!(e.contains(&"Start -> Sign in (Login)".to_string()), "{e:?}");
    assert!(
        e.contains(&"When the sign in button is pressed -> Shop floor (ShopFloor)".to_string()),
        "{e:?}"
    );
    assert!(e.iter().any(|x| x.starts_with("Any screen -> ")), "{e:?}");
    // The key is in one arm of a `match`: the map says which one leaves the screen.
    assert!(
        e.contains(&"When Escape is pressed -> Sign in (Login)".to_string()),
        "{e:?}"
    );
}

#[test]
fn mes_login_flowchart_branches_on_the_api_result() {
    let m = flow_model(&example("mes_station_rest"));
    let d = diagram(&m, "event:station:Login/events/login").unwrap();
    let e = edges(&d);
    assert!(
        e.contains(
            &"Is the badge empty? -[yes]-> Set error to \"Scan or type your badge\"".to_string()
        ),
        "{e:?}"
    );
    assert!(e.contains(&"Call Mes.login and check the result -[Ok(s)]-> Set global operator_id to s.operator_id".to_string()), "{e:?}");
    assert!(
        d.nodes
            .iter()
            .any(|n| n.shape == "goto" && n.label == "Go to ShopFloor")
    );
    assert!(
        d.nodes
            .iter()
            .any(|n| n.shape == "end" && n.label == "Done")
    );
}

#[test]
fn mes_swimlane_puts_each_part_in_its_lane() {
    let m = flow_model(&example("mes_station_rest"));
    let d = diagram(&m, "lanes:Login").unwrap();
    let lane_of = |l: &str| {
        d.nodes
            .iter()
            .find(|n| n.label == l)
            .and_then(|n| n.lane.clone())
            .unwrap_or_default()
    };
    assert_eq!(lane_of("When the sign in button is pressed"), "operator");
    assert_eq!(lane_of("POST /auth/operator (login)"), "api:Mes");
    assert_eq!(lane_of("Play the Warn sound"), "devices");
    assert_eq!(lane_of("Go to ShopFloor"), "screen");
    assert!(edges(&d).contains(&"POST /auth/operator (login) -[answer]-> on login".to_string()));
}

#[test]
fn mes_phase_moves_through_its_states() {
    let m = flow_model(&example("mes_station_rest"));
    let d = diagram(&m, "state:station:ShopFloor/local/phase").unwrap();
    let e = edges(&d);
    for want in [
        "Start -> Idle",
        "Any state -[submit]-> Submitting",
        "Submitting -[submit]-> Pass",
        "Submitting -[submit]-> Fail",
        "Any state -[banner_reset.tick]-> Idle",
    ] {
        assert!(e.contains(&want.to_string()), "missing {want}: {e:?}");
    }
}

#[test]
fn guided_entry_shows_the_field_order() {
    let m = flow_model(&example("guided_entry"));
    let d = diagram(&m, "input:station:SignIn/behaviors/sign_in").unwrap();
    let e = edges(&d);
    for want in [
        "Badge -[auto]-> Line",
        "Line -[Enter]-> PIN",
        "PIN -[Backspace]-> Line",
        "Start shift -[Enter]-> Finished",
    ] {
        assert!(e.contains(&want.to_string()), "missing {want}: {e:?}");
    }
}

#[test]
fn batch_processor_api_calls_and_folding() {
    let m = flow_model(&example("tool_batch_processor"));
    let api = m
        .apis
        .iter()
        .find(|a| a.name == "Tools")
        .expect("Tools api");
    assert!(
        api.endpoints
            .iter()
            .any(|x| x.method == "POST" && x.path == "/batches" && x.name == "upload")
    );
    let d = diagram(&m, "event:station:Processor/events/process").unwrap();
    let dec = d
        .nodes
        .iter()
        .find(|n| n.label == "Call Tools.upload and check the result")
        .expect("decision");
    assert_eq!(dec.shape, "decision");
    assert!(groups(&d).contains(&dec.id));
    let folded = collapse(&d, &BTreeSet::from([dec.id.clone()]));
    assert!(folded.nodes.len() < d.nodes.len());
    assert!(
        folded
            .nodes
            .iter()
            .all(|n| n.group.as_deref() != Some(dec.id.as_str()))
    );
    let ids: BTreeSet<&str> = folded.nodes.iter().map(|n| n.id.as_str()).collect();
    assert!(
        folded
            .edges
            .iter()
            .all(|e| ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()))
    );
    assert!(folded.edges.iter().all(|e| e.from != e.to));
}

#[test]
fn doc_comments_reach_the_model() {
    let src = r#"/// The demo app.
app "Doc" version "1.0.0" start Home {
  lang = 1
}

global {
  /// How many parts passed.
  count: Int = 0 writable_by [Home]
}

/// The first screen.
station Home {
  events {
    /// Counts a pass.
    on ok.click { set global.count += 1 }
  }
  view {
    Button #ok "OK"
  }
}
"#;
    let m = flow_model(src);
    assert_eq!(m.doc.as_deref(), Some("The demo app."));
    assert_eq!(
        m.globals.first().and_then(|f| f.doc.as_deref()),
        Some("How many parts passed.")
    );
    let home = m.stations.first().expect("station");
    assert_eq!(home.doc.as_deref(), Some("The first screen."));
    assert_eq!(
        home.events.first().and_then(|e| e.doc.as_deref()),
        Some("Counts a pass.")
    );
}

#[test]
fn docs_cover_the_reference_app() {
    let src = example("mes_station_rest");
    let mocks = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../examples/mes_station_rest.mocks.json"
    ))
    .unwrap();
    let tests = r#"{"tests":[{"name":"F12 signs out","scenario":"happy_path","steps":[{"key":"F12"},{"screen":"Login"}]}]}"#;
    let docs = |mocks, tests| {
        gembarq_edit::docs::docs(
            &src,
            "mes_station_rest.gembarq",
            gembarq_edit::docs::DocsNear { mocks, tests },
            gembarq_edit::diagram::DiagramStyle::Modern,
        )
    };
    let pages = docs(Some(&mocks), Some(tests));
    let names: Vec<&str> = pages.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "README.md",
            "how-to-use.md",
            "tests.md",
            "screen-login.md",
            "screen-shopfloor.md"
        ]
    );
    for p in &pages {
        assert!(
            p.text.starts_with(gembarq_edit::docs::GENERATED_MARK),
            "{}",
            p.name
        );
        assert_eq!(
            p.text.matches("```mermaid").count(),
            p.text.matches("\n```\n").count(),
            "{}: unclosed fence",
            p.name
        );
    }
    let readme = &pages[0].text;
    for want in [
        "# MES Station (REST)",
        "Reference App 1",
        "| Starts on | [Login](screen-login.md) |",
        "[How to use it](how-to-use.md)",
        "[Tests](tests.md): what is checked by itself (1 test)",
        "## App map",
        "flowchart LR",
        "| `login` | POST | `/auth/operator` |",
        "## What a station needs",
        "Keyboard or barcode scanner",
    ] {
        assert!(readme.contains(want), "README lacks {want:?}\n{readme}");
    }
    assert!(
        !readme.contains("**missing**"),
        "every endpoint of the reference app has a mock"
    );
    for want in [
        "## F12 signs out",
        "the scenario `happy_path`",
        "1. Press the F12 key\n2. Check: The screen is Login\n",
    ] {
        assert!(pages[2].text.contains(want), "{}", pages[2].text);
    }
    let shop = &pages[4].text;
    for want in [
        "# Screen: Shop floor (ShopFloor)",
        "### Who does what",
        "## States of local.phase",
        "Submitting",
        "## Screen state",
    ] {
        assert!(shop.contains(want), "ShopFloor page lacks {want:?}\n{shop}");
    }
    // Same input, same bytes.
    assert_eq!(pages, docs(Some(&mocks), Some(tests)));
    // Without mocks the column goes and says so; without tests their page goes.
    let bare = docs(None, None);
    assert!(bare.iter().all(|p| p.name != "tests.md"));
    assert!(bare[0].text.contains("No mocks file was given"));
}

#[test]
fn official_flowcharts_ask_only_yes_no_questions() {
    use gembarq_edit::diagram::{DiagramStyle, diagram_in};
    for name in [
        "mes_station_rest",
        "tool_batch_processor",
        "guided_entry",
        "torque_log",
        "batch_record",
        "packing_alerts",
        "log_files",
        "report_reader",
        "shared_results",
        "rest_orders",
        "count_boxes",
        "work_instructions/work_instructions",
    ] {
        let m = flow_model(&example(name));
        for r in index(&m) {
            let d = diagram_in(&m, &r.id, DiagramStyle::Official).unwrap();
            assert_eq!(d.style, "official");
            for n in d.nodes.iter().filter(|n| n.shape == "decision") {
                let mut out: Vec<_> = d
                    .edges
                    .iter()
                    .filter(|e| e.from == n.id)
                    .map(|e| e.label.clone().unwrap_or_default())
                    .collect();
                out.sort();
                assert_eq!(out, ["No", "Yes"], "{name} {}: {}", r.id, n.label);
                assert!(n.label.ends_with('?'), "{}", n.label);
            }
        }
    }
}

#[test]
fn official_login_flowchart_reads_as_questions() {
    use gembarq_edit::diagram::{DiagramStyle, diagram_in};
    let m = flow_model(&example("mes_station_rest"));
    let d = diagram_in(
        &m,
        "event:station:Login/events/login",
        DiagramStyle::Official,
    )
    .unwrap();
    let e = edges(&d);
    for want in [
        "When the sign in button is pressed -> Is the badge empty?",
        "Is the badge empty? -[Yes]-> Set error to \"Scan or type your badge\"",
        "Is the badge empty? -[No]-> Set error to none",
        "Call Mes.login -> Did Mes.login succeed?",
        "Did Mes.login succeed? -[No]-> Did Mes.login answer with status 401?",
        "Did Mes.login answer with status 401? -[No]-> Set error to \"Sign-in failed: {e.message}\"",
        "Go to ShopFloor",
    ] {
        assert!(
            e.iter().any(|l| l.contains(want)),
            "missing `{want}` in\n{}",
            e.join("\n")
        );
    }
    let text = mermaid(&d);
    assert!(
        text.starts_with("%%{init: {\"theme\": \"neutral\""),
        "{text}"
    );
    assert!(
        text.contains("([\"When the sign in button is pressed\"])"),
        "{text}"
    );
}

#[test]
fn a_key_press_names_its_key_in_words() {
    let m = flow_model(&example("mes_station_rest"));
    assert!(
        m.events.iter().any(|e| e.summary == "When F12 is pressed"),
        "{:?}",
        m.events.iter().map(|e| &e.summary).collect::<Vec<_>>()
    );
    let floor = m.stations.iter().find(|s| s.name == "ShopFloor").unwrap();
    assert!(
        floor
            .events
            .iter()
            .any(|e| e.summary == "Every time the refresh timer ticks, if the line id is set"),
        "{:?}",
        floor.events.iter().map(|e| &e.summary).collect::<Vec<_>>()
    );
}
