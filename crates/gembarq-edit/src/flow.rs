//! What an app does, in a shape diagrams and documentation can use (RFC-001 §8.1, A-35).
//!
//! [`FlowModel`] is built from the same lossless CST as the [`ViewModel`]: for every event it
//! records what triggers it (a widget, a behavior, the station itself or a field change), its
//! steps in order with their plain-language text, the API and behavior calls they make, where
//! they go (`goto`) and what they set. Nothing here is checked: a file with errors still gives
//! a model of what can be read.

use std::collections::BTreeSet;

use gembarq_syntax::{SyntaxKind, SyntaxNode};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::api::{NodeRef, Span};
use crate::cst::{child, children, first_ident, idents, is_expr};
use crate::path::{body_stmts, decl_name, event_trigger, scope_items};
use crate::say::{self, say, text};
use crate::view::{BehaviorView, ViewBuilder, ViewModel, WidgetView, doc_of};

/// The app as a set of screens, events and calls.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowModel {
    /// App name (unquoted), version and start station.
    pub name: String,
    /// Version (unquoted).
    pub version: String,
    /// Start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// `config` fields (set per PC in `instancer.toml`).
    pub config: Vec<FlowField>,
    /// `global` fields.
    pub globals: Vec<FlowField>,
    /// Enums and their variants.
    pub enums: Vec<FlowEnum>,
    /// APIs and their endpoints.
    pub apis: Vec<FlowApi>,
    /// App-scoped behaviors.
    pub behaviors: Vec<FlowBehavior>,
    /// App-scoped events (run on every screen).
    pub events: Vec<FlowEvent>,
    /// Stations in file order.
    pub stations: Vec<FlowStation>,
}

/// A `config`, `global` or `local` field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowField {
    /// Name.
    pub name: String,
    /// `config.x`, `global.x` or `local.x`.
    pub place: String,
    /// Ty.
    #[serde(rename = "type")]
    pub ty: String,
    /// Init.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub init: Option<String>,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
}

/// An enum.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowEnum {
    /// Name.
    pub name: String,
    /// Variant names.
    pub variants: Vec<String>,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
}

/// An API.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowApi {
    /// Name.
    pub name: String,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Endpoints.
    pub endpoints: Vec<FlowEndpoint>,
}

/// `POST login(req: LoginRequest) "/auth/operator" -> Session`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowEndpoint {
    /// Name.
    pub name: String,
    /// HTTP method.
    pub method: String,
    /// URL path.
    pub path: String,
    /// Parameter list as written (`req: LoginRequest`).
    pub params: String,
    /// Result type as written.
    pub returns: String,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
}

/// A behavior instance (`KeyInput scanner`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowBehavior {
    /// Kind.
    pub kind: String,
    /// Name.
    pub name: String,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
}

/// A station (screen).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowStation {
    /// Name.
    pub name: String,
    /// `title = …` text when it is a plain string, else the source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Behaviors.
    pub behaviors: Vec<FlowBehavior>,
    /// `local` fields.
    pub locals: Vec<FlowField>,
    /// Widgets with an `#id`, in layout order.
    pub widgets: Vec<FlowWidget>,
    /// Events.
    pub events: Vec<FlowEvent>,
    /// Stations this one can go to, in first-seen order.
    pub goes_to: Vec<String>,
    /// `InputFlow` behaviors and their steps.
    pub input_flows: Vec<FlowInput>,
}

/// A widget with an `#id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowWidget {
    /// Identifier.
    pub id: String,
    /// Kind.
    pub kind: String,
    /// `label:` or `text:` when it is a plain string.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
}

/// An `InputFlow`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowInput {
    /// Name.
    pub name: String,
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Widget ids in order.
    pub steps: Vec<String>,
    /// Steps that move on by themselves when their value is complete.
    pub auto: Vec<String>,
    /// Backspace in an empty field goes back a step (`back_on_empty`, on unless `false`).
    pub back_on_empty: bool,
}

/// An `on …` event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowEvent {
    /// Source node.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// What starts it.
    pub trigger: FlowTrigger,
    /// Text shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// `when` guard source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard: Option<String>,
    /// Concurrency policy.
    pub policy: String,
    /// Description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// The trigger and guard in words (`When the sign in button is pressed`, A-40).
    pub summary: String,
    /// Steps in order.
    pub steps: Vec<FlowStep>,
}

/// What starts an event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowTrigger {
    /// Source as written (`badge_scanner.scan(code)`).
    pub src: String,
    /// `widget`, `behavior`, `station`, `change` or `other`.
    pub kind: String,
    /// The widget id, behavior name, `station`, or the changed place.
    pub source: String,
    /// The trigger member (`click`, `scan`, `enter`); empty for a change.
    pub member: String,
    /// The behavior's kind (`KeyInput`) or the widget's kind (`Button`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
}

/// One step of an event, in source order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowStep {
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// `action`, `when` (a sub-event with branches), `match`, `for`.
    pub kind: String,
    /// The step in words.
    pub text: String,
    /// Source (leaf steps) or header (`match await Mes.login(…)`).
    pub src: String,
    /// Calls made by this step itself (not by its branches).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub calls: Vec<FlowCall>,
    /// `goto` target.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goto: Option<String>,
    /// `true` for `stop`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stop: bool,
    /// `set place = value`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<FlowSet>,
    /// Branches of `when` / arms of `match`, or the body of `for` as one branch.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub branches: Vec<FlowBranch>,
}

/// A call to an endpoint, a behavior action or a built-in service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowCall {
    /// `Mes.login`, `scanner.stop`, `audio.play`.
    pub target: String,
    /// `api`, `behavior` or `service`.
    pub kind: String,
    /// The result is awaited.
    pub awaited: bool,
}

/// `set place = value` (or `+=` / `-=`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowSet {
    /// Assigned place.
    pub place: String,
    /// `=`, `+=` or `-=`.
    pub op: String,
    /// Value source.
    pub value: String,
}

/// A branch or arm.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FlowBranch {
    /// Source node.
    pub node: NodeRef,
    /// Where it is in the text.
    pub span: Span,
    /// Condition, pattern, `else` or the `for` header, as written.
    pub label: String,
    /// Steps in order.
    pub steps: Vec<FlowStep>,
}

/// Names a scope can call or listen to.
struct Scope<'a> {
    apis: &'a BTreeSet<String>,
    behaviors: Vec<(String, String)>,
    widgets: Vec<(String, String)>,
}

impl Scope<'_> {
    fn behavior_kind(&self, name: &str) -> Option<&str> {
        self.behaviors
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, k)| k.as_str())
    }
    fn widget_kind(&self, id: &str) -> Option<&str> {
        self.widgets
            .iter()
            .find(|(n, _)| n == id)
            .map(|(_, k)| k.as_str())
    }
}

fn unquote(src: &str) -> Option<String> {
    let s = src.trim();
    (s.len() >= 2 && s.starts_with('"') && s.ends_with('"') && !s[1..s.len() - 1].contains('"'))
        .then(|| s[1..s.len() - 1].replace("{{", "{").replace("}}", "}"))
}

fn ids_of(ws: &[WidgetView], out: &mut Vec<FlowWidget>) {
    for w in ws {
        if let Some(id) = &w.id {
            let label = w
                .props
                .iter()
                .find(|p| p.name == "label")
                .or_else(|| w.props.iter().find(|p| p.name == "text"))
                .and_then(|p| unquote(&p.expr_src));
            out.push(FlowWidget {
                id: id.clone(),
                kind: w.kind.clone(),
                label,
                node: w.node.clone(),
                span: w.span,
            });
        }
        ids_of(&w.children, out);
    }
}

fn fields(fs: &[crate::view::FieldView], scope: &str) -> Vec<FlowField> {
    fs.iter()
        .map(|f| FlowField {
            name: f.name.clone(),
            place: format!("{scope}.{}", f.name),
            ty: f.type_src.clone(),
            init: f.init_src.clone(),
            node: f.node.clone(),
            span: f.span,
            doc: f.doc.clone(),
        })
        .collect()
}

fn flow_behaviors(bs: &[BehaviorView]) -> Vec<FlowBehavior> {
    bs.iter()
        .map(|b| FlowBehavior {
            kind: b.kind.clone(),
            name: b.name.clone(),
            node: b.node.clone(),
            span: b.span,
            doc: b.doc.clone(),
        })
        .collect()
}

/// Splits `POST login(req: T) "/path" -> R { … }`.
fn endpoint_parts(src: &str) -> (String, String, String, String, String) {
    let s = src.trim();
    let (method, rest) = s.split_once(char::is_whitespace).unwrap_or(("", s));
    let rest = rest.trim_start();
    let name_end = rest
        .find(|c: char| !(c.is_alphanumeric() || c == '_'))
        .unwrap_or(rest.len());
    let name = rest[..name_end].to_string();
    let mut rest = &rest[name_end..];
    let mut params = String::new();
    if rest.starts_with('(') {
        let mut depth = 0;
        for (i, c) in rest.char_indices() {
            match c {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        params = rest[1..i].trim().to_string();
                        rest = &rest[i + 1..];
                        break;
                    }
                }
                _ => {}
            }
        }
    }
    let rest = rest.trim_start();
    let mut path = String::new();
    let mut after = rest;
    if let Some(r) = rest.strip_prefix('"')
        && let Some(end) = r.find('"')
    {
        path = r[..end].to_string();
        after = &r[end + 1..];
    }
    let returns = after
        .trim_start()
        .strip_prefix("->")
        .map(|r| r.split('{').next().unwrap_or("").trim().to_string())
        .unwrap_or_default();
    (method.to_string(), name, params, path, returns)
}

/// `local.lot` → `lot`, `global.line` → `global line`.
fn place_words(place: &str) -> String {
    let p = place.trim();
    if let Some(r) = p.strip_prefix("local.") {
        r.to_string()
    } else if let Some(r) = p.strip_prefix("global.") {
        say!("global {1}", r)
    } else {
        p.to_string()
    }
}

fn action_verb(action: &str) -> Option<&'static str> {
    Some(match action {
        "start" => text!("Start {1}"),
        "stop" => text!("Stop {1}"),
        "restart" => text!("Restart {1}"),
        "clear" => text!("Clear {1}"),
        "open" => text!("Open {1}"),
        "close" => text!("Close {1}"),
        "next" => text!("Confirm the current step of {1}"),
        "back" => text!("Go back one step in {1}"),
        "lock" => text!("Lock {1}"),
        "unlock" => text!("Unlock {1}"),
        "focus" => text!("Put the cursor in {1}"),
        "show" => text!("Show {1}"),
        "hide" => text!("Hide {1}"),
        "toggle" => text!("Show or hide {1}"),
        _ => return None,
    })
}

/// `info.ok("…")` and its like, with the message and the banner (A-82).
fn banner_words(action: &str) -> Option<&'static str> {
    Some(match action {
        "info" => text!("Show {1} in {2}"),
        "ok" => text!("Show {1} as good news in {2}"),
        "warn" => text!("Show {1} as a warning in {2}"),
        "fail" => text!("Show {1} as a problem in {2}"),
        _ => return None,
    })
}

/// A call that shows a popup, in words (A-54): `alert.hold("Machine stopped", …)` →
/// `Alert "Machine stopped" (hold to close)`.
#[must_use]
pub fn alert_words(call: &str) -> Option<String> {
    let (action, args) = call.trim().strip_prefix("alert.")?.split_once('(')?;
    let title = crate::words::split_all(args.trim_end().strip_suffix(')')?, &[","])
        .first()?
        .trim();
    Some(match action {
        "show" => say!("Show the popup {1}", title),
        "ask" => say!("Ask {1}", title),
        "choose" => say!("Let the operator choose: {1}", title),
        "hold" => say!("Alert {1} (hold to close)", title),
        "unlock" => say!("Alert {1} (needs a code)", title),
        _ => return None,
    })
}

/// A leaf action in words, or `None` when it reads best as code. Matches `describeAction`.
#[must_use]
pub fn action_words(src: &str) -> Option<String> {
    let s = src.trim();
    if let Some(r) = s.strip_prefix("set ") {
        let (place, value) = r.split_once('=')?;
        let (place, op) = match place.trim_end().strip_suffix('+') {
            Some(p) => (p, "+="),
            None => match place.trim_end().strip_suffix('-') {
                Some(p) => (p, "-="),
                None => (place, "="),
            },
        };
        let value = value.trim();
        return Some(match op {
            "+=" => say!("Add {1} to {2}", value, place_words(place)),
            "-=" => say!("Subtract {1} from {2}", value, place_words(place)),
            _ => say!("Set {2} to {1}", value, place_words(place)),
        });
    }
    if let Some(r) = s.strip_prefix("reset ") {
        return Some(say!("Reset {1}", place_words(r)));
    }
    if let Some(r) = s.strip_prefix("goto ") {
        return Some(say!("Go to {1}", r.trim()));
    }
    if s == "stop" {
        return Some(say!("Stop here"));
    }
    if let Some(r) = s.strip_prefix("wait ") {
        return Some(say!("Wait {1}", r.trim()));
    }
    for (svc, words) in [
        ("info", text!("Show message {1}")),
        ("success", text!("Show success {1}")),
        ("warn", text!("Show warning {1}")),
        ("error", text!("Show error {1}")),
    ] {
        if let Some(r) = s.strip_prefix(&format!("toast.{svc}(")) {
            return Some(say::fill(words, &[r.strip_suffix(')')?.trim()]));
        }
    }
    // `await alert.show("Title", …)`: the title says which popup it is (A-54).
    if let Some(r) = s.strip_prefix("await ").and_then(alert_words) {
        return Some(r);
    }
    for (level, words) in [
        ("info", text!("Log {1}")),
        ("warn", text!("Log a warning {1}")),
        ("error", text!("Log an error {1}")),
        ("debug", text!("Log a detail {1}")),
    ] {
        if let Some(r) = s.strip_prefix(&format!("log.{level}(")) {
            return Some(say::fill(words, &[r.strip_suffix(')')?.trim()]));
        }
    }
    if let Some(r) = s.strip_prefix("audio.play(Cue.") {
        return Some(say!(
            "Play the {1} sound",
            say::phrase(r.strip_suffix(')')?)
        ));
    }
    // `audio.play(if c then Cue.A else Cue.B)` (A-37: plain words, not code).
    if let Some(r) = s.strip_prefix("audio.play(if ")
        && let Some((cond, rest)) = r.strip_suffix(')')?.split_once(" then Cue.")
        && let Some((a, b)) = rest.split_once(" else Cue.")
        && [a, b]
            .iter()
            .all(|w| w.chars().all(|c| c.is_alphanumeric() || c == '_'))
    {
        let either = cond.trim().split(" != ").map(|side| {
            side.split(" == ")
                .map(str::to_string)
                .reduce(|a, b| say!("{1} is {2}", a, b))
                .unwrap_or_default()
        });
        let cond = either
            .reduce(|a, b| say!("{1} is not {2}", a, b))
            .unwrap_or_default();
        return Some(say!(
            "Play the {1} sound if {3}, otherwise the {2} sound",
            say::phrase(a),
            say::phrase(b),
            cond
        ));
    }
    // `info.fail("…")`: a message in a banner (A-82).
    if let Some((obj, rest)) = s.split_once('.')
        && let Some((how, text)) = rest.strip_suffix(')').and_then(|r| r.split_once('('))
        && let Some(words) = banner_words(how)
        && obj.chars().all(|c| c.is_alphanumeric() || c == '_')
    {
        return Some(say::fill(words, &[text.trim(), obj]));
    }
    if let Some((obj, rest)) = s.split_once('.')
        && let Some(action) = rest.strip_suffix("()")
        && obj.chars().all(|c| c.is_alphanumeric() || c == '_')
        && let Some(v) = action_verb(action)
    {
        return Some(say::fill(v, &[obj]));
    }
    None
}

/// The flow model of a source text (UTF-8 offsets), for tools without an [`crate::Engine`].
#[must_use]
pub fn flow_model(text: &str) -> FlowModel {
    let parse = gembarq_syntax::parse(text);
    let map = crate::text::OffsetMap::new(text, crate::text::OffsetEncoding::Utf8);
    let vb = ViewBuilder {
        text,
        map: &map,
        version: 0,
    };
    let root = parse.syntax();
    let view = vb.build(&root);
    FlowBuilder::new(&vb, &view).build(&root, &view)
}

pub(crate) struct FlowBuilder<'a, 'b> {
    /// Vb.
    pub vb: &'a ViewBuilder<'b>,
    apis: BTreeSet<String>,
}

impl<'a, 'b> FlowBuilder<'a, 'b> {
    pub(crate) fn new(vb: &'a ViewBuilder<'b>, view: &ViewModel) -> Self {
        Self {
            vb,
            apis: view.apis.iter().map(|a| a.name.clone()).collect(),
        }
    }

    pub(crate) fn build(&self, root: &SyntaxNode, view: &ViewModel) -> FlowModel {
        let app_scope = Scope {
            apis: &self.apis,
            behaviors: view
                .behaviors
                .iter()
                .map(|b| (b.name.clone(), b.kind.clone()))
                .collect(),
            widgets: Vec::new(),
        };
        let mut model = FlowModel {
            name: view
                .app
                .as_ref()
                .and_then(|a| unquote(&a.name_src))
                .unwrap_or_default(),
            version: view
                .app
                .as_ref()
                .and_then(|a| unquote(&a.version_src))
                .unwrap_or_default(),
            start: view.app.as_ref().and_then(|a| a.start.clone()),
            doc: view.app.as_ref().and_then(|a| a.doc.clone()),
            config: fields(&view.config, "config"),
            globals: fields(&view.globals, "global"),
            enums: view
                .enums
                .iter()
                .map(|e| FlowEnum {
                    name: e.name.clone(),
                    variants: e.variants.clone(),
                    doc: e.doc.clone(),
                })
                .collect(),
            apis: view
                .apis
                .iter()
                .map(|a| FlowApi {
                    name: a.name.clone(),
                    node: a.node.clone(),
                    span: a.span,
                    doc: a.doc.clone(),
                    endpoints: a
                        .endpoints
                        .iter()
                        .map(|e| {
                            let (method, name, params, path, returns) = endpoint_parts(&e.src);
                            FlowEndpoint {
                                name: if e.name.is_empty() {
                                    name
                                } else {
                                    e.name.clone()
                                },
                                method,
                                path,
                                params,
                                returns,
                                node: e.node.clone(),
                                span: e.span,
                                doc: e.doc.clone(),
                            }
                        })
                        .collect(),
                })
                .collect(),
            behaviors: flow_behaviors(&view.behaviors),
            events: self.events(root, &app_scope),
            stations: Vec::new(),
        };
        let station_nodes = children(root, SyntaxKind::STATION_DECL);
        for (sv, sn) in view.stations.iter().zip(station_nodes.iter()) {
            let mut widgets = Vec::new();
            ids_of(&sv.widgets, &mut widgets);
            let mut behaviors: Vec<(String, String)> = view
                .behaviors
                .iter()
                .map(|b| (b.name.clone(), b.kind.clone()))
                .collect();
            behaviors.extend(
                sv.behaviors
                    .iter()
                    .map(|b| (b.name.clone(), b.kind.clone())),
            );
            let scope = Scope {
                apis: &self.apis,
                behaviors,
                widgets: widgets
                    .iter()
                    .map(|w| (w.id.clone(), w.kind.clone()))
                    .collect(),
            };
            let events = self.events(sn, &scope);
            let mut goes_to: Vec<String> = Vec::new();
            for e in &events {
                each_step(&e.steps, &mut |s| {
                    if let Some(g) = &s.goto
                        && !goes_to.contains(g)
                    {
                        goes_to.push(g.clone());
                    }
                });
            }
            model.stations.push(FlowStation {
                name: sv.name.clone(),
                title: sv
                    .title_src
                    .as_deref()
                    .map(|t| unquote(t).unwrap_or_else(|| t.to_string())),
                node: sv.node.clone(),
                span: sv.span,
                doc: sv.doc.clone(),
                behaviors: flow_behaviors(&sv.behaviors),
                locals: fields(&sv.locals, "local"),
                input_flows: self.input_flows(sn, &sv.behaviors),
                widgets,
                events,
                goes_to,
            });
        }
        model
    }

    fn input_flows(&self, station: &SyntaxNode, views: &[BehaviorView]) -> Vec<FlowInput> {
        let nodes = scope_items(
            station,
            SyntaxKind::BEHAVIORS_BLOCK,
            SyntaxKind::BEHAVIOR_INST,
        );
        let mut out = Vec::new();
        for (b, bn) in views.iter().zip(nodes.iter()) {
            if b.kind != "InputFlow" {
                continue;
            }
            let mut steps = Vec::new();
            let mut flow_auto = false;
            let mut back_on_empty = true;
            if let Some(rec) = child(bn, SyntaxKind::RECORD_LIT) {
                for entry in children(&rec, SyntaxKind::RECORD_ENTRY) {
                    let key = first_ident(&entry)
                        .map(|t| t.text().to_string())
                        .unwrap_or_default();
                    let value = entry.children().find(|c| is_expr(c.kind()));
                    match key.as_str() {
                        "steps" => {
                            if let Some(list) = value.filter(|v| v.kind() == SyntaxKind::LIST_LIT) {
                                steps = list
                                    .children()
                                    .filter(|c| is_expr(c.kind()))
                                    .map(|c| self.vb.src(&c).trim().to_string())
                                    .collect();
                            }
                        }
                        "auto_advance" => {
                            flow_auto = value.is_some_and(|v| self.vb.src(&v).trim() == "true")
                        }
                        "back_on_empty" => {
                            back_on_empty =
                                !value.is_some_and(|v| self.vb.src(&v).trim() == "false")
                        }
                        _ => {}
                    }
                }
            }
            // A step auto-advances when the flow says so or its widget does.
            let mut auto = Vec::new();
            for id in &steps {
                let widget_auto = crate::path::layout_roots(station)
                    .iter()
                    .any(|w| widget_flag(self.vb, w, id, "auto_advance"));
                if flow_auto || widget_auto {
                    auto.push(id.clone());
                }
            }
            out.push(FlowInput {
                name: b.name.clone(),
                node: b.node.clone(),
                span: b.span,
                steps,
                auto,
                back_on_empty,
            });
        }
        out
    }

    fn events(&self, scope_node: &SyntaxNode, scope: &Scope<'_>) -> Vec<FlowEvent> {
        scope_items(scope_node, SyntaxKind::EVENTS_BLOCK, SyntaxKind::EVENT)
            .iter()
            .map(|e| self.event(e, scope))
            .collect()
    }

    fn event(&self, e: &SyntaxNode, scope: &Scope<'_>) -> FlowEvent {
        let trigger = event_trigger(e).map_or_else(
            || FlowTrigger {
                src: String::new(),
                kind: "other".into(),
                source: String::new(),
                member: String::new(),
                source_kind: None,
            },
            |t| self.trigger(&t, scope),
        );
        let guard = child(e, SyntaxKind::COND_LIST).map(|c| self.vb.src(&c));
        let summary = crate::words::event_summary(&trigger, guard.as_deref());
        let policy = child(e, SyntaxKind::POLICY)
            .and_then(|p| p.first_token())
            .map_or_else(|| "drop_if_busy".to_string(), |t| t.text().to_string());
        FlowEvent {
            node: self.vb.nref(e),
            span: self.vb.span(e),
            label: decl_name(e),
            guard,
            policy,
            doc: doc_of(e),
            summary,
            steps: self.steps(e, scope),
            trigger,
        }
    }

    fn trigger(&self, t: &SyntaxNode, scope: &Scope<'_>) -> FlowTrigger {
        let src = self.vb.src(t).trim().to_string();
        if t.kind() == SyntaxKind::CHANGE_TRIGGER {
            let place = child(t, SyntaxKind::PLACE)
                .map(|p| self.vb.src(&p).trim().to_string())
                .unwrap_or_else(|| {
                    src.trim_start_matches("change")
                        .trim()
                        .split('(')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string()
                });
            return FlowTrigger {
                src,
                kind: "change".into(),
                source: place,
                member: String::new(),
                source_kind: None,
            };
        }
        let head = src.split('(').next().unwrap_or("");
        let (source, member) = head.split_once('.').unwrap_or((head, ""));
        let (source, member) = (source.trim().to_string(), member.trim().to_string());
        let (kind, source_kind) = if source == "station" || source == "app" {
            (source.as_str(), None)
        } else if let Some(k) = scope.widget_kind(&source) {
            ("widget", Some(k.to_string()))
        } else if let Some(k) = scope.behavior_kind(&source) {
            ("behavior", Some(k.to_string()))
        } else {
            ("other", None)
        };
        FlowTrigger {
            src,
            kind: kind.into(),
            source,
            member,
            source_kind,
        }
    }

    fn steps(&self, holder: &SyntaxNode, scope: &Scope<'_>) -> Vec<FlowStep> {
        body_stmts(holder)
            .iter()
            .map(|s| self.step(s, scope))
            .collect()
    }

    fn step(&self, s: &SyntaxNode, scope: &Scope<'_>) -> FlowStep {
        let mut step = FlowStep {
            node: self.vb.nref(s),
            span: self.vb.span(s),
            kind: "action".into(),
            text: String::new(),
            src: String::new(),
            calls: Vec::new(),
            goto: None,
            stop: false,
            set: None,
            branches: Vec::new(),
        };
        match s.kind() {
            SyntaxKind::SUB_EVENT => {
                step.kind = "when".into();
                let cond = child(s, SyntaxKind::COND_LIST)
                    .map(|c| self.vb.src(&c))
                    .unwrap_or_default();
                step.src = format!("when {cond}");
                step.text = say!("If {1}", crate::words::statement(&cond));
                if let Some(b) = child(s, SyntaxKind::BLOCK) {
                    step.branches.push(FlowBranch {
                        node: self.vb.nref(&b),
                        span: self.vb.span(&b),
                        label: cond.clone(),
                        steps: self.steps(&b, scope),
                    });
                }
                for eb in children(s, SyntaxKind::ELSE_BRANCH) {
                    let label = child(&eb, SyntaxKind::COND_LIST)
                        .map_or_else(|| "else".to_string(), |c| self.vb.src(&c));
                    step.branches.push(FlowBranch {
                        node: self.vb.nref(&eb),
                        span: self.vb.span(&eb),
                        label,
                        steps: self.steps(&eb, scope),
                    });
                }
            }
            SyntaxKind::MATCH_STMT => {
                step.kind = "match".into();
                let scrutinee = s.children().find(|c| is_expr(c.kind()));
                let head = scrutinee
                    .as_ref()
                    .map(|c| self.vb.src(c).trim().to_string())
                    .unwrap_or_default();
                step.src = format!("match {head}");
                if let Some(sc) = &scrutinee {
                    self.calls_in(sc, scope, &mut step.calls);
                }
                step.text = match step
                    .calls
                    .iter()
                    .find(|c| c.kind == "api")
                    .or_else(|| step.calls.first())
                {
                    Some(c) => say!("Call {1} and check the result", c.target),
                    None => say!("Check {1}", place_words(&head)),
                };
                for arm in children(s, SyntaxKind::MATCH_STMT_ARM) {
                    let label = arm
                        .children()
                        .next()
                        .map(|p| self.vb.src(&p).trim().to_string())
                        .unwrap_or_default();
                    // A one-action arm keeps its action directly in the arm.
                    let mut steps = self.steps(&arm, scope);
                    if steps.is_empty()
                        && let Some(a) = arm
                            .children()
                            .skip(1)
                            .find(|c| crate::cst::is_stmt(c.kind()))
                    {
                        steps.push(self.step(&a, scope));
                    }
                    step.branches.push(FlowBranch {
                        node: self.vb.nref(&arm),
                        span: self.vb.span(&arm),
                        label,
                        steps,
                    });
                }
            }
            SyntaxKind::FOR_ACTION => {
                step.kind = "for".into();
                let head = self
                    .vb
                    .src(s)
                    .split('{')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                step.text = say!("For each {1}", head.trim_start_matches("for").trim());
                step.src = head.clone();
                step.branches.push(FlowBranch {
                    node: self.vb.nref(s),
                    span: self.vb.span(s),
                    label: head,
                    steps: self.steps(s, scope),
                });
            }
            _ => {
                let src = self.vb.src(s).trim().to_string();
                self.calls_in(s, scope, &mut step.calls);
                match s.kind() {
                    SyntaxKind::GOTO_ACTION => {
                        step.goto = idents(s).last().map(|t| t.text().to_string())
                    }
                    SyntaxKind::STOP_ACTION => step.stop = true,
                    SyntaxKind::SET_ACTION => {
                        let place = child(s, SyntaxKind::PLACE)
                            .map(|p| self.vb.src(&p).trim().to_string())
                            .unwrap_or_default();
                        let value = s
                            .children()
                            .filter(|c| is_expr(c.kind()))
                            .last()
                            .map(|v| self.vb.src(&v).trim().to_string())
                            .unwrap_or_default();
                        let op = if src.contains("+=") {
                            "+="
                        } else if src.contains("-=") {
                            "-="
                        } else {
                            "="
                        };
                        step.set = Some(FlowSet {
                            place,
                            op: op.into(),
                            value,
                        });
                    }
                    _ => {}
                }
                step.text = action_words(&src).unwrap_or_else(|| {
                    match step.calls.iter().find(|c| c.kind == "api") {
                        Some(c) => say!("Call {1}", c.target),
                        None => src.clone(),
                    }
                });
                step.src = src;
            }
        }
        step
    }

    /// Calls in `n` (not inside nested statement blocks).
    fn calls_in(&self, n: &SyntaxNode, scope: &Scope<'_>, out: &mut Vec<FlowCall>) {
        for c in n
            .descendants()
            .filter(|d| d.kind() == SyntaxKind::CALL_EXPR)
        {
            let nested = c
                .ancestors()
                .skip(1)
                .take_while(|a| a != n)
                .any(|a| matches!(a.kind(), SyntaxKind::BLOCK | SyntaxKind::MATCH_STMT_ARM));
            if nested {
                continue;
            }
            let Some(callee) = c.children().next() else {
                continue;
            };
            let target: String = self.vb.src(&callee).split_whitespace().collect();
            let Some((root, _)) = target.split_once('.') else {
                continue;
            };
            let kind = if scope.apis.contains(root) {
                "api"
            } else if scope.behavior_kind(root).is_some() {
                "behavior"
            } else if matches!(root, "audio" | "toast" | "alert") {
                "service"
            } else if scope.widgets.iter().any(|(id, _)| id == root) {
                "widget"
            } else {
                continue;
            };
            let awaited = c
                .parent()
                .is_some_and(|p| p.kind() == SyntaxKind::AWAIT_EXPR);
            if !out.iter().any(|x| x.target == target) {
                out.push(FlowCall {
                    target,
                    kind: kind.into(),
                    awaited,
                });
            }
        }
    }
}

fn widget_flag(vb: &ViewBuilder<'_>, w: &SyntaxNode, id: &str, flag: &str) -> bool {
    if decl_name(w).as_deref() == Some(id) {
        if let Some(args) = child(w, SyntaxKind::ARG_LIST) {
            return children(&args, SyntaxKind::ARG).iter().any(|a| {
                first_ident(a).is_some_and(|t| t.text() == flag)
                    && a.children()
                        .find(|c| is_expr(c.kind()))
                        .is_some_and(|v| vb.src(&v).trim() == "true")
            });
        }
        return false;
    }
    crate::path::widget_children(w)
        .iter()
        .any(|c| widget_flag(vb, c, id, flag))
}

/// Visits every step, branches included, depth first.
pub fn each_step<'s>(steps: &'s [FlowStep], f: &mut impl FnMut(&'s FlowStep)) {
    for s in steps {
        f(s);
        for b in &s.branches {
            each_step(&b.steps, f);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_parts_split_the_declaration() {
        let (m, n, p, path, r) = endpoint_parts(
            r#"POST scan(req: ScanRequest) "/scans" -> ScanResult { timeout = 8s }"#,
        );
        assert_eq!(
            (
                m.as_str(),
                n.as_str(),
                p.as_str(),
                path.as_str(),
                r.as_str()
            ),
            ("POST", "scan", "req: ScanRequest", "/scans", "ScanResult")
        );
        let (_, n, p, path, r) = endpoint_parts(
            r#"GET items(line: String, limit: Int) "/lines/{line}/items" -> List<WorkItem>"#,
        );
        assert_eq!(
            (n.as_str(), p.as_str(), path.as_str(), r.as_str()),
            (
                "items",
                "line: String, limit: Int",
                "/lines/{line}/items",
                "List<WorkItem>"
            )
        );
    }

    #[test]
    fn actions_read_like_studio() {
        assert_eq!(
            action_words("set local.lot = code").as_deref(),
            Some("Set lot to code")
        );
        assert_eq!(
            action_words("set global.scans_today += 1").as_deref(),
            Some("Add 1 to global scans_today")
        );
        assert_eq!(
            action_words("goto ShopFloor").as_deref(),
            Some("Go to ShopFloor")
        );
        assert_eq!(
            action_words("audio.play(Cue.Warn)").as_deref(),
            Some("Play the Warn sound")
        );
        assert_eq!(
            action_words("log.warn(\"Unknown badge {local.badge}\")").as_deref(),
            Some("Log a warning \"Unknown badge {local.badge}\"")
        );
        assert_eq!(
            action_words("audio.play(if local.fail_count == 0 then Cue.Pass else Cue.Fail)")
                .as_deref(),
            Some("Play the Pass sound if local.fail_count is 0, otherwise the Fail sound")
        );
        assert_eq!(
            action_words("await alert.hold(\"Stop, now\", \"\", \"OK\")").as_deref(),
            Some("Alert \"Stop, now\" (hold to close)")
        );
        assert_eq!(
            action_words("toast.error(\"x\")").as_deref(),
            Some("Show error \"x\"")
        );
        assert_eq!(
            action_words("banner_reset.start()").as_deref(),
            Some("Start banner_reset")
        );
        assert_eq!(action_words("save.hide()").as_deref(), Some("Hide save"));
        assert_eq!(action_words("save.show()").as_deref(), Some("Show save"));
        assert_eq!(
            action_words("save.toggle()").as_deref(),
            Some("Show or hide save")
        );
        assert_eq!(action_words("let x = 1"), None);
    }
}
