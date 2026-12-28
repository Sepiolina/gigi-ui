//! Versioned IR schema types (`ir_version: 1`) derived with `serde` and `schemars::JsonSchema`.
//!
//! This module is the single source of truth for:
//! - Deterministic IR JSON emitted by `gembarq-c build` and `gembarq-wasm`.
//! - `packages/ir-types/schema/ir.v1.schema.json` (generated via `schemars`).
//! - `@gembarq/ir-types` TypeScript definitions (generated from the JSON Schema, RFC-001 D-25).

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Byte offset span `[start, end]` in the original `.gembarq` source text.
pub type SrcSpan = [u32; 2];

/// Complete compiled IR for a single `.gembarq` application (`ir_version: 1`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrApp {
    /// Schema format version (currently `1`).
    pub ir_version: u32,
    /// Application header metadata (`app "..." version "..." start ...`).
    pub app: IrAppMeta,
    /// Required behaviors and host capabilities inferred from the application.
    pub requires: IrRequires,
    /// Translations of the texts the app shows (`language th { … }`, A-68). Left out of the JSON
    /// when there are none, so apps without them keep their digests.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub languages: Vec<IrLanguage>,
    /// Declared `config` fields.
    pub config: Vec<IrConfigField>,
    /// Declared user `type` aliases (indexed by `id`).
    pub types: Vec<IrTypeDecl>,
    /// Declared user `enum` definitions (indexed by `id`).
    pub enums: Vec<IrEnumDecl>,
    /// Declared cross-station `global` state slots (indexed by `slot`).
    pub globals: Vec<IrGlobalSlot>,
    /// Declared HTTP/SSE `api` blocks (indexed by `id`).
    pub apis: Vec<IrApi>,
    /// Application-scoped behaviors and event handlers (live for the full session).
    pub app_scope: IrAppScope,
    /// Station views (indexed by `id`).
    pub stations: Vec<IrStation>,
    /// Source-map metadata linking spans back to the originating file.
    pub source_map: IrSourceMap,
}

/// Application header metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrAppMeta {
    /// Human-readable application name.
    pub name: String,
    /// Application semantic version string.
    pub version: String,
    /// DSL language version (`lang = 1`).
    pub lang: u32,
    /// Name of the app's look (`midnight`, `paper`, …), a built-in theme from `themes.json`.
    pub theme: Option<String>,
    /// Main colour of the app, `#rrggbb`, in place of the theme's (`color = "…"`, A-70).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// How round corners are, in place of the theme's (`corners = "…"`, A-70).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corners: Option<String>,
    /// How the app's window opens (`window = "fullscreen"`, A-80); the settings of a PC count more.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    /// Language the app is written in (`language = "th"`, A-68); English when it is not given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Station ID entered automatically after `app.start`.
    pub start_station: u32,
}

/// Translations into one language (A-68).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrLanguage {
    /// Language code (`th`, `pt-BR`).
    pub code: String,
    /// Texts without values, by the text as the app shows it.
    pub texts: BTreeMap<String, String>,
    /// Texts with values, by [`IrExpr::Interp`]'s `key`.
    pub templates: BTreeMap<String, Vec<IrTextPart>>,
}

/// Piece of a translated text with values.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "part", rename_all = "snake_case")]
pub enum IrTextPart {
    /// Literal text.
    Lit {
        /// The text.
        text: String,
    },
    /// A value of the text.
    Value {
        /// Which one, from 0 in the order of the text.
        index: u32,
    },
}

/// Runtime and host capability requirements inferred during compilation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrRequires {
    /// Required behavior contracts in `<Kind>@<version>` form (sorted, unique).
    pub behaviors: Vec<String>,
    /// Required host capabilities (e.g. `http`, `dialog`, `watch`, `audio`, sorted, unique).
    pub host_capabilities: Vec<String>,
}

/// Source-map metadata for diagnostics, trace replay, and Studio round-trip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrSourceMap {
    /// Normalized forward-slash source filename (no OS-specific drive/absolute prefix).
    pub file: String,
}

/// Declared `config` field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrConfigField {
    /// Zero-based slot index.
    pub slot: u32,
    /// Key name looked up in `instancer.toml` `[config]`.
    pub key: String,
    /// Resolved field type.
    pub ty: IrTy,
    /// Optional default literal expression (`null` means required at boot).
    pub default: Option<IrExpr>,
}

/// Declared user `type` alias.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrTypeDecl {
    /// Zero-based type ID.
    pub id: u32,
    /// Alias name.
    pub name: String,
    /// Underlying resolved type.
    pub ty: IrTy,
}

/// Declared user `enum`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrEnumDecl {
    /// Zero-based enum ID.
    pub id: u32,
    /// Enum name.
    pub name: String,
    /// Ordered variants (indexed by discriminant `0..N`).
    pub variants: Vec<IrEnumVariant>,
}

/// Single variant inside an [`IrEnumDecl`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrEnumVariant {
    /// DSL variant name (`Passed`).
    pub name: String,
    /// JSON wire representation (`"PASSED"`, or identical to `name` if not overridden).
    pub wire: String,
}

/// Scope reference used for `writable_by` and label-busy lookups.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "scope", rename_all = "snake_case")]
pub enum IrScopeRef {
    /// Application-level scope (`@app`).
    App,
    /// Specific station by zero-based ID.
    Station {
        /// Owning station ID.
        station: u32,
    },
}

/// Behavior scope qualifier (`app` vs `station`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum IrBehaviorScope {
    /// App-scoped behavior (`app_scope.behaviors[id]`).
    App,
    /// Station-scoped behavior (`stations[current].behaviors[id]`).
    Station,
}

/// Cross-station `global` state slot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrGlobalSlot {
    /// Zero-based slot index.
    pub slot: u32,
    /// Global field name.
    pub name: String,
    /// Resolved slot type.
    pub ty: IrTy,
    /// Pure constant initializer expression.
    pub init: IrExpr,
    /// Optional compile-time write guard (`null` = writable from any scope).
    pub writable_by: Option<Vec<IrScopeRef>>,
}

/// Station-private `local` state slot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrLocalSlot {
    /// Zero-based station-local slot index (matches declaration order).
    pub slot: u32,
    /// Local field name.
    pub name: String,
    /// Resolved slot type.
    pub ty: IrTy,
    /// Initializer expression evaluated on every `station.enter`.
    pub init: IrExpr,
}

/// Canonical IR type representation used by the runtime decoder and Studio.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "k", rename_all = "snake_case")]
pub enum IrTy {
    /// Unit / void (`()`).
    Unit,
    /// Boolean (`Bool`).
    Bool,
    /// 53-bit safe integer (`Int`, RFC-001 D-24).
    Int,
    /// IEEE-754 float (`Float`).
    Float,
    /// UTF-8 string (`String`).
    String,
    /// Duration in milliseconds (`Duration`).
    Duration,
    /// ISO-8601 / epoch timestamp (`Timestamp`).
    Timestamp,
    /// Opaque byte buffer (`Bytes`).
    Bytes,
    /// Host-managed file handle (`File`).
    File,
    /// Read-only untyped JSON escape hatch (`Json`, RFC-001 D-22).
    Json,
    /// Optional value `T?`.
    Opt {
        /// Inner non-optional type.
        of: Box<IrTy>,
    },
    /// Homogeneous list `List<T>`.
    List {
        /// Element type.
        of: Box<IrTy>,
    },
    /// String-keyed map `Map<K, V>`.
    Map {
        /// Key type.
        key: Box<IrTy>,
        /// Value type.
        value: Box<IrTy>,
    },
    /// Fallible result `Result<T, E>`.
    Result {
        /// Success payload type.
        ok: Box<IrTy>,
        /// Error payload type.
        err: Box<IrTy>,
    },
    /// User-declared enum referenced by `enums[id]`.
    Enum {
        /// Enum ID.
        id: u32,
    },
    /// Built-in enum (`HttpError`, `FileError`, `SaveOutcome`, `Key`, `Cue`, `Tone`, `Variant`, `Size`).
    BuiltinEnum {
        /// Built-in enum name.
        name: String,
    },
    /// User-declared type alias referenced by `types[id]`.
    TypeRef {
        /// Type declaration ID.
        id: u32,
    },
    /// Structural record type `{ field: T, ... }`.
    Record {
        /// Ordered record fields.
        fields: Vec<IrRecordField>,
    },
}

/// Field inside an [`IrTy::Record`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrRecordField {
    /// DSL field name.
    pub name: String,
    /// Wire JSON field name (explicit `as "..."` override, or identical to `name`).
    pub wire: String,
    /// Field type.
    pub ty: IrTy,
}

/// Static base URL source for an [`IrApi`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IrBaseUrl {
    /// Plain static string literal.
    Literal {
        /// URL string.
        value: String,
    },
    /// Reference to a `config` slot resolved by the host from `instancer.toml`.
    Config {
        /// Config slot index.
        slot: u32,
        /// Config key name.
        key: String,
    },
}

/// Authentication mechanism for an [`IrApi`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IrAuth {
    /// Unauthenticated requests.
    None,
    /// Host-managed credential profile (`auth = profile("name")`).
    Profile {
        /// Profile name in `instancer.toml` `[profiles.<name>]`.
        name: String,
    },
    /// Dynamic in-DSL bearer token (`auth = bearer(expr)`).
    Bearer {
        /// Expression yielding a bearer token string.
        expr: IrExpr,
    },
}

/// Retry configuration for idempotent HTTP requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrRetry {
    /// Maximum retry attempts after the initial request.
    pub max: u32,
    /// Initial exponential backoff delay in milliseconds.
    pub backoff_ms: u64,
}

/// HTTP/SSE API block (`api Mes { ... }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrApi {
    /// Zero-based API ID.
    pub id: u32,
    /// API name.
    pub name: String,
    /// Statically analyzable base URL.
    pub base_url: IrBaseUrl,
    /// Authentication strategy.
    pub auth: IrAuth,
    /// Default request timeout in milliseconds.
    pub timeout_ms: u64,
    /// Optional default retry policy (applied to idempotent endpoints only).
    pub retry: Option<IrRetry>,
    /// Dynamic headers evaluated on each request.
    pub headers: BTreeMap<String, IrExpr>,
    /// Optional maximum response payload size in bytes.
    pub max_response_bytes: Option<u64>,
    /// Optional JSON wire key casing convention (`"camel"`, `"snake"`, `"pascal"`).
    pub json_case: Option<String>,
    /// Endpoints declared in this API (indexed by local `id`).
    pub endpoints: Vec<IrEndpoint>,
}

/// Segment of an endpoint URL path template.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "seg", rename_all = "snake_case")]
pub enum IrPathSegment {
    /// Static path literal (e.g. `"/lines/"`).
    Lit {
        /// Literal text.
        text: String,
    },
    /// Path parameter placeholder (e.g. `{line}`).
    Param {
        /// Parameter name to URL-encode and substitute.
        name: String,
    },
}

/// Numeric semantics of an arithmetic [`IrExpr::BinOp`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum IrNumericKind {
    /// 53-bit `Int` arithmetic: `/` truncates toward zero, overflow faults (D-24).
    Int,
    /// IEEE 754 `Float` arithmetic.
    Float,
}

/// Wire placement of an [`IrEndpointParam`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum IrParamKind {
    /// Substituted into `{name}` in the URL path.
    Path,
    /// Appended as a URL query parameter.
    Query,
    /// Sent as an HTTP request header.
    Header,
    /// Serialized as the JSON/form request body.
    Body,
    /// Sent as a multipart form part (file handle or JSON metadata).
    Part,
}

/// Single parameter of an [`IrEndpoint`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrEndpointParam {
    /// Parameter name.
    pub name: String,
    /// Resolved wire placement (`path`, `query`, `header`, `body`, `part`).
    pub kind: IrParamKind,
    /// The server's own name (`as "If-Match"`, A-64); absent = `name`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wire: Option<String>,
    /// Parameter type.
    pub ty: IrTy,
}

/// The text of an answer that tells whether the server did what was asked (A-82).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct IrOkWhen {
    /// Field of the answer, as the app names it.
    pub field: String,
    /// What it says when all went well.
    pub text: String,
}

/// Single HTTP or SSE endpoint inside an [`IrApi`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrEndpoint {
    /// Zero-based endpoint ID within its owning [`IrApi`].
    pub id: u32,
    /// Endpoint name.
    pub name: String,
    /// HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `SSE`).
    pub method: String,
    /// Parsed path template segments.
    pub path: Vec<IrPathSegment>,
    /// Optional request body encoding (`"json"`, `"multipart"`, `"form"`).
    pub body_mode: Option<String>,
    /// Whether retrying or cancelling this endpoint is idempotent.
    pub idempotent: bool,
    /// Optional per-endpoint timeout override in milliseconds.
    pub timeout_ms: Option<u64>,
    /// Optional per-endpoint retry override.
    pub retry: Option<IrRetry>,
    /// Leaves out empty (`none`) fields of what is sent instead of sending `null` (A-64).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub omit_none: bool,
    /// What the answer says when all went well (A-82); any other text is an error.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok_when: Option<IrOkWhen>,
    /// Ordered parameters matching call-site argument order.
    pub params: Vec<IrEndpointParam>,
    /// Decoded response payload type (`T` in `Result<T, HttpError>`, or SSE item type).
    pub response: IrTy,
}

/// Application-scoped behaviors and event handlers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrAppScope {
    /// App-scoped behavior instances (live across all stations).
    pub behaviors: Vec<IrBehavior>,
    /// App-scoped event handlers.
    pub handlers: Vec<IrHandler>,
}

/// Compiled station definition.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrStation {
    /// Zero-based station ID.
    pub id: u32,
    /// Station name.
    pub name: String,
    /// Optional dynamic station title expression.
    pub title: Option<IrExpr>,
    /// Station-private `local` state slots (destroyed on every `station.exit`).
    pub locals: Vec<IrLocalSlot>,
    /// Station-scoped behavior instances.
    pub behaviors: Vec<IrBehavior>,
    /// Root layout widget tree.
    pub layout: Vec<IrWidget>,
    /// Station-scoped event handlers.
    pub handlers: Vec<IrHandler>,
}

/// Behavior instance declaration (`Timer refresh { ... }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrBehavior {
    /// Zero-based ID within its owning scope (`app_scope` or `station`).
    pub id: u32,
    /// Behavior kind (`Timer`, `KeyInput`, `FilePicker`, `HttpStream`, …).
    pub kind: String,
    /// Instance name.
    pub name: String,
    /// Evaluated configuration properties.
    pub props: BTreeMap<String, IrExpr>,
    /// State places the behavior writes (`RecordStore { rows: local.records }`, A-44). Left out
    /// of the JSON when empty, so apps without one keep their digests.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub binds: BTreeMap<String, IrPlace>,
    /// Original source byte span.
    pub src: SrcSpan,
}

/// Layout widget node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrWidget {
    /// Zero-based station-local widget ID.
    pub id: u32,
    /// Widget kind (`Grid`, `Button`, `DataTable`, …).
    pub kind: String,
    /// Optional `#id` name.
    pub name: Option<String>,
    /// One-way reactive property expressions.
    pub props: BTreeMap<String, IrExpr>,
    /// Two-way state bindings (e.g. `bind: local.badge`).
    pub binds: BTreeMap<String, IrPlace>,
    /// Ordered child widgets.
    pub children: Vec<IrWidget>,
    /// Original source byte span.
    pub src: SrcSpan,
}

/// Assignable state place (`global.x.y` or `local.z`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "scope", rename_all = "snake_case")]
pub enum IrPlace {
    /// Global state slot + optional nested record field path.
    Global {
        /// Global slot index.
        slot: u32,
        /// Optional nested field names.
        fields: Vec<String>,
    },
    /// Station-local state slot + optional nested record field path.
    Local {
        /// Station-local slot index.
        slot: u32,
        /// Optional nested field names.
        fields: Vec<String>,
    },
}

/// Resolved event trigger source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IrTrigger {
    /// Application lifecycle trigger (`start`, `error`).
    AppLifecycle {
        /// Event name (`start` or `error`).
        event: String,
    },
    /// Station lifecycle trigger (`enter`, `exit`).
    StationLifecycle {
        /// Event name (`enter` or `exit`).
        event: String,
    },
    /// Coalesced post-segment state change trigger (`on change <place>`).
    Change {
        /// Observed state place.
        place: IrPlace,
    },
    /// App-scoped behavior event.
    AppBehavior {
        /// Index into `app_scope.behaviors`.
        behavior: u32,
        /// Event name (e.g. `hotkey`).
        event: String,
    },
    /// Station-scoped behavior event.
    StationBehavior {
        /// Index into the current station's `behaviors`.
        behavior: u32,
        /// Event name (e.g. `scan`, `tick`, `message`).
        event: String,
    },
    /// Station-scoped widget event.
    Widget {
        /// Station-local widget ID.
        widget: u32,
        /// Event name (e.g. `click`, `dropped`, `row_selected`).
        event: String,
    },
}

/// Per-handler concurrency policy (RFC-001 §9.4).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IrPolicy {
    /// Default policy: discard overlapping triggers while busy, optionally playing a cue.
    DropIfBusy {
        /// Optional feedback cue expression (e.g. `Cue.Warn`).
        feedback: Option<IrExpr>,
    },
    /// Abort the active run and immediately start the new run.
    CancelPrevious,
    /// FIFO queue with bounded capacity and overflow behavior.
    Queue {
        /// Maximum queued triggers (default `16`).
        max: u32,
        /// Overflow strategy (`"drop_newest"` or `"drop_oldest"`).
        overflow: String,
    },
}

/// Condition in an event guard or `when` branch (`expr` or `expr is pattern`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrCondition {
    /// Scrutinee or boolean expression.
    pub expr: IrExpr,
    /// Optional pattern (`null` means boolean condition).
    pub pattern: Option<IrPattern>,
}

/// Compiled event handler (`on <trigger> [as label] [policy] [when guard] { body }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrHandler {
    /// Zero-based handler ID within its owning scope (`app_scope` or `station`).
    pub id: u32,
    /// Optional `as <label>` name.
    pub label: Option<String>,
    /// Trigger source.
    pub trigger: IrTrigger,
    /// Ordered trigger binder names.
    pub binders: Vec<String>,
    /// Concurrency policy.
    pub policy: IrPolicy,
    /// Dispatch-time guard conditions (`when ...`).
    pub guard: Vec<IrCondition>,
    /// Sequential action statements.
    pub body: Vec<IrAction>,
    /// Original source byte span.
    pub src: SrcSpan,
}

/// Single `when` / `else when` / `else` branch in an [`IrAction::When`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrWhenBranch {
    /// `Some(conds)` for `when` / `else when`, `None` for `else`.
    pub conditions: Option<Vec<IrCondition>>,
    /// Branch body actions.
    pub body: Vec<IrAction>,
}

/// Single arm in a statement-level [`IrAction::Match`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrMatchActionArm {
    /// Arm pattern.
    pub pat: IrPattern,
    /// Arm body actions.
    pub body: Vec<IrAction>,
}

/// Single arm in an expression-level [`IrExpr::Match`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct IrMatchExprArm {
    /// Arm pattern.
    pub pat: IrPattern,
    /// Arm result expression.
    pub value: IrExpr,
}

/// Segment inside an interpolated string expression ([`IrExpr::Interp`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "part", rename_all = "snake_case")]
pub enum IrInterpPart {
    /// Static unescaped literal text chunk.
    Lit {
        /// Literal text.
        text: String,
    },
    /// Interpolated expression formatted to string.
    Expr {
        /// Expression to evaluate and stringify.
        expr: IrExpr,
    },
}

/// Executable statement/action in an event handler body (RFC-001 §7.1, §9.5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "act", rename_all = "snake_case")]
pub enum IrAction {
    /// Synchronous state write (`set place (=|+=|-=) value`).
    Set {
        /// Target state place.
        place: IrPlace,
        /// Assignment operator (`"="`, `"+="`, `"-="`).
        op: String,
        /// Right-hand expression.
        value: IrExpr,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Reset a state place back to its declared initializer (`reset place`).
    Reset {
        /// Target state place.
        place: IrPlace,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Immutable lexical binding (`let name = value`).
    Let {
        /// Binding name.
        name: String,
        /// Initializer expression.
        value: IrExpr,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Synchronous behavior action call (e.g. `refresh.restart()`, `feed.open(id)`).
    CallBehavior {
        /// Behavior owning scope (`app` or `station`).
        scope: IrBehaviorScope,
        /// Behavior ID within `scope`.
        behavior: u32,
        /// Action name.
        action: String,
        /// Evaluated positional arguments.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Synchronous singleton action call (`audio.play(Cue.Pass)`, `toast.info(...)`).
    CallSingleton {
        /// Singleton name (`audio`, `toast`).
        singleton: String,
        /// Action name (`play`, `info`, `warn`, `error`, `success`).
        action: String,
        /// Evaluated positional arguments.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Synchronous widget action call.
    CallWidget {
        /// Station-local widget ID.
        widget: u32,
        /// Action name.
        action: String,
        /// Evaluated positional arguments.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Discarded `await` of an API endpoint call.
    AwaitEndpoint {
        /// API ID.
        api: u32,
        /// Endpoint ID within `api`.
        endpoint: u32,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Discarded `await` of a singleton action (`await alert.show(...)`, A-54).
    AwaitSingleton {
        /// Singleton name (`alert`).
        singleton: String,
        /// Action name.
        action: String,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Discarded `await` of an async behavior action.
    AwaitBehavior {
        /// Behavior owning scope (`app` or `station`).
        scope: IrBehaviorScope,
        /// Behavior ID within `scope`.
        behavior: u32,
        /// Action name.
        action: String,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Sub-event conditional chain (`when ... else when ... else ...`).
    When {
        /// Ordered branches.
        branches: Vec<IrWhenBranch>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Exhaustive statement-level `match`.
    Match {
        /// Scrutinee expression (commonly an `await_endpoint` or `await_behavior`).
        scrutinee: IrExpr,
        /// Ordered arms.
        arms: Vec<IrMatchActionArm>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Snapshot loop (`for x in list { ... }`).
    For {
        /// Loop variable name.
        binder: String,
        /// List expression snapshotted before iteration.
        iterable: IrExpr,
        /// Body actions.
        body: Vec<IrAction>,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Cancellable delay (`wait <duration>`).
    Wait {
        /// Duration expression (milliseconds).
        duration: IrExpr,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Terminal station transition (`goto Station`).
    Goto {
        /// Target station ID.
        station: u32,
        /// Source byte span.
        src: SrcSpan,
    },
    /// Terminate the current handler run normally (`stop`).
    Stop {
        /// Source byte span.
        src: SrcSpan,
    },
    /// Bare expression statement evaluated for its side effects or discarded value.
    Expr {
        /// Expression.
        expr: IrExpr,
        /// Source byte span.
        src: SrcSpan,
    },
}

/// Pure or awaitable expression node (RFC-001 §7.1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum IrExpr {
    /// `none` / `null` literal.
    Null,
    /// Boolean literal.
    Bool {
        /// Literal boolean value.
        value: bool,
    },
    /// 53-bit safe integer literal.
    Int {
        /// Literal integer value.
        value: i64,
    },
    /// IEEE-754 float literal.
    Float {
        /// Literal float value.
        value: f64,
    },
    /// Plain string literal (unescaped).
    String {
        /// Literal string value.
        value: String,
    },
    /// Pre-parsed duration literal in milliseconds.
    DurationMs {
        /// Milliseconds.
        ms: u64,
    },
    /// Config value lookup (`config.<key>`).
    Config {
        /// Zero-based config slot.
        slot: u32,
        /// Config key name.
        key: String,
    },
    /// Global state read (`global.<field>`).
    Global {
        /// Global slot index.
        slot: u32,
    },
    /// Station-local state read (`local.<field>`).
    Local {
        /// Station-local slot index.
        slot: u32,
    },
    /// Lexical binding read (trigger binder, `let`, `for`, `is`/match binding).
    Binder {
        /// Binding name.
        name: String,
    },
    /// Implicit `row` binding inside `DataTable` / `LogView`.
    Row,
    /// Record or object field access (`base.field`).
    Field {
        /// Receiver expression.
        base: Box<IrExpr>,
        /// Field name.
        field: String,
    },
    /// Safe indexing (`base[index]`, returns `T?`).
    Index {
        /// Collection expression.
        base: Box<IrExpr>,
        /// Index expression.
        index: Box<IrExpr>,
    },
    /// User-declared enum variant (`Phase.Idle`).
    Variant {
        /// Enum ID in `enums`.
        enum_id: u32,
        /// Zero-based variant index in `enums[enum_id].variants`.
        variant: u32,
    },
    /// Built-in enum variant (`Tone.Success`, `Key.F9`, `Cue.Pass`, `Variant.Primary`, `Size.Giant`).
    BuiltinVariant {
        /// Built-in enum name.
        enum_name: String,
        /// Variant name.
        variant: String,
    },
    /// Built-in tagged constructor (`Ok`, `Err`, `Some`, `None`, `Status`, `Timeout`, `Saved`, …).
    Construct {
        /// Constructor name.
        ctor: String,
        /// Constructor payload arguments.
        args: Vec<IrExpr>,
    },
    /// Pure built-in function call (`len`, `trim`, `format_time`, `now`, …).
    CallBuiltin {
        /// Function name.
        name: String,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
    },
    /// Read-only reactive expression on a behavior instance (`refresh.running`, `feed.connected`).
    BehaviorExpr {
        /// Behavior owning scope.
        scope: IrBehaviorScope,
        /// Behavior ID within `scope`.
        behavior: u32,
        /// Property name.
        prop: String,
    },
    /// What can be read of a widget (`lot.locked` of a `LockPanel`, A-82).
    WidgetExpr {
        /// Station-local widget ID.
        widget: u32,
        /// Property name.
        prop: String,
    },
    /// Reference to a station-local widget passed to a behavior prop typed `Widget`
    /// (e.g. `InputFlow { steps: [badge, line] }`, A-31).
    WidgetRef {
        /// Station-local widget ID.
        widget: u32,
    },
    /// Reference to a behavior passed to a widget prop typed `Behavior<Kind>`
    /// (`FileList(folder: logs)`, A-60).
    BehaviorRef {
        /// Behavior owning scope.
        scope: IrBehaviorScope,
        /// Behavior ID within `scope`.
        behavior: u32,
    },
    /// Reference to an SSE endpoint passed as `HttpStream.source`.
    SseEndpoint {
        /// API ID.
        api: u32,
        /// Endpoint ID within `api`.
        endpoint: u32,
    },
    /// Reactive busy indicator of a labeled event handler (`login.busy`).
    LabelBusy {
        /// Scope owning the handler.
        scope: IrScopeRef,
        /// Handler ID within `scope`.
        handler: u32,
    },
    /// Record or map literal (`{ a: 1, b: "x" }`).
    Record {
        /// Field/entry map (sorted keys for canonical JCS).
        fields: BTreeMap<String, IrExpr>,
    },
    /// List literal (`[a, b, c]`).
    List {
        /// Ordered element expressions.
        items: Vec<IrExpr>,
    },
    /// Unary operator (`"-"`, `"not"`).
    UnOp {
        /// Operator token.
        operator: String,
        /// Operand expression.
        expr: Box<IrExpr>,
    },
    /// Binary operator (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `and`, `or`).
    BinOp {
        /// Operator token.
        operator: String,
        /// Left operand.
        lhs: Box<IrExpr>,
        /// Right operand.
        rhs: Box<IrExpr>,
        /// Numeric semantics for arithmetic operators (`+ - * / %`), taken from the
        /// checked result type. `null` for non-numeric operators. JS runtimes cannot tell
        /// `Float` `2.0` from `Int` `2`, so they must use this tag instead of inspecting values.
        numeric: Option<IrNumericKind>,
    },
    /// Null-coalescing operator (`lhs ?? rhs`).
    Coalesce {
        /// Optional left operand.
        lhs: Box<IrExpr>,
        /// Fallback right operand.
        rhs: Box<IrExpr>,
    },
    /// Conditional expression (`if cond then a else b`).
    If {
        /// Boolean condition.
        cond: Box<IrExpr>,
        /// Then-branch expression.
        then_expr: Box<IrExpr>,
        /// Else-branch expression.
        else_expr: Box<IrExpr>,
    },
    /// Exhaustive expression-level `match`.
    Match {
        /// Scrutinee expression.
        scrutinee: Box<IrExpr>,
        /// Ordered arms.
        arms: Vec<IrMatchExprArm>,
    },
    /// String interpolation (`"Submitting {code}…"`).
    Interp {
        /// Ordered literal and expression parts.
        parts: Vec<IrInterpPart>,
        /// Finds the translations of the text (A-68). Only given when it has one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key: Option<String>,
    },
    /// Await an HTTP endpoint call (`await Mes.scan(...)`).
    AwaitEndpoint {
        /// API ID.
        api: u32,
        /// Endpoint ID within `api`.
        endpoint: u32,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
    },
    /// Await a singleton action (`await alert.ask(...)`, A-54).
    AwaitSingleton {
        /// Singleton name (`alert`).
        singleton: String,
        /// Action name.
        action: String,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
    },
    /// Await an async behavior action (`await picker.open()`, `await picker.save_as(...)`).
    AwaitBehavior {
        /// Behavior owning scope.
        scope: IrBehaviorScope,
        /// Behavior ID within `scope`.
        behavior: u32,
        /// Action name.
        action: String,
        /// Positional argument expressions.
        args: Vec<IrExpr>,
    },
}

/// Match / `is` pattern node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "pat", rename_all = "snake_case")]
pub enum IrPattern {
    /// Wildcard `_`.
    Wildcard,
    /// Irrefutable binding `x`.
    Bind {
        /// Bound variable name.
        name: String,
    },
    /// `none` / `null` literal pattern.
    Null,
    /// Boolean literal pattern.
    Bool {
        /// Expected boolean.
        value: bool,
    },
    /// Integer literal pattern.
    Int {
        /// Expected integer.
        value: i64,
    },
    /// Float literal pattern.
    Float {
        /// Expected float.
        value: f64,
    },
    /// String literal pattern.
    String {
        /// Expected string.
        value: String,
    },
    /// Integer range pattern (`start..end` or `start..=end`).
    Range {
        /// Inclusive lower bound.
        start: i64,
        /// Upper bound.
        end: i64,
        /// `true` for `..=`, `false` for `..`.
        inclusive: bool,
    },
    /// Disjunctive pattern (`p1 | p2`).
    Or {
        /// Alternative patterns.
        patterns: Vec<IrPattern>,
    },
    /// User enum variant pattern (`Phase.Pass`).
    Variant {
        /// Enum ID in `enums`.
        enum_id: u32,
        /// Variant index in `enums[enum_id].variants`.
        variant: u32,
    },
    /// Built-in enum variant pattern (`Key.F5`).
    BuiltinVariant {
        /// Built-in enum name.
        enum_name: String,
        /// Variant name.
        variant: String,
    },
    /// Built-in tagged constructor pattern (`Ok(x)`, `Err(Status(401, _))`, `Some(v)`, `None`, `Saved(n)`).
    Construct {
        /// Constructor name.
        ctor: String,
        /// Sub-patterns for payload fields.
        args: Vec<IrPattern>,
    },
}
