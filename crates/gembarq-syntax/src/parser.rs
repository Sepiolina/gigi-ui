//! Core resilient recursive-descent parser state wrapping `rowan::GreenNodeBuilder`.

use rowan::{Checkpoint, GreenNode, GreenNodeBuilder, TextRange, TextSize};

use crate::lexer::{SyntaxError, Token};
use crate::syntax_kind::SyntaxKind;

/// Maximum nesting depth for recursive constructs (expressions, types, blocks, patterns)
/// to prevent stack overflow on pathological inputs.
const MAX_NESTING_DEPTH: u32 = 256;

pub(crate) struct Parser<'a> {
    tokens: Vec<Token<'a>>,
    pos: usize,
    src_len: usize,
    builder: GreenNodeBuilder<'static>,
    errors: Vec<SyntaxError>,
    /// Nesting depth inside `(...)`, `[...]`, or record/type `{...}` where line breaks
    /// do not terminate binary/postfix operators (RFC-001 §5.3).
    delim_depth: u32,
    /// Recursion guard depth.
    recursion_depth: u32,
}

impl<'a> Parser<'a> {
    pub(crate) fn new(
        tokens: Vec<Token<'a>>,
        lex_errors: Vec<SyntaxError>,
        src_len: usize,
    ) -> Self {
        Self {
            tokens,
            pos: 0,
            src_len,
            builder: GreenNodeBuilder::new(),
            errors: lex_errors,
            delim_depth: 0,
            recursion_depth: 0,
        }
    }

    pub(crate) fn finish(mut self) -> (GreenNode, Vec<SyntaxError>) {
        // Ensure any remaining trailing trivia/tokens are attached for 100% lossless invariant.
        while self.pos < self.tokens.len() {
            let tok = self.tokens[self.pos];
            self.builder.token(tok.kind.into(), tok.text);
            self.pos += 1;
        }
        (self.builder.finish(), self.errors)
    }

    // ---- Recursion & delimiter guards ----

    pub(crate) fn enter_recursion(&mut self) -> bool {
        if self.recursion_depth >= MAX_NESTING_DEPTH {
            self.error("maximum nesting depth exceeded");
            return false;
        }
        self.recursion_depth += 1;
        true
    }

    pub(crate) fn leave_recursion(&mut self) {
        self.recursion_depth = self.recursion_depth.saturating_sub(1);
    }

    pub(crate) fn enter_delim(&mut self) {
        self.delim_depth += 1;
    }

    pub(crate) fn leave_delim(&mut self) {
        self.delim_depth = self.delim_depth.saturating_sub(1);
    }

    /// Saves `delim_depth` and resets it to `0` (used when entering a statement `Block`).
    pub(crate) fn push_block_delim(&mut self) -> u32 {
        let prev = self.delim_depth;
        self.delim_depth = 0;
        prev
    }

    pub(crate) fn pop_block_delim(&mut self, prev: u32) {
        self.delim_depth = prev;
    }

    // ---- Lookahead (skips trivia transparently) ----

    fn next_non_trivia_index(&self, start: usize) -> Option<usize> {
        let mut i = start;
        while i < self.tokens.len() {
            if !self.tokens[i].kind.is_trivia() {
                return Some(i);
            }
            i += 1;
        }
        None
    }

    fn nth_non_trivia_index(&self, n: usize) -> Option<usize> {
        let mut i = self.pos;
        let mut remaining = n;
        while i < self.tokens.len() {
            if !self.tokens[i].kind.is_trivia() {
                if remaining == 0 {
                    return Some(i);
                }
                remaining -= 1;
            }
            i += 1;
        }
        None
    }

    pub(crate) fn current(&self) -> SyntaxKind {
        self.next_non_trivia_index(self.pos)
            .map_or(SyntaxKind::EOF, |i| self.tokens[i].kind)
    }

    pub(crate) fn current_text(&self) -> &'a str {
        self.next_non_trivia_index(self.pos)
            .map_or("", |i| self.tokens[i].text)
    }

    pub(crate) fn current_range(&self) -> TextRange {
        if let Some(i) = self.next_non_trivia_index(self.pos) {
            self.tokens[i].range
        } else {
            let eof = TextSize::try_from(self.src_len).expect("source exceeds 4 GiB");
            TextRange::empty(eof)
        }
    }

    pub(crate) fn nth(&self, n: usize) -> SyntaxKind {
        self.nth_non_trivia_index(n)
            .map_or(SyntaxKind::EOF, |i| self.tokens[i].kind)
    }

    pub(crate) fn at(&self, kind: SyntaxKind) -> bool {
        self.current() == kind
    }

    pub(crate) fn at_eof(&self) -> bool {
        self.current() == SyntaxKind::EOF
    }

    pub(crate) fn at_contextual(&self, text: &str) -> bool {
        self.current() == SyntaxKind::IDENT && self.current_text() == text
    }

    /// Raw next token kind without skipping trivia (used inside string literals).
    pub(crate) fn raw_current(&self) -> SyntaxKind {
        self.tokens
            .get(self.pos)
            .map_or(SyntaxKind::EOF, |t| t.kind)
    }

    pub(crate) fn pos(&self) -> usize {
        self.pos
    }

    // ---- Newline / statement termination (RFC-001 §5.3) ----

    /// Returns `true` if there is a `NEWLINE` trivia token between `self.pos` and the next
    /// non-trivia token (or EOF).
    pub(crate) fn has_newline_before_current(&self) -> bool {
        let mut i = self.pos;
        while i < self.tokens.len() {
            let k = self.tokens[i].kind;
            if k == SyntaxKind::NEWLINE {
                return true;
            }
            if !k.is_trivia() {
                return false;
            }
            i += 1;
        }
        false
    }

    /// Whether a binary or postfix operator is permitted to continue the expression on the
    /// current token (same line, or inside `(...)` / `[...]` / record `{...}`).
    pub(crate) fn can_continue_expr_op(&self) -> bool {
        self.delim_depth > 0 || !self.has_newline_before_current()
    }

    /// Returns `true` if a `Terminator` (`;`, newline before next token, `}`, or `EOF`) is present.
    pub(crate) fn at_terminator(&self) -> bool {
        self.at(SyntaxKind::SEMI)
            || self.at(SyntaxKind::R_BRACE)
            || self.at_eof()
            || self.has_newline_before_current()
    }

    /// Consumes a statement/item terminator (`;`), or succeeds silently on newline/`}`/`EOF`.
    pub(crate) fn eat_terminator(&mut self) {
        if self.at(SyntaxKind::SEMI) {
            self.bump();
        } else if !self.at_terminator() {
            self.error("expected newline or ';'");
        }
    }

    // ---- Trivia & token consumption ----

    /// Attaches all leading trivia tokens into the currently open CST node.
    pub(crate) fn eat_trivia(&mut self) {
        while self.pos < self.tokens.len() && self.tokens[self.pos].kind.is_trivia() {
            let tok = self.tokens[self.pos];
            self.builder.token(tok.kind.into(), tok.text);
            self.pos += 1;
        }
    }

    /// Attaches leading trivia into the parent container while stopping before any `DOC_COMMENT`
    /// that precedes an upcoming item (so doc comments attach to the item node itself).
    pub(crate) fn eat_trivia_before_item(&mut self) {
        // Only hold back DOC_COMMENT if there is a real non-'}' token after it.
        let next_real = self.current();
        if next_real == SyntaxKind::EOF || next_real == SyntaxKind::R_BRACE {
            self.eat_trivia();
            return;
        }
        while self.pos < self.tokens.len() {
            let tok = self.tokens[self.pos];
            if !tok.kind.is_trivia() || tok.kind == SyntaxKind::DOC_COMMENT {
                break;
            }
            self.builder.token(tok.kind.into(), tok.text);
            self.pos += 1;
        }
    }

    /// Skips trivia and bumps the current non-trivia token into the CST.
    pub(crate) fn bump(&mut self) {
        self.eat_trivia();
        self.bump_raw();
    }

    /// Bumps the raw token at `self.pos` without skipping trivia (used inside string literals).
    pub(crate) fn bump_raw(&mut self) {
        if let Some(tok) = self.tokens.get(self.pos).copied() {
            self.builder.token(tok.kind.into(), tok.text);
            self.pos += 1;
        }
    }

    pub(crate) fn eat(&mut self, kind: SyntaxKind) -> bool {
        if self.at(kind) {
            self.bump();
            true
        } else {
            false
        }
    }

    pub(crate) fn expect(&mut self, kind: SyntaxKind) -> bool {
        if self.eat(kind) {
            true
        } else {
            self.error(format!("expected {}", describe_kind(kind)));
            false
        }
    }

    pub(crate) fn expect_ident(&mut self) -> bool {
        if self.at(SyntaxKind::IDENT) {
            self.bump();
            true
        } else {
            self.error("expected identifier");
            false
        }
    }

    /// Expects an identifier or soft/member keyword (used after `.` or in `name:` / `name =`).
    pub(crate) fn expect_ident_like(&mut self) -> bool {
        if self.current().is_ident_like() {
            self.bump();
            true
        } else {
            self.error("expected identifier");
            false
        }
    }

    pub(crate) fn prev_end(&self) -> TextSize {
        if self.pos > 0 {
            self.tokens[self.pos - 1].range.end()
        } else {
            TextSize::from(0)
        }
    }

    // ---- CST node construction ----

    /// Starts the root CST node at byte 0 without consuming leading trivia.
    pub(crate) fn start_root(&mut self, kind: SyntaxKind) {
        self.builder.start_node(kind.into());
    }

    /// Starts an item CST node without eating `DOC_COMMENT` trivia (call after `eat_trivia_before_item`).
    pub(crate) fn start_item_node(&mut self, kind: SyntaxKind) {
        self.builder.start_node(kind.into());
    }

    /// Eats leading trivia into the parent and starts a tight-spanned child CST node.
    pub(crate) fn start_node(&mut self, kind: SyntaxKind) {
        self.eat_trivia();
        self.builder.start_node(kind.into());
    }

    pub(crate) fn finish_node(&mut self) {
        self.builder.finish_node();
    }

    /// Takes a `rowan::Checkpoint` anchored AFTER leading trivia so left-recursive wraps
    /// have tight spans.
    pub(crate) fn checkpoint(&mut self) -> Checkpoint {
        self.eat_trivia();
        self.builder.checkpoint()
    }

    pub(crate) fn start_node_at(&mut self, cp: Checkpoint, kind: SyntaxKind) {
        self.builder.start_node_at(cp, kind.into());
    }

    // ---- Error reporting & recovery ----

    pub(crate) fn error(&mut self, message: impl Into<String>) {
        let range = self.current_range();
        let mut message = message.into();
        // A keyword where a name is expected (`on start.click`): say so (A-36).
        let wants_name = ["identifier", "name", "target", "binder", "pattern"]
            .iter()
            .any(|w| message.contains(w))
            // As a value only the ones that make good names: `{station}`, but not a stray `else`.
            || (message.starts_with("expected expression") && is_noun(self.current()));
        if wants_name && message.starts_with("expected") && self.current().is_keyword() {
            message = format!("{message}, found the keyword '{}'", self.current_text());
        }
        self.error_at(message, range);
    }

    /// Leaves out what is wrong in a `{…}` of a text, up to its `}`, so that the rest of the text
    /// is read as text.
    pub(crate) fn skip_interpolation(&mut self) {
        let mut depth = 0usize;
        loop {
            match self.raw_current() {
                SyntaxKind::EOF | SyntaxKind::NEWLINE => return,
                SyntaxKind::INTERP_END if depth == 0 => return,
                SyntaxKind::INTERP_START => depth += 1,
                SyntaxKind::INTERP_END => depth -= 1,
                _ => {}
            }
            self.bump_raw();
        }
    }

    pub(crate) fn error_at(&mut self, message: impl Into<String>, range: TextRange) {
        let message = message.into();
        // Suppress back-to-back duplicate errors at the exact same offset during cascading recovery.
        if let Some(last) = self.errors.last()
            && last.range.start() == range.start()
            && last.message == message
        {
            return;
        }
        self.errors.push(SyntaxError::new(message, range));
    }

    /// Wraps the current unexpected token in an `ERROR` CST node and advances by one token,
    /// guaranteeing forward progress in recovery loops.
    pub(crate) fn bump_error(&mut self, message: impl Into<String>) {
        self.eat_trivia();
        self.error(message);
        if self.pos < self.tokens.len() {
            self.start_node(SyntaxKind::ERROR);
            self.bump_raw();
            self.finish_node();
        }
    }
}

fn describe_kind(kind: SyntaxKind) -> &'static str {
    match kind {
        SyntaxKind::APP_KW => "'app'",
        SyntaxKind::VERSION_KW => "'version'",
        SyntaxKind::START_KW => "'start'",
        SyntaxKind::TYPE_KW => "'type'",
        SyntaxKind::ENUM_KW => "'enum'",
        SyntaxKind::CONFIG_KW => "'config'",
        SyntaxKind::GLOBAL_KW => "'global'",
        SyntaxKind::LOCAL_KW => "'local'",
        SyntaxKind::API_KW => "'api'",
        SyntaxKind::BEHAVIORS_KW => "'behaviors'",
        SyntaxKind::EVENTS_KW => "'events'",
        SyntaxKind::STATION_KW => "'station'",
        SyntaxKind::LAYOUT_KW => "'layout'",
        SyntaxKind::TITLE_KW => "'title'",
        SyntaxKind::ON_KW => "'on'",
        SyntaxKind::AS_KW => "'as'",
        SyntaxKind::WHEN_KW => "'when'",
        SyntaxKind::ELSE_KW => "'else'",
        SyntaxKind::IS_KW => "'is'",
        SyntaxKind::SET_KW => "'set'",
        SyntaxKind::RESET_KW => "'reset'",
        SyntaxKind::LET_KW => "'let'",
        SyntaxKind::GOTO_KW => "'goto'",
        SyntaxKind::WAIT_KW => "'wait'",
        SyntaxKind::STOP_KW => "'stop'",
        SyntaxKind::FOR_KW => "'for'",
        SyntaxKind::IN_KW => "'in'",
        SyntaxKind::MATCH_KW => "'match'",
        SyntaxKind::IF_KW => "'if'",
        SyntaxKind::THEN_KW => "'then'",
        SyntaxKind::L_BRACE => "'{'",
        SyntaxKind::R_BRACE => "'}'",
        SyntaxKind::L_PAREN => "'('",
        SyntaxKind::R_PAREN => "')'",
        SyntaxKind::L_BRACKET => "'['",
        SyntaxKind::R_BRACKET => "']'",
        SyntaxKind::COMMA => "','",
        SyntaxKind::COLON => "':'",
        SyntaxKind::SEMI => "';'",
        SyntaxKind::DOT => "'.'",
        SyntaxKind::EQ => "'='",
        SyntaxKind::ARROW => "'->'",
        SyntaxKind::FAT_ARROW => "'=>'",
        SyntaxKind::LT => "'<'",
        SyntaxKind::GT => "'>'",
        SyntaxKind::IDENT => "identifier",
        SyntaxKind::STRING_START => "string literal",
        SyntaxKind::STRING_END => "'\"'",
        SyntaxKind::INTERP_END => "'}'",
        _ => "token",
    }
}

/// A keyword that people like to use as the name of a value.
fn is_noun(kind: SyntaxKind) -> bool {
    matches!(
        kind,
        SyntaxKind::APP_KW
            | SyntaxKind::VERSION_KW
            | SyntaxKind::START_KW
            | SyntaxKind::TYPE_KW
            | SyntaxKind::STATION_KW
            | SyntaxKind::LAYOUT_KW
            | SyntaxKind::TITLE_KW
            | SyntaxKind::EVENTS_KW
            | SyntaxKind::STOP_KW
            | SyntaxKind::CHANGE_KW
            | SyntaxKind::QUEUE_KW
    )
}
