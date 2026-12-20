//! Property tests (RFC-001 §13.6 PR-13): random command sequences always parse, keep every
//! comment and keep a canonically formatted file canonical, and their edits invert exactly
//! (undo = inverse edits).

mod common;

use common::{URI, base, engine_with, example};
use gembarq_edit::view::{StmtView, WidgetView};
use gembarq_edit::{
    CommandResult, EditCommand, Engine, EventSpec, NodeRef, PolicyKind, PolicySpec, PropSpec,
    Scope, ScopeKeyword, StateFieldSpec, SymbolRef, TextResult, WidgetSpec, apply_edits,
    invert_edits,
};
use proptest::prelude::*;

#[derive(Debug, Clone)]
enum Op {
    InsertWidget(usize, usize),
    MoveWidget(usize, usize, usize),
    DeleteWidget(usize),
    SetProp(usize, usize),
    RemoveProp(usize, usize),
    InsertStmt(usize, usize),
    DeleteStmt(usize),
    MoveStmt(usize, usize, usize),
    InsertEvent(usize, usize),
    SetPolicy(usize, usize),
    UpsertField(usize, usize),
    Rename(usize, usize),
    ReplaceStmt(usize, usize),
    SetTrigger(usize, usize),
    SetCondition(usize, usize),
    AddBranch(usize, usize),
    Undo,
}

fn op() -> impl Strategy<Value = Op> {
    let i = || 0usize..64;
    prop_oneof![
        (i(), i()).prop_map(|(a, b)| Op::InsertWidget(a, b)),
        (i(), i(), i()).prop_map(|(a, b, c)| Op::MoveWidget(a, b, c)),
        i().prop_map(Op::DeleteWidget),
        (i(), i()).prop_map(|(a, b)| Op::SetProp(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::RemoveProp(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::InsertStmt(a, b)),
        i().prop_map(Op::DeleteStmt),
        (i(), i(), i()).prop_map(|(a, b, c)| Op::MoveStmt(a, b, c)),
        (i(), i()).prop_map(|(a, b)| Op::InsertEvent(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::SetPolicy(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::UpsertField(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::Rename(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::ReplaceStmt(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::SetTrigger(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::SetCondition(a, b)),
        (i(), i()).prop_map(|(a, b)| Op::AddBranch(a, b)),
        Just(Op::Undo),
    ]
}

fn flatten_widgets(ws: &[WidgetView], out: &mut Vec<WidgetView>) {
    for w in ws {
        out.push(w.clone());
        flatten_widgets(&w.children, out);
    }
}

fn flatten_stmts(ss: &[StmtView], out: &mut Vec<StmtView>, holders: &mut Vec<NodeRef>) {
    for s in ss {
        out.push(s.clone());
        if s.kind == "for" {
            holders.push(s.node.clone());
        }
        for b in s.branches.iter().chain(&s.arms) {
            holders.push(b.node.clone());
            flatten_stmts(&b.body, out, holders);
        }
        flatten_stmts(&s.body, out, holders);
    }
}

struct Targets {
    widgets: Vec<WidgetView>,
    widget_parents: Vec<NodeRef>,
    stmts: Vec<StmtView>,
    holders: Vec<NodeRef>,
    events: Vec<NodeRef>,
    cond_holders: Vec<NodeRef>,
    stations: Vec<String>,
}

fn targets(e: &Engine) -> Targets {
    let snap = e.snapshot(URI).unwrap();
    let mut t = Targets {
        widgets: Vec::new(),
        widget_parents: Vec::new(),
        stmts: Vec::new(),
        holders: Vec::new(),
        events: Vec::new(),
        cond_holders: Vec::new(),
        stations: Vec::new(),
    };
    for s in &snap.view.stations {
        t.stations.push(s.name.clone());
        t.widget_parents.push(s.node.clone());
        let mut ws = Vec::new();
        flatten_widgets(&s.widgets, &mut ws);
        for w in &ws {
            if matches!(w.kind.as_str(), "Grid" | "Panel" | "Flex") {
                t.widget_parents.push(w.node.clone());
            }
        }
        t.widgets.extend(ws);
        for ev in &s.events {
            t.events.push(ev.node.clone());
            t.holders.push(ev.node.clone());
            flatten_stmts(&ev.body, &mut t.stmts, &mut t.holders);
        }
    }
    // Events, sub-event branches and match arms take conditions.
    t.cond_holders = t.events.clone();
    t.cond_holders.extend(
        t.holders
            .iter()
            .filter(|h| h.path.contains("/branch/") || h.path.contains("/arm/"))
            .cloned(),
    );
    t
}

fn pick<T: Clone>(v: &[T], i: usize) -> Option<T> {
    (!v.is_empty()).then(|| v[i % v.len()].clone())
}

const STMTS: &[&str] = &[
    "set local.phase = Phase.Done",
    "audio.play(Cue.Pass)",
    "when local.phase == Phase.Busy {\n  stop\n} else {\n  set local.note = \"x\"\n}",
    "for x in [1, 2, 3] {\n  set global.count += x\n}",
    "wait 1s",
];
const EXPRS: &[&str] = &[
    "12",
    "\"ไทย {local.note}\"",
    "local.phase == Phase.Idle",
    "Tone.Danger",
    "[1, 2]",
];
const TRIGGERS: &[&str] = &["station.enter", "change local.phase(old, new)", "x.click"];
const CONDS: &[Option<&str>] = &[
    Some("global.count > 1"),
    None,
    Some("local.phase == Phase.Idle, global.count < 100000000 or global.count == 12345678"),
];
const PROPS: &[&str] = &["span", "text", "visible", "tone"];
const KINDS: &[(&str, &str, &str)] = &[
    ("Text", "value", "\"hello\""),
    ("Button", "text", "\"OK\""),
    ("Panel", "span", "6"),
    ("Spacer", "span", "1"),
];

fn command(e: &Engine, op: &Op, n: &mut usize) -> Option<EditCommand> {
    let t = targets(e);
    *n += 1;
    Some(match *op {
        Op::InsertWidget(p, k) => {
            let (kind, prop, val) = KINDS[k % KINDS.len()];
            EditCommand::InsertWidget {
                parent: pick(&t.widget_parents, p)?,
                index: (k / 4) as u32,
                widget: WidgetSpec {
                    kind: kind.into(),
                    id: (k % 3 == 0).then(|| format!("w{n}")),
                    props: vec![PropSpec {
                        name: prop.into(),
                        expr_src: val.into(),
                    }],
                    children: Vec::new(),
                },
            }
        }
        Op::MoveWidget(w, p, i) => EditCommand::MoveNode {
            node: pick(&t.widgets, w)?.node,
            new_parent: pick(&t.widget_parents, p)?,
            index: (i % 4) as u32,
        },
        Op::DeleteWidget(w) => EditCommand::DeleteNode {
            node: pick(&t.widgets, w)?.node,
        },
        Op::SetProp(w, k) => EditCommand::SetProp {
            node: pick(&t.widgets, w)?.node,
            prop: PROPS[k % PROPS.len()].into(),
            expr_src: Some(EXPRS[k % EXPRS.len()].into()),
        },
        Op::RemoveProp(w, k) => {
            let wv = pick(&t.widgets, w)?;
            let p = pick(&wv.props, k)?;
            EditCommand::SetProp {
                node: wv.node,
                prop: p.name,
                expr_src: None,
            }
        }
        Op::InsertStmt(h, k) => EditCommand::InsertStmt {
            block: pick(&t.holders, h)?,
            index: (k % 3) as u32,
            stmt_src: STMTS[k % STMTS.len()].into(),
        },
        Op::DeleteStmt(s) => EditCommand::DeleteNode {
            node: pick(&t.stmts, s)?.node,
        },
        Op::MoveStmt(s, h, i) => EditCommand::MoveNode {
            node: pick(&t.stmts, s)?.node,
            new_parent: pick(&t.holders, h)?,
            index: (i % 3) as u32,
        },
        Op::InsertEvent(s, k) => EditCommand::InsertEvent {
            scope: if k % 4 == 0 {
                Scope::Keyword(ScopeKeyword::App)
            } else {
                Scope::Station {
                    station: pick(&t.stations, s)?,
                }
            },
            index: (k % 3) as u32,
            event: EventSpec {
                trigger_src: "station.enter".into(),
                label: (k % 2 == 0).then(|| format!("ev{n}")),
                policy: None,
                guard_src: (k % 3 == 0).then(|| "global.count > 1".into()),
                body: STMTS[..(k % 3)].iter().map(|s| (*s).to_string()).collect(),
            },
        },
        Op::SetPolicy(ev, k) => EditCommand::SetPolicy {
            event: pick(&t.events, ev)?,
            policy: PolicySpec {
                kind: [
                    PolicyKind::DropIfBusy,
                    PolicyKind::CancelPrevious,
                    PolicyKind::Queue,
                ][k % 3],
                args: if k % 3 == 2 {
                    vec![PropSpec {
                        name: "max".into(),
                        expr_src: "3".into(),
                    }]
                } else {
                    Vec::new()
                },
            },
        },
        Op::UpsertField(s, k) => EditCommand::UpsertStateField {
            scope: if k % 2 == 0 {
                Scope::Keyword(ScopeKeyword::Global)
            } else {
                Scope::Station {
                    station: pick(&t.stations, s)?,
                }
            },
            field: StateFieldSpec {
                name: format!("f{}", k % 5),
                type_src: "Int".into(),
                init_src: format!("{k}"),
                writable_by: None,
            },
        },
        Op::Rename(w, k) => {
            let wv = t
                .widgets
                .iter()
                .filter(|w| w.id.is_some())
                .cloned()
                .collect::<Vec<_>>();
            EditCommand::RenameSymbol {
                symbol: SymbolRef::Node {
                    node: pick(&wv, w)?.node,
                },
                new_name: format!("r{k}_{n}"),
            }
        }
        Op::ReplaceStmt(s, k) => EditCommand::ReplaceStmt {
            node: pick(&t.stmts, s)?.node,
            stmt_src: STMTS[k % STMTS.len()].into(),
        },
        Op::SetTrigger(ev, k) => EditCommand::SetTrigger {
            event: pick(&t.events, ev)?,
            trigger_src: TRIGGERS[k % TRIGGERS.len()].into(),
        },
        Op::SetCondition(h, k) => EditCommand::SetCondition {
            node: pick(&t.cond_holders, h)?,
            cond_src: CONDS[k % CONDS.len()].map(Into::into),
        },
        Op::AddBranch(s, k) => {
            let st = t
                .stmts
                .iter()
                .filter(|s| matches!(s.kind.as_str(), "sub_event" | "match"))
                .cloned()
                .collect::<Vec<_>>();
            let st = pick(&st, s)?;
            EditCommand::AddBranch {
                cond_src: if st.kind == "match" {
                    Some("_".into())
                } else {
                    CONDS[k % CONDS.len()].map(Into::into)
                },
                node: st.node,
            }
        }
        Op::Undo => return None,
    })
}

fn comments(text: &str) -> Vec<String> {
    let mut v: Vec<String> = gembarq_syntax::parse(text)
        .syntax()
        .descendants_with_tokens()
        .filter_map(rowan::NodeOrToken::into_token)
        .filter(|t| t.kind().is_trivia() && t.text().starts_with("//"))
        .map(|t| t.text().to_string())
        .collect();
    v.sort();
    v
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn random_command_sequences(app in 0usize..3, ops in proptest::collection::vec(op(), 1..14)) {
        let src = match app {
            0 => base(),
            1 => example("mes_station_rest"),
            _ => example("tool_batch_processor"),
        };
        prop_assert_eq!(gembarq_syntax::format_source(&src).unwrap(), src.clone());
        let mut e = engine_with(&src);
        let mut undo: Vec<(String, Vec<gembarq_edit::TextEdit>)> = Vec::new();
        let mut n = 0usize;
        let mut renamed = false;
        for op in &ops {
            let before = e.text(URI).unwrap().to_string();
            let v = e.version(URI).unwrap();
            if matches!(op, Op::Undo) {
                if let Some((prev, inv)) = undo.pop() {
                    let res = e.apply_text(URI, v, &inv);
                    prop_assert!(matches!(res, TextResult::Applied(_)));
                    prop_assert_eq!(e.text(URI).unwrap(), prev.as_str());
                }
                continue;
            }
            let Some(cmd) = command(&e, op, &mut n) else { continue };
            match e.apply_command(URI, v, &cmd) {
                CommandResult::Applied(a) => {
                    let after = e.text(URI).unwrap().to_string();
                    // Always parses.
                    prop_assert!(a.snapshot.parse_ok, "{:?}\n{}", cmd, after);
                    prop_assert!(gembarq_syntax::parse(&after).is_ok());
                    // The edits are exactly the change; everything else is byte-identical.
                    prop_assert_eq!(apply_edits(&before, &a.edits).unwrap(), after.clone());
                    // Undo = inverse edits.
                    let inv = invert_edits(&before, &a.edits).unwrap();
                    prop_assert_eq!(apply_edits(&after, &inv).unwrap(), before.clone());
                    // Comments survive everything but deletes.
                    if !matches!(cmd, EditCommand::DeleteNode { .. }) {
                        prop_assert_eq!(comments(&before), comments(&after), "{:?}", cmd);
                    }
                    // Subtree formatting keeps a canonical file canonical. (A rename only
                    // swaps names, so a longer name may push a line past the width limit.)
                    if !matches!(cmd, EditCommand::RenameSymbol { .. }) && !renamed {
                        let fmt = gembarq_syntax::format_source(&after).unwrap();
                        prop_assert_eq!(&fmt, &after, "not canonical after {:?}", cmd);
                    }
                    renamed |= matches!(cmd, EditCommand::RenameSymbol { .. });
                    // Selection resolves.
                    if let Some(sel) = &a.select {
                        prop_assert!(e.resolve(URI, sel).is_some(), "select {:?}", sel);
                    }
                    undo.push((before, inv));
                }
                CommandResult::Rejected(r) => {
                    prop_assert_eq!(e.text(URI).unwrap(), before.as_str());
                    prop_assert!(
                        !matches!(r.reason, gembarq_edit::RejectReason::StaleVersion | gembarq_edit::RejectReason::TextHasErrors),
                        "{:?}: {}", cmd, r.message
                    );
                }
            }
        }
    }
}
