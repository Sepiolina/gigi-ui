//! Diagrams generated from a [`FlowModel`] (RFC-001 §8.1, A-35): the app map, one flowchart per
//! event, a swimlane per scope, a state diagram per enum field and one per `InputFlow`. They are
//! plain graphs (nodes, edges, lanes): Studio lays them out and draws them, and [`mermaid`]
//! writes them as Mermaid text for Markdown documentation. Nothing is laid out here.
//!
//! A node's `group` names the node that contains it (a station holds its events, a decision its
//! branches). Collapsing a group hides what is inside and moves edges to the group itself
//! ([`collapse`]).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::api::{NodeRef, Span};
use crate::flow::{FlowEvent, FlowField, FlowModel, FlowStation, FlowStep, each_step};

/// A generated diagram.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Diagram {
    /// `map`, `event:<path>`, `lanes:<station|@app>`, `state:<path>`, `input:<path>`.
    pub id: String,
    /// `map`, `event`, `lanes`, `state`, `input`.
    pub kind: String,
    /// Title.
    pub title: String,
    /// `TB` (top to bottom) or `LR` (left to right).
    pub direction: String,
    /// Boxes.
    pub nodes: Vec<DiagramNode>,
    /// Arrows.
    pub edges: Vec<DiagramEdge>,
    /// Swimlanes, in order (empty for other kinds).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lanes: Vec<DiagramLane>,
}

/// A box.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DiagramNode {
    /// Identifier.
    pub id: String,
    /// Text shown.
    pub label: String,
    /// `start`, `screen`, `event`, `action`, `call`, `decision`, `loop`, `goto`, `end`,
    /// `state`, `field`, `note`.
    pub shape: String,
    /// The node that contains this one (collapsing it hides this one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Swimlane id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lane: Option<String>,
    /// The source it stands for (click to reveal).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<NodeRef>,
    /// Where that source is in the text (problem markers).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<Span>,
    /// Source or extra text for a tooltip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// An arrow.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DiagramEdge {
    /// Source node id.
    pub from: String,
    /// Target node id.
    pub to: String,
    /// Text shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// `solid` or `dashed` (answers, going back, optional paths).
    pub style: String,
}

/// A swimlane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DiagramLane {
    /// Identifier.
    pub id: String,
    /// Text shown.
    pub label: String,
}

/// One entry of [`index`]: a diagram that can be made for this app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DiagramRef {
    /// Identifier.
    pub id: String,
    /// Kind.
    pub kind: String,
    /// Title.
    pub title: String,
    /// `App` or the station it belongs to.
    pub group: String,
}

const MAX_LABEL: usize = 72;

fn short(s: &str) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= MAX_LABEL {
        one
    } else {
        format!("{}…", one.chars().take(MAX_LABEL - 1).collect::<String>())
    }
}

struct Builder {
    d: Diagram,
    next: usize,
}

impl Builder {
    fn new(id: String, kind: &str, title: String, direction: &str) -> Self {
        Self {
            d: Diagram {
                id,
                kind: kind.into(),
                title,
                direction: direction.into(),
                ..Diagram::default()
            },
            next: 0,
        }
    }

    fn node(
        &mut self,
        label: &str,
        shape: &str,
        group: Option<&str>,
        lane: Option<&str>,
        node: Option<(&NodeRef, Span)>,
        detail: Option<&str>,
    ) -> String {
        let id = format!("n{}", self.next);
        self.next += 1;
        self.named(&id, label, shape, group, lane, node, detail);
        id
    }

    #[allow(clippy::too_many_arguments)]
    fn named(
        &mut self,
        id: &str,
        label: &str,
        shape: &str,
        group: Option<&str>,
        lane: Option<&str>,
        node: Option<(&NodeRef, Span)>,
        detail: Option<&str>,
    ) {
        self.d.nodes.push(DiagramNode {
            id: id.to_string(),
            label: short(label),
            shape: shape.into(),
            group: group.map(str::to_string),
            lane: lane.map(str::to_string),
            node: node.map(|(n, _)| n.clone()),
            span: node.map(|(_, s)| s),
            detail: detail
                .filter(|d| !d.is_empty() && *d != label)
                .map(str::to_string),
        });
    }

    fn edge(&mut self, from: &str, to: &str, label: Option<&str>, dashed: bool) {
        self.d.edges.push(DiagramEdge {
            from: from.into(),
            to: to.into(),
            label: label.filter(|l| !l.is_empty()).map(short),
            style: if dashed { "dashed" } else { "solid" }.into(),
        });
    }
}

fn event_name(e: &FlowEvent) -> String {
    e.label.clone().unwrap_or_else(|| e.trigger.src.clone())
}

fn station_label(s: &FlowStation) -> String {
    match &s.title {
        Some(t) if *t != s.name => format!("{} ({})", t, s.name),
        _ => s.name.clone(),
    }
}

fn enum_of<'m>(m: &'m FlowModel, ty: &str) -> Option<&'m crate::flow::FlowEnum> {
    m.enums.iter().find(|e| e.name == ty.trim())
}

/// Every diagram this app has, grouped for a picker.
#[must_use]
pub fn index(m: &FlowModel) -> Vec<DiagramRef> {
    let mut out = vec![DiagramRef {
        id: "map".into(),
        kind: "map".into(),
        title: "App map".into(),
        group: "App".into(),
    }];
    if !m.events.is_empty() {
        out.push(DiagramRef {
            id: "lanes:@app".into(),
            kind: "lanes".into(),
            title: "Who does what (app-wide)".into(),
            group: "App".into(),
        });
    }
    for g in &m.globals {
        if enum_of(m, &g.ty).is_some() {
            out.push(DiagramRef {
                id: format!("state:{}", g.node.path),
                kind: "state".into(),
                title: format!("States of {}", g.place),
                group: "App".into(),
            });
        }
    }
    for e in &m.events {
        out.push(DiagramRef {
            id: format!("event:{}", e.node.path),
            kind: "event".into(),
            title: e.summary.clone(),
            group: "App".into(),
        });
    }
    for s in &m.stations {
        if !s.events.is_empty() {
            out.push(DiagramRef {
                id: format!("lanes:{}", s.name),
                kind: "lanes".into(),
                title: format!("Who does what on {}", s.name),
                group: s.name.clone(),
            });
        }
        for f in &s.locals {
            if enum_of(m, &f.ty).is_some() {
                out.push(DiagramRef {
                    id: format!("state:{}", f.node.path),
                    kind: "state".into(),
                    title: format!("States of {}", f.place),
                    group: s.name.clone(),
                });
            }
        }
        for i in &s.input_flows {
            out.push(DiagramRef {
                id: format!("input:{}", i.node.path),
                kind: "input".into(),
                title: format!("Field order ({})", i.name),
                group: s.name.clone(),
            });
        }
        for e in &s.events {
            out.push(DiagramRef {
                id: format!("event:{}", e.node.path),
                kind: "event".into(),
                title: e.summary.clone(),
                group: s.name.clone(),
            });
        }
    }
    out
}

/// The diagram `id` names (see [`index`]), or `None` if it does not exist.
#[must_use]
pub fn diagram(m: &FlowModel, id: &str) -> Option<Diagram> {
    if id == "map" {
        return Some(app_map(m));
    }
    let (kind, target) = id.split_once(':')?;
    match kind {
        "event" => {
            let (scope, e) = all_events(m)
                .into_iter()
                .find(|(_, e)| e.node.path == target)?;
            Some(event_flow(id, scope, e))
        }
        "lanes" => Some(swimlane(m, id, target)),
        "state" => {
            let (scope, f) = all_fields(m)
                .into_iter()
                .find(|(_, f)| f.node.path == target)?;
            state_diagram(m, id, scope, f)
        }
        "input" => {
            let s = m
                .stations
                .iter()
                .find(|s| s.input_flows.iter().any(|i| i.node.path == target))?;
            let i = s.input_flows.iter().find(|i| i.node.path == target)?;
            Some(input_diagram(id, s, i))
        }
        _ => None,
    }
}

fn all_events(m: &FlowModel) -> Vec<(Option<&FlowStation>, &FlowEvent)> {
    let mut out: Vec<_> = m.events.iter().map(|e| (None, e)).collect();
    for s in &m.stations {
        out.extend(s.events.iter().map(|e| (Some(s), e)));
    }
    out
}

fn all_fields(m: &FlowModel) -> Vec<(Option<&FlowStation>, &FlowField)> {
    let mut out: Vec<_> = m.globals.iter().map(|f| (None, f)).collect();
    for s in &m.stations {
        out.extend(s.locals.iter().map(|f| (Some(s), f)));
    }
    out
}

/// Screens and how the app moves between them. Each station holds the events that leave it.
fn app_map(m: &FlowModel) -> Diagram {
    let mut b = Builder::new(
        "map".into(),
        "map",
        if m.name.is_empty() {
            "App map".into()
        } else {
            format!("{} — app map", m.name)
        },
        "LR",
    );
    let sid = |n: &str| format!("s_{n}");
    if let Some(start) = &m.start {
        b.named("start", "Start", "start", None, None, None, None);
        if m.stations.iter().any(|s| &s.name == start) {
            b.edge("start", &sid(start), None, false);
        }
    }
    for s in &m.stations {
        b.named(
            &sid(&s.name),
            &station_label(s),
            "screen",
            None,
            None,
            Some((&s.node, s.span)),
            s.doc.as_deref(),
        );
    }
    let known: BTreeSet<&str> = m.stations.iter().map(|s| s.name.as_str()).collect();
    let add_events = |b: &mut Builder, owner: &str, events: &[FlowEvent]| {
        for e in events {
            let mut targets: Vec<String> = Vec::new();
            each_step(&e.steps, &mut |st: &FlowStep| {
                if let Some(g) = &st.goto
                    && !targets.contains(g)
                {
                    targets.push(g.clone());
                }
            });
            if targets.is_empty() {
                continue;
            }
            let ev = b.node(
                &e.summary,
                "event",
                Some(owner),
                None,
                Some((&e.node, e.span)),
                Some(&e.trigger.src),
            );
            b.edge(owner, &ev, None, false);
            for t in targets {
                let to = if known.contains(t.as_str()) {
                    sid(&t)
                } else {
                    t.clone()
                };
                b.edge(&ev, &to, None, false);
            }
        }
    };
    if m.events.iter().any(|e| {
        let mut g = false;
        each_step(&e.steps, &mut |s| g |= s.goto.is_some());
        g
    }) {
        b.named(
            "any",
            "Any screen",
            "note",
            None,
            None,
            None,
            Some("App-wide events run on every screen"),
        );
        add_events(&mut b, "any", &m.events);
    }
    for s in &m.stations {
        add_events(&mut b, &sid(&s.name), &s.events);
    }
    b.d
}

/// One event as a flowchart: trigger, conditions, actions, results, exits.
fn event_flow(id: &str, scope: Option<&FlowStation>, e: &FlowEvent) -> Diagram {
    let title = match scope {
        Some(s) => format!("{} · {}", s.name, e.summary),
        None => format!("App · {}", e.summary),
    };
    let mut b = Builder::new(id.into(), "event", title, "TB");
    let start = b.node(
        &e.summary,
        "event",
        None,
        None,
        Some((&e.node, e.span)),
        Some(&e.trigger.src),
    );
    let ends = steps_flow(&mut b, &e.steps, vec![(start, None)], None);
    if !ends.is_empty() {
        let done = b.node("Done", "end", None, None, None, None);
        for (from, label) in ends {
            b.edge(&from, &done, label.as_deref(), false);
        }
    }
    b.d
}

type Ends = Vec<(String, Option<String>)>;

fn connect(b: &mut Builder, preds: &Ends, to: &str) {
    for (from, label) in preds {
        b.edge(from, to, label.as_deref(), false);
    }
}

fn steps_flow(b: &mut Builder, steps: &[FlowStep], mut preds: Ends, group: Option<&str>) -> Ends {
    for st in steps {
        match st.kind.as_str() {
            "when" | "match" => {
                let label = if st.kind == "when" {
                    st.branches
                        .first()
                        .map_or_else(|| st.text.clone(), |br| format!("{}?", br.label))
                } else {
                    st.text.clone()
                };
                let dec = b.node(
                    &label,
                    "decision",
                    group,
                    None,
                    Some((&st.node, st.span)),
                    Some(&st.src),
                );
                connect(b, &preds, &dec);
                let mut ends = Vec::new();
                for (i, br) in st.branches.iter().enumerate() {
                    let edge_label = if st.kind == "when" {
                        if i == 0 {
                            "yes".to_string()
                        } else if br.label == "else" {
                            "no".to_string()
                        } else {
                            format!("no, {}", br.label)
                        }
                    } else {
                        br.label.clone()
                    };
                    ends.extend(steps_flow(
                        b,
                        &br.steps,
                        vec![(dec.clone(), Some(edge_label))],
                        Some(&dec),
                    ));
                }
                if st.kind == "when" && !st.branches.iter().any(|br| br.label == "else") {
                    ends.push((dec.clone(), Some("no".into())));
                }
                preds = ends;
            }
            "for" => {
                let lp = b.node(
                    &st.text,
                    "loop",
                    group,
                    None,
                    Some((&st.node, st.span)),
                    Some(&st.src),
                );
                connect(b, &preds, &lp);
                let body = st
                    .branches
                    .first()
                    .map(|br| br.steps.as_slice())
                    .unwrap_or_default();
                let ends = steps_flow(b, body, vec![(lp.clone(), Some("each".into()))], Some(&lp));
                for (from, _) in ends {
                    b.edge(&from, &lp, Some("next"), true);
                }
                preds = vec![(lp, Some("done".into()))];
            }
            _ => {
                let shape = if st.goto.is_some() {
                    "goto"
                } else if st.stop {
                    "end"
                } else if st.calls.iter().any(|c| c.kind == "api") {
                    "call"
                } else {
                    "action"
                };
                let n = b.node(
                    &st.text,
                    shape,
                    group,
                    None,
                    Some((&st.node, st.span)),
                    Some(&st.src),
                );
                connect(b, &preds, &n);
                preds = if st.goto.is_some() || st.stop {
                    Vec::new()
                } else {
                    vec![(n, None)]
                };
            }
        }
    }
    preds
}

fn trigger_lane(e: &FlowEvent) -> &'static str {
    match (e.trigger.kind.as_str(), e.trigger.source_kind.as_deref()) {
        ("widget", _) | ("behavior", Some("KeyInput" | "FilePicker" | "InputFlow")) => "operator",
        ("behavior", _) => "devices",
        _ => "screen",
    }
}

fn trigger_text(e: &FlowEvent) -> String {
    e.summary.clone()
}

/// The lane a call runs in: operator dialogs, devices and timers, the screen, or its API.
fn call_lane(scope: Option<&FlowStation>, c: &crate::flow::FlowCall) -> String {
    let root = c.target.split('.').next().unwrap_or("");
    match c.kind.as_str() {
        "api" => format!("api:{root}"),
        "service" if root == "toast" => "screen".into(),
        "behavior" => {
            let kind = scope
                .and_then(|s| s.behaviors.iter().find(|b| b.name == root))
                .map(|b| b.kind.as_str());
            if matches!(kind, Some("FilePicker")) {
                "operator".into()
            } else {
                "devices".into()
            }
        }
        _ => "devices".into(),
    }
}

/// One box of a swimlane row, before boxes doing the same thing are merged.
struct LaneItem {
    label: String,
    shape: &'static str,
    lane: String,
    node: NodeRef,
    span: Span,
    src: Option<String>,
    answered: bool,
    count: usize,
}

impl LaneItem {
    fn add(
        items: &mut Vec<Self>,
        label: String,
        shape: &'static str,
        lane: String,
        s: &FlowStep,
        answered: bool,
    ) {
        if let Some(it) = items
            .iter_mut()
            .find(|it| it.label == label && it.lane == lane)
        {
            it.count += 1;
            it.answered |= answered;
            return;
        }
        let src = (s.kind == "action").then(|| s.src.clone());
        items.push(Self {
            label,
            shape,
            lane,
            node: s.node.clone(),
            span: s.span,
            src,
            answered,
            count: 1,
        });
    }
}

/// Who does what: operator, devices, the screen and each API, one row of boxes per event.
fn swimlane(m: &FlowModel, id: &str, target: &str) -> Diagram {
    let scope = m.stations.iter().find(|s| s.name == target);
    let (title, events, screen) = if target == "@app" {
        (
            "Who does what (app-wide)".to_string(),
            m.events.as_slice(),
            "Screen (any)".to_string(),
        )
    } else {
        (
            format!("Who does what on {target}"),
            scope.map(|s| s.events.as_slice()).unwrap_or_default(),
            format!("Screen ({target})"),
        )
    };
    let mut b = Builder::new(id.into(), "lanes", title, "LR");
    let mut lanes = vec![
        DiagramLane {
            id: "operator".into(),
            label: "Operator".into(),
        },
        DiagramLane {
            id: "devices".into(),
            label: "Devices and timers".into(),
        },
        DiagramLane {
            id: "screen".into(),
            label: screen,
        },
    ];
    let mut apis: Vec<String> = Vec::new();
    for e in events {
        each_step(&e.steps, &mut |s: &FlowStep| {
            for c in s.calls.iter().filter(|c| c.kind == "api") {
                let api = c.target.split('.').next().unwrap_or("").to_string();
                if !apis.contains(&api) {
                    apis.push(api);
                }
            }
        });
    }
    lanes.extend(apis.iter().map(|a| DiagramLane {
        id: format!("api:{a}"),
        label: format!("{a} API"),
    }));
    for e in events {
        let trig = b.node(
            &trigger_text(e),
            "event",
            None,
            Some(trigger_lane(e)),
            Some((&e.node, e.span)),
            Some(&e.trigger.src),
        );
        let handler = b.node(
            &format!("on {}", event_name(e)),
            "action",
            None,
            Some("screen"),
            Some((&e.node, e.span)),
            e.doc.as_deref(),
        );
        b.edge(&trig, &handler, None, false);
        // What the handler does, in order; the same thing done in several branches is one box
        // with a count ("Play the Fail sound ×3").
        let mut items: Vec<LaneItem> = Vec::new();
        each_step(&e.steps, &mut |s: &FlowStep| {
            for c in &s.calls {
                let lane = call_lane(scope, c);
                let (label, shape) = match c.kind.as_str() {
                    "api" => {
                        let (api, ep) = c.target.split_once('.').unwrap_or((&c.target, ""));
                        let found = m
                            .apis
                            .iter()
                            .find(|a| a.name == api)
                            .and_then(|a| a.endpoints.iter().find(|x| x.name == ep));
                        (
                            found.map_or_else(
                                || c.target.clone(),
                                |x| format!("{} {} ({})", x.method, x.path, x.name),
                            ),
                            "call",
                        )
                    }
                    _ if s.calls.len() == 1 && s.kind == "action" => (s.text.clone(), "action"),
                    _ => (c.target.clone(), "action"),
                };
                LaneItem::add(
                    &mut items,
                    label,
                    shape,
                    lane,
                    s,
                    c.awaited && c.kind == "api",
                );
            }
            if let Some(g) = &s.goto {
                LaneItem::add(
                    &mut items,
                    format!("Go to {g}"),
                    "goto",
                    "screen".into(),
                    s,
                    false,
                );
            }
        });
        for it in items {
            let label = if it.count > 1 {
                format!("{} ×{}", it.label, it.count)
            } else {
                it.label
            };
            let n = b.node(
                &label,
                it.shape,
                Some(&handler),
                Some(&it.lane),
                Some((&it.node, it.span)),
                it.src.as_deref(),
            );
            b.edge(&handler, &n, None, false);
            if it.answered {
                b.edge(&n, &handler, Some("answer"), true);
            }
        }
    }
    b.d.lanes = lanes;
    b.d
}

/// `place == E.V`, `place is E.V`, or a match arm `E.V`: the value a condition pins down.
fn pinned(cond: &str, place: &str, en: &str) -> Option<String> {
    for op in ["==", " is "] {
        for part in cond.split(',').flat_map(|p| p.split(" and ")) {
            if let Some((l, r)) = part.split_once(op) {
                let r = r.trim();
                if l.trim() == place
                    && let Some(v) = r.strip_prefix(&format!("{en}."))
                {
                    return Some(v.trim().to_string());
                }
            }
        }
    }
    None
}

/// How an enum field moves between its values: `set place = E.V` per event, from the value its
/// conditions pin down (or any value).
fn state_diagram(
    m: &FlowModel,
    id: &str,
    scope: Option<&FlowStation>,
    f: &FlowField,
) -> Option<Diagram> {
    let en = enum_of(m, &f.ty)?;
    let mut b = Builder::new(id.into(), "state", format!("States of {}", f.place), "LR");
    let vid = |v: &str| format!("v_{v}");
    for v in &en.variants {
        b.named(&vid(v), v, "state", None, None, None, None);
    }
    if let Some(init) = f
        .init
        .as_deref()
        .and_then(|i| i.trim().strip_prefix(&format!("{}.", en.name)))
    {
        b.named(
            "start",
            "Start",
            "start",
            None,
            None,
            Some((&f.node, f.span)),
            None,
        );
        b.edge("start", &vid(init.trim()), None, false);
    }
    let events: Vec<&FlowEvent> = match scope {
        Some(s) => s.events.iter().collect(),
        None => all_events(m).into_iter().map(|(_, e)| e).collect(),
    };
    let mut seen: BTreeMap<(String, String), Vec<String>> = BTreeMap::new();
    /// Follows one path through the steps; returns the value the field holds at its end, if known.
    fn walk(
        steps: &[FlowStep],
        mut from: Option<String>,
        place: &str,
        en: &str,
        out: &mut Vec<(Option<String>, String)>,
    ) -> Option<String> {
        for st in steps {
            if let Some(set) = &st.set
                && set.place == place
            {
                match set
                    .value
                    .strip_prefix(&format!("{en}."))
                    .filter(|_| set.op == "=")
                {
                    Some(v) => {
                        let v = v.trim().to_string();
                        if from.as_deref() != Some(v.as_str()) {
                            out.push((from.clone(), v.clone()));
                        }
                        from = Some(v);
                    }
                    None => from = None,
                }
            }
            if st.branches.is_empty() {
                continue;
            }
            let mut ends = Vec::new();
            for br in &st.branches {
                let pin =
                    if st.kind == "match" && st.src.trim_start_matches("match ").trim() == place {
                        br.label
                            .strip_prefix(&format!("{en}."))
                            .map(|v| v.trim().to_string())
                    } else if st.kind == "when" {
                        pinned(&br.label, place, en)
                    } else {
                        None
                    };
                ends.push(walk(
                    &br.steps,
                    pin.or_else(|| from.clone()),
                    place,
                    en,
                    out,
                ));
            }
            // A `when` without `else` can also fall through unchanged.
            if st.kind == "when" && !st.branches.iter().any(|b| b.label == "else") {
                ends.push(from.clone());
            }
            from = if ends.windows(2).all(|w| w[0] == w[1]) {
                ends.pop().flatten()
            } else {
                None
            };
        }
        from
    }
    for e in events {
        let from = e
            .guard
            .as_deref()
            .and_then(|g| pinned(g, &f.place, &en.name));
        let mut moves = Vec::new();
        walk(&e.steps, from, &f.place, &en.name, &mut moves);
        for (from, to) in moves {
            let key = (from.unwrap_or_else(|| "*".into()), to);
            let names = seen.entry(key).or_default();
            let n = event_name(e);
            if !names.contains(&n) {
                names.push(n);
            }
        }
    }
    if seen.keys().any(|(f, _)| f == "*") {
        b.named("any", "Any state", "note", None, None, None, None);
    }
    for ((from, to), names) in seen {
        let src = if from == "*" {
            "any".to_string()
        } else {
            vid(&from)
        };
        b.edge(&src, &vid(&to), Some(&names.join(", ")), false);
    }
    Some(b.d)
}

/// An `InputFlow`'s fields in order: Enter or auto-advance forward, Backspace back.
fn input_diagram(id: &str, s: &FlowStation, i: &crate::flow::FlowInput) -> Diagram {
    let mut b = Builder::new(
        id.into(),
        "input",
        format!("Field order ({} on {})", i.name, s.name),
        "LR",
    );
    let mut prev: Option<String> = None;
    for step in &i.steps {
        let w = s.widgets.iter().find(|w| &w.id == step);
        let label = w
            .and_then(|w| w.label.clone())
            .unwrap_or_else(|| step.clone());
        let n = format!("f_{step}");
        b.named(
            &n,
            &label,
            "field",
            None,
            None,
            w.map(|w| (&w.node, w.span)),
            Some(&format!("#{step}")),
        );
        if let Some(p) = &prev {
            let auto = i.auto.contains(&prev_id(p));
            b.edge(p, &n, Some(if auto { "auto" } else { "Enter" }), false);
            if i.back_on_empty {
                b.edge(&n, p, Some("Backspace"), true);
            }
        }
        prev = Some(n);
    }
    if let Some(p) = prev {
        b.named("done", "Finished", "end", None, None, None, None);
        let auto = i.auto.contains(&prev_id(&p));
        b.edge(&p, "done", Some(if auto { "auto" } else { "Enter" }), false);
        if let Some(e) = s
            .events
            .iter()
            .find(|e| e.trigger.source == i.name && e.trigger.member == "completed")
        {
            let first = e
                .steps
                .first()
                .map_or_else(|| "nothing".to_string(), |st| st.text.clone());
            let then = b.node(
                &first,
                "action",
                None,
                None,
                Some((&e.node, e.span)),
                Some(&e.trigger.src),
            );
            b.edge("done", &then, Some(&format!("on {}", event_name(e))), false);
        }
    }
    b.d
}

fn prev_id(n: &str) -> String {
    n.strip_prefix("f_").unwrap_or(n).to_string()
}

/// Hides what `collapsed` groups contain (at any depth) and moves their edges to the nearest
/// visible group. Edges that end up inside one node are dropped; parallel edges merge labels.
#[must_use]
pub fn collapse(d: &Diagram, collapsed: &BTreeSet<String>) -> Diagram {
    let parent: BTreeMap<&str, Option<&str>> = d
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n.group.as_deref()))
        .collect();
    let visible = |id: &str| -> String {
        let mut shown = id;
        let mut cur = id;
        while let Some(Some(g)) = parent.get(cur) {
            if collapsed.contains(*g) {
                shown = g;
            }
            cur = g;
        }
        shown.to_string()
    };
    let mut out = Diagram {
        nodes: Vec::new(),
        edges: Vec::new(),
        ..d.clone()
    };
    for n in &d.nodes {
        if visible(&n.id) == n.id {
            out.nodes.push(n.clone());
        }
    }
    let mut merged: Vec<DiagramEdge> = Vec::new();
    for e in &d.edges {
        let (from, to) = (visible(&e.from), visible(&e.to));
        if from == to {
            continue;
        }
        if let Some(x) = merged
            .iter_mut()
            .find(|x| x.from == from && x.to == to && x.style == e.style)
        {
            if let Some(l) = &e.label {
                match &mut x.label {
                    Some(xl) if !xl.split(", ").any(|p| p == l) => {
                        xl.push_str(", ");
                        xl.push_str(l);
                    }
                    None => x.label = Some(l.clone()),
                    _ => {}
                }
            }
            continue;
        }
        merged.push(DiagramEdge {
            from,
            to,
            ..e.clone()
        });
    }
    out.edges = merged;
    out
}

/// Every node that contains another (what can be collapsed).
#[must_use]
pub fn groups(d: &Diagram) -> BTreeSet<String> {
    d.nodes.iter().filter_map(|n| n.group.clone()).collect()
}

fn esc(s: &str) -> String {
    s.replace('"', "#quot;")
        .replace('<', "#lt;")
        .replace('>', "#gt;")
        .replace('|', "#124;")
        .replace('\n', "<br/>")
}

fn mermaid_id(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Mermaid flowchart text (GitHub and many wikis draw it). Lanes become subgraphs.
#[must_use]
pub fn mermaid(d: &Diagram) -> String {
    let mut out = format!(
        "flowchart {}\n",
        if d.direction == "LR" { "LR" } else { "TB" }
    );
    let shape = |n: &DiagramNode| -> String {
        let id = mermaid_id(&n.id);
        let l = esc(&n.label);
        match n.shape.as_str() {
            "start" | "end" => format!("{id}((\"{l}\"))"),
            "event" => format!("{id}([\"{l}\"])"),
            "call" => format!("{id}[[\"{l}\"]]"),
            "decision" => format!("{id}{{\"{l}\"}}"),
            "loop" => format!("{id}{{{{\"{l}\"}}}}"),
            "goto" => format!("{id}>\"{l}\"]"),
            "state" => format!("{id}(\"{l}\")"),
            "field" => format!("{id}[/\"{l}\"/]"),
            _ => format!("{id}[\"{l}\"]"),
        }
    };
    if d.lanes.is_empty() {
        for n in &d.nodes {
            let _ = writeln!(out, "  {}", shape(n));
        }
    } else {
        for lane in &d.lanes {
            let members: Vec<&DiagramNode> = d
                .nodes
                .iter()
                .filter(|n| n.lane.as_deref() == Some(lane.id.as_str()))
                .collect();
            if members.is_empty() {
                continue;
            }
            let _ = writeln!(
                out,
                "  subgraph {}[\"{}\"]",
                mermaid_id(&format!("lane_{}", lane.id)),
                esc(&lane.label)
            );
            for n in members {
                let _ = writeln!(out, "    {}", shape(n));
            }
            out.push_str("  end\n");
        }
        for n in d.nodes.iter().filter(|n| n.lane.is_none()) {
            let _ = writeln!(out, "  {}", shape(n));
        }
    }
    for e in &d.edges {
        let arrow = if e.style == "dashed" { "-.->" } else { "-->" };
        match &e.label {
            Some(l) => {
                let _ = writeln!(
                    out,
                    "  {} {arrow}|\"{}\"| {}",
                    mermaid_id(&e.from),
                    esc(l),
                    mermaid_id(&e.to)
                );
            }
            None => {
                let _ = writeln!(
                    out,
                    "  {} {arrow} {}",
                    mermaid_id(&e.from),
                    mermaid_id(&e.to)
                );
            }
        }
    }
    out
}
