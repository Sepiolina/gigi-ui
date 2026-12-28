//! JSON projection of a parsed file for the visual panes (RFC-001 §8.3 `Snapshot.view`).
//!
//! Every element carries its [`NodeRef`] and [`Span`], and source snippets (`*Src`) are exact
//! slices of the text, so the Inspector shows what the file says.

use gembarq_syntax::{SyntaxKind, SyntaxNode};
use rowan::NodeOrToken;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::api::{NodeRef, Span};
use crate::cst::{child, children, idents, is_expr, off, token};
use crate::languages::{LanguageView, TextView};
use crate::path::{body_stmts, decl_name, event_trigger, path_of, scope_items, widget_children};
use crate::text::OffsetMap;

/// The whole file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ViewModel {
    /// App header.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<AppView>,
    /// `config` fields.
    pub config: Vec<FieldView>,
    /// Enums.
    pub enums: Vec<EnumView>,
    /// Type aliases.
    pub types: Vec<NamedView>,
    /// `global` fields.
    pub globals: Vec<FieldView>,
    /// Apis.
    pub apis: Vec<ApiView>,
    /// Translations, one per language (A-68).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub languages: Vec<LanguageView>,
    /// Every text operators can read (A-68).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub texts: Vec<TextView>,
    /// App-scoped behaviors.
    pub behaviors: Vec<BehaviorView>,
    /// App-scoped events.
    pub events: Vec<EventView>,
    /// Stations in file order.
    pub stations: Vec<StationView>,
}

/// `app "Name" version "x" start S`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AppView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// App name source (quoted).
    pub name_src: String,
    /// Version source (quoted).
    pub version_src: String,
    /// Start station.
    pub start: Option<String>,
    /// Name of the look (`theme = "…"`), without quotes (A-55).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    /// Main colour (`color = "…"`), without quotes (A-70).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// How round corners are (`corners = "…"`), without quotes (A-70).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corners: Option<String>,
    /// How the app's window opens (`window = "…"`), without quotes (A-80).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    /// Language the app is written in (`language = "…"`), without quotes (A-68).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

/// A named declaration with only a source body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NamedView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// Full source.
    pub src: String,
}

/// Enum with variants.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EnumView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// Variant names.
    pub variants: Vec<String>,
}

/// A `config`, `global` or `local` field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FieldView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// Type source.
    pub type_src: String,
    /// Initializer / default source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub init_src: Option<String>,
    /// `writable_by` entries (`@app` or station names).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub writable_by: Option<Vec<String>>,
}

/// Api with endpoints.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ApiView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// Settings (`base_url`, `timeout`, …) in file order (A-49).
    pub settings: Vec<PropView>,
    /// Endpoints.
    pub endpoints: Vec<EndpointView>,
}

/// A request of an api.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EndpointView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// Full source.
    pub src: String,
    /// `GET`, `POST`, … or `SSE`.
    pub method: String,
    /// Path below the api's address, without quotes.
    pub path: String,
    /// Parameters in order.
    pub params: Vec<ParamView>,
    /// Explicit body mode (`json`, `multipart`, `form`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_mode: Option<String>,
    /// Type source of the answer.
    pub response_src: String,
    /// Settings that differ from the api's.
    pub settings: Vec<PropView>,
}

/// A parameter of a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ParamView {
    /// Explicit kind (`path`, `query`, `header`, `body`, `part`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Name.
    pub name: String,
    /// The server's own name (`as "If-Match"`), if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wire: Option<String>,
    /// Type source.
    pub type_src: String,
}

/// A `name: expr` prop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PropView {
    /// Prop name (empty for positional policy arguments).
    pub name: String,
    /// Expression source.
    pub expr_src: String,
    /// Span of the whole `name: expr`.
    pub span: Span,
}

/// Behavior instance.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BehaviorView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Behavior kind.
    pub kind: String,
    /// Instance name.
    pub name: String,
    /// Props.
    pub props: Vec<PropView>,
}

/// Station.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct StationView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Name.
    pub name: String,
    /// `title = …` source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_src: Option<String>,
    /// `local` fields.
    pub locals: Vec<FieldView>,
    /// Station behaviors.
    pub behaviors: Vec<BehaviorView>,
    /// Layout block reference, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<NodeRef>,
    /// Root widgets.
    pub widgets: Vec<WidgetView>,
    /// Station events.
    pub events: Vec<EventView>,
}

/// Widget tree node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WidgetView {
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Widget kind.
    pub kind: String,
    /// `#id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Props.
    pub props: Vec<PropView>,
    /// Children.
    pub children: Vec<WidgetView>,
}

/// Event row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EventView {
    /// `///` description written above it, without the markers (A-35).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// Trigger source (`scanner.scan(code)`).
    pub trigger_src: String,
    /// `as` label.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Policy keyword (`drop_if_busy` when not written).
    pub policy: String,
    /// `true` if the policy is written in the source.
    pub policy_explicit: bool,
    /// Policy arguments.
    pub policy_args: Vec<PropView>,
    /// `when` guard source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_src: Option<String>,
    /// The trigger in words (`When the badge scanner reads a code`, A-40).
    #[serde(default)]
    pub trigger_words: String,
    /// Each top-level guard condition in words (`the badge is empty`), in order (A-40).
    #[serde(default)]
    pub guard_words: Vec<String>,
    /// Body rows.
    pub body: Vec<StmtView>,
}

/// Statement row. Leaf actions carry `src`; compound rows carry `head` plus nested rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct StmtView {
    /// Node reference.
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// `sub_event`, `set`, `reset`, `let`, `goto`, `wait`, `stop`, `for`, `match`, `expr`.
    pub kind: String,
    /// Full source of leaf statements.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    /// Header source of compound statements (`for x in xs`, `match expr`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    /// `when` / `else when` / `else` branches of a sub-event.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub branches: Vec<BranchView>,
    /// Arms of a `match`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub arms: Vec<BranchView>,
    /// Body of a `for`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub body: Vec<StmtView>,
}

/// Branch of a sub-event (`when`/`else_when`/`else`) or a `match` arm (`arm`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BranchView {
    /// Node reference (use as `insert_stmt.block`).
    pub node: NodeRef,
    /// Span.
    pub span: Span,
    /// `when`, `else_when`, `else` or `arm`.
    pub kind: String,
    /// Conditions (`when`) or pattern (`arm`) source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cond_src: Option<String>,
    /// Each top-level condition of a `when` / `else when` in words, in order (A-40).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cond_words: Vec<String>,
    /// Rows.
    pub body: Vec<StmtView>,
}

/// The `///` lines that describe `n`: the ones it starts with, or else the ones directly before
/// it (endpoints and enum variants keep theirs outside the node). Markers and one following
/// space are removed; `None` when there are none.
#[must_use]
pub fn doc_of(n: &SyntaxNode) -> Option<String> {
    let strip = |t: &str| -> String {
        let body = t.strip_prefix("///").unwrap_or(t);
        body.strip_prefix(' ')
            .unwrap_or(body)
            .trim_end()
            .to_string()
    };
    let mut lines: Vec<String> = Vec::new();
    for el in n.children_with_tokens() {
        match el {
            NodeOrToken::Token(t) if t.kind() == SyntaxKind::DOC_COMMENT => {
                lines.push(strip(t.text()))
            }
            NodeOrToken::Token(t)
                if matches!(t.kind(), SyntaxKind::WHITESPACE | SyntaxKind::NEWLINE) => {}
            _ => break,
        }
    }
    if lines.is_empty() {
        let mut prev = n.prev_sibling_or_token();
        while let Some(el) = prev {
            match &el {
                NodeOrToken::Token(t) if t.kind() == SyntaxKind::DOC_COMMENT => {
                    lines.push(strip(t.text()))
                }
                NodeOrToken::Token(t)
                    if matches!(t.kind(), SyntaxKind::WHITESPACE | SyntaxKind::NEWLINE) => {}
                _ => break,
            }
            prev = el.prev_sibling_or_token();
        }
        lines.reverse();
    }
    let text = lines.join("\n").trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub(crate) struct ViewBuilder<'a> {
    pub text: &'a str,
    pub map: &'a OffsetMap,
    pub version: u64,
}

impl ViewBuilder<'_> {
    pub(crate) fn span(&self, n: &SyntaxNode) -> Span {
        let r = n.text_range();
        Span {
            from: self.map.to_public(r.start().into()),
            to: self.map.to_public(r.end().into()),
        }
    }

    pub(crate) fn nref(&self, n: &SyntaxNode) -> NodeRef {
        NodeRef {
            path: path_of(n).unwrap_or_default(),
            version: self.version,
        }
    }

    pub(crate) fn src(&self, n: &SyntaxNode) -> String {
        let r = n.text_range();
        self.text[off(r.start())..off(r.end())].to_string()
    }

    /// Source from the first child matching `pred` to the end of the node's last such child.
    fn src_between(&self, from: usize, to: usize) -> String {
        self.text[from..to].trim().to_string()
    }

    pub(crate) fn build(&self, root: &SyntaxNode) -> ViewModel {
        let mut vm = ViewModel {
            app: child(root, SyntaxKind::APP_HEADER).map(|h| self.app(&h)),
            ..ViewModel::default()
        };
        vm.config = scope_items(root, SyntaxKind::CONFIG_BLOCK, SyntaxKind::CONFIG_FIELD)
            .iter()
            .map(|f| self.field(f))
            .collect();
        vm.globals = scope_items(root, SyntaxKind::GLOBAL_BLOCK, SyntaxKind::STATE_FIELD)
            .iter()
            .map(|f| self.field(f))
            .collect();
        vm.enums = children(root, SyntaxKind::ENUM_DECL)
            .iter()
            .map(|e| EnumView {
                doc: doc_of(e),
                node: self.nref(e),
                span: self.span(e),
                name: decl_name(e).unwrap_or_default(),
                variants: children(e, SyntaxKind::ENUM_VARIANT)
                    .iter()
                    .filter_map(decl_name)
                    .collect(),
            })
            .collect();
        vm.types = children(root, SyntaxKind::TYPE_DECL)
            .iter()
            .map(|t| self.named(t))
            .collect();
        vm.apis = children(root, SyntaxKind::API_DECL)
            .iter()
            .map(|a| ApiView {
                doc: doc_of(a),
                node: self.nref(a),
                span: self.span(a),
                name: decl_name(a).unwrap_or_default(),
                settings: self.settings(a),
                endpoints: children(a, SyntaxKind::ENDPOINT_DECL)
                    .iter()
                    .map(|e| self.endpoint(e))
                    .collect(),
            })
            .collect();
        vm.behaviors = self.behaviors(root);
        vm.events = self.events(root);
        vm.stations = children(root, SyntaxKind::STATION_DECL)
            .iter()
            .map(|s| self.station(s))
            .collect();
        fill_words(&mut vm);
        vm
    }

    fn app(&self, h: &SyntaxNode) -> AppView {
        let strings = children(h, SyntaxKind::STRING_LIT);
        AppView {
            doc: doc_of(h),
            node: self.nref(h),
            span: self.span(h),
            name_src: strings.first().map(|s| self.src(s)).unwrap_or_default(),
            version_src: strings.get(1).map(|s| self.src(s)).unwrap_or_default(),
            start: token(h, SyntaxKind::START_KW).and_then(|_| {
                h.children_with_tokens()
                    .filter_map(NodeOrToken::into_token)
                    .skip_while(|t| t.kind() != SyntaxKind::START_KW)
                    .skip(1)
                    .find(|t| t.kind().is_ident_like())
                    .map(|t| t.text().to_string())
            }),
            theme: self.meta(h, "theme"),
            color: self.meta(h, "color"),
            corners: self.meta(h, "corners"),
            window: self.meta(h, "window"),
            language: self.meta(h, "language"),
        }
    }

    /// A text in the `{ }` of the app header, without quotes.
    fn meta(&self, header: &SyntaxNode, name: &str) -> Option<String> {
        children(header, SyntaxKind::META_BLOCK)
            .iter()
            .flat_map(|b| children(b, SyntaxKind::META_ENTRY))
            .find(|e| {
                e.children_with_tokens()
                    .filter_map(NodeOrToken::into_token)
                    .any(|t| t.text() == name)
            })
            .and_then(|e| children(&e, SyntaxKind::STRING_LIT).into_iter().next())
            .map(|s| self.src(&s).trim_matches('"').to_string())
    }

    fn named(&self, n: &SyntaxNode) -> NamedView {
        NamedView {
            doc: doc_of(n),
            node: self.nref(n),
            span: self.span(n),
            name: decl_name(n).unwrap_or_default(),
            src: self.src(n),
        }
    }

    /// `name = expr` settings of an api or an endpoint's settings block.
    fn settings(&self, holder: &SyntaxNode) -> Vec<PropView> {
        children(holder, SyntaxKind::API_SETTING)
            .iter()
            .map(|s| PropView {
                name: ident_likes(s).into_iter().next().unwrap_or_default(),
                expr_src: s
                    .children()
                    .find(|c| is_expr(c.kind()))
                    .map(|e| self.src(&e))
                    .unwrap_or_default(),
                span: self.span(s),
            })
            .collect()
    }

    fn endpoint(&self, e: &SyntaxNode) -> EndpointView {
        let named = self.named(e);
        let words = ident_likes(e);
        EndpointView {
            doc: named.doc,
            node: named.node,
            span: named.span,
            name: named.name,
            src: named.src,
            method: words.first().cloned().unwrap_or_default(),
            path: child(e, SyntaxKind::STRING_LIT)
                .map(|s| self.src(&s).trim_matches('"').to_string())
                .unwrap_or_default(),
            params: child(e, SyntaxKind::PARAM_LIST)
                .map(|l| children(&l, SyntaxKind::PARAM))
                .unwrap_or_default()
                .iter()
                .map(|p| {
                    let mut w = ident_likes(p);
                    let wire = child(p, SyntaxKind::STRING_LIT)
                        .map(|s| self.src(&s).trim_matches('"').to_string());
                    if wire.is_some() {
                        // The last word is the `as` itself.
                        w.pop();
                    }
                    ParamView {
                        kind: (w.len() > 1).then(|| w[0].clone()),
                        name: w.last().cloned().unwrap_or_default(),
                        wire,
                        type_src: self.type_src(p),
                    }
                })
                .collect(),
            body_mode: words.get(2).cloned(),
            response_src: self.type_src(e),
            settings: child(e, SyntaxKind::ENDPOINT_SETTINGS)
                .map(|s| self.settings(&s))
                .unwrap_or_default(),
        }
    }

    fn type_src(&self, n: &SyntaxNode) -> String {
        n.children()
            .find(|c| {
                matches!(
                    c.kind(),
                    SyntaxKind::TYPE_REF | SyntaxKind::RECORD_TYPE | SyntaxKind::OPT_TYPE
                )
            })
            .map(|t| self.src(&t))
            .unwrap_or_default()
    }

    fn field(&self, f: &SyntaxNode) -> FieldView {
        let ty = f.children().find(|c| {
            matches!(
                c.kind(),
                SyntaxKind::TYPE_REF | SyntaxKind::RECORD_TYPE | SyntaxKind::OPT_TYPE
            )
        });
        let init = f.children().find(|c| crate::cst::is_expr(c.kind()));
        let writable_by = child(f, SyntaxKind::WRITABLE_BY).map(|w| {
            children(&w, SyntaxKind::SCOPE_REF)
                .iter()
                .map(|s| {
                    if token(s, SyntaxKind::AT).is_some() {
                        "@app".to_string()
                    } else {
                        idents(s)
                            .pop()
                            .map(|t| t.text().to_string())
                            .unwrap_or_default()
                    }
                })
                .collect()
        });
        FieldView {
            doc: doc_of(f),
            node: self.nref(f),
            span: self.span(f),
            name: decl_name(f).unwrap_or_default(),
            type_src: ty.map(|t| self.src(&t)).unwrap_or_default(),
            init_src: init.map(|e| self.src(&e)),
            writable_by,
        }
    }

    fn props(&self, list: Option<SyntaxNode>, item: SyntaxKind) -> Vec<PropView> {
        let Some(list) = list else { return Vec::new() };
        children(&list, item)
            .iter()
            .map(|a| PropView {
                name: if item == SyntaxKind::POLICY_ARG && token(a, SyntaxKind::COLON).is_none() {
                    String::new()
                } else {
                    crate::cst::first_ident(a)
                        .map(|t| t.text().to_string())
                        .unwrap_or_default()
                },
                expr_src: a
                    .children()
                    .find(|c| crate::cst::is_expr(c.kind()))
                    .map(|e| self.src(&e))
                    .unwrap_or_default(),
                span: self.span(a),
            })
            .collect()
    }

    fn behaviors(&self, scope: &SyntaxNode) -> Vec<BehaviorView> {
        scope_items(
            scope,
            SyntaxKind::BEHAVIORS_BLOCK,
            SyntaxKind::BEHAVIOR_INST,
        )
        .iter()
        .map(|b| BehaviorView {
            doc: doc_of(b),
            node: self.nref(b),
            span: self.span(b),
            kind: crate::cst::first_ident(b)
                .map(|t| t.text().to_string())
                .unwrap_or_default(),
            name: decl_name(b).unwrap_or_default(),
            props: self.props(child(b, SyntaxKind::RECORD_LIT), SyntaxKind::RECORD_ENTRY),
        })
        .collect()
    }

    fn events(&self, scope: &SyntaxNode) -> Vec<EventView> {
        scope_items(scope, SyntaxKind::EVENTS_BLOCK, SyntaxKind::EVENT)
            .iter()
            .map(|e| self.event(e))
            .collect()
    }

    fn event(&self, e: &SyntaxNode) -> EventView {
        let policy = child(e, SyntaxKind::POLICY);
        EventView {
            doc: doc_of(e),
            node: self.nref(e),
            span: self.span(e),
            trigger_src: event_trigger(e).map(|t| self.src(&t)).unwrap_or_default(),
            label: decl_name(e),
            policy: policy
                .as_ref()
                .and_then(|p| p.first_token())
                .map_or_else(|| "drop_if_busy".to_string(), |t| t.text().to_string()),
            policy_explicit: policy.is_some(),
            policy_args: self.props(
                policy.and_then(|p| child(&p, SyntaxKind::POLICY_ARG_LIST)),
                SyntaxKind::POLICY_ARG,
            ),
            guard_src: child(e, SyntaxKind::COND_LIST).map(|c| self.src(&c)),
            trigger_words: String::new(),
            guard_words: Vec::new(),
            body: self.stmts(e),
        }
    }

    fn stmts(&self, holder: &SyntaxNode) -> Vec<StmtView> {
        body_stmts(holder).iter().map(|s| self.stmt(s)).collect()
    }

    fn stmt(&self, s: &SyntaxNode) -> StmtView {
        let kind = match s.kind() {
            SyntaxKind::SUB_EVENT => "sub_event",
            SyntaxKind::SET_ACTION => "set",
            SyntaxKind::RESET_ACTION => "reset",
            SyntaxKind::LET_ACTION => "let",
            SyntaxKind::GOTO_ACTION => "goto",
            SyntaxKind::WAIT_ACTION => "wait",
            SyntaxKind::STOP_ACTION => "stop",
            SyntaxKind::FOR_ACTION => "for",
            SyntaxKind::MATCH_STMT => "match",
            _ => "expr",
        };
        let mut v = StmtView {
            node: self.nref(s),
            span: self.span(s),
            kind: kind.to_string(),
            src: None,
            head: None,
            branches: Vec::new(),
            arms: Vec::new(),
            body: Vec::new(),
        };
        let start = off(s.text_range().start());
        match s.kind() {
            SyntaxKind::SUB_EVENT => {
                if let Some(b) = child(s, SyntaxKind::BLOCK) {
                    let cond_src = child(s, SyntaxKind::COND_LIST).map(|c| self.src(&c));
                    v.branches.push(BranchView {
                        node: self.nref(&b),
                        span: self.span(&b),
                        kind: "when".into(),
                        cond_words: cond_words(cond_src.as_deref()),
                        cond_src,
                        body: self.stmts(&b),
                    });
                }
                for eb in children(s, SyntaxKind::ELSE_BRANCH) {
                    let cond = child(&eb, SyntaxKind::COND_LIST);
                    let cond_src = cond.as_ref().map(|c| self.src(c));
                    v.branches.push(BranchView {
                        node: self.nref(&eb),
                        span: self.span(&eb),
                        kind: if cond.is_some() { "else_when" } else { "else" }.into(),
                        cond_words: cond_words(cond_src.as_deref()),
                        cond_src,
                        body: self.stmts(&eb),
                    });
                }
            }
            SyntaxKind::MATCH_STMT => {
                let brace =
                    token(s, SyntaxKind::L_BRACE).map_or(start, |t| off(t.text_range().start()));
                v.head = Some(self.src_between(start, brace));
                v.arms = children(s, SyntaxKind::MATCH_STMT_ARM)
                    .iter()
                    .map(|a| BranchView {
                        node: self.nref(a),
                        span: self.span(a),
                        kind: "arm".into(),
                        cond_src: a.children().next().map(|p| self.src(&p)),
                        cond_words: Vec::new(),
                        body: self.stmts(a),
                    })
                    .collect();
            }
            SyntaxKind::FOR_ACTION => {
                let b = child(s, SyntaxKind::BLOCK);
                let end = b
                    .as_ref()
                    .map_or(off(s.text_range().end()), |b| off(b.text_range().start()));
                v.head = Some(self.src_between(start, end));
                v.body = self.stmts(s);
            }
            _ => v.src = Some(self.src(s)),
        }
        v
    }

    fn station(&self, s: &SyntaxNode) -> StationView {
        StationView {
            doc: doc_of(s),
            node: self.nref(s),
            span: self.span(s),
            name: decl_name(s).unwrap_or_default(),
            title_src: child(s, SyntaxKind::TITLE_ITEM)
                .and_then(|t| t.children().find(|c| crate::cst::is_expr(c.kind())))
                .map(|e| self.src(&e)),
            locals: scope_items(s, SyntaxKind::LOCAL_BLOCK, SyntaxKind::STATE_FIELD)
                .iter()
                .map(|f| self.field(f))
                .collect(),
            behaviors: self.behaviors(s),
            layout: child(s, SyntaxKind::LAYOUT_BLOCK).map(|l| self.nref(&l)),
            widgets: crate::path::layout_roots(s)
                .iter()
                .map(|w| self.widget(w))
                .collect(),
            events: self.events(s),
        }
    }

    fn widget(&self, w: &SyntaxNode) -> WidgetView {
        WidgetView {
            node: self.nref(w),
            span: self.span(w),
            kind: crate::cst::first_ident(w)
                .map(|t| t.text().to_string())
                .unwrap_or_default(),
            id: decl_name(w),
            props: self.props(child(w, SyntaxKind::ARG_LIST), SyntaxKind::ARG),
            children: widget_children(w).iter().map(|c| self.widget(c)).collect(),
        }
    }
}

fn widget_kinds(ws: &[WidgetView], out: &mut Vec<(String, String)>) {
    for w in ws {
        if let Some(id) = &w.id {
            out.push((id.clone(), w.kind.clone()));
        }
        widget_kinds(&w.children, out);
    }
}

fn word_events(
    events: &mut [EventView],
    widgets: &[(String, String)],
    behaviors: &[(String, String)],
) {
    let kind_of = |name: &str| {
        widgets
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, k)| ("widget".to_string(), k.clone()))
            .or_else(|| {
                behaviors
                    .iter()
                    .find(|(n, _)| n == name)
                    .map(|(_, k)| ("behavior".to_string(), k.clone()))
            })
    };
    for e in events {
        let t = crate::words::parse_trigger(&e.trigger_src, &kind_of);
        e.trigger_words = crate::words::trigger_words(&t);
        e.guard_words = cond_words(e.guard_src.as_deref());
    }
}

/// Fills each event's `trigger_words` and `guard_words` once every name's kind is known (A-40).
fn fill_words(vm: &mut ViewModel) {
    let app: Vec<(String, String)> = vm
        .behaviors
        .iter()
        .map(|b| (b.name.clone(), b.kind.clone()))
        .collect();
    word_events(&mut vm.events, &[], &app);
    for s in &mut vm.stations {
        let mut widgets = Vec::new();
        widget_kinds(&s.widgets, &mut widgets);
        let mut behaviors = app.clone();
        behaviors.extend(s.behaviors.iter().map(|b| (b.name.clone(), b.kind.clone())));
        word_events(&mut s.events, &widgets, &behaviors);
    }
}

/// Each top-level condition in words (the Event Sheet shows one chip per condition).
fn cond_words(src: Option<&str>) -> Vec<String> {
    src.map(crate::words::conditions)
        .unwrap_or_default()
        .iter()
        .map(|c| crate::words::statement(c))
        .collect()
}

/// The names written directly in `n` (keywords used as names included), in order.
fn ident_likes(n: &SyntaxNode) -> Vec<String> {
    n.children_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .filter(|t| t.kind().is_ident_like())
        .map(|t| t.text().to_string())
        .collect()
}
