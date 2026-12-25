//! Typed AST wrapper structs and sum-type enums aligned with `gembarq.ungram`.

use rowan::NodeOrToken;

use crate::ast::{AstChildren, AstNode, support};
use crate::{SyntaxKind, SyntaxNode, SyntaxToken};

macro_rules! ast_node {
    (
        $(#[$meta:meta])*
        $name:ident => $kind:ident
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, Hash)]
        pub struct $name {
            syntax: SyntaxNode,
        }

        impl AstNode for $name {
            fn can_cast(kind: SyntaxKind) -> bool {
                kind == SyntaxKind::$kind
            }

            fn cast(syntax: SyntaxNode) -> Option<Self> {
                Self::can_cast(syntax.kind()).then_some(Self { syntax })
            }

            fn syntax(&self) -> &SyntaxNode {
                &self.syntax
            }
        }
    };
}

macro_rules! ast_enum {
    (
        $(#[$meta:meta])*
        pub enum $name:ident {
            $(
                $(#[$vmeta:meta])*
                $variant:ident($ty:ident)
            ),* $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, Hash)]
        pub enum $name {
            $(
                $(#[$vmeta])*
                $variant($ty),
            )*
        }

        impl AstNode for $name {
            fn can_cast(kind: SyntaxKind) -> bool {
                $($ty::can_cast(kind))||*
            }

            fn cast(syntax: SyntaxNode) -> Option<Self> {
                $(
                    if let Some(node) = $ty::cast(syntax.clone()) {
                        return Some(Self::$variant(node));
                    }
                )*
                None
            }

            fn syntax(&self) -> &SyntaxNode {
                match self {
                    $(Self::$variant(inner) => inner.syntax(),)*
                }
            }
        }
    };
}

// ---- Top-level ----

ast_node!(
    /// Root `.gembarq` source file node.
    SourceFile => SOURCE_FILE
);
ast_node!(
    /// `app "Name" version "0.1.0" start Station { ... }`
    AppHeader => APP_HEADER
);
ast_node!(
    /// Optional metadata block in [`AppHeader`].
    MetaBlock => META_BLOCK
);
ast_node!(
    /// Single `key = literal` entry in [`MetaBlock`].
    MetaEntry => META_ENTRY
);

impl SourceFile {
    /// Returns the `app ...` header if present.
    #[must_use]
    pub fn app_header(&self) -> Option<AppHeader> {
        support::child(&self.syntax)
    }

    /// Iterates over all top-level items in source order.
    #[must_use]
    pub fn items(&self) -> AstChildren<Item> {
        support::children(&self.syntax)
    }
}

impl AppHeader {
    /// Application display name string literal.
    #[must_use]
    pub fn name(&self) -> Option<StringLit> {
        support::children(&self.syntax).next()
    }

    /// Application version string literal.
    #[must_use]
    pub fn version(&self) -> Option<StringLit> {
        support::children(&self.syntax).nth(1)
    }

    /// Start station identifier token.
    #[must_use]
    pub fn start_station(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Optional `{ lang = 1, theme = "..." }` metadata block.
    #[must_use]
    pub fn meta_block(&self) -> Option<MetaBlock> {
        support::child(&self.syntax)
    }
}

impl MetaBlock {
    /// Iterates over all `key = literal` entries.
    #[must_use]
    pub fn entries(&self) -> AstChildren<MetaEntry> {
        support::children(&self.syntax)
    }
}

impl MetaEntry {
    /// Metadata key token.
    #[must_use]
    pub fn key(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Metadata value expression (literal).
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

ast_enum! {
    /// Top-level declaration inside a [`SourceFile`].
    pub enum Item {
        /// `enum Name { ... }`
        EnumDecl(EnumDecl),
        /// `language th { "text" = "translation" }`
        LanguageDecl(LanguageDecl),
        /// `type Name = TypeExpr`
        TypeDecl(TypeDecl),
        /// `config { ... }`
        ConfigBlock(ConfigBlock),
        /// `global { ... }`
        GlobalBlock(GlobalBlock),
        /// `api Name { ... }`
        ApiDecl(ApiDecl),
        /// Top-level (app-scope) `behaviors { ... }`
        BehaviorsBlock(BehaviorsBlock),
        /// Top-level (app-scope) `events { ... }`
        EventsBlock(EventsBlock),
        /// `station Name { ... }`
        StationDecl(StationDecl),
    }
}

// ---- Types ----

ast_node!(
    /// `enum Name { Variant, ... }`
    EnumDecl => ENUM_DECL
);
ast_node!(
    /// Single variant inside [`EnumDecl`].
    EnumVariant => ENUM_VARIANT
);
ast_node!(
    /// `language th { "text" = "translation" }` (A-68)
    LanguageDecl => LANGUAGE_DECL
);
ast_node!(
    /// `"text" = "translation"` inside [`LanguageDecl`].
    TextEntry => TEXT_ENTRY
);
ast_node!(
    /// `type Name = TypeExpr`
    TypeDecl => TYPE_DECL
);
ast_node!(
    /// Named type reference (`List<WorkItem>`).
    TypeRef => TYPE_REF
);
ast_node!(
    /// Generic type arguments (`<T, U>`).
    TypeArgList => TYPE_ARG_LIST
);
ast_node!(
    /// Structural record type (`{ a: Int, b: String }`).
    RecordType => RECORD_TYPE
);
ast_node!(
    /// Field inside [`RecordType`].
    FieldType => FIELD_TYPE
);
ast_node!(
    /// Optional type suffix (`T?`).
    OptType => OPT_TYPE
);

ast_enum! {
    /// Any type expression (`TypeRef`, `RecordType`, or `OptType`).
    pub enum TypeExpr {
        /// Named type reference (`String`, `List<T>`).
        TypeRef(TypeRef),
        /// Structural record type (`{ a: Int }`).
        RecordType(RecordType),
        /// Optional type (`T?`).
        OptType(OptType),
    }
}

impl EnumDecl {
    /// Enum name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Iterates over all declared enum variants.
    #[must_use]
    pub fn variants(&self) -> AstChildren<EnumVariant> {
        support::children(&self.syntax)
    }
}

impl EnumVariant {
    /// Variant name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Optional explicit JSON wire string (`Passed = "PASSED"`).
    #[must_use]
    pub fn wire_value(&self) -> Option<StringLit> {
        support::child(&self.syntax)
    }
}

impl LanguageDecl {
    /// Language code token (`th`, `pt_BR`).
    #[must_use]
    pub fn code(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(NodeOrToken::into_token)
            .filter(|t| t.kind().is_ident_like())
            .nth(1)
    }

    /// Iterates over the translations.
    #[must_use]
    pub fn entries(&self) -> AstChildren<TextEntry> {
        support::children(&self.syntax)
    }
}

impl TextEntry {
    /// The text as the app writes it.
    #[must_use]
    pub fn text(&self) -> Option<StringLit> {
        support::children(&self.syntax).next()
    }

    /// Its translation.
    #[must_use]
    pub fn translation(&self) -> Option<StringLit> {
        support::children(&self.syntax).nth(1)
    }
}

impl TypeDecl {
    /// Alias name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Target type expression.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }
}

impl TypeRef {
    /// Type path (`String`, `List`, etc.).
    #[must_use]
    pub fn path(&self) -> Option<Path> {
        support::child(&self.syntax)
    }

    /// Optional generic type arguments (`<T>`).
    #[must_use]
    pub fn type_arg_list(&self) -> Option<TypeArgList> {
        support::child(&self.syntax)
    }
}

impl TypeArgList {
    /// Iterates over type arguments.
    #[must_use]
    pub fn args(&self) -> AstChildren<TypeExpr> {
        support::children(&self.syntax)
    }
}

impl RecordType {
    /// Iterates over record fields.
    #[must_use]
    pub fn fields(&self) -> AstChildren<FieldType> {
        support::children(&self.syntax)
    }
}

impl FieldType {
    /// Field name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Optional JSON wire rename (`as "wireName"`).
    #[must_use]
    pub fn wire_name(&self) -> Option<StringLit> {
        support::child(&self.syntax)
    }

    /// Field type expression.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }
}

impl OptType {
    /// Inner non-optional type expression.
    #[must_use]
    pub fn inner(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }
}

// ---- Config & state ----

ast_node!(
    /// `config { ... }`
    ConfigBlock => CONFIG_BLOCK
);
ast_node!(
    /// Single entry inside [`ConfigBlock`].
    ConfigField => CONFIG_FIELD
);
ast_node!(
    /// `global { ... }`
    GlobalBlock => GLOBAL_BLOCK
);
ast_node!(
    /// `local { ... }`
    LocalBlock => LOCAL_BLOCK
);
ast_node!(
    /// State field inside [`GlobalBlock`] or [`LocalBlock`].
    StateField => STATE_FIELD
);
ast_node!(
    /// `writable_by [Login, @app]`
    WritableBy => WRITABLE_BY
);
ast_node!(
    /// Single scope reference inside [`WritableBy`].
    ScopeRef => SCOPE_REF
);

impl ConfigBlock {
    /// Iterates over all config fields.
    #[must_use]
    pub fn fields(&self) -> AstChildren<ConfigField> {
        support::children(&self.syntax)
    }
}

impl ConfigField {
    /// Config field name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Config field type expression.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }

    /// Optional default literal expression.
    #[must_use]
    pub fn default_value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl GlobalBlock {
    /// Iterates over all global state fields.
    #[must_use]
    pub fn fields(&self) -> AstChildren<StateField> {
        support::children(&self.syntax)
    }
}

impl LocalBlock {
    /// Iterates over all station-local state fields.
    #[must_use]
    pub fn fields(&self) -> AstChildren<StateField> {
        support::children(&self.syntax)
    }
}

impl StateField {
    /// Field name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Field type expression.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }

    /// Initializer expression.
    #[must_use]
    pub fn init(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Optional `writable_by [...]` guard (valid on `global` fields).
    #[must_use]
    pub fn writable_by(&self) -> Option<WritableBy> {
        support::child(&self.syntax)
    }
}

impl WritableBy {
    /// Iterates over allowed writer scope references.
    #[must_use]
    pub fn scopes(&self) -> AstChildren<ScopeRef> {
        support::children(&self.syntax)
    }
}

impl ScopeRef {
    /// Returns `true` if this scope reference is `@app`.
    #[must_use]
    pub fn is_app(&self) -> bool {
        support::token(&self.syntax, SyntaxKind::AT).is_some()
            && support::token(&self.syntax, SyntaxKind::APP_KW).is_some()
    }

    /// Station name token if this scope reference names a station.
    #[must_use]
    pub fn station_name(&self) -> Option<SyntaxToken> {
        if self.is_app() {
            None
        } else {
            support::token(&self.syntax, SyntaxKind::IDENT)
        }
    }
}

// ---- APIs ----

ast_node!(
    /// `api Name { ... }`
    ApiDecl => API_DECL
);
ast_node!(
    /// `key = expr` setting inside [`ApiDecl`] or [`EndpointSettings`].
    ApiSetting => API_SETTING
);
ast_node!(
    /// Endpoint declaration (`POST scan(...) "/scans" -> ScanResult`).
    EndpointDecl => ENDPOINT_DECL
);
ast_node!(
    /// Endpoint parameter list `(...)`.
    ParamList => PARAM_LIST
);
ast_node!(
    /// Single endpoint parameter (`[kind] name [as "wire-name"]: Type`).
    Param => PARAM
);
ast_node!(
    /// Per-endpoint `{ setting... }` override block.
    EndpointSettings => ENDPOINT_SETTINGS
);

ast_enum! {
    /// Item inside an [`ApiDecl`].
    pub enum ApiItem {
        /// API-level setting (`base_url = ...`).
        Setting(ApiSetting),
        /// Endpoint declaration (`GET items(...) "..." -> ...`).
        Endpoint(EndpointDecl),
    }
}

impl ApiDecl {
    /// API name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Iterates over settings and endpoints in source order.
    #[must_use]
    pub fn items(&self) -> AstChildren<ApiItem> {
        support::children(&self.syntax)
    }

    /// Iterates over API-level settings.
    #[must_use]
    pub fn settings(&self) -> AstChildren<ApiSetting> {
        support::children(&self.syntax)
    }

    /// Iterates over declared endpoints.
    #[must_use]
    pub fn endpoints(&self) -> AstChildren<EndpointDecl> {
        support::children(&self.syntax)
    }
}

impl ApiSetting {
    /// Setting key token.
    #[must_use]
    pub fn key(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Setting value expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl EndpointDecl {
    /// HTTP method token (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `SSE`).
    #[must_use]
    pub fn method(&self) -> Option<SyntaxToken> {
        support::nth_ident_like(&self.syntax, 0)
    }

    /// Endpoint name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::nth_ident_like(&self.syntax, 1)
    }

    /// Parameter list.
    #[must_use]
    pub fn param_list(&self) -> Option<ParamList> {
        support::child(&self.syntax)
    }

    /// Path template string literal.
    #[must_use]
    pub fn path(&self) -> Option<StringLit> {
        support::child(&self.syntax)
    }

    /// Optional body mode token (`json`, `multipart`, `form`).
    #[must_use]
    pub fn body_mode(&self) -> Option<SyntaxToken> {
        support::nth_ident_like(&self.syntax, 2)
    }

    /// Response type expression.
    #[must_use]
    pub fn response_ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }

    /// Optional per-endpoint override settings block.
    #[must_use]
    pub fn settings(&self) -> Option<EndpointSettings> {
        support::child(&self.syntax)
    }
}

impl ParamList {
    /// Iterates over endpoint parameters.
    #[must_use]
    pub fn params(&self) -> AstChildren<Param> {
        support::children(&self.syntax)
    }
}

impl Param {
    /// Optional explicit parameter kind token (`path`, `query`, `header`, `body`, `part`).
    #[must_use]
    pub fn kind(&self) -> Option<SyntaxToken> {
        let mut words = self.words();
        (words.len() > 1).then(|| words.swap_remove(0))
    }

    /// The kind and the name, without the `as` in front of a server name.
    fn words(&self) -> Vec<SyntaxToken> {
        let mut words: Vec<_> = self
            .syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|t| t.kind().is_ident_like())
            .collect();
        if self.wire_name().is_some() {
            // The last word is the `as` itself.
            words.pop();
        }
        words
    }

    /// Parameter name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        self.words().pop()
    }

    /// Optional name the server uses (`as "If-Match"`).
    #[must_use]
    pub fn wire_name(&self) -> Option<StringLit> {
        support::child(&self.syntax)
    }

    /// Parameter type expression.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }
}

impl EndpointSettings {
    /// Iterates over override settings.
    #[must_use]
    pub fn settings(&self) -> AstChildren<ApiSetting> {
        support::children(&self.syntax)
    }
}

// ---- Behaviors ----

ast_node!(
    /// `behaviors { ... }`
    BehaviorsBlock => BEHAVIORS_BLOCK
);
ast_node!(
    /// Behavior instance (`Timer refresh { ... }`).
    BehaviorInst => BEHAVIOR_INST
);

impl BehaviorsBlock {
    /// Iterates over behavior instances.
    #[must_use]
    pub fn instances(&self) -> AstChildren<BehaviorInst> {
        support::children(&self.syntax)
    }
}

impl BehaviorInst {
    /// Behavior kind token (`Timer`, `KeyInput`, `FilePicker`, …).
    #[must_use]
    pub fn kind(&self) -> Option<SyntaxToken> {
        support::nth_token(&self.syntax, SyntaxKind::IDENT, 0)
    }

    /// Behavior instance name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::nth_token(&self.syntax, SyntaxKind::IDENT, 1)
    }

    /// Optional `{ prop: value }` configuration record literal.
    #[must_use]
    pub fn props(&self) -> Option<RecordLit> {
        support::child(&self.syntax)
    }
}

// ---- Stations & layout ----

ast_node!(
    /// `station Name { ... }`
    StationDecl => STATION_DECL
);
ast_node!(
    /// `title = Expr` inside [`StationDecl`].
    TitleItem => TITLE_ITEM
);
ast_node!(
    /// `layout { ... }`
    LayoutBlock => LAYOUT_BLOCK
);
ast_node!(
    /// Widget invocation inside [`LayoutBlock`] or [`WidgetChildren`].
    Widget => WIDGET
);
ast_node!(
    /// `#id` suffix on a [`Widget`].
    WidgetId => WIDGET_ID
);
ast_node!(
    /// `(...)` named argument list on a [`Widget`].
    ArgList => ARG_LIST
);
ast_node!(
    /// Single `name: expr` argument inside [`ArgList`].
    Arg => ARG
);
ast_node!(
    /// `{ Widget... }` child block of a [`Widget`].
    WidgetChildren => WIDGET_CHILDREN
);

ast_enum! {
    /// Item inside a [`StationDecl`].
    pub enum StationItem {
        /// `title = Expr`
        Title(TitleItem),
        /// `local { ... }`
        LocalBlock(LocalBlock),
        /// `layout { ... }`
        LayoutBlock(LayoutBlock),
        /// `behaviors { ... }`
        BehaviorsBlock(BehaviorsBlock),
        /// `events { ... }`
        EventsBlock(EventsBlock),
    }
}

impl StationDecl {
    /// Station name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Iterates over all items inside the station in source order.
    #[must_use]
    pub fn items(&self) -> AstChildren<StationItem> {
        support::children(&self.syntax)
    }
}

impl TitleItem {
    /// Title expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl LayoutBlock {
    /// Iterates over root widgets in the layout block.
    #[must_use]
    pub fn widgets(&self) -> AstChildren<Widget> {
        support::children(&self.syntax)
    }
}

impl Widget {
    /// Widget kind token (`Grid`, `Button`, `DataTable`, …).
    #[must_use]
    pub fn kind(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Optional `#id` node.
    #[must_use]
    pub fn id(&self) -> Option<WidgetId> {
        support::child(&self.syntax)
    }

    /// Optional named argument list.
    #[must_use]
    pub fn arg_list(&self) -> Option<ArgList> {
        support::child(&self.syntax)
    }

    /// Optional child widgets block.
    #[must_use]
    pub fn children_block(&self) -> Option<WidgetChildren> {
        support::child(&self.syntax)
    }
}

impl WidgetId {
    /// Identifier token after `#`.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }
}

impl ArgList {
    /// Iterates over widget arguments.
    #[must_use]
    pub fn args(&self) -> AstChildren<Arg> {
        support::children(&self.syntax)
    }
}

impl Arg {
    /// Argument name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// Argument value expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl WidgetChildren {
    /// Iterates over child widgets.
    #[must_use]
    pub fn widgets(&self) -> AstChildren<Widget> {
        support::children(&self.syntax)
    }
}

// ---- Event sheets ----

ast_node!(
    /// `events { ... }`
    EventsBlock => EVENTS_BLOCK
);
ast_node!(
    /// `on <trigger> [as label] [policy] [when conds] { ... }`
    Event => EVENT
);
ast_node!(
    /// `as label` event label clause.
    EventLabel => EVENT_LABEL
);
ast_node!(
    /// Path trigger (`scanner.scan(code)`, `station.exit`).
    Trigger => TRIGGER
);
ast_node!(
    /// Change trigger (`change local.phase(old, new)`).
    ChangeTrigger => CHANGE_TRIGGER
);
ast_node!(
    /// Trigger binder list `(a, b)`.
    BinderList => BINDER_LIST
);
ast_node!(
    /// Concurrency policy (`drop_if_busy`, `cancel_previous`, `queue(...)`).
    Policy => POLICY
);
ast_node!(
    /// Policy argument list `(...)`.
    PolicyArgList => POLICY_ARG_LIST
);
ast_node!(
    /// Single argument inside [`PolicyArgList`].
    PolicyArg => POLICY_ARG
);
ast_node!(
    /// Statement block `{ Stmt... }`.
    Block => BLOCK
);
ast_node!(
    /// `when conds { ... } else when ... else { ... }`
    SubEvent => SUB_EVENT
);
ast_node!(
    /// `else when ... { ... }` or `else { ... }` branch.
    ElseBranch => ELSE_BRANCH
);
ast_node!(
    /// Comma-separated condition list.
    CondList => COND_LIST
);
ast_node!(
    /// Single condition (`expr` or `expr is pattern`).
    Condition => CONDITION
);
ast_node!(
    /// `set place = expr` (or `+=` / `-=`).
    SetAction => SET_ACTION
);
ast_node!(
    /// `reset place`.
    ResetAction => RESET_ACTION
);
ast_node!(
    /// `let name [: Type] = expr`.
    LetAction => LET_ACTION
);
ast_node!(
    /// `goto Station`.
    GotoAction => GOTO_ACTION
);
ast_node!(
    /// `wait expr`.
    WaitAction => WAIT_ACTION
);
ast_node!(
    /// `stop`.
    StopAction => STOP_ACTION
);
ast_node!(
    /// `for x in list { ... }`.
    ForAction => FOR_ACTION
);
ast_node!(
    /// `match expr { pat => block|stmt, ... }`.
    MatchStmt => MATCH_STMT
);
ast_node!(
    /// Single arm in [`MatchStmt`].
    MatchStmtArm => MATCH_STMT_ARM
);
ast_node!(
    /// Expression statement (behavior/action call).
    ExprAction => EXPR_ACTION
);
ast_node!(
    /// Assignable place (`global.x.y` or `local.z`).
    Place => PLACE
);

ast_enum! {
    /// Event trigger (path trigger or `change <place>`).
    pub enum EventTrigger {
        /// Path trigger (`scanner.scan(code)`, `station.exit`).
        Trigger(Trigger),
        /// Change trigger (`change local.phase(old, new)`).
        Change(ChangeTrigger),
    }
}

ast_enum! {
    /// Any statement inside a [`Block`] or [`MatchStmtArm`].
    pub enum Stmt {
        /// `when ... else ...`
        SubEvent(SubEvent),
        /// `set place = expr`
        Set(SetAction),
        /// `reset place`
        Reset(ResetAction),
        /// `let name = expr`
        Let(LetAction),
        /// `goto Station`
        Goto(GotoAction),
        /// `wait duration`
        Wait(WaitAction),
        /// `stop`
        Stop(StopAction),
        /// `for x in list { ... }`
        For(ForAction),
        /// `match expr { ... }`
        Match(MatchStmt),
        /// Expression call statement.
        Expr(ExprAction),
    }
}

impl EventsBlock {
    /// Iterates over event handlers.
    #[must_use]
    pub fn events(&self) -> AstChildren<Event> {
        support::children(&self.syntax)
    }
}

impl Event {
    /// Trigger clause.
    #[must_use]
    pub fn trigger(&self) -> Option<EventTrigger> {
        support::child(&self.syntax)
    }

    /// Optional `as label` clause.
    #[must_use]
    pub fn label(&self) -> Option<EventLabel> {
        support::child(&self.syntax)
    }

    /// Optional concurrency policy.
    #[must_use]
    pub fn policy(&self) -> Option<Policy> {
        support::child(&self.syntax)
    }

    /// Optional `when` guard condition list.
    #[must_use]
    pub fn guard(&self) -> Option<CondList> {
        support::child(&self.syntax)
    }

    /// Handler body block.
    #[must_use]
    pub fn body(&self) -> Option<Block> {
        support::child(&self.syntax)
    }
}

impl EventLabel {
    /// Label identifier token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }
}

impl Trigger {
    /// Trigger path (`scanner.scan`, `station.exit`, `app.start`, …).
    #[must_use]
    pub fn path(&self) -> Option<Path> {
        support::child(&self.syntax)
    }

    /// Optional binder list `(code)`.
    #[must_use]
    pub fn binder_list(&self) -> Option<BinderList> {
        support::child(&self.syntax)
    }
}

impl ChangeTrigger {
    /// Watched `global.*` or `local.*` place.
    #[must_use]
    pub fn place(&self) -> Option<Place> {
        support::child(&self.syntax)
    }

    /// Optional `(old, new)` binder list.
    #[must_use]
    pub fn binder_list(&self) -> Option<BinderList> {
        support::child(&self.syntax)
    }
}

impl BinderList {
    /// Returns all binder identifier tokens.
    #[must_use]
    pub fn binders(&self) -> Vec<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|t| t.kind() == SyntaxKind::IDENT)
            .collect()
    }
}

impl Policy {
    /// Policy keyword token (`drop_if_busy`, `cancel_previous`, or `queue`).
    #[must_use]
    pub fn kind_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::DROP_IF_BUSY_KW
                        | SyntaxKind::CANCEL_PREVIOUS_KW
                        | SyntaxKind::QUEUE_KW
                )
            })
    }

    /// Optional policy argument list.
    #[must_use]
    pub fn arg_list(&self) -> Option<PolicyArgList> {
        support::child(&self.syntax)
    }
}

impl PolicyArgList {
    /// Iterates over policy arguments.
    #[must_use]
    pub fn args(&self) -> AstChildren<PolicyArg> {
        support::children(&self.syntax)
    }
}

impl PolicyArg {
    /// Optional named argument label (`feedback` in `feedback: Cue.Warn`).
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        if support::token(&self.syntax, SyntaxKind::COLON).is_some() {
            support::first_ident_like(&self.syntax)
        } else {
            None
        }
    }

    /// Argument value expression (if parsed as an expression).
    #[must_use]
    pub fn value_expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Positional token value (`16`, `drop_newest`, `drop_oldest`) if not an expression node.
    #[must_use]
    pub fn value_token(&self) -> Option<SyntaxToken> {
        if self.name().is_some() {
            None
        } else {
            self.syntax
                .children_with_tokens()
                .filter_map(|it| it.into_token())
                .find(|t| matches!(t.kind(), SyntaxKind::INT | SyntaxKind::IDENT))
        }
    }
}

impl Block {
    /// Iterates over statements in this block.
    #[must_use]
    pub fn stmts(&self) -> AstChildren<Stmt> {
        support::children(&self.syntax)
    }
}

impl SubEvent {
    /// Condition list of the leading `when`.
    #[must_use]
    pub fn cond_list(&self) -> Option<CondList> {
        support::child(&self.syntax)
    }

    /// Body block of the leading `when`.
    #[must_use]
    pub fn body(&self) -> Option<Block> {
        support::child(&self.syntax)
    }

    /// Iterates over any `else when` and `else` branches.
    #[must_use]
    pub fn else_branches(&self) -> AstChildren<ElseBranch> {
        support::children(&self.syntax)
    }
}

impl ElseBranch {
    /// Condition list if this is an `else when` branch, or `None` for plain `else`.
    #[must_use]
    pub fn cond_list(&self) -> Option<CondList> {
        support::child(&self.syntax)
    }

    /// Body block of this branch.
    #[must_use]
    pub fn body(&self) -> Option<Block> {
        support::child(&self.syntax)
    }
}

impl CondList {
    /// Iterates over comma-separated conditions.
    #[must_use]
    pub fn conditions(&self) -> AstChildren<Condition> {
        support::children(&self.syntax)
    }
}

impl Condition {
    /// Condition expression.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Optional pattern in an `expr is Pattern` narrowing condition.
    #[must_use]
    pub fn pattern(&self) -> Option<Pattern> {
        support::child(&self.syntax)
    }
}

impl SetAction {
    /// Target `global.*` or `local.*` place.
    #[must_use]
    pub fn place(&self) -> Option<Place> {
        support::child(&self.syntax)
    }

    /// Assignment operator token (`=`, `+=`, or `-=`).
    #[must_use]
    pub fn op_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::EQ | SyntaxKind::PLUS_EQ | SyntaxKind::MINUS_EQ
                )
            })
    }

    /// Right-hand value expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl ResetAction {
    /// Target `global.*` or `local.*` place.
    #[must_use]
    pub fn place(&self) -> Option<Place> {
        support::child(&self.syntax)
    }
}

impl LetAction {
    /// Bound variable name token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Optional type annotation.
    #[must_use]
    pub fn ty(&self) -> Option<TypeExpr> {
        support::child(&self.syntax)
    }

    /// Initializer expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl GotoAction {
    /// Target station name token.
    #[must_use]
    pub fn target(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }
}

impl WaitAction {
    /// Duration expression.
    #[must_use]
    pub fn duration(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl ForAction {
    /// Loop variable identifier token.
    #[must_use]
    pub fn binder(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }

    /// Iterable expression.
    #[must_use]
    pub fn iterable(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Loop body block.
    #[must_use]
    pub fn body(&self) -> Option<Block> {
        support::child(&self.syntax)
    }
}

impl MatchStmt {
    /// Scrutinee expression.
    #[must_use]
    pub fn scrutinee(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Iterates over match arms.
    #[must_use]
    pub fn arms(&self) -> AstChildren<MatchStmtArm> {
        support::children(&self.syntax)
    }
}

impl MatchStmtArm {
    /// Arm pattern.
    #[must_use]
    pub fn pattern(&self) -> Option<Pattern> {
        support::child(&self.syntax)
    }

    /// Block body if this arm uses `{ ... }`.
    #[must_use]
    pub fn block(&self) -> Option<Block> {
        support::child(&self.syntax)
    }

    /// Single statement body if this arm does not use `{ ... }`.
    #[must_use]
    pub fn stmt(&self) -> Option<Stmt> {
        support::child(&self.syntax)
    }
}

impl ExprAction {
    /// Underlying action expression.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl Place {
    /// Leading scope token (`global` or `local`).
    #[must_use]
    pub fn scope_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| matches!(t.kind(), SyntaxKind::GLOBAL_KW | SyntaxKind::LOCAL_KW))
    }

    /// Field segments after the scope root (`phase`, `x`, `y`).
    #[must_use]
    pub fn segments(&self) -> Vec<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|t| t.kind().is_ident_like())
            .skip(1)
            .collect()
    }
}

// ---- Patterns ----

ast_node!(
    /// `p1 | p2` alternation pattern.
    OrPat => OR_PAT
);
ast_node!(
    /// Wildcard pattern `_`.
    WildcardPat => WILDCARD_PAT
);
ast_node!(
    /// Literal pattern (`401`, `"ok"`, `true`, `none`, `-1`).
    LiteralPat => LITERAL_PAT
);
ast_node!(
    /// Integer range pattern (`1..10`, `10..=20`).
    RangePat => RANGE_PAT
);
ast_node!(
    /// Qualified or constructor pattern (`Phase.Idle`, `Ok(x)`).
    VariantPat => VARIANT_PAT
);
ast_node!(
    /// Constructor pattern argument list `(...)`.
    PatArgList => PAT_ARG_LIST
);
ast_node!(
    /// Unqualified identifier pattern (`e`, `Timeout`, `None`).
    IdentPat => IDENT_PAT
);

ast_enum! {
    /// Any pattern in `match` arms or `is` conditions.
    pub enum Pattern {
        /// `p1 | p2`
        Or(OrPat),
        /// `_`
        Wildcard(WildcardPat),
        /// Scalar or string literal.
        Literal(LiteralPat),
        /// `a..b` or `a..=b`
        Range(RangePat),
        /// `Path` or `Path(args)`
        Variant(VariantPat),
        /// Bare identifier or unqualified unit variant.
        Ident(IdentPat),
    }
}

impl OrPat {
    /// Iterates over alternative patterns.
    #[must_use]
    pub fn pats(&self) -> AstChildren<Pattern> {
        support::children(&self.syntax)
    }
}

impl LiteralPat {
    /// Optional leading `-` token.
    #[must_use]
    pub fn minus_token(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::MINUS)
    }

    /// String literal if this is a string pattern.
    #[must_use]
    pub fn string_lit(&self) -> Option<StringLit> {
        support::child(&self.syntax)
    }

    /// Scalar literal token if this is not a string pattern.
    #[must_use]
    pub fn literal_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::INT
                        | SyntaxKind::FLOAT
                        | SyntaxKind::DURATION
                        | SyntaxKind::TRUE_KW
                        | SyntaxKind::FALSE_KW
                        | SyntaxKind::NONE_KW
                )
            })
    }
}

impl RangePat {
    /// Inclusive lower bound token.
    #[must_use]
    pub fn start_token(&self) -> Option<SyntaxToken> {
        support::nth_token(&self.syntax, SyntaxKind::INT, 0)
    }

    /// Upper bound token.
    #[must_use]
    pub fn end_token(&self) -> Option<SyntaxToken> {
        support::nth_token(&self.syntax, SyntaxKind::INT, 1)
    }

    /// Returns `true` for inclusive `..=`, `false` for half-open `..`.
    #[must_use]
    pub fn is_inclusive(&self) -> bool {
        support::token(&self.syntax, SyntaxKind::DOT_DOT_EQ).is_some()
    }
}

impl VariantPat {
    /// Variant or constructor path.
    #[must_use]
    pub fn path(&self) -> Option<Path> {
        support::child(&self.syntax)
    }

    /// Optional constructor argument list `(...)`.
    #[must_use]
    pub fn arg_list(&self) -> Option<PatArgList> {
        support::child(&self.syntax)
    }
}

impl PatArgList {
    /// Iterates over sub-patterns.
    #[must_use]
    pub fn args(&self) -> AstChildren<Pattern> {
        support::children(&self.syntax)
    }
}

impl IdentPat {
    /// Identifier token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }
}

// ---- Expressions ----

ast_node!(
    /// `if cond then a else b`
    IfExpr => IF_EXPR
);
ast_node!(
    /// `match scrutinee { pat => expr, ... }`
    MatchExpr => MATCH_EXPR
);
ast_node!(
    /// Single arm in [`MatchExpr`].
    MatchExprArm => MATCH_EXPR_ARM
);
ast_node!(
    /// Binary operator expression.
    BinaryExpr => BINARY_EXPR
);
ast_node!(
    /// Unary prefix expression (`-x`, `not x`).
    UnaryExpr => UNARY_EXPR
);
ast_node!(
    /// `await expr`.
    AwaitExpr => AWAIT_EXPR
);
ast_node!(
    /// Field access (`base.field`).
    FieldExpr => FIELD_EXPR
);
ast_node!(
    /// Function/method/endpoint call (`callee(args)`).
    CallExpr => CALL_EXPR
);
ast_node!(
    /// Call argument list `(...)`.
    CallArgList => CALL_ARG_LIST
);
ast_node!(
    /// Index expression (`base[index]`).
    IndexExpr => INDEX_EXPR
);
ast_node!(
    /// Parenthesized expression `(expr)`.
    ParenExpr => PAREN_EXPR
);
ast_node!(
    /// Scalar literal expression (`1`, `3.14`, `5s`, `true`, `false`, `none`).
    LiteralExpr => LITERAL_EXPR
);
ast_node!(
    /// Bare identifier expression (`code`, `row`).
    IdentExpr => IDENT_EXPR
);
ast_node!(
    /// Scope root expression (`global`, `local`, `config`).
    ScopeExpr => SCOPE_EXPR
);
ast_node!(
    /// List literal (`[a, b]`).
    ListLit => LIST_LIT
);
ast_node!(
    /// Record or map literal (`{ a: 1 }` or `{ "k": v }`).
    RecordLit => RECORD_LIT
);
ast_node!(
    /// Entry inside [`RecordLit`].
    RecordEntry => RECORD_ENTRY
);
ast_node!(
    /// String literal with optional `{ expr }` interpolations.
    StringLit => STRING_LIT
);
ast_node!(
    /// Single `{ expr }` interpolation segment inside [`StringLit`].
    StringInterp => STRING_INTERP
);
ast_node!(
    /// Dotted path (`Mes.items`, `Phase.Idle`, `station.exit`).
    Path => PATH
);

ast_enum! {
    /// Any expression in `.gembarq`.
    pub enum Expr {
        /// `if c then a else b`
        If(IfExpr),
        /// `match x { ... }`
        Match(MatchExpr),
        /// `lhs op rhs`
        Binary(BinaryExpr),
        /// `-x` or `not x`
        Unary(UnaryExpr),
        /// `await x`
        Await(AwaitExpr),
        /// `base.field`
        Field(FieldExpr),
        /// `callee(args)`
        Call(CallExpr),
        /// `base[index]`
        Index(IndexExpr),
        /// `(expr)`
        Paren(ParenExpr),
        /// Scalar literal.
        Literal(LiteralExpr),
        /// Identifier.
        Ident(IdentExpr),
        /// `global`, `local`, or `config`.
        Scope(ScopeExpr),
        /// `[a, b]`
        List(ListLit),
        /// `{ a: 1 }` or `{ "k": v }`
        Record(RecordLit),
        /// `"hello {name}"`
        String(StringLit),
    }
}

impl IfExpr {
    /// Condition expression.
    #[must_use]
    pub fn cond(&self) -> Option<Expr> {
        support::children(&self.syntax).next()
    }

    /// `then` branch expression.
    #[must_use]
    pub fn then_branch(&self) -> Option<Expr> {
        support::children(&self.syntax).nth(1)
    }

    /// `else` branch expression.
    #[must_use]
    pub fn else_branch(&self) -> Option<Expr> {
        support::children(&self.syntax).nth(2)
    }
}

impl MatchExpr {
    /// Scrutinee expression.
    #[must_use]
    pub fn scrutinee(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Iterates over match arms.
    #[must_use]
    pub fn arms(&self) -> AstChildren<MatchExprArm> {
        support::children(&self.syntax)
    }
}

impl MatchExprArm {
    /// Arm pattern.
    #[must_use]
    pub fn pattern(&self) -> Option<Pattern> {
        support::child(&self.syntax)
    }

    /// Arm result expression.
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl BinaryExpr {
    /// Left-hand operand.
    #[must_use]
    pub fn lhs(&self) -> Option<Expr> {
        support::children(&self.syntax).next()
    }

    /// Operator token.
    #[must_use]
    pub fn op_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::OR_KW
                        | SyntaxKind::AND_KW
                        | SyntaxKind::EQ_EQ
                        | SyntaxKind::BANG_EQ
                        | SyntaxKind::LT
                        | SyntaxKind::LT_EQ
                        | SyntaxKind::GT
                        | SyntaxKind::GT_EQ
                        | SyntaxKind::QUESTION_QUESTION
                        | SyntaxKind::PLUS
                        | SyntaxKind::MINUS
                        | SyntaxKind::STAR
                        | SyntaxKind::SLASH
                        | SyntaxKind::PERCENT
                )
            })
    }

    /// Right-hand operand.
    #[must_use]
    pub fn rhs(&self) -> Option<Expr> {
        support::children(&self.syntax).nth(1)
    }
}

impl UnaryExpr {
    /// Prefix operator token (`-` or `not`).
    #[must_use]
    pub fn op_token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| matches!(t.kind(), SyntaxKind::MINUS | SyntaxKind::NOT_KW))
    }

    /// Operand expression.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl AwaitExpr {
    /// Awaited expression.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl FieldExpr {
    /// Receiver expression.
    #[must_use]
    pub fn base(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Accessed member name token.
    #[must_use]
    pub fn field(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }
}

impl CallExpr {
    /// Callee expression.
    #[must_use]
    pub fn callee(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }

    /// Argument list `(...)`.
    #[must_use]
    pub fn arg_list(&self) -> Option<CallArgList> {
        support::child(&self.syntax)
    }
}

impl CallArgList {
    /// Iterates over call arguments.
    #[must_use]
    pub fn args(&self) -> AstChildren<Expr> {
        support::children(&self.syntax)
    }
}

impl IndexExpr {
    /// Indexed collection expression.
    #[must_use]
    pub fn base(&self) -> Option<Expr> {
        support::children(&self.syntax).next()
    }

    /// Index expression.
    #[must_use]
    pub fn index(&self) -> Option<Expr> {
        support::children(&self.syntax).nth(1)
    }
}

impl ParenExpr {
    /// Inner parenthesized expression.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl LiteralExpr {
    /// Scalar literal token (`INT`, `FLOAT`, `DURATION`, `true`, `false`, `none`).
    #[must_use]
    pub fn token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| !t.kind().is_trivia())
    }
}

impl IdentExpr {
    /// Identifier token.
    #[must_use]
    pub fn name(&self) -> Option<SyntaxToken> {
        support::token(&self.syntax, SyntaxKind::IDENT)
    }
}

impl ScopeExpr {
    /// Scope root token (`global`, `local`, or `config`).
    #[must_use]
    pub fn token(&self) -> Option<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::GLOBAL_KW | SyntaxKind::LOCAL_KW | SyntaxKind::CONFIG_KW
                )
            })
    }
}

impl ListLit {
    /// Iterates over list elements.
    #[must_use]
    pub fn elements(&self) -> AstChildren<Expr> {
        support::children(&self.syntax)
    }
}

impl RecordLit {
    /// Iterates over record/map entries.
    #[must_use]
    pub fn entries(&self) -> AstChildren<RecordEntry> {
        support::children(&self.syntax)
    }
}

impl RecordEntry {
    /// Identifier key token if this is a record entry (`badge: ...`).
    #[must_use]
    pub fn key_ident(&self) -> Option<SyntaxToken> {
        support::first_ident_like(&self.syntax)
    }

    /// String literal key if this is a map entry (`"X-Line-Id": ...`).
    #[must_use]
    pub fn key_string(&self) -> Option<StringLit> {
        let mut children = self.syntax.children_with_tokens();
        for el in &mut children {
            match el {
                NodeOrToken::Token(t) if t.kind() == SyntaxKind::COLON => return None,
                NodeOrToken::Node(n) => return StringLit::cast(n),
                _ => {}
            }
        }
        None
    }

    /// Entry value expression (the `Expr` after `:`).
    #[must_use]
    pub fn value(&self) -> Option<Expr> {
        let mut seen_colon = false;
        for el in self.syntax.children_with_tokens() {
            match el {
                NodeOrToken::Token(t) if t.kind() == SyntaxKind::COLON => seen_colon = true,
                NodeOrToken::Node(n) if seen_colon => {
                    if let Some(expr) = Expr::cast(n) {
                        return Some(expr);
                    }
                }
                _ => {}
            }
        }
        None
    }
}

/// Segment inside a [`StringLit`]: either literal text or an interpolated expression.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum StringPart {
    /// Raw text token inside the string literal.
    Text(SyntaxToken),
    /// `{ expr }` interpolation segment.
    Interp(StringInterp),
}

impl StringLit {
    /// Iterates over literal text and `{ expr }` interpolation segments in order.
    #[must_use]
    pub fn parts(&self) -> Vec<StringPart> {
        self.syntax
            .children_with_tokens()
            .filter_map(|el| match el {
                NodeOrToken::Token(t) if t.kind() == SyntaxKind::STRING_TEXT => {
                    Some(StringPart::Text(t))
                }
                NodeOrToken::Node(n) => StringInterp::cast(n).map(StringPart::Interp),
                _ => None,
            })
            .collect()
    }

    /// What identifies a text for its translations (A-68): the source between the quotes, with
    /// `{1}`, `{2}`… for the values in it. No names are in it, so renaming a value or copying a
    /// piece (A-67) keeps its translations.
    #[must_use]
    pub fn text_key(&self) -> String {
        let mut n = 0;
        self.parts()
            .iter()
            .map(|p| match p {
                StringPart::Text(t) => t.text().to_string(),
                StringPart::Interp(_) => {
                    n += 1;
                    format!("{{{n}}}")
                }
            })
            .collect()
    }

    /// Returns `true` if the string contains no `{ expr }` interpolations.
    #[must_use]
    pub fn is_plain(&self) -> bool {
        !self
            .syntax
            .children()
            .any(|n| n.kind() == SyntaxKind::STRING_INTERP)
    }
}

impl StringInterp {
    /// The number of a `{1}` in a translation, or `None` when it holds anything else (A-68).
    #[must_use]
    pub fn number(&self) -> Option<usize> {
        let text = self.expr()?.syntax().text().to_string();
        text.trim().parse().ok().filter(|n| *n > 0)
    }

    /// Interpolated expression inside `{ ... }`.
    #[must_use]
    pub fn expr(&self) -> Option<Expr> {
        support::child(&self.syntax)
    }
}

impl Path {
    /// Returns all identifier/keyword segments of the dotted path in order.
    #[must_use]
    pub fn segments(&self) -> Vec<SyntaxToken> {
        self.syntax
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|t| t.kind().is_ident_like())
            .collect()
    }
}
