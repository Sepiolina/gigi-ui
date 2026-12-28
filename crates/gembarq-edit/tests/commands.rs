//! Command snapshot tests (RFC-001 §13.6 PR-13): each command runs on a fresh copy of
//! `tests/fixtures/edit/base.gembarq` and the snapshot shows exactly which lines change.

mod common;

use common::{URI, base, engine_with, r, run};
use gembarq_edit::{
    ApiSpec, BehaviorSpec, CommandResult, EditCommand, EndpointSpec, Engine, EventSpec,
    OffsetEncoding, ParamSpec, PolicyKind, PolicySpec, PropSpec, RejectReason, Scope, ScopeKeyword,
    SettingSpec, Span, StateFieldSpec, SymbolRef, TextEdit, TextResult, TranslationSpec,
    WidgetSpec,
};

fn snapshot(name: &str, body: &str) {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/edit");
    let mut settings = insta::Settings::clone_current();
    settings.set_snapshot_path(dir);
    settings.set_prepend_module_to_snapshot(false);
    settings.bind(|| insta::assert_snapshot!(name, body));
}

fn prop(name: &str, v: &str) -> PropSpec {
    PropSpec {
        name: name.into(),
        expr_src: v.into(),
    }
}

fn widget(kind: &str, id: Option<&str>, props: &[(&str, &str)]) -> WidgetSpec {
    WidgetSpec {
        kind: kind.into(),
        id: id.map(Into::into),
        props: props.iter().map(|(n, v)| prop(n, v)).collect(),
        children: Vec::new(),
    }
}

fn station(s: &str) -> Scope {
    Scope::Station { station: s.into() }
}

fn cases() -> Vec<(&'static str, EditCommand)> {
    vec![
        (
            "insert widget into a grid (between siblings, after a comment)",
            EditCommand::InsertWidget {
                parent: r("station:Main/layout/0", 0),
                index: 1,
                widget: widget(
                    "Button",
                    Some("clear"),
                    &[("text", "\"Clear\""), ("span", "6")],
                ),
            },
        ),
        (
            "insert widget into an empty layout",
            EditCommand::InsertWidget {
                parent: r("station:Other", 0),
                index: 0,
                widget: WidgetSpec {
                    kind: "Panel".into(),
                    id: None,
                    props: vec![prop("span", "12")],
                    children: vec![widget("Heading", None, &[("text", "\"Other\"")])],
                },
            },
        ),
        (
            "insert widget gives a leaf widget children",
            EditCommand::InsertWidget {
                parent: r("station:Main/layout/#run", 0),
                index: 0,
                widget: widget("Badge", None, &[("text", "\"new\"")]),
            },
        ),
        (
            "move widget into another container (re-indented, formatted at the new depth)",
            EditCommand::MoveNode {
                node: r("station:Main/layout/#run", 0),
                new_parent: r("station:Main/layout/0/2", 0),
                index: 1,
            },
        ),
        (
            "move widget keeps its attached comment",
            EditCommand::MoveNode {
                node: r("station:Main/layout/#banner", 0),
                new_parent: r("station:Main/layout/0", 0),
                index: 2,
            },
        ),
        (
            "delete widget removes its line and attached comment",
            EditCommand::DeleteNode {
                node: r("station:Main/layout/#banner", 0),
            },
        ),
        (
            "delete the only child collapses the block",
            EditCommand::DeleteNode {
                node: r("station:Main/layout/0/2/0", 0),
            },
        ),
        (
            "delete an else branch",
            EditCommand::DeleteNode {
                node: r("station:Main/events/go/body/0/branch/1", 0),
            },
        ),
        (
            "delete an arm's only statement leaves an empty block",
            EditCommand::DeleteNode {
                node: r("station:Main/events/go/body/1/arm/0/body/0", 0),
            },
        ),
        (
            "delete enum variant inline",
            EditCommand::DeleteNode {
                node: r("enum:Phase/Done", 0),
            },
        ),
        (
            "set existing prop",
            EditCommand::SetProp {
                node: r("station:Main/layout/#run", 0),
                prop: "text".into(),
                expr_src: Some("\"Start ไทย\"".into()),
            },
        ),
        (
            "add prop that overflows the line (list re-flows)",
            EditCommand::SetProp {
                node: r("station:Main/layout/#banner", 0),
                prop: "visible".into(),
                expr_src: Some("local.phase != Phase.Idle".into()),
            },
        ),
        (
            "add first prop to a widget without arguments",
            EditCommand::SetProp {
                node: r("station:Main/layout/0/2/0", 0),
                prop: "tone".into(),
                expr_src: Some("Tone.Info".into()),
            },
        ),
        (
            "remove prop",
            EditCommand::SetProp {
                node: r("station:Main/layout/#run", 0),
                prop: "busy".into(),
                expr_src: None,
            },
        ),
        (
            "set behavior prop",
            EditCommand::SetProp {
                node: r("station:Main/behaviors/scanner", 0),
                prop: "wedge".into(),
                expr_src: Some("{ prefix: Key.F9, suffix: Key.Enter }".into()),
            },
        ),
        (
            "set station title",
            EditCommand::SetProp {
                node: r("station:Main", 0),
                prop: "title".into(),
                expr_src: Some("\"Main ({global.count})\"".into()),
            },
        ),
        (
            "add station title",
            EditCommand::SetProp {
                node: r("station:Other", 0),
                prop: "title".into(),
                expr_src: Some("\"Other\"".into()),
            },
        ),
        (
            "upsert global field (replace keeps position)",
            EditCommand::UpsertStateField {
                scope: Scope::Keyword(ScopeKeyword::Global),
                field: StateFieldSpec {
                    name: "count".into(),
                    type_src: "Int".into(),
                    init_src: "10".into(),
                    writable_by: Some(vec!["Main".into(), "@app".into()]),
                },
            },
        ),
        (
            "upsert local field (append, keeps trailing comment above)",
            EditCommand::UpsertStateField {
                scope: station("Main"),
                field: StateFieldSpec {
                    name: "items".into(),
                    type_src: "List<String>".into(),
                    init_src: "[]".into(),
                    writable_by: None,
                },
            },
        ),
        (
            "upsert local field creates the local block",
            EditCommand::UpsertStateField {
                scope: station("Other"),
                field: StateFieldSpec {
                    name: "ready".into(),
                    type_src: "Bool".into(),
                    init_src: "false".into(),
                    writable_by: None,
                },
            },
        ),
        (
            "upsert app behavior creates the behaviors block",
            EditCommand::UpsertBehavior {
                scope: Scope::Keyword(ScopeKeyword::App),
                behavior: BehaviorSpec {
                    kind: "Timer".into(),
                    name: "clock".into(),
                    props: vec![prop("every", "1s")],
                },
            },
        ),
        (
            "upsert station behavior replaces by name",
            EditCommand::UpsertBehavior {
                scope: station("Main"),
                behavior: BehaviorSpec {
                    kind: "KeyInput".into(),
                    name: "scanner".into(),
                    props: vec![prop("hotkeys", "[Key.F5, Key.Escape]")],
                },
            },
        ),
        (
            "insert event at index 1",
            EditCommand::InsertEvent {
                scope: station("Main"),
                index: 1,
                event: EventSpec {
                    trigger_src: "change local.phase".into(),
                    label: None,
                    policy: None,
                    guard_src: Some("local.phase == Phase.Done".into()),
                    body: vec!["audio.play(Cue.Pass)".into()],
                },
            },
        ),
        (
            "insert event creates the events block",
            EditCommand::InsertEvent {
                scope: station("Other"),
                index: 0,
                event: EventSpec {
                    trigger_src: "station.enter".into(),
                    label: Some("enter".into()),
                    policy: Some(PolicySpec {
                        kind: PolicyKind::CancelPrevious,
                        args: Vec::new(),
                    }),
                    guard_src: None,
                    body: Vec::new(),
                },
            },
        ),
        (
            "insert statement into an else branch",
            EditCommand::InsertStmt {
                block: r("station:Main/events/go/body/0/branch/1", 0),
                index: 0,
                stmt_src: "toast.show(\"busy\")".into(),
            },
        ),
        (
            "insert sub-event at the end of an event",
            EditCommand::InsertStmt {
                block: r("station:Main/events/go", 0),
                index: 99,
                stmt_src: "when global.count > 3 {\n  goto Other\n}".into(),
            },
        ),
        (
            "insert statement into a single-statement arm (becomes a block)",
            EditCommand::InsertStmt {
                block: r("station:Main/events/go/body/1/arm/0", 0),
                index: 0,
                stmt_src: "set local.note = \"idle\"".into(),
            },
        ),
        (
            "set policy replaces",
            EditCommand::SetPolicy {
                event: r("station:Main/events/1", 0),
                policy: PolicySpec {
                    kind: PolicyKind::Queue,
                    args: vec![prop("max", "3")],
                },
            },
        ),
        (
            "rename widget (declaration, trigger)",
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("station:Main/layout/#run", 0),
                },
                new_name: "start_button".into(),
            },
        ),
        (
            "rename label (declaration, `go.busy`)",
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("station:Main/events/go", 0),
                },
                new_name: "run_job".into(),
            },
        ),
        (
            "rename enum variant (decl, exprs, patterns)",
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("enum:Phase/Idle", 0),
                },
                new_name: "Waiting".into(),
            },
        ),
        (
            "rename station (header start, writable_by, decl)",
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("station:Main", 0),
                },
                new_name: "Bench".into(),
            },
        ),
        (
            "rename local field from a reference",
            EditCommand::RenameSymbol {
                symbol: SymbolRef::At { at: 0 }, // patched below
                new_name: "status".into(),
            },
        ),
    ]
}

#[test]
fn command_snapshots() {
    let src = base();
    let mut out = String::new();
    for (name, mut cmd) in cases() {
        if let EditCommand::RenameSymbol {
            symbol: SymbolRef::At { at },
            ..
        } = &mut cmd
        {
            *at =
                (src.find("set local.phase = Phase.Busy").unwrap() + "set local.".len() + 2) as u32;
        }
        let mut e = engine_with(&src);
        out.push_str(&format!("### {name}\n{}\n", run(&mut e, cmd)));
    }
    snapshot("commands", &out);
}

#[test]
fn rejections() {
    let src = base();
    let cases: Vec<(&str, u64, EditCommand)> = vec![
        (
            "stale base version",
            7,
            EditCommand::DeleteNode {
                node: r("station:Main/layout/#run", 0),
            },
        ),
        (
            "stale index path",
            0,
            EditCommand::DeleteNode {
                node: r("station:Main/layout/0", 1),
            },
        ),
        (
            "unknown path",
            0,
            EditCommand::DeleteNode {
                node: r("station:Nope/layout/#x", 0),
            },
        ),
        (
            "snippet that would close the block",
            0,
            EditCommand::SetProp {
                node: r("station:Main/layout/#run", 0),
                prop: "text".into(),
                expr_src: Some("\"x\")\n}\nstation Evil {".into()),
            },
        ),
        (
            "two statements in one insert",
            0,
            EditCommand::InsertStmt {
                block: r("station:Main/events/go", 0),
                index: 0,
                stmt_src: "stop\nstop".into(),
            },
        ),
        (
            "keyword as widget id",
            0,
            EditCommand::InsertWidget {
                parent: r("station:Main/layout", 0),
                index: 0,
                widget: widget("Button", Some("stop"), &[]),
            },
        ),
        (
            "move into itself",
            0,
            EditCommand::MoveNode {
                node: r("station:Main/layout/0", 0),
                new_parent: r("station:Main/layout/0/2", 0),
                index: 0,
            },
        ),
        (
            "rename to an existing name",
            0,
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("station:Main", 0),
                },
                new_name: "Other".into(),
            },
        ),
        (
            "rename that would be captured by another symbol",
            0,
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: r("station:Main/layout/#run", 0),
                },
                new_name: "scanner".into(),
            },
        ),
        (
            "unknown diagnostic",
            0,
            EditCommand::ApplyFixit {
                diagnostic: "E3001@1-2#0".into(),
                fix_index: 0,
            },
        ),
    ];
    let mut out = String::new();
    for (name, base_version, cmd) in cases {
        let mut e = engine_with(&src);
        let res = e.apply_command(URI, base_version, &cmd);
        let CommandResult::Rejected(rej) = res else {
            panic!("{name}: expected a rejection");
        };
        assert_eq!(
            e.text(URI).unwrap(),
            src,
            "{name}: rejected command changed the text"
        );
        out.push_str(&format!("{name}: {:?} — {}\n", rej.reason, rej.message));
    }
    snapshot("rejections", &out);
}

#[test]
fn commands_are_refused_while_text_has_errors() {
    let mut e = engine_with(&base());
    let res = e.apply_text(URI, 0, &[TextEdit::insert(0, "station {")]);
    let TextResult::Applied(t) = res else {
        panic!()
    };
    assert!(!t.snapshot.parse_ok);
    // The view stays at the last good version (read-only panes, RFC §8.4).
    assert_eq!(t.snapshot.view_version, 0);
    assert!(!t.snapshot.view.stations.is_empty());
    let res = e.apply_command(
        URI,
        1,
        &EditCommand::DeleteNode {
            node: r("station:Main/layout/#run", 1),
        },
    );
    let CommandResult::Rejected(rej) = res else {
        panic!()
    };
    assert_eq!(rej.reason, RejectReason::TextHasErrors);
    assert!(e.format(URI, None).is_err());
}

#[test]
fn apply_fixit_adds_missing_arms_and_formats_the_match() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/sema/fail_e3001_exhaustiveness.gembarq"
    );
    let src = std::fs::read_to_string(path).unwrap().replace("\r\n", "\n");
    let mut e = engine_with(&src);
    let snap = e.snapshot(URI).unwrap();
    let mut out = String::new();
    let ids: Vec<String> = snap
        .diagnostics
        .iter()
        .filter(|d| d.code == "E3001" && !d.fixits.is_empty())
        .map(|d| d.id.clone())
        .collect();
    assert!(ids.len() >= 3);
    // Apply the first fix; ids are per version, so re-read before each.
    let res = run(
        &mut e,
        EditCommand::ApplyFixit {
            diagnostic: ids[0].clone(),
            fix_index: 0,
        },
    );
    out.push_str(&res);
    let snap = e.snapshot(URI).unwrap();
    let next = snap
        .diagnostics
        .iter()
        .find(|d| d.code == "E3001" && !d.fixits.is_empty())
        .unwrap()
        .id
        .clone();
    out.push_str(&run(
        &mut e,
        EditCommand::ApplyFixit {
            diagnostic: next,
            fix_index: 0,
        },
    ));
    snapshot("apply_fixit", &out);
}

#[test]
fn view_snapshot() {
    let mut e = Engine::new(OffsetEncoding::Utf8);
    let snap = e.open(URI, &base());
    let json = serde_json::to_string_pretty(&snap.view).unwrap();
    snapshot("view", &json);
}

#[test]
fn utf16_offsets_round_trip_through_the_engine() {
    let src = base();
    let mut e = Engine::new(OffsetEncoding::Utf16);
    let snap = e.open(URI, &src);
    let utf16: Vec<u16> = src.encode_utf16().collect();
    // Spans in the view are UTF-16 code units: slicing the UTF-16 text gives the node text.
    let w = &snap.view.stations[0].widgets[0].children[0];
    let slice = String::from_utf16(&utf16[w.span.from as usize..w.span.to as usize]).unwrap();
    assert!(slice.starts_with("StatusBanner#banner("));
    // A text edit after the Thai string, in UTF-16 units.
    let at = String::from_utf16(&utf16).unwrap();
    let thai_end = at.find("ไทย\"").unwrap();
    let u16_at = at[..thai_end].encode_utf16().count() as u32 + 3;
    let res = e.apply_text(URI, 0, &[TextEdit::insert(u16_at, "!")]);
    assert!(matches!(res, TextResult::Applied(_)));
    assert!(e.text(URI).unwrap().contains("\"ไทย!\""));
    // Inside a surrogate pair / past the end is refused.
    let res = e.apply_text(URI, 1, &[TextEdit::insert(u32::MAX, "x")]);
    assert!(matches!(res, TextResult::Rejected(_)));
    // Command edits come back in UTF-16 units too.
    let before: Vec<u16> = e.text(URI).unwrap().encode_utf16().collect();
    let CommandResult::Applied(a) = e.apply_command(
        URI,
        1,
        &EditCommand::SetProp {
            node: r("station:Main/layout/#run", 1),
            prop: "text".into(),
            expr_src: Some("\"เริ่ม\"".into()),
        },
    ) else {
        panic!()
    };
    let mut patched = before.clone();
    for ed in a.edits.iter().rev() {
        patched.splice(ed.from as usize..ed.to as usize, ed.insert.encode_utf16());
    }
    assert_eq!(String::from_utf16(&patched).unwrap(), e.text(URI).unwrap());
}

#[test]
fn format_whole_file_and_range() {
    let messy = base()
        .replace(
            "    on scanner.hotkey(key) {\n      set local.phase = Phase.Done\n    }",
            "    on scanner.hotkey( key ) {\n        set   local.phase=Phase.Done\n    }",
        )
        .replace(
            "enum Phase { Idle, Busy, Done }",
            "enum Phase {Idle,Busy,Done}",
        );
    let e = engine_with(&messy);
    let all = e.format(URI, None).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(gembarq_edit::apply_edits(&messy, &all).unwrap(), base());
    // Range covering only the event: the enum stays messy.
    let s = messy.find("on scanner.hotkey").unwrap() as u32;
    let edits = e.format(URI, Some(Span { from: s, to: s + 5 })).unwrap();
    let out = gembarq_edit::apply_edits(&messy, &edits).unwrap();
    assert!(out.contains("enum Phase {Idle,Busy,Done}"));
    assert!(
        out.contains("    on scanner.hotkey(key) {\n      set local.phase = Phase.Done\n    }")
    );
}

#[test]
fn semantic_tokens_and_symbols() {
    let src = base();
    let e = engine_with(&src);
    let snap = e.snapshot(URI).unwrap();
    let legend = Engine::legend();
    let toks = &snap.semantic_tokens;
    assert_eq!(toks.len() % 4, 0);
    let kind_at = |needle: &str| {
        let at = src.find(needle).unwrap() as u32;
        toks.chunks(4)
            .find(|t| t[0] == at)
            .map(|t| legend.token_types[t[2] as usize].clone())
    };
    assert_eq!(kind_at("Phase { Idle").as_deref(), Some("enum"));
    assert_eq!(kind_at("Main {").as_deref(), Some("station"));
    assert_eq!(kind_at("run(").as_deref(), Some("widget"));
    assert_eq!(kind_at("// current phase").as_deref(), Some("comment"));
    assert_eq!(kind_at("scanner.hotkey").as_deref(), Some("behavior"));
    // Sorted and non-overlapping.
    let mut last = 0;
    for t in toks.chunks(4) {
        assert!(t[0] >= last);
        last = t[0] + t[1];
    }
    let info = e
        .symbol_at(URI, src.find("go.busy").unwrap() as u32)
        .unwrap();
    assert_eq!(info.occurrences.len(), 2);
    let n = e
        .node_at(URI, src.find("set global.count").unwrap() as u32)
        .unwrap();
    assert_eq!(n.path, "station:Main/events/go/body/0/branch/0/body/1");
}

/// Event Sheet commands (PR-15, RFC A-20): edit statements, triggers, conditions and branches.
fn event_sheet_cases() -> Vec<(&'static str, EditCommand)> {
    let cond = |path: &str, c: Option<&str>| EditCommand::SetCondition {
        node: r(path, 0),
        cond_src: c.map(Into::into),
    };
    let branch = |path: &str, c: Option<&str>| EditCommand::AddBranch {
        node: r(path, 0),
        cond_src: c.map(Into::into),
    };
    vec![
        (
            "replace an action",
            EditCommand::ReplaceStmt {
                node: r("station:Main/events/go/body/0/branch/0/body/1", 0),
                stmt_src: "set global.count  +=   2".into(),
            },
        ),
        (
            "replace a match arm's single statement",
            EditCommand::ReplaceStmt {
                node: r("station:Main/events/go/body/1/arm/0/body/0", 0),
                stmt_src: "goto Other".into(),
            },
        ),
        (
            "replace an action with a sub-event (formatted at depth)",
            EditCommand::ReplaceStmt {
                node: r("station:Main/events/1/body/0", 0),
                stmt_src: "when key == Key.F5 { set local.phase = Phase.Done }".into(),
            },
        ),
        (
            "set trigger",
            EditCommand::SetTrigger {
                event: r("station:Main/events/1", 0),
                trigger_src: "scanner.scan(code)".into(),
            },
        ),
        (
            "add an event guard",
            cond("station:Main/events/go", Some("local.phase != Phase.Busy")),
        ),
        (
            "set a sub-event condition",
            cond(
                "station:Main/events/go/body/0/branch/0",
                Some("local.phase == Phase.Done, global.count > 3"),
            ),
        ),
        (
            "turn else into else when",
            cond(
                "station:Main/events/go/body/0/branch/1",
                Some("global.count > 0"),
            ),
        ),
        (
            "set a match arm pattern",
            cond(
                "station:Main/events/go/body/1/arm/0",
                Some("Phase.Idle | Phase.Done"),
            ),
        ),
        (
            "add else when before a trailing else",
            branch("station:Main/events/go/body/0", Some("global.count == 0")),
        ),
        (
            "add a match arm",
            branch("station:Main/events/go/body/1", Some("Phase.Busy")),
        ),
    ]
}

#[test]
fn event_sheet_command_snapshots() {
    let src = base();
    let mut out = String::new();
    for (name, cmd) in event_sheet_cases() {
        let mut e = engine_with(&src);
        out.push_str(&format!("### {name}\n{}\n", run(&mut e, cmd)));
    }
    // Chains: remove a guard again, add `else` to a sub-event that has none, `else when` → `else`.
    let mut e = engine_with(&src);
    out.push_str("### add then remove an event guard\n");
    for c in [Some("global.count < 9"), None] {
        out.push_str(&run(
            &mut e,
            EditCommand::SetCondition {
                node: r("station:Main/events/go", 0),
                cond_src: c.map(Into::into),
            },
        ));
    }
    let mut e = engine_with(&src);
    out.push_str(
        "\n### delete else, add else when, add else, turn else when into else (refused)\n",
    );
    out.push_str(&run(
        &mut e,
        EditCommand::DeleteNode {
            node: r("station:Main/events/go/body/0/branch/1", 0),
        },
    ));
    for c in [Some("global.count > 1"), None] {
        let v = e.version(URI).unwrap();
        out.push_str(&run(
            &mut e,
            EditCommand::AddBranch {
                node: r("station:Main/events/go/body/0", v),
                cond_src: c.map(Into::into),
            },
        ));
    }
    let v = e.version(URI).unwrap();
    out.push_str(&run(
        &mut e,
        EditCommand::AddBranch {
            node: r("station:Main/events/go/body/0", v),
            cond_src: None,
        },
    ));
    out.push_str(&run(
        &mut e,
        EditCommand::SetCondition {
            node: r("station:Main/events/go/body/0/branch/1", v),
            cond_src: None,
        },
    ));
    snapshot("event_sheet", &out);
}

#[test]
fn event_sheet_rejections() {
    let src = base();
    let cases: Vec<(&str, EditCommand)> = vec![
        (
            "replace with two statements",
            EditCommand::ReplaceStmt {
                node: r("station:Main/events/1/body/0", 0),
                stmt_src: "stop\nstop".into(),
            },
        ),
        (
            "replace a non-statement",
            EditCommand::ReplaceStmt {
                node: r("station:Main/events/1", 0),
                stmt_src: "stop".into(),
            },
        ),
        (
            "trigger that smuggles a block",
            EditCommand::SetTrigger {
                event: r("station:Main/events/1", 0),
                trigger_src: "x.click { stop } on y.click".into(),
            },
        ),
        (
            "condition that closes the block",
            EditCommand::SetCondition {
                node: r("station:Main/events/go", 0),
                cond_src: Some("true {} on x.y".into()),
            },
        ),
        (
            "remove the first branch's condition",
            EditCommand::SetCondition {
                node: r("station:Main/events/go/body/0/branch/0", 0),
                cond_src: None,
            },
        ),
        (
            "second else",
            EditCommand::AddBranch {
                node: r("station:Main/events/go/body/0", 0),
                cond_src: None,
            },
        ),
        (
            "branch on an action",
            EditCommand::AddBranch {
                node: r("station:Main/events/1/body/0", 0),
                cond_src: Some("true".into()),
            },
        ),
    ];
    let mut out = String::new();
    for (name, cmd) in cases {
        let mut e = engine_with(&src);
        out.push_str(&format!("### {name}\n{}\n", run(&mut e, cmd)));
    }
    snapshot("event_sheet_rejections", &out);
}

#[test]
fn event_sheet_command_titles() {
    let t = EditCommand::SetTrigger {
        event: r("station:Main/events/1", 0),
        trigger_src: "x.click".into(),
    };
    assert_eq!(t.title(), "Set trigger x.click");
}

/// Regression (found by the property test on CI): an event whose guard wraps has its `{` on
/// the `when …` continuation line. Filling its empty body must indent from the event, not
/// from that line.
#[test]
fn fill_empty_body_under_wrapped_guard() {
    let mut e = engine_with(&base());
    let long = "local.phase == Phase.Idle, global.count < 100000000 or global.count == 12345678";
    let go = |e: &Engine| r("station:Main/events/go", e.version(URI).unwrap());
    let cmd = EditCommand::SetCondition {
        node: go(&e),
        cond_src: Some(long.into()),
    };
    let v = e.version(URI).unwrap();
    assert!(matches!(
        e.apply_command(URI, v, &cmd),
        CommandResult::Applied(_)
    ));
    for _ in 0..2 {
        let v = e.version(URI).unwrap();
        let cmd = EditCommand::DeleteNode {
            node: r("station:Main/events/go/body/0", v),
        };
        assert!(matches!(
            e.apply_command(URI, v, &cmd),
            CommandResult::Applied(_)
        ));
    }
    assert!(e.text(URI).unwrap().contains("12345678 {}"));
    let v = e.version(URI).unwrap();
    let cmd = EditCommand::MoveNode {
        node: r("station:Main/events/1/body/0", v),
        new_parent: go(&e),
        index: 0,
    };
    assert!(matches!(
        e.apply_command(URI, v, &cmd),
        CommandResult::Applied(_)
    ));
    let after = e.text(URI).unwrap().to_string();
    assert_eq!(gembarq_syntax::format_source(&after).unwrap(), after);
    assert!(
        after.contains("12345678 {\n      set local.phase = Phase.Done\n    }\n"),
        "{after}"
    );
}

/// A-35: `SetDoc` writes, replaces and removes `///` lines, keeping the item's indent.
#[test]
fn set_doc_writes_replaces_and_removes_descriptions() {
    use gembarq_edit::EditCommand::SetDoc;
    let mut e = engine_with(&base());
    let doc = |e: &Engine, path: &str| {
        let m = gembarq_edit::flow_model(e.text(URI).unwrap());
        match path {
            "app" => m.doc,
            "station" => m
                .stations
                .iter()
                .find(|s| s.name == "Main")
                .and_then(|s| s.doc.clone()),
            "event" => m.stations.iter().find(|s| s.name == "Main").and_then(|s| {
                s.events
                    .iter()
                    .find(|x| x.label.as_deref() == Some("go"))
                    .and_then(|x| x.doc.clone())
            }),
            "field" => m
                .globals
                .iter()
                .find(|f| f.name == "count")
                .and_then(|f| f.doc.clone()),
            _ => None,
        }
    };
    let set = |e: &mut Engine, path: &str, text: &str| {
        run(
            e,
            SetDoc {
                node: r(path, e.version(URI).unwrap()),
                text: text.into(),
            },
        )
    };

    // New description on an indented event.
    let out = set(
        &mut e,
        "station:Main/events/go",
        "Counts a run.\n\nOne line per press.",
    );
    assert!(
        out.contains("+    /// Counts a run.\n+    ///\n+    /// One line per press.\n"),
        "{out}"
    );
    assert_eq!(
        doc(&e, "event").as_deref(),
        Some("Counts a run.\n\nOne line per press.")
    );
    // Replacing keeps one block; removing takes it out and leaves the event as it was.
    set(&mut e, "station:Main/events/go", "Counts a run.");
    assert_eq!(doc(&e, "event").as_deref(), Some("Counts a run."));
    set(&mut e, "station:Main/events/go", "  ");
    assert_eq!(doc(&e, "event"), None);
    assert_eq!(e.text(URI).unwrap(), base());

    // The app header already has one: it is replaced.
    set(&mut e, "app", "Edit fixture.");
    assert_eq!(doc(&e, "app").as_deref(), Some("Edit fixture."));
    assert!(
        e.text(URI)
            .unwrap()
            .starts_with("/// Edit fixture.\napp \"Edit Base\"")
    );
    // A station and a global field.
    set(&mut e, "station:Main", "The main screen.");
    assert_eq!(doc(&e, "station").as_deref(), Some("The main screen."));
    set(&mut e, "global/count", "Runs today.");
    assert_eq!(doc(&e, "field").as_deref(), Some("Runs today."));
    assert!(
        e.text(URI)
            .unwrap()
            .contains("global {\n  /// Runs today.\n  count: Int")
    );
}

// ---- server connections (A-49) ----

fn setting(name: &str, src: Option<&str>) -> SettingSpec {
    SettingSpec {
        name: name.into(),
        expr_src: src.map(Into::into),
    }
}

fn upsert_api(name: &str, settings: Vec<SettingSpec>, config: Option<&str>) -> EditCommand {
    EditCommand::UpsertApi {
        api: ApiSpec {
            name: name.into(),
            settings,
        },
        config: config.map(|c| StateFieldSpec {
            name: c.into(),
            type_src: "String".into(),
            init_src: String::new(),
            writable_by: None,
        }),
    }
}

fn request(
    name: &str,
    method: &str,
    path: &str,
    params: &[(&str, &str)],
    ret: &str,
) -> EndpointSpec {
    EndpointSpec {
        name: name.into(),
        method: method.into(),
        path: path.into(),
        params: params
            .iter()
            .map(|(n, t)| ParamSpec {
                kind: None,
                name: (*n).into(),
                wire: None,
                type_src: (*t).into(),
            })
            .collect(),
        body_mode: None,
        response_src: ret.into(),
        settings: vec![],
    }
}

fn upsert_endpoint(api: &str, endpoint: EndpointSpec, decls: &[&str]) -> EditCommand {
    EditCommand::UpsertEndpoint {
        api: r(&format!("api:{api}"), 0),
        endpoint,
        decls: decls.iter().map(|d| (*d).to_string()).collect(),
        api_settings: vec![],
    }
}

const NO_REQUESTS: &str = "app \"A\" version \"0.1.0\" start Main\n\napi Erp {\n  base_url = \"http://erp.local\"\n}\n\nstation Main {\n  layout {}\n}\n";
const ONE_LINE: &str = "app \"A\" version \"0.1.0\" start Main\n\napi Erp { base_url = \"http://erp.local\" }\n\nstation Main {\n  layout {}\n}\n";
const TRAILING: &str = "app \"A\" version \"0.1.0\" start Main\n\napi Erp {\n  // The test server\n  base_url = \"http://erp.local\" // plain http\n\n  /// Reads one item.\n  GET item(id: Int) \"/items/{id}\" -> String\n}\n\nstation Main {\n  layout {}\n}\n";

/// A-64: the names the server uses, and names the language also takes (`version`).
#[test]
fn a_request_keeps_the_names_of_its_server() {
    let mut ep = request(
        "list",
        "GET",
        "/orders",
        &[("size", "Int"), ("version", "Int")],
        "String",
    );
    ep.params[0].wire = Some("page[size]".into());
    ep.params[1].kind = Some("header".into());
    ep.params[1].wire = Some("If-Match".into());
    let mut e = engine_with(NO_REQUESTS);
    let done = e.apply_command(URI, 0, &upsert_endpoint("Erp", ep.clone(), &[]));
    assert!(matches!(done, CommandResult::Applied(_)), "{done:?}");
    let text = e.text(URI).unwrap().to_string();
    assert!(
        text.contains(r#"GET list(size as "page[size]": Int, header version as "If-Match": Int) "/orders" -> String"#),
        "{text}"
    );
    let now = e.snapshot(URI).unwrap();
    let shown = &now.view.apis[0].endpoints[0].params;
    assert_eq!(shown[0].wire.as_deref(), Some("page[size]"));
    assert_eq!(shown[1].name, "version");
    ep.params[1].name = "a b".into();
    let again = e.apply_command(URI, now.version, &upsert_endpoint("Erp", ep, &[]));
    assert!(matches!(again, CommandResult::Rejected(_)));
}

#[test]
fn connection_command_snapshots() {
    let base = base();
    let mes = common::example("mes_station_rest");
    let cases: Vec<(&str, &str, EditCommand)> = vec![
        (
            "a first connection and the address each PC sets",
            &base,
            upsert_api(
                "Erp",
                vec![
                    setting("base_url", Some("config.erp_url")),
                    setting("auth", Some("profile(\"erp\")")),
                    setting("timeout", Some("5s")),
                ],
                Some("erp_url"),
            ),
        ),
        (
            "a second connection goes after the first",
            &mes,
            upsert_api(
                "Erp",
                vec![setting("base_url", Some("\"http://erp.local\""))],
                None,
            ),
        ),
        (
            "change, add and remove settings",
            &mes,
            upsert_api(
                "Mes",
                vec![
                    setting("timeout", Some("10s")),
                    setting("max_response", Some("1000000")),
                    setting("retry", None),
                ],
                Some("mes_base_url"),
            ),
        ),
        (
            "a new default address for a config value",
            &mes,
            EditCommand::UpsertApi {
                api: ApiSpec {
                    name: "Mes".into(),
                    settings: vec![],
                },
                config: Some(StateFieldSpec {
                    name: "mes_base_url".into(),
                    type_src: "String".into(),
                    init_src: "\"http://mes.local\"".into(),
                    writable_by: None,
                }),
            },
        ),
        (
            "a new setting keeps the comment on the line before it",
            TRAILING,
            upsert_api("Erp", vec![setting("timeout", Some("5s"))], None),
        ),
        (
            "a new setting in a one-line connection",
            ONE_LINE,
            upsert_api("Erp", vec![setting("timeout", Some("5s"))], None),
        ),
        (
            "the first request of a connection, with its types",
            ONE_LINE,
            upsert_endpoint(
                "Erp",
                request(
                    "item",
                    "GET",
                    "/items/{serial}",
                    &[("serial", "String")],
                    "Item",
                ),
                &[
                    "type Part = { no: String, qty: Int }",
                    "type Item = { serial: String, parts: List<Part> }",
                ],
            ),
        ),
        (
            "the first request with a setting of the connection",
            NO_REQUESTS,
            EditCommand::UpsertEndpoint {
                api: r("api:Erp", 0),
                endpoint: request("item", "GET", "/items", &[], "Item"),
                decls: vec!["type Item = { serial_no: String }".into()],
                api_settings: vec![setting("json_case", Some("\"camel\""))],
            },
        ),
        (
            "another request; its type follows the others",
            &mes,
            upsert_endpoint(
                "Mes",
                EndpointSpec {
                    settings: vec![prop("timeout", "20s"), prop("idempotent", "true")],
                    ..request(
                        "label",
                        "POST",
                        "/labels",
                        &[("req", "ScanRequest")],
                        "Label",
                    )
                },
                &["type Label = { zpl: String }"],
            ),
        ),
        (
            "replace a request and keep its description",
            TRAILING,
            upsert_endpoint(
                "Erp",
                EndpointSpec {
                    params: vec![
                        ParamSpec {
                            kind: None,
                            name: "id".into(),
                            wire: None,
                            type_src: "Int".into(),
                        },
                        ParamSpec {
                            kind: Some("header".into()),
                            name: "x_line".into(),
                            wire: None,
                            type_src: "String?".into(),
                        },
                    ],
                    ..request("item", "GET", "/v2/items/{id}", &[], "String")
                },
                &[],
            ),
        ),
    ];
    let mut out = String::new();
    for (name, src, cmd) in cases {
        let mut e = engine_with(src);
        out.push_str(&format!("### {name}\n{}\n", run(&mut e, cmd)));
        // What a command writes is already formatted.
        if src != ONE_LINE {
            let text = e.text(URI).unwrap().to_string();
            assert_eq!(
                gembarq_syntax::format_source(&text).unwrap(),
                text,
                "{name}"
            );
        }
        assert!(e.snapshot(URI).unwrap().parse_ok, "{name}");
    }
    snapshot("connections", &out);
}

#[test]
fn connection_rejections() {
    let mes = common::example("mes_station_rest");
    let bad = |f: &dyn Fn(&mut EndpointSpec)| {
        let mut ep = request("x", "GET", "/x", &[], "String");
        f(&mut ep);
        upsert_endpoint("Mes", ep, &[])
    };
    let cases = vec![
        ("name with a space", upsert_api("My Erp", vec![], None)),
        (
            "a setting that closes the block",
            upsert_api(
                "Mes",
                vec![setting("timeout", Some("5s }\nstation Evil {"))],
                None,
            ),
        ),
        ("not a method", bad(&|e| e.method = "FETCH".into())),
        (
            "a quote in the path",
            bad(&|e| e.path = "/x\" -> String\nGET y() \"/y".into()),
        ),
        (
            "an unfinished type",
            bad(&|e| e.response_src = "List<".into()),
        ),
        (
            "two answers",
            bad(&|e| e.response_src = "String\nGET y() \"/y\" -> String".into()),
        ),
        (
            "a quote in a server name",
            bad(&|e| {
                e.params = vec![ParamSpec {
                    kind: None,
                    name: "a".into(),
                    wire: Some("a\": Int) \"/y\" -> Unit //".into()),
                    type_src: "String".into(),
                }];
            }),
        ),
        (
            "a parameter kind that does not exist",
            bad(&|e| {
                e.params = vec![ParamSpec {
                    kind: Some("cookie".into()),
                    name: "a".into(),
                    wire: None,
                    type_src: "String".into(),
                }];
            }),
        ),
        (
            "a type that exists",
            upsert_endpoint(
                "Mes",
                request("x", "GET", "/x", &[], "Session"),
                &["type Session = { a: Int }"],
            ),
        ),
        (
            "something other than a type",
            upsert_endpoint(
                "Mes",
                request("x", "GET", "/x", &[], "String"),
                &["station Evil {}"],
            ),
        ),
        (
            "no such connection",
            upsert_endpoint("Erp", request("x", "GET", "/x", &[], "String"), &[]),
        ),
    ];
    let mut out = String::new();
    for (name, cmd) in cases {
        let mut e = engine_with(&mes);
        let CommandResult::Rejected(rej) = e.apply_command(URI, 0, &cmd) else {
            panic!("{name}: expected a rejection");
        };
        assert_eq!(e.text(URI).unwrap(), mes, "{name}");
        out.push_str(&format!("{name}: {:?} — {}\n", rej.reason, rej.message));
    }
    snapshot("connection_rejections", &out);
}

#[test]
fn view_reads_a_request() {
    let e = engine_with(&common::example("mes_station_rest"));
    let snap = e.snapshot(URI).unwrap();
    let mes = &snap.view.apis[0];
    assert_eq!(mes.settings[0].name, "base_url");
    assert_eq!(mes.settings[0].expr_src, "config.mes_base_url");
    let items = mes.endpoints.iter().find(|x| x.name == "items").unwrap();
    assert_eq!(
        (items.method.as_str(), items.path.as_str()),
        ("GET", "/lines/{line}/items")
    );
    assert_eq!(items.params[1].type_src, "Int");
    assert_eq!(items.response_src, "List<WorkItem>");
    let scan = mes.endpoints.iter().find(|x| x.name == "scan").unwrap();
    assert_eq!(scan.settings[0].expr_src, "8s");
}

/// A-55: the app's look is set, changed and removed in the header, and nothing else moves.
#[test]
fn set_prop_sets_changes_and_removes_the_theme() {
    let theme = |e: &Engine| e.snapshot(URI).unwrap().view.app.clone().unwrap().theme;
    let set = |e: &mut Engine, src: Option<&str>| {
        let v = e.version(URI).unwrap();
        run(
            e,
            EditCommand::SetProp {
                node: r("app", v),
                prop: "theme".into(),
                expr_src: src.map(Into::into),
            },
        )
    };
    let start = base();
    let mut e = engine_with(&start);
    assert_eq!(theme(&e), None);
    let out = set(&mut e, Some("\"midnight\""));
    assert!(
        out.contains(
            "+app \"Edit Base\" version \"0.1.0\" start Main {\n+  theme = \"midnight\"\n+}\n"
        ),
        "{out}"
    );
    assert_eq!(theme(&e).as_deref(), Some("midnight"));
    set(&mut e, Some("\"paper\""));
    assert_eq!(theme(&e).as_deref(), Some("paper"));
    set(&mut e, None);
    assert_eq!(e.text(URI).unwrap(), start);

    // Beside other settings, on one line or several.
    for block in ["{ lang = 1 }", "{\n  lang = 1\n}"] {
        let src = start.replacen("start Main\n", &format!("start Main {block}\n"), 1);
        let mut e = engine_with(&src);
        set(&mut e, Some("\"sky\""));
        assert!(
            e.text(URI)
                .unwrap()
                .contains("{\n  lang = 1\n  theme = \"sky\"\n}\n"),
            "{}",
            e.text(URI).unwrap()
        );
        set(&mut e, None);
        assert_eq!(theme(&e), None);
        assert!(e.text(URI).unwrap().contains("lang = 1"));
    }
    let out = set(&mut e, Some("Tone.Info"));
    assert!(out.contains("`theme` is a text in quotes"), "{out}");
}

/// A-70: the main colour and the corners are written beside the look.
#[test]
fn set_prop_writes_the_apps_own_color_and_corners() {
    let start = base();
    let mut e = engine_with(&start);
    let mut set = |prop: &str, src: Option<&str>| {
        let node = r("app", e.snapshot(URI).unwrap().version);
        let (prop, expr_src) = (prop.into(), src.map(Into::into));
        run(
            &mut e,
            EditCommand::SetProp {
                node,
                prop,
                expr_src,
            },
        );
        e.snapshot(URI).unwrap().view.app.unwrap()
    };
    set("color", Some("\"#e4002b\""));
    let app = set("corners", Some("\"round\""));
    assert_eq!(app.color.as_deref(), Some("#e4002b"));
    assert_eq!(app.corners.as_deref(), Some("round"));
    // And how its window opens (A-80).
    let app = set("window", Some("\"fullscreen\""));
    assert_eq!(app.window.as_deref(), Some("fullscreen"));
    set("window", None);
    set("color", None);
    set("corners", None);
    assert_eq!(e.text(URI).unwrap(), start);
}

/// A-68: translations are added, changed and taken out line by line, and comments stay.
#[test]
fn set_translations_writes_one_language() {
    let set = |e: &mut Engine, language: &str, texts: &[(&str, Option<&str>)]| {
        let texts = texts
            .iter()
            .map(|(key, t)| TranslationSpec {
                key: (*key).into(),
                translation: t.map(Into::into),
            })
            .collect();
        let language = language.into();
        run(e, EditCommand::SetTranslations { language, texts })
    };
    let start = "app \"A\" version \"0.1.0\" start Main\n\nstation Main {\n  local { n: Int = 0 }\n  layout {\n    Text(text: \"Part {local.n}\")\n    Text(text: \"Go\")\n  }\n}\n";
    let mut e = engine_with(start);
    let snap = e.snapshot(URI).unwrap();
    let keys: Vec<_> = snap.view.texts.iter().map(|t| t.key.as_str()).collect();
    assert_eq!(keys, ["Part {1}", "Go"]);

    let out = set(&mut e, "pt-BR", &[("Go", Some("Vá \"já\" {x}"))]);
    assert!(out.ends_with("select: language:pt-BR\n"), "{out}");
    assert!(
        e.text(URI)
            .unwrap()
            .ends_with("}\n\nlanguage pt_BR {\n  \"Go\" = \"Vá \\\"já\\\" {{x}}\"\n}\n"),
        "{}",
        e.text(URI).unwrap()
    );
    let view = e.snapshot(URI).unwrap().view.clone();
    assert_eq!(view.languages[0].code, "pt-BR");
    assert_eq!(view.languages[0].texts[0].translation, "Vá \"já\" {x}");

    // A comment above a line stays when the line changes, and the order of the file too.
    let src = format!(
        "{start}\nlanguage th {{\n  // Short, it is on a button.\n  \"Go\" = \"ไป\"\n  \"Old\" = \"เก่า\"\n}}\n"
    );
    let mut e = engine_with(&src);
    set(
        &mut e,
        "th",
        &[
            ("Old", None),
            ("Part {1}", Some("ชิ้น {1}")),
            ("Go", Some("ไปเลย")),
        ],
    );
    assert!(
        e.text(URI).unwrap().ends_with(
            "language th {\n  // Short, it is on a button.\n  \"Go\" = \"ไปเลย\"\n  \"Part {1}\" = \"ชิ้น {1}\"\n}\n"
        ),
        "{}",
        e.text(URI).unwrap()
    );

    // A language that is new and has no texts yet, and taking one out.
    set(&mut e, "de", &[]);
    assert!(e.text(URI).unwrap().contains("language de {}\n"));
    let v = e.version(URI).unwrap();
    let node = r("language:de", v);
    run(&mut e, EditCommand::DeleteNode { node });
    assert!(!e.text(URI).unwrap().contains("language de"));
    let out = set(&mut e, "not a language", &[]);
    assert!(out.starts_with("rejected"), "{out}");
}
