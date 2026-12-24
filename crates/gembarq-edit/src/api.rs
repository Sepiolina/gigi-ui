//! Public, serializable engine contract (RFC-001 §8.3). JSON field names follow the RFC's
//! TypeScript (`camelCase`); command kinds and enum values are `snake_case`.
//!
//! TypeScript definitions are generated from these types (`edit.v1.schema.json` →
//! `@gembarq/ir-types/edit`).

use schemars::JsonSchema;
use schemars::r#gen::SchemaGenerator;
use schemars::schema::{InstanceType, Schema, SchemaObject};
use serde::{Deserialize, Serialize};

use crate::symbols::Symbol;
use crate::text::TextEdit;
use crate::view::ViewModel;

/// Reference to a node: a semantic path plus the snapshot version it was taken from.
///
/// Paths without index segments (`station:S/layout/#banner`, `station:S/events/login`) are
/// stable and accepted at any version; index paths are only valid for `version`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct NodeRef {
    /// Semantic path (see `gembarq_edit::path`).
    pub path: String,
    /// Snapshot version the path was computed for.
    pub version: u64,
}

/// Half-open `from..to` span in the engine's offset encoding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Span {
    /// Start offset.
    pub from: u32,
    /// End offset.
    pub to: u32,
}

/// `name: <expr>` pair used by widget props, behavior props and policy arguments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PropSpec {
    /// Property name.
    pub name: String,
    /// Expression source.
    pub expr_src: String,
}

/// A widget to insert.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct WidgetSpec {
    /// Widget kind (`Button`, `Grid`, …).
    pub kind: String,
    /// Optional `#id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Props in order.
    #[serde(default)]
    pub props: Vec<PropSpec>,
    /// Child widgets (containers only).
    #[serde(default)]
    pub children: Vec<WidgetSpec>,
}

/// A `global`/`local` state field to create or replace (matched by name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct StateFieldSpec {
    /// Field name.
    pub name: String,
    /// Type source (`String?`, `List<WorkItem>`).
    pub type_src: String,
    /// Initializer expression source.
    pub init_src: String,
    /// `writable_by` list (`"@app"` or station names); `None` = no clause. Globals only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub writable_by: Option<Vec<String>>,
}

/// A behavior instance to create or replace (matched by name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct BehaviorSpec {
    /// Behavior kind (`Timer`, `KeyInput`, …).
    pub kind: String,
    /// Instance name.
    pub name: String,
    /// Props in order.
    #[serde(default)]
    pub props: Vec<PropSpec>,
}

/// A setting of a server connection (`timeout = 5s`) to write, or to remove with `exprSrc: null`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SettingSpec {
    /// Setting name (`base_url`, `auth`, `timeout`, `retry`, …).
    pub name: String,
    /// Expression source, or `null` to remove the setting.
    pub expr_src: Option<String>,
}

/// A server connection (`api`) to create, or whose settings to change (matched by name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ApiSpec {
    /// Api name.
    pub name: String,
    /// Settings to write or remove; an existing api keeps every other setting.
    #[serde(default)]
    pub settings: Vec<SettingSpec>,
}

/// A parameter of a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ParamSpec {
    /// Explicit kind (`path`, `query`, `header`, `body`, `part`); `None` = the usual one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Parameter name.
    pub name: String,
    /// The server's own name (`as "If-Match"`); `None` = `name`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wire: Option<String>,
    /// Type source.
    pub type_src: String,
}

/// A request (endpoint) of an api to create or replace (matched by name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EndpointSpec {
    /// Endpoint name.
    pub name: String,
    /// `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `SSE`.
    pub method: String,
    /// Path below the api's address (`/items/{serial}`).
    pub path: String,
    /// Parameters in order.
    #[serde(default)]
    pub params: Vec<ParamSpec>,
    /// Explicit body mode (`json`, `multipart`, `form`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_mode: Option<String>,
    /// Type source of the answer.
    pub response_src: String,
    /// All settings of the endpoint.
    #[serde(default)]
    pub settings: Vec<PropSpec>,
}

/// A translation to write, or to take out with `translation: null` (A-68).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TranslationSpec {
    /// Key of the text, from the view.
    pub key: String,
    /// The translation as typed: `{1}` is a value of the text, other braces are themselves.
    pub translation: Option<String>,
}

/// Concurrency policy of an event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct PolicySpec {
    /// `drop_if_busy`, `cancel_previous` or `queue`.
    pub kind: PolicyKind,
    /// Arguments (`queue(max: 5)`); `name: ""` means positional.
    #[serde(default)]
    pub args: Vec<PropSpec>,
}

/// Concurrency policy keyword.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PolicyKind {
    /// `drop_if_busy` (default).
    DropIfBusy,
    /// `cancel_previous`.
    CancelPrevious,
    /// `queue`.
    Queue,
}

impl PolicyKind {
    /// Keyword text.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DropIfBusy => "drop_if_busy",
            Self::CancelPrevious => "cancel_previous",
            Self::Queue => "queue",
        }
    }
}

/// An event to insert.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EventSpec {
    /// Trigger source (`scanner.scan(code)`, `station.enter`, `change local.x`).
    pub trigger_src: String,
    /// Optional `as` label.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Optional explicit policy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy: Option<PolicySpec>,
    /// Optional `when` guard condition list source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_src: Option<String>,
    /// Body statements, one source string per statement.
    #[serde(default)]
    pub body: Vec<String>,
}

/// `"app"`/`"global"` keyword scope or a station scope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum Scope {
    /// `"app"` (behaviors, events) or `"global"` (state fields).
    Keyword(ScopeKeyword),
    /// `{ "station": "Name" }`.
    Station {
        /// Station name.
        station: String,
    },
}

/// Keyword scope.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ScopeKeyword {
    /// App scope.
    App,
    /// Global state.
    Global,
}

/// What to rename: the symbol at a text offset, or the symbol declared by a node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum SymbolRef {
    /// Symbol whose name token touches offset `at`.
    At {
        /// Offset in the engine's encoding.
        at: u32,
    },
    /// Symbol declared by the node (`station:S/layout/#run`, `global/x`).
    Node {
        /// Declaring node.
        node: NodeRef,
    },
}

/// A semantic edit command from a visual pane (RFC-001 §8.3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EditCommand {
    /// Insert a widget under a layout block or a container widget at child `index`.
    #[serde(rename_all = "camelCase")]
    InsertWidget {
        /// Layout block, station, or widget.
        parent: NodeRef,
        /// Child index (clamped to the child count).
        index: u32,
        /// The widget.
        widget: WidgetSpec,
    },
    /// Move a widget, statement, event, state field or behavior to another container.
    /// `index` counts the new parent's children with the node already removed.
    #[serde(rename_all = "camelCase")]
    MoveNode {
        /// Node to move.
        node: NodeRef,
        /// New container.
        new_parent: NodeRef,
        /// Child index in the new container.
        index: u32,
    },
    /// Delete a node (with the comments directly above it).
    #[serde(rename_all = "camelCase")]
    DeleteNode {
        /// Node to delete.
        node: NodeRef,
    },
    /// Set (or remove, with `exprSrc: null`) a widget/behavior prop or a station's `title`.
    #[serde(rename_all = "camelCase")]
    SetProp {
        /// Widget, behavior or station.
        node: NodeRef,
        /// Prop name.
        prop: String,
        /// Expression source, or `null` to remove the prop.
        expr_src: Option<String>,
    },
    /// Create or replace a state field by name.
    #[serde(rename_all = "camelCase")]
    UpsertStateField {
        /// `"global"` or `{ station }` for a `local` field.
        scope: Scope,
        /// The field.
        field: StateFieldSpec,
    },
    /// Create or replace a behavior instance by name.
    #[serde(rename_all = "camelCase")]
    UpsertBehavior {
        /// `"app"` or `{ station }`.
        scope: Scope,
        /// The behavior.
        behavior: BehaviorSpec,
    },
    /// Create a server connection, or change settings of an existing one (A-49). `config` is a
    /// config value to declare in the same step (the address each PC sets).
    #[serde(rename_all = "camelCase")]
    UpsertApi {
        /// The api and the settings to write or remove.
        api: ApiSpec,
        /// A config value to declare or replace in the same step; an empty `initSrc` = no default.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        config: Option<StateFieldSpec>,
    },
    /// Create or replace a request of a server connection by name (A-49), and declare the types
    /// it needs in the same step.
    #[serde(rename_all = "camelCase")]
    UpsertEndpoint {
        /// The api.
        api: NodeRef,
        /// The request.
        endpoint: EndpointSpec,
        /// New `type` and `enum` declarations, one source string each.
        #[serde(default)]
        decls: Vec<String>,
        /// Settings of the api to write or remove with it (how its server spells names).
        #[serde(default)]
        api_settings: Vec<SettingSpec>,
    },
    /// Write translations into one language (A-68); its block is made when there is none.
    #[serde(rename_all = "camelCase")]
    SetTranslations {
        /// Language code (`th`, `pt-BR`).
        language: String,
        /// The texts to change; the others stay.
        texts: Vec<TranslationSpec>,
    },
    /// Insert an event into a scope's event sheet.
    #[serde(rename_all = "camelCase")]
    InsertEvent {
        /// `"app"` or `{ station }`.
        scope: Scope,
        /// Event index (clamped).
        index: u32,
        /// The event.
        event: EventSpec,
    },
    /// Insert an action or sub-event into a statement block.
    #[serde(rename_all = "camelCase")]
    InsertStmt {
        /// Event, sub-event branch, `else` branch, match arm or `for` statement.
        block: NodeRef,
        /// Statement index (clamped).
        index: u32,
        /// Statement source.
        stmt_src: String,
    },
    /// Replace a statement (action, sub-event, `for`, `match`) with another single statement,
    /// formatted at the old statement's indentation.
    #[serde(rename_all = "camelCase")]
    ReplaceStmt {
        /// Statement to replace.
        node: NodeRef,
        /// New statement source.
        stmt_src: String,
    },
    /// Set an event's trigger (`scanner.scan(code)`, `change local.x(old, new)`).
    #[serde(rename_all = "camelCase")]
    SetTrigger {
        /// The event.
        event: NodeRef,
        /// Trigger source.
        trigger_src: String,
    },
    /// Set the conditions of an event guard, a sub-event `when` (`branch/0`) or `else when`
    /// branch, or the pattern of a `match` arm. `null` removes an event guard and turns an
    /// `else when` branch into `else`.
    #[serde(rename_all = "camelCase")]
    SetCondition {
        /// Event, sub-event branch or match arm.
        node: NodeRef,
        /// Condition list (or pattern) source, or `null`.
        cond_src: Option<String>,
    },
    /// Add a branch: `else when <cond>` (before a trailing `else`) or `else` to a sub-event,
    /// or an arm `<pattern> => {}` at the end of a `match` statement.
    #[serde(rename_all = "camelCase")]
    AddBranch {
        /// Sub-event or `match` statement.
        node: NodeRef,
        /// Conditions (sub-event) or pattern (match); `null` adds a plain `else`.
        cond_src: Option<String>,
    },
    /// Set an event's concurrency policy.
    #[serde(rename_all = "camelCase")]
    SetPolicy {
        /// The event.
        event: NodeRef,
        /// New policy.
        policy: PolicySpec,
    },
    /// Rename a symbol and every reference to it in the file.
    #[serde(rename_all = "camelCase")]
    RenameSymbol {
        /// What to rename.
        symbol: SymbolRef,
        /// New identifier.
        new_name: String,
    },
    /// Set the `///` description above an item (A-35); empty text removes it.
    #[serde(rename_all = "camelCase")]
    SetDoc {
        /// The app, a station, event, field, behavior, API or endpoint.
        node: NodeRef,
        /// Plain text; one `///` line per line.
        text: String,
    },
    /// Apply a diagnostic's fix-it.
    #[serde(rename_all = "camelCase")]
    ApplyFixit {
        /// Diagnostic id from the snapshot.
        diagnostic: String,
        /// Index into the diagnostic's fix-its.
        fix_index: u32,
    },
}

impl EditCommand {
    /// Human-readable transaction name (CodeMirror undo label).
    #[must_use]
    pub fn title(&self) -> String {
        match self {
            Self::InsertWidget { widget, .. } => match &widget.id {
                Some(id) => format!("Insert {} #{id}", widget.kind),
                None => format!("Insert {}", widget.kind),
            },
            Self::MoveNode { node, .. } => format!("Move {}", node.path),
            Self::DeleteNode { node } => format!("Delete {}", node.path),
            Self::SetProp { prop, .. } => format!("Set {prop}"),
            Self::UpsertStateField { field, .. } => format!("Edit field {}", field.name),
            Self::UpsertBehavior { behavior, .. } => format!("Edit behavior {}", behavior.name),
            Self::UpsertApi { api, .. } => format!("Edit connection {}", api.name),
            Self::UpsertEndpoint { endpoint, .. } => format!("Edit request {}", endpoint.name),
            Self::SetTranslations { language, .. } => format!("Translate into {language}"),
            Self::InsertEvent { event, .. } => format!("Insert event {}", event.trigger_src),
            Self::InsertStmt { .. } => "Insert action".into(),
            Self::ReplaceStmt { .. } => "Edit action".into(),
            Self::SetTrigger { trigger_src, .. } => format!("Set trigger {trigger_src}"),
            Self::SetCondition { cond_src: None, .. } => "Remove condition".into(),
            Self::SetCondition { .. } => "Set condition".into(),
            Self::AddBranch { cond_src: None, .. } => "Add else".into(),
            Self::AddBranch { .. } => "Add branch".into(),
            Self::SetPolicy { policy, .. } => format!("Set policy {}", policy.kind.as_str()),
            Self::RenameSymbol { new_name, .. } => format!("Rename to {new_name}"),
            Self::SetDoc { text, .. } => {
                if text.trim().is_empty() {
                    "Remove description".into()
                } else {
                    "Set description".into()
                }
            }
            Self::ApplyFixit { .. } => "Apply fix".into(),
        }
    }
}

/// Why a command or text change was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RejectReason {
    /// `baseVersion` (or an index path's version) is not the current version.
    StaleVersion,
    /// The target node, symbol, diagnostic or argument is not valid for this command.
    InvalidTarget,
    /// The command (or a snippet in it) would leave a syntax error.
    WouldNotParse,
    /// The text currently has syntax errors, so visual commands are disabled (RFC §8.4).
    TextHasErrors,
    /// The document is not open.
    UnknownDocument,
}

/// A diagnostic in a snapshot (syntax errors use code `"syntax"`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticView {
    /// Id for `apply_fixit` (`<code>@<from>-<to>#<n>`), unique within the snapshot.
    pub id: String,
    /// Diagnostic code (`E1001`) or `syntax`.
    pub code: String,
    /// `error` or `warning`.
    pub severity: String,
    /// Primary span.
    pub span: Span,
    /// Message.
    pub message: String,
    /// What to do about it, in plain words (A-36).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub help: Option<String>,
    /// Notes.
    #[serde(default)]
    pub notes: Vec<String>,
    /// Fix-it titles (apply with `apply_fixit`).
    #[serde(default)]
    pub fixits: Vec<String>,
}

/// Editor state after open/applyText/applyCommand (RFC-001 §8.3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// Document version (starts at 0, +1 per accepted change).
    pub version: u64,
    /// `true` if the text parses without errors.
    pub parse_ok: bool,
    /// View of the last text that parsed (`viewVersion` says which). Read-only while
    /// `parseOk` is false (RFC §8.4).
    pub view: ViewModel,
    /// Version the `view` was computed from.
    pub view_version: u64,
    /// Syntax and semantic diagnostics of the current text.
    pub diagnostics: Vec<DiagnosticView>,
    /// Flat `[from, length, type, modifiers]` quadruples, sorted, in the engine's encoding.
    /// Type and modifier ids index `tokenTypes` / `tokenModifiers`.
    pub semantic_tokens: Vec<u32>,
}

/// JSON `true` marker for discriminated results.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct True;

/// JSON `false` marker for discriminated results.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct False;

macro_rules! bool_marker {
    ($t:ident, $v:expr, $name:literal) => {
        impl Serialize for $t {
            fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.serialize_bool($v)
            }
        }
        impl<'de> Deserialize<'de> for $t {
            fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                let b = bool::deserialize(d)?;
                if b == $v {
                    Ok($t)
                } else {
                    Err(serde::de::Error::custom(concat!(
                        "expected ",
                        stringify!($v)
                    )))
                }
            }
        }
        impl JsonSchema for $t {
            fn schema_name() -> String {
                $name.into()
            }
            fn json_schema(_: &mut SchemaGenerator) -> Schema {
                Schema::Object(SchemaObject {
                    instance_type: Some(InstanceType::Boolean.into()),
                    const_value: Some(serde_json::Value::Bool($v)),
                    ..Default::default()
                })
            }
        }
    };
}
bool_marker!(True, true, "True");
bool_marker!(False, false, "False");

/// A refused change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Rejected {
    /// Always `false`.
    pub ok: False,
    /// Reason code.
    pub reason: RejectReason,
    /// Explanation for the UI.
    pub message: String,
}

impl Rejected {
    /// Creates a rejection.
    #[must_use]
    pub fn new(reason: RejectReason, message: impl Into<String>) -> Self {
        Self {
            ok: False,
            reason,
            message: message.into(),
        }
    }
}

/// An accepted command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Applied {
    /// Always `true`.
    pub ok: True,
    /// Undo-stack label.
    pub title: String,
    /// Edits against the previous version's text (one transaction).
    pub edits: Vec<TextEdit>,
    /// New snapshot.
    pub snapshot: Snapshot,
    /// Node to select after the edit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub select: Option<NodeRef>,
}

/// Result of `applyCommand`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum CommandResult {
    /// The command was applied.
    Applied(Box<Applied>),
    /// The command was refused; the document is unchanged.
    Rejected(Rejected),
}

/// An accepted text change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TextApplied {
    /// Always `true`.
    pub ok: True,
    /// New snapshot.
    pub snapshot: Snapshot,
}

/// Result of `applyText`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum TextResult {
    /// The edits were applied.
    Applied(Box<TextApplied>),
    /// The edits were refused (stale version or bad ranges).
    Rejected(Rejected),
}

/// Token legend for [`Snapshot::semantic_tokens`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TokenLegend {
    /// Token type names by id.
    pub token_types: Vec<String>,
    /// Modifier names by bit.
    pub token_modifiers: Vec<String>,
}

/// Symbol information for the occurrence at an offset (hover/rename preview).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SymbolInfo {
    /// The symbol.
    pub symbol: Symbol,
    /// Every occurrence (declaration first if present).
    pub occurrences: Vec<Span>,
}

/// Root type bundling the whole contract for JSON Schema generation.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EditContract {
    /// Command.
    pub command: EditCommand,
    /// Command result.
    pub command_result: CommandResult,
    /// Text result.
    pub text_result: TextResult,
    /// Text edits.
    pub text_edits: Vec<TextEdit>,
    /// Token legend.
    pub legend: TokenLegend,
    /// Symbol info.
    pub symbol_info: SymbolInfo,
    /// What the app does (A-35).
    pub flow: crate::flow::FlowModel,
    /// A generated diagram (A-35).
    pub diagram: crate::diagram::Diagram,
    /// The diagrams a document has (A-35).
    pub diagram_refs: Vec<crate::diagram::DiagramRef>,
    /// Generated documentation pages (A-35).
    pub doc_files: Vec<crate::docs::DocFile>,
    /// The tests of an app, as read from its tests file (A-66).
    pub app_tests: crate::app_tests::AppTests,
}

/// JSON Schema (draft-07) of the edit contract, pretty-printed.
#[must_use]
pub fn edit_json_schema_pretty() -> String {
    let schema = schemars::schema_for!(EditContract);
    let mut s = serde_json::to_string_pretty(&schema).expect("schema serializes");
    s.push('\n');
    s
}
