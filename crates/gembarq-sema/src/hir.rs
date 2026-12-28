//! High-Level Intermediate Representation (HIR): arena-allocated, index-addressed, name-resolved
//! model retaining source ranges for diagnostics, type checking (PR-05), and Studio navigation.

use std::collections::BTreeMap;

use gembarq_syntax::TextRange;

use crate::arena::{Arena, Idx};

/// Typed HIR handle for a `config` field.
pub type ConfigSlot = Idx<ConfigDef>;
/// Typed HIR handle for an `enum` declaration.
pub type EnumId = Idx<EnumDef>;
/// Typed HIR handle for a `type` alias declaration.
pub type TypeId = Idx<TypeDef>;
/// Typed HIR handle for a `global` state field.
pub type GlobalSlot = Idx<GlobalDef>;
/// Typed HIR handle for an `api` declaration.
pub type ApiId = Idx<ApiDef>;
/// Typed HIR handle for an endpoint inside an `api`.
pub type EndpointId = Idx<EndpointDef>;
/// Typed HIR handle for a `station` declaration.
pub type StationId = Idx<StationDef>;
/// Typed HIR handle for a station-`local` state field.
pub type LocalSlot = Idx<LocalDef>;
/// Typed HIR handle for a `behaviors` instance (app- or station-scoped).
pub type BehaviorId = Idx<BehaviorDef>;
/// Typed HIR handle for a widget in a station's layout.
pub type WidgetId = Idx<WidgetDef>;
/// Typed HIR handle for an event handler (`on ...`).
pub type HandlerId = Idx<HandlerDef>;
/// Typed HIR handle for a lowered expression.
pub type ExprId = Idx<ExprHir>;
/// Typed HIR handle for a lowered statement.
pub type StmtId = Idx<StmtHir>;
/// Typed HIR handle for a lowered pattern.
pub type PatId = Idx<PatHir>;

/// Scope owner used for `writable_by` checks and behavior scoping.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WriterScope {
    /// Application-level scope (`@app`).
    App,
    /// A specific station (`StationId`).
    Station(StationId),
}

/// Complete name-resolved HIR for a `.gembarq` application.
#[derive(Debug, Clone)]
pub struct HirApp {
    /// Application display name (raw text from header string).
    pub name: String,
    /// Application version string.
    pub version: String,
    /// Language version declared in `app ... { lang = ... }` (defaults to 1).
    pub lang: u32,
    /// Optional theme declared in `app ... { theme = "..." }`.
    pub theme: Option<String>,
    /// Main colour of the app, `#rrggbb`, in place of the theme's (A-70).
    pub color: Option<String>,
    /// How round corners are, in place of the theme's (A-70).
    pub corners: Option<String>,
    /// How the app's window opens: `window`, `maximized` or `fullscreen` (A-80).
    pub window: Option<String>,
    /// Language the texts of the app are written in (`language = "th"`, A-68).
    pub language: Option<String>,
    /// Translations (`language th { … }`, A-68).
    pub languages: Vec<LanguageDef>,
    /// Resolved `start` station ID (if found).
    pub start_station: Option<StationId>,
    /// Declared `config` fields.
    pub configs: Arena<ConfigDef>,
    /// Declared user `enum`s.
    pub enums: Arena<EnumDef>,
    /// Declared user `type` aliases.
    pub types: Arena<TypeDef>,
    /// Declared `global` state fields.
    pub globals: Arena<GlobalDef>,
    /// Declared `api` blocks.
    pub apis: Arena<ApiDef>,
    /// Declared endpoints across all APIs.
    pub endpoints: Arena<EndpointDef>,
    /// App-scoped behavior instances.
    pub app_behaviors: Arena<BehaviorDef>,
    /// App-scoped event handlers.
    pub app_handlers: Arena<HandlerDef>,
    /// Declared stations.
    pub stations: Arena<StationDef>,
    /// All station-local state fields (owned by their enclosing [`StationDef`]).
    pub locals: Arena<LocalDef>,
    /// All station-scoped behavior instances.
    pub station_behaviors: Arena<BehaviorDef>,
    /// All widgets across all stations.
    pub widgets: Arena<WidgetDef>,
    /// All station-scoped event handlers.
    pub station_handlers: Arena<HandlerDef>,
    /// All lowered expressions.
    pub exprs: Arena<ExprHir>,
    /// All lowered statements.
    pub stmts: Arena<StmtHir>,
    /// All lowered patterns.
    pub pats: Arena<PatHir>,
}

impl Default for HirApp {
    fn default() -> Self {
        Self::new()
    }
}

impl HirApp {
    /// The language the app is written in; English when it does not say (A-68).
    #[must_use]
    pub fn main_language(&self) -> &str {
        self.language.as_deref().unwrap_or("en")
    }

    /// Creates an empty HIR container.
    #[must_use]
    pub fn new() -> Self {
        Self {
            name: String::new(),
            version: String::new(),
            lang: 1,
            theme: None,
            color: None,
            corners: None,
            window: None,
            language: None,
            languages: Vec::new(),
            start_station: None,
            configs: Arena::new(),
            enums: Arena::new(),
            types: Arena::new(),
            globals: Arena::new(),
            apis: Arena::new(),
            endpoints: Arena::new(),
            app_behaviors: Arena::new(),
            app_handlers: Arena::new(),
            stations: Arena::new(),
            locals: Arena::new(),
            station_behaviors: Arena::new(),
            widgets: Arena::new(),
            station_handlers: Arena::new(),
            exprs: Arena::new(),
            stmts: Arena::new(),
            pats: Arena::new(),
        }
    }

    /// Formats a [`WriterScope`] as `"@app"` or the station's name.
    #[must_use]
    pub fn scope_display(&self, scope: WriterScope) -> String {
        match scope {
            WriterScope::App => "@app".to_string(),
            WriterScope::Station(id) => self.stations[id].name.clone(),
        }
    }
}

/// `config` field definition.
#[derive(Debug, Clone)]
pub struct ConfigDef {
    /// Field name.
    pub name: String,
    /// Declared type syntax.
    pub ty: TypeRefHir,
    /// Optional default literal expression.
    pub default_expr: Option<ExprId>,
    /// Source span.
    pub range: TextRange,
}

/// User `enum` definition.
#[derive(Debug, Clone)]
pub struct EnumDef {
    /// Enum name.
    pub name: String,
    /// Variants `(name, optional wire string, range)`.
    pub variants: Vec<(String, Option<String>, TextRange)>,
    /// Source span.
    pub range: TextRange,
}

/// Translations into one language (A-68).
#[derive(Debug, Clone)]
pub struct LanguageDef {
    /// Language code as in BCP 47 (`th`, `pt-BR`).
    pub code: String,
    /// Where the code is written.
    pub code_range: TextRange,
    /// Translated texts in file order.
    pub texts: Vec<TextDef>,
}

/// One `"text" = "translation"`.
#[derive(Debug, Clone)]
pub struct TextDef {
    /// The source of the text, with `{1}`, `{2}` for its values.
    pub key: String,
    /// The text as it is shown (without escapes); only used when it has no values.
    pub text: String,
    /// How many values the text has.
    pub values: usize,
    /// The translation in parts.
    pub parts: Vec<TextPart>,
    /// First `{ … }` that names no value of the text.
    pub wrong_value: Option<TextRange>,
    /// Source span.
    pub range: TextRange,
}

/// A piece of a translation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextPart {
    /// Text without escapes.
    Lit(String),
    /// The value with this number, from 1.
    Value(usize),
}

impl TextDef {
    /// Nothing is written yet, so the text of the app is shown.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.parts.is_empty()
    }

    /// Whether the translation shows value `n`.
    #[must_use]
    pub fn uses(&self, n: usize) -> bool {
        self.parts.contains(&TextPart::Value(n))
    }
}

/// User `type` alias definition.
#[derive(Debug, Clone)]
pub struct TypeDef {
    /// Type alias name.
    pub name: String,
    /// Target type expression.
    pub ty: TypeRefHir,
    /// Source span.
    pub range: TextRange,
}

/// `global` state field definition.
#[derive(Debug, Clone)]
pub struct GlobalDef {
    /// Field name.
    pub name: String,
    /// Declared type.
    pub ty: TypeRefHir,
    /// Initializer expression.
    pub init: Option<ExprId>,
    /// Optional compile-time write restriction (`None` = writable anywhere).
    pub writable_by: Option<Vec<WriterScope>>,
    /// Source span.
    pub range: TextRange,
}

/// `api` block definition.
#[derive(Debug, Clone)]
pub struct ApiDef {
    /// API name.
    pub name: String,
    /// API-level settings (`base_url`, `auth`, `timeout`, …).
    pub settings: Vec<(String, ExprId, TextRange)>,
    /// Endpoints belonging to this API.
    pub endpoints: Vec<EndpointId>,
    /// Source span.
    pub range: TextRange,
}

/// Endpoint declaration inside an [`ApiDef`].
#[derive(Debug, Clone)]
pub struct EndpointDef {
    /// Owning API.
    pub api: ApiId,
    /// HTTP method (`GET`, `POST`, `SSE`, …).
    pub method: String,
    /// Endpoint name.
    pub name: String,
    /// Parameters `(optional kind, name, type, range)`.
    pub params: Vec<(Option<String>, String, TypeRefHir, TextRange)>,
    /// The server's own name of each parameter (`as "If-Match"`), in the order of `params`.
    pub param_wires: Vec<Option<String>>,
    /// Path template string.
    pub path: String,
    /// Optional body mode (`json`, `multipart`, `form`).
    pub body_mode: Option<String>,
    /// Response type.
    pub response_ty: TypeRefHir,
    /// Per-endpoint setting overrides.
    pub settings: Vec<(String, ExprId, TextRange)>,
    /// Source span.
    pub range: TextRange,
}

/// Behavior instance (`Timer refresh { ... }`).
#[derive(Debug, Clone)]
pub struct BehaviorDef {
    /// Behavior kind name (`Timer`, `KeyInput`, …).
    pub kind: String,
    /// Instance name.
    pub name: String,
    /// Scope owner (`App` or `Station`).
    pub owner: WriterScope,
    /// Property expressions.
    pub props: Vec<(String, ExprId, TextRange)>,
    /// Source span.
    pub range: TextRange,
}

/// Station definition (`station ShopFloor { ... }`).
#[derive(Debug, Clone)]
pub struct StationDef {
    /// Station name.
    pub name: String,
    /// Optional `title = Expr`.
    pub title: Option<ExprId>,
    /// Station-local state slots in declaration order.
    pub locals: Vec<LocalSlot>,
    /// Station-scoped behavior instances.
    pub behaviors: Vec<BehaviorId>,
    /// Root widgets in `layout {}`.
    pub root_widgets: Vec<WidgetId>,
    /// Named widget `#id` map (station-private).
    pub widget_by_id: BTreeMap<String, WidgetId>,
    /// Station-scoped event handlers.
    pub handlers: Vec<HandlerId>,
    /// Event labels (`as label`) in this station.
    pub label_by_name: BTreeMap<String, HandlerId>,
    /// Source span.
    pub range: TextRange,
}

/// Station-`local` state field definition.
#[derive(Debug, Clone)]
pub struct LocalDef {
    /// Owning station.
    pub station: StationId,
    /// Local ordinal within the owning station (`0, 1, …`) for R5 declaration-order checks.
    pub ordinal: usize,
    /// Field name.
    pub name: String,
    /// Declared type.
    pub ty: TypeRefHir,
    /// Initializer expression.
    pub init: Option<ExprId>,
    /// Source span.
    pub range: TextRange,
}

/// Widget node inside a station's `layout {}`.
#[derive(Debug, Clone)]
pub struct WidgetDef {
    /// Owning station.
    pub station: StationId,
    /// Widget kind (`Grid`, `Button`, `DataTable`, …).
    pub kind: String,
    /// Optional `#id` name.
    pub id: Option<String>,
    /// Named props `(name, expr, range)`.
    pub args: Vec<(String, ExprId, TextRange)>,
    /// Child widgets.
    pub children: Vec<WidgetId>,
    /// Source span.
    pub range: TextRange,
}

/// Resolved trigger target of an event handler.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TriggerTarget {
    /// `app.start` or `app.error`.
    AppLifecycle(String),
    /// `station.enter` or `station.exit`.
    StationLifecycle(String),
    /// `change global.x` or `change local.x`.
    Change(PlaceTarget),
    /// App-scoped behavior event (`app_keys.hotkey`).
    AppBehavior {
        /// Behavior handle in `HirApp::app_behaviors`.
        behavior: BehaviorId,
        /// Trigger event name.
        event: String,
    },
    /// Station-scoped behavior event (`scanner.scan`).
    StationBehavior {
        /// Behavior handle in `HirApp::station_behaviors`.
        behavior: BehaviorId,
        /// Trigger event name.
        event: String,
    },
    /// Station-scoped widget event (`sign_in.click`).
    Widget {
        /// Widget handle in `HirApp::widgets`.
        widget: WidgetId,
        /// Trigger event name.
        event: String,
    },
    /// Unresolved or invalid trigger (diagnostic already emitted).
    Error,
}

/// Condition inside an event guard or `when` sub-event (`expr` or `expr is pattern`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConditionHir {
    /// Condition expression.
    pub expr: ExprId,
    /// Optional narrowing pattern (`is Pattern`).
    pub pattern: Option<PatId>,
}

/// Branch inside a `when ... else when ... else ...` sub-event.
#[derive(Debug, Clone)]
pub struct SubEventBranch {
    /// `Some(conds)` for `when`/`else when`, `None` for `else`.
    pub conditions: Option<Vec<ConditionHir>>,
    /// Branch body statements.
    pub body: Vec<StmtId>,
}

/// Event handler (`on <trigger> [as label] [policy] [when conds] { ... }`).
#[derive(Debug, Clone)]
pub struct HandlerDef {
    /// Owning scope (`App` or `Station`).
    pub owner: WriterScope,
    /// Optional `as label` name.
    pub label: Option<String>,
    /// Resolved trigger target.
    pub trigger: TriggerTarget,
    /// Source span of the trigger clause.
    pub trigger_range: TextRange,
    /// Trigger binder names.
    pub binders: Vec<(String, TextRange)>,
    /// Policy name (`drop_if_busy`, `cancel_previous`, `queue`).
    pub policy_kind: String,
    /// Source span of the policy clause (if explicitly written).
    pub policy_range: Option<TextRange>,
    /// Policy named/positional argument expressions `(optional name, expr, range)`.
    pub policy_args: Vec<(Option<String>, ExprId, TextRange)>,
    /// Guard conditions (`when conds`).
    pub guards: Vec<ConditionHir>,
    /// Body statements.
    pub body: Vec<StmtId>,
    /// Source span.
    pub range: TextRange,
}

/// Resolved type syntax in HIR (fully resolved to built-in or user type IDs).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TypeRefHir {
    /// Built-in type name (`String`, `Int`, `List`, …) with optional type args.
    Builtin {
        /// Built-in name.
        name: String,
        /// Generic arguments.
        args: Vec<TypeRefHir>,
        /// Source span.
        range: TextRange,
    },
    /// User-declared enum.
    Enum(EnumId, TextRange),
    /// User-declared type alias.
    Alias(TypeId, TextRange),
    /// Structural record type `{ field: ty }`.
    Record(
        Vec<(String, Option<String>, TypeRefHir, TextRange)>,
        TextRange,
    ),
    /// Optional type `T?`.
    Optional(Box<TypeRefHir>, TextRange),
    /// Unresolved/missing type (diagnostic already emitted).
    Error(TextRange),
}

/// Resolved assignable place (`global.x.y` or `local.z`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlaceTarget {
    /// Global state slot + optional nested record fields.
    Global {
        /// Resolved global slot.
        slot: GlobalSlot,
        /// Optional nested field path after the global field name.
        fields: Vec<String>,
    },
    /// Station-local state slot + optional nested record fields.
    Local {
        /// Resolved local slot.
        slot: LocalSlot,
        /// Optional nested field path after the local field name.
        fields: Vec<String>,
    },
    /// Unresolved or invalid place.
    Error,
}

/// Resolved symbol for an identifier expression.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolvedSymbol {
    /// User enum (`Phase`, `ItemStatus`).
    Enum(EnumId),
    /// Built-in enum (`Tone`, `Key`, `Cue`, `Variant`, `Size`, `HttpError`, …).
    BuiltinEnum(String),
    /// Built-in constructor (`Ok`, `Err`, `Some`, `None`, …).
    BuiltinConstructor(String),
    /// Built-in function (`len`, `trim`, `format_time`, `profile`, …).
    BuiltinFunction(String),
    /// Declared API (`Mes`, `Tools`).
    Api(ApiId),
    /// App-scoped behavior (`app_keys`).
    AppBehavior(BehaviorId),
    /// Station-scoped behavior (`scanner`, `refresh`).
    StationBehavior(BehaviorId),
    /// Built-in singleton behavior (`audio`, `toast`).
    Singleton(String),
    /// Named widget (`#sign_in`, `#queue`).
    Widget(WidgetId),
    /// Event label (`login`, `process`, for `label.busy`).
    EventLabel(WriterScope, HandlerId),
    /// Local lexical binding (trigger binder, `let`, `for`, `is`/match pattern binding).
    LocalBinding(String),
    /// Implicit `row` binding inside `DataTable`/`LogView`.
    Row,
    /// Unresolved or forbidden reference (diagnostic already emitted).
    Error,
}

/// Lowered expression node.
#[derive(Debug, Clone)]
pub struct ExprHir {
    /// Expression kind.
    pub kind: ExprKind,
    /// Source span.
    pub range: TextRange,
}

/// Single segment inside a lowered [`ExprKind::StringLit`].
#[derive(Debug, Clone)]
pub enum StringPartHir {
    /// Unescaped literal text chunk.
    Lit(String),
    /// Interpolated expression `{ expr }`.
    Expr(ExprId),
}

/// Expression variants in HIR.
#[derive(Debug, Clone)]
pub enum ExprKind {
    /// Scalar literal (`INT`, `FLOAT`, `DURATION`, `true`, `false`, `none`).
    Literal(String),
    /// String literal with optional interpolated expressions.
    StringLit {
        /// Unescaped plain string text (for plain literals without interpolation).
        raw: String,
        /// What its translations are found by (A-68).
        key: String,
        /// Ordered literal chunks and interpolated expressions.
        parts: Vec<StringPartHir>,
        /// Interpolated expression IDs (convenience projection of `parts`).
        interps: Vec<ExprId>,
    },
    /// Resolved `config.<field>`.
    ConfigField(ConfigSlot),
    /// Resolved `global.<field>`.
    GlobalField(GlobalSlot),
    /// Resolved `local.<field>`.
    LocalField(LocalSlot),
    /// Bare scope root (only valid before `.field`; kept for error recovery).
    ScopeRoot(String),
    /// Resolved bare identifier.
    Symbol(ResolvedSymbol),
    /// Field/member access (`base.field`).
    Field {
        /// Receiver expression.
        base: ExprId,
        /// Member name.
        field: String,
    },
    /// Call expression (`callee(args)`).
    Call {
        /// Callee expression.
        callee: ExprId,
        /// Positional argument expressions.
        args: Vec<ExprId>,
    },
    /// Indexing expression (`base[index]`).
    Index {
        /// Indexed collection.
        base: ExprId,
        /// Index expression.
        index: ExprId,
    },
    /// Binary operator expression.
    Binary {
        /// Left operand.
        lhs: ExprId,
        /// Operator text.
        op: String,
        /// Right operand.
        rhs: ExprId,
    },
    /// Unary operator expression (`-`, `not`).
    Unary {
        /// Operator text.
        op: String,
        /// Operand.
        expr: ExprId,
    },
    /// `await expr`.
    Await(ExprId),
    /// `if cond then a else b`.
    If {
        /// Condition.
        cond: ExprId,
        /// Then branch.
        then_branch: ExprId,
        /// Else branch.
        else_branch: ExprId,
    },
    /// `match scrutinee { pat => expr, ... }`.
    Match {
        /// Scrutinee expression.
        scrutinee: ExprId,
        /// Arms `(pattern, value)`.
        arms: Vec<(PatId, ExprId)>,
    },
    /// List literal `[a, b]`.
    List(Vec<ExprId>),
    /// Record or map literal.
    Record(Vec<(String, ExprId)>),
    /// Error placeholder.
    Error,
}

/// Lowered statement node.
#[derive(Debug, Clone)]
pub struct StmtHir {
    /// Statement kind.
    pub kind: StmtKind,
    /// Source span.
    pub range: TextRange,
}

/// Statement variants in HIR.
#[derive(Debug, Clone)]
pub enum StmtKind {
    /// `when conds { ... } else when ... else { ... }`
    SubEvent {
        /// Ordered branches (`when`, `else when`, `else`).
        branches: Vec<SubEventBranch>,
    },
    /// `set place (=|+=|-=) value`
    Set {
        /// Target place.
        place: PlaceTarget,
        /// Operator (`=`, `+=`, `-=`).
        op: String,
        /// Right-hand value.
        value: ExprId,
    },
    /// `reset place`
    Reset {
        /// Target place.
        place: PlaceTarget,
    },
    /// `let name [: ty] = value`
    Let {
        /// Binding name.
        name: String,
        /// Optional type annotation.
        ty: Option<TypeRefHir>,
        /// Initializer value.
        value: ExprId,
    },
    /// `goto Station`
    Goto {
        /// Resolved target station (if valid).
        target: Option<StationId>,
    },
    /// `wait duration`
    Wait(ExprId),
    /// `stop`
    Stop,
    /// `for binder in iterable { body }`
    For {
        /// Loop variable name.
        binder: String,
        /// Iterable expression.
        iterable: ExprId,
        /// Loop body statements.
        body: Vec<StmtId>,
    },
    /// `match scrutinee { pat => stmts, ... }`
    Match {
        /// Scrutinee expression.
        scrutinee: ExprId,
        /// Arms `(pattern, body statements)`.
        arms: Vec<(PatId, Vec<StmtId>)>,
    },
    /// Bare expression action (`audio.play(Cue.Pass)`).
    Expr(ExprId),
}

/// Lowered pattern node.
#[derive(Debug, Clone)]
pub struct PatHir {
    /// Pattern kind.
    pub kind: PatKind,
    /// Source span.
    pub range: TextRange,
}

/// Pattern variants in HIR.
#[derive(Debug, Clone)]
pub enum PatKind {
    /// `_`
    Wildcard,
    /// Literal pattern (`401`, `"ok"`, `true`, `none`, `-1`).
    Literal(String),
    /// Range pattern (`1..10`, `10..=20`).
    Range {
        /// Start token text.
        start: String,
        /// End token text.
        end: String,
        /// Inclusive (`..=`) vs half-open (`..`).
        inclusive: bool,
    },
    /// Or-pattern (`p1 | p2`).
    Or(Vec<PatId>),
    /// Variant or constructor pattern (`Phase.Idle`, `Ok(x)`, `Err(Status(409, _))`).
    Variant {
        /// Path segments (`["Phase", "Idle"]` or `["Ok"]`).
        path: Vec<String>,
        /// Sub-patterns.
        args: Vec<PatId>,
    },
    /// Built-in unit variant (`None`, `Timeout`, `Cancelled`).
    BuiltinUnitVariant(String),
    /// Variable binding (`s`, `e`, `op`).
    Bind(String),
    /// Error placeholder.
    Error,
}
