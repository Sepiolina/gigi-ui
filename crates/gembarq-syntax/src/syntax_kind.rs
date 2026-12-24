//! Token and composite CST node kinds for `.gembarq` (backed by `rowan`).

use rowan::Language;

macro_rules! define_syntax_kind {
    (
        $(
            $(#[$meta:meta])*
            $variant:ident
        ),* $(,)?
    ) => {
        /// Every token kind and composite CST node kind in the `.gembarq` lossless syntax tree.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        #[repr(u16)]
        #[allow(non_camel_case_types)]
        pub enum SyntaxKind {
            $(
                $(#[$meta])*
                $variant,
            )*
        }

        impl SyntaxKind {
            const fn from_u16(raw: u16) -> Option<Self> {
                const VARIANTS: &[SyntaxKind] = &[
                    $(SyntaxKind::$variant,)*
                ];
                let idx = raw as usize;
                if idx < VARIANTS.len() {
                    Some(VARIANTS[idx])
                } else {
                    None
                }
            }
        }
    };
}

define_syntax_kind! {
    // ---- Trivia ----
    /// Horizontal whitespace (` `, `\t`, standalone `\r`).
    WHITESPACE,
    /// Line break (`\n` or `\r\n`).
    NEWLINE,
    /// Single-line comment (`//...`, excluding `///`).
    LINE_COMMENT,
    /// Documentation comment (`///...`).
    DOC_COMMENT,
    /// Block comment (`/*...*/`).
    BLOCK_COMMENT,

    // ---- Identifiers & literals ----
    /// ASCII identifier (not a reserved keyword).
    IDENT,
    /// Integer literal (`42`, `1_000`, `0xFF`).
    INT,
    /// Floating-point literal (`3.14`, `1.5e-3`).
    FLOAT,
    /// Duration literal (`250ms`, `5s`, `1m30s`, `2h`).
    DURATION,
    /// Opening double quote of a string literal (`"`).
    STRING_START,
    /// Raw text / escape segment inside a string literal.
    STRING_TEXT,
    /// Closing double quote of a string literal (`"`).
    STRING_END,
    /// Opening `{` of a string interpolation `{ expr }`.
    INTERP_START,
    /// Closing `}` of a string interpolation `{ expr }`.
    INTERP_END,

    // ---- Reserved keywords (RFC-001 §5.2) ----
    /// `app`
    APP_KW,
    /// `version`
    VERSION_KW,
    /// `start`
    START_KW,
    /// `type`
    TYPE_KW,
    /// `enum`
    ENUM_KW,
    /// `config`
    CONFIG_KW,
    /// `global`
    GLOBAL_KW,
    /// `local`
    LOCAL_KW,
    /// `api`
    API_KW,
    /// `behaviors`
    BEHAVIORS_KW,
    /// `events`
    EVENTS_KW,
    /// `station`
    STATION_KW,
    /// `layout`
    LAYOUT_KW,
    /// `title`
    TITLE_KW,
    /// `on`
    ON_KW,
    /// `as`
    AS_KW,
    /// `when`
    WHEN_KW,
    /// `else`
    ELSE_KW,
    /// `is`
    IS_KW,
    /// `set`
    SET_KW,
    /// `reset`
    RESET_KW,
    /// `let`
    LET_KW,
    /// `goto`
    GOTO_KW,
    /// `wait`
    WAIT_KW,
    /// `stop`
    STOP_KW,
    /// `for`
    FOR_KW,
    /// `in`
    IN_KW,
    /// `match`
    MATCH_KW,
    /// `if`
    IF_KW,
    /// `then`
    THEN_KW,
    /// `and`
    AND_KW,
    /// `or`
    OR_KW,
    /// `not`
    NOT_KW,
    /// `await`
    AWAIT_KW,
    /// `true`
    TRUE_KW,
    /// `false`
    FALSE_KW,
    /// `none`
    NONE_KW,
    /// `change`
    CHANGE_KW,
    /// `writable_by`
    WRITABLE_BY_KW,
    /// `drop_if_busy`
    DROP_IF_BUSY_KW,
    /// `cancel_previous`
    CANCEL_PREVIOUS_KW,
    /// `queue`
    QUEUE_KW,

    // ---- Punctuation & operators ----
    /// `{`
    L_BRACE,
    /// `}`
    R_BRACE,
    /// `(`
    L_PAREN,
    /// `)`
    R_PAREN,
    /// `[`
    L_BRACKET,
    /// `]`
    R_BRACKET,
    /// `,`
    COMMA,
    /// `:`
    COLON,
    /// `;`
    SEMI,
    /// `.`
    DOT,
    /// `..`
    DOT_DOT,
    /// `..=`
    DOT_DOT_EQ,
    /// `#`
    HASH,
    /// `@`
    AT,
    /// `?`
    QUESTION,
    /// `??`
    QUESTION_QUESTION,
    /// `=`
    EQ,
    /// `==`
    EQ_EQ,
    /// `!=`
    BANG_EQ,
    /// `<`
    LT,
    /// `<=`
    LT_EQ,
    /// `>`
    GT,
    /// `>=`
    GT_EQ,
    /// `+`
    PLUS,
    /// `+=`
    PLUS_EQ,
    /// `-`
    MINUS,
    /// `-=`
    MINUS_EQ,
    /// `*`
    STAR,
    /// `/`
    SLASH,
    /// `%`
    PERCENT,
    /// `->`
    ARROW,
    /// `=>`
    FAT_ARROW,
    /// `|`
    PIPE,

    // ---- Special tokens ----
    /// Unrecognized character or invalid lexeme preserved for lossless round-trip.
    ERROR_TOKEN,
    /// Internal end-of-file sentinel (never inserted into the CST).
    EOF,

    // ---- Composite CST nodes ----
    /// Root node of a `.gembarq` file.
    SOURCE_FILE,
    /// `app "Name" version "0.1.0" start Station { ... }`
    APP_HEADER,
    /// `{ lang = 1, theme = "..." }`
    META_BLOCK,
    /// Single `key = literal` inside `META_BLOCK`.
    META_ENTRY,

    /// `enum Name { ... }`
    ENUM_DECL,
    /// Single enum variant (`Passed` or `Passed = "PASSED"`).
    ENUM_VARIANT,
    /// `language th { "text" = "translation" }` (A-68)
    LANGUAGE_DECL,
    /// Single `"text" = "translation"` inside [`Self::LANGUAGE_DECL`].
    TEXT_ENTRY,
    /// `type Name = TypeExpr`
    TYPE_DECL,
    /// Named type reference (`List<WorkItem>`).
    TYPE_REF,
    /// Generic type arguments (`<T, U>`).
    TYPE_ARG_LIST,
    /// Structural record type (`{ a: Int, b: String }`).
    RECORD_TYPE,
    /// Field inside a record type (`updated_at as "updatedAt": Timestamp`).
    FIELD_TYPE,
    /// Optional type suffix (`T?`).
    OPT_TYPE,

    /// `config { ... }`
    CONFIG_BLOCK,
    /// Field inside `config { ... }`.
    CONFIG_FIELD,
    /// `global { ... }`
    GLOBAL_BLOCK,
    /// `local { ... }`
    LOCAL_BLOCK,
    /// State field inside `global` or `local`.
    STATE_FIELD,
    /// `writable_by [Login, @app]`
    WRITABLE_BY,
    /// Entry inside `writable_by` (`Login` or `@app`).
    SCOPE_REF,

    /// `api Mes { ... }`
    API_DECL,
    /// Key-value setting inside `api` or endpoint overrides (`timeout = 5s`).
    API_SETTING,
    /// Endpoint declaration (`POST scan(...) "/scans" -> ScanResult { ... }`).
    ENDPOINT_DECL,
    /// Endpoint parameter list (`(...)`).
    PARAM_LIST,
    /// Single endpoint parameter (`[kind] name: Type`).
    PARAM,
    /// Optional per-endpoint `{ setting... }` override block.
    ENDPOINT_SETTINGS,

    /// `behaviors { ... }`
    BEHAVIORS_BLOCK,
    /// Behavior instance (`Timer refresh { ... }`).
    BEHAVIOR_INST,

    /// `station ShopFloor { ... }`
    STATION_DECL,
    /// `title = Expr` inside a station.
    TITLE_ITEM,
    /// `layout { ... }`
    LAYOUT_BLOCK,
    /// Widget invocation (`Button#run(text: "Go") { ... }`).
    WIDGET,
    /// Widget `#id` attachment.
    WIDGET_ID,
    /// Widget named argument list `(...)`.
    ARG_LIST,
    /// Single `name: Expr` widget argument.
    ARG,
    /// Nested `{ Widget... }` children block of a widget.
    WIDGET_CHILDREN,

    /// `events { ... }`
    EVENTS_BLOCK,
    /// `on <trigger> [as label] [policy] [when conds] { ... }`
    EVENT,
    /// `as label` event label clause.
    EVENT_LABEL,
    /// Path trigger (`scanner.scan(code)` or `station.exit`).
    TRIGGER,
    /// Change trigger (`change local.phase(old, new)`).
    CHANGE_TRIGGER,
    /// Trigger binder list `(a, b)`.
    BINDER_LIST,
    /// Concurrency policy (`drop_if_busy`, `cancel_previous`, `queue(...)`).
    POLICY,
    /// Policy argument list `(...)`.
    POLICY_ARG_LIST,
    /// Single policy argument (`feedback: Cue.Warn`, `16`, `drop_oldest`).
    POLICY_ARG,

    /// Statement block `{ Stmt... }`.
    BLOCK,
    /// `when conds { ... } else when ... else { ... }`
    SUB_EVENT,
    /// `else when ...` or `else { ... }` branch of a sub-event.
    ELSE_BRANCH,
    /// Comma-separated condition list.
    COND_LIST,
    /// Single condition (`expr` or `expr is pattern`).
    CONDITION,

    /// `set place = expr` (or `+=`, `-=`).
    SET_ACTION,
    /// `reset place`.
    RESET_ACTION,
    /// `let name [: Type] = expr`.
    LET_ACTION,
    /// `goto Station`.
    GOTO_ACTION,
    /// `wait expr`.
    WAIT_ACTION,
    /// `stop`.
    STOP_ACTION,
    /// `for name in expr { ... }`.
    FOR_ACTION,
    /// `match expr { pat => block|action, ... }`.
    MATCH_STMT,
    /// Single arm in a `MATCH_STMT`.
    MATCH_STMT_ARM,
    /// Expression statement (behavior/action call).
    EXPR_ACTION,
    /// Assignable place (`global.a.b` or `local.x`).
    PLACE,

    // ---- Patterns ----
    /// `p1 | p2` pattern alternation.
    OR_PAT,
    /// Wildcard pattern (`_`).
    WILDCARD_PAT,
    /// Literal pattern (`401`, `"ok"`, `true`, `none`, `-1`).
    LITERAL_PAT,
    /// Integer range pattern (`400..500`, `400..=499`).
    RANGE_PAT,
    /// Qualified or constructor pattern (`Phase.Idle`, `Ok(x)`, `Err(Status(409, _))`).
    VARIANT_PAT,
    /// Pattern constructor arguments `(...)`.
    PAT_ARG_LIST,
    /// Unqualified identifier pattern (`e`, `Timeout`, `None`).
    IDENT_PAT,

    // ---- Expressions ----
    /// `if cond then a else b`
    IF_EXPR,
    /// `match scrutinee { pat => expr, ... }`
    MATCH_EXPR,
    /// Single arm in a `MATCH_EXPR`.
    MATCH_EXPR_ARM,
    /// Binary operator expression (`a + b`, `a ?? b`, `a and b`, `a == b`).
    BINARY_EXPR,
    /// Unary prefix expression (`-x`, `not x`).
    UNARY_EXPR,
    /// `await expr`.
    AWAIT_EXPR,
    /// Member access (`expr.field`).
    FIELD_EXPR,
    /// Function / method / endpoint call (`expr(args)`).
    CALL_EXPR,
    /// Call argument list `(...)`.
    CALL_ARG_LIST,
    /// Indexing expression (`expr[idx]`).
    INDEX_EXPR,
    /// Parenthesized expression `(expr)`.
    PAREN_EXPR,
    /// Scalar literal expression (`1`, `3.14`, `5s`, `true`, `false`, `none`).
    LITERAL_EXPR,
    /// Bare identifier expression (`code`, `row`, `Mes`).
    IDENT_EXPR,
    /// Scope root expression (`global`, `local`, `config`).
    SCOPE_EXPR,
    /// List literal (`[a, b]`).
    LIST_LIT,
    /// Record or map literal (`{ a: 1 }` or `{ "k": v }`).
    RECORD_LIT,
    /// Entry inside a `RECORD_LIT`.
    RECORD_ENTRY,
    /// String literal with optional interpolations (`"hello {name}"`).
    STRING_LIT,
    /// Interpolation segment inside a `STRING_LIT` (`{ expr }`).
    STRING_INTERP,
    /// Dotted path (`Mes.items`, `Phase.Idle`, `List`).
    PATH,

    /// Error recovery container wrapping unexpected tokens.
    ERROR,
}

impl SyntaxKind {
    /// Returns `true` if this token kind is trivia (whitespace, newline, or comment).
    #[must_use]
    pub const fn is_trivia(self) -> bool {
        matches!(
            self,
            Self::WHITESPACE
                | Self::NEWLINE
                | Self::LINE_COMMENT
                | Self::DOC_COMMENT
                | Self::BLOCK_COMMENT
        )
    }

    /// Returns `true` if this token kind is a reserved keyword.
    #[must_use]
    pub const fn is_keyword(self) -> bool {
        matches!(
            self,
            Self::APP_KW
                | Self::VERSION_KW
                | Self::START_KW
                | Self::TYPE_KW
                | Self::ENUM_KW
                | Self::CONFIG_KW
                | Self::GLOBAL_KW
                | Self::LOCAL_KW
                | Self::API_KW
                | Self::BEHAVIORS_KW
                | Self::EVENTS_KW
                | Self::STATION_KW
                | Self::LAYOUT_KW
                | Self::TITLE_KW
                | Self::ON_KW
                | Self::AS_KW
                | Self::WHEN_KW
                | Self::ELSE_KW
                | Self::IS_KW
                | Self::SET_KW
                | Self::RESET_KW
                | Self::LET_KW
                | Self::GOTO_KW
                | Self::WAIT_KW
                | Self::STOP_KW
                | Self::FOR_KW
                | Self::IN_KW
                | Self::MATCH_KW
                | Self::IF_KW
                | Self::THEN_KW
                | Self::AND_KW
                | Self::OR_KW
                | Self::NOT_KW
                | Self::AWAIT_KW
                | Self::TRUE_KW
                | Self::FALSE_KW
                | Self::NONE_KW
                | Self::CHANGE_KW
                | Self::WRITABLE_BY_KW
                | Self::DROP_IF_BUSY_KW
                | Self::CANCEL_PREVIOUS_KW
                | Self::QUEUE_KW
        )
    }

    /// Returns `true` if this token can appear as an identifier or soft/member name
    /// (e.g., after `.` as in `banner_reset.stop()` or as a named label `title: ...`).
    #[must_use]
    pub const fn is_ident_like(self) -> bool {
        matches!(self, Self::IDENT) || self.is_keyword()
    }

    /// Maps a reserved keyword string to its `SyntaxKind`, or `None` if it is a regular identifier.
    #[must_use]
    pub fn from_keyword(text: &str) -> Option<Self> {
        let kw = match text {
            "app" => Self::APP_KW,
            "version" => Self::VERSION_KW,
            "start" => Self::START_KW,
            "type" => Self::TYPE_KW,
            "enum" => Self::ENUM_KW,
            "config" => Self::CONFIG_KW,
            "global" => Self::GLOBAL_KW,
            "local" => Self::LOCAL_KW,
            "api" => Self::API_KW,
            "behaviors" => Self::BEHAVIORS_KW,
            "events" => Self::EVENTS_KW,
            "station" => Self::STATION_KW,
            "layout" => Self::LAYOUT_KW,
            "title" => Self::TITLE_KW,
            "on" => Self::ON_KW,
            "as" => Self::AS_KW,
            "when" => Self::WHEN_KW,
            "else" => Self::ELSE_KW,
            "is" => Self::IS_KW,
            "set" => Self::SET_KW,
            "reset" => Self::RESET_KW,
            "let" => Self::LET_KW,
            "goto" => Self::GOTO_KW,
            "wait" => Self::WAIT_KW,
            "stop" => Self::STOP_KW,
            "for" => Self::FOR_KW,
            "in" => Self::IN_KW,
            "match" => Self::MATCH_KW,
            "if" => Self::IF_KW,
            "then" => Self::THEN_KW,
            "and" => Self::AND_KW,
            "or" => Self::OR_KW,
            "not" => Self::NOT_KW,
            "await" => Self::AWAIT_KW,
            "true" => Self::TRUE_KW,
            "false" => Self::FALSE_KW,
            "none" => Self::NONE_KW,
            "change" => Self::CHANGE_KW,
            "writable_by" => Self::WRITABLE_BY_KW,
            "drop_if_busy" => Self::DROP_IF_BUSY_KW,
            "cancel_previous" => Self::CANCEL_PREVIOUS_KW,
            "queue" => Self::QUEUE_KW,
            _ => return None,
        };
        Some(kw)
    }
}

impl From<SyntaxKind> for rowan::SyntaxKind {
    fn from(kind: SyntaxKind) -> Self {
        Self(kind as u16)
    }
}

/// `rowan::Language` tag for the `.gembarq` syntax tree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum GembarqLanguage {}

impl Language for GembarqLanguage {
    type Kind = SyntaxKind;

    fn kind_from_raw(raw: rowan::SyntaxKind) -> Self::Kind {
        SyntaxKind::from_u16(raw.0).expect("invalid rowan::SyntaxKind for GembarqLanguage")
    }

    fn kind_to_raw(kind: Self::Kind) -> rowan::SyntaxKind {
        kind.into()
    }
}

/// Typed `rowan::SyntaxNode` for `.gembarq`.
pub type SyntaxNode = rowan::SyntaxNode<GembarqLanguage>;
/// Typed `rowan::SyntaxToken` for `.gembarq`.
pub type SyntaxToken = rowan::SyntaxToken<GembarqLanguage>;
/// Typed `rowan::SyntaxElement` for `.gembarq`.
pub type SyntaxElement = rowan::SyntaxElement<GembarqLanguage>;
