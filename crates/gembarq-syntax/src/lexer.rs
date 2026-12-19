//! Lossless modal lexer for `.gembarq` with nested string interpolation (`"a {b}"`).
//!
//! Invariant: concatenating `token.text` across all produced tokens ALWAYS equals the exact input
//! string byte-for-byte, even on malformed or arbitrary UTF-8 input.

use rowan::{TextRange, TextSize};

use crate::syntax_kind::SyntaxKind;

/// A single lexed token slice referencing the original source string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Token<'a> {
    pub(crate) kind: SyntaxKind,
    pub(crate) text: &'a str,
    pub(crate) range: TextRange,
}

/// A syntax error (lexical or syntactic) with its byte span in the source text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyntaxError {
    /// Human-readable diagnostic message.
    pub message: String,
    /// Byte range in the source file.
    pub range: TextRange,
}

impl SyntaxError {
    /// Creates a new syntax error at `range`.
    #[must_use]
    pub fn new(message: impl Into<String>, range: TextRange) -> Self {
        Self {
            message: message.into(),
            range,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LexMode {
    Normal { brace_depth: u32 },
    InString,
}

/// Tokenizes `src` losslessly, returning every token (including trivia) and any lexical errors.
pub(crate) fn lex(src: &str) -> (Vec<Token<'_>>, Vec<SyntaxError>) {
    let mut lexer = Lexer {
        src,
        bytes: src.as_bytes(),
        pos: 0,
        modes: vec![LexMode::Normal { brace_depth: 0 }],
        tokens: Vec::with_capacity(src.len() / 4 + 1),
        errors: Vec::new(),
    };
    lexer.run();
    (lexer.tokens, lexer.errors)
}

struct Lexer<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    modes: Vec<LexMode>,
    tokens: Vec<Token<'a>>,
    errors: Vec<SyntaxError>,
}

impl<'a> Lexer<'a> {
    fn run(&mut self) {
        while self.pos < self.bytes.len() {
            match *self.modes.last().expect("lexer mode stack never empty") {
                LexMode::Normal { .. } => self.lex_normal(),
                LexMode::InString => self.lex_in_string(),
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn peek_at(&self, offset: usize) -> Option<u8> {
        self.bytes.get(self.pos + offset).copied()
    }

    fn emit(&mut self, kind: SyntaxKind, start: usize, end: usize) {
        debug_assert!(start < end, "empty token emitted for {kind:?}");
        let range = text_range(start, end);
        self.tokens.push(Token {
            kind,
            text: &self.src[start..end],
            range,
        });
    }

    fn error(&mut self, message: impl Into<String>, start: usize, end: usize) {
        self.errors
            .push(SyntaxError::new(message, text_range(start, end.max(start))));
    }

    fn advance_char(&mut self) -> char {
        let ch = self.src[self.pos..]
            .chars()
            .next()
            .expect("advance_char at EOF");
        self.pos += ch.len_utf8();
        ch
    }

    fn lex_normal(&mut self) {
        let start = self.pos;
        let b = self.bytes[self.pos];

        // Newlines: \r\n or \n
        if b == b'\n' {
            self.pos += 1;
            self.emit(SyntaxKind::NEWLINE, start, self.pos);
            return;
        }
        if b == b'\r' && self.peek_at(1) == Some(b'\n') {
            self.pos += 2;
            self.emit(SyntaxKind::NEWLINE, start, self.pos);
            return;
        }

        // Horizontal whitespace (' ', '\t', standalone '\r')
        if b == b' ' || b == b'\t' || b == b'\r' {
            while let Some(c) = self.peek() {
                if c == b' ' || c == b'\t' || (c == b'\r' && self.peek_at(1) != Some(b'\n')) {
                    self.pos += 1;
                } else {
                    break;
                }
            }
            self.emit(SyntaxKind::WHITESPACE, start, self.pos);
            return;
        }

        // Comments: //, ///, /* ... */
        if b == b'/' {
            if self.peek_at(1) == Some(b'/') {
                let is_doc = self.peek_at(2) == Some(b'/') && self.peek_at(3) != Some(b'/');
                self.pos += 2;
                while let Some(c) = self.peek() {
                    if c == b'\n' || (c == b'\r' && self.peek_at(1) == Some(b'\n')) {
                        break;
                    }
                    self.pos += 1;
                }
                let kind = if is_doc {
                    SyntaxKind::DOC_COMMENT
                } else {
                    SyntaxKind::LINE_COMMENT
                };
                self.emit(kind, start, self.pos);
                return;
            }
            if self.peek_at(1) == Some(b'*') {
                self.pos += 2;
                let mut depth: u32 = 1;
                while self.pos < self.bytes.len() && depth > 0 {
                    if self.bytes[self.pos] == b'/' && self.peek_at(1) == Some(b'*') {
                        depth += 1;
                        self.pos += 2;
                    } else if self.bytes[self.pos] == b'*' && self.peek_at(1) == Some(b'/') {
                        depth -= 1;
                        self.pos += 2;
                    } else {
                        self.advance_char();
                    }
                }
                if depth > 0 {
                    self.error("unterminated block comment", start, self.pos);
                }
                self.emit(SyntaxKind::BLOCK_COMMENT, start, self.pos);
                return;
            }
        }

        // String opening quote
        if b == b'"' {
            self.pos += 1;
            self.emit(SyntaxKind::STRING_START, start, self.pos);
            self.modes.push(LexMode::InString);
            return;
        }

        // Braces (aware of enclosing string interpolation)
        if b == b'{' {
            self.pos += 1;
            if let Some(LexMode::Normal { brace_depth }) = self.modes.last_mut() {
                *brace_depth += 1;
            }
            self.emit(SyntaxKind::L_BRACE, start, self.pos);
            return;
        }
        if b == b'}' {
            self.pos += 1;
            let closes_interp = matches!(
                self.modes.as_slice(),
                [.., LexMode::InString, LexMode::Normal { brace_depth: 0 }]
            );
            if closes_interp {
                self.modes.pop();
                self.emit(SyntaxKind::INTERP_END, start, self.pos);
            } else {
                if let Some(LexMode::Normal { brace_depth }) = self.modes.last_mut() {
                    *brace_depth = brace_depth.saturating_sub(1);
                }
                self.emit(SyntaxKind::R_BRACE, start, self.pos);
            }
            return;
        }

        // Identifiers & reserved keywords (ASCII)
        if b.is_ascii_alphabetic() || b == b'_' {
            self.pos += 1;
            while let Some(c) = self.peek() {
                if c.is_ascii_alphanumeric() || c == b'_' {
                    self.pos += 1;
                } else {
                    break;
                }
            }
            let text = &self.src[start..self.pos];
            let kind = SyntaxKind::from_keyword(text).unwrap_or(SyntaxKind::IDENT);
            self.emit(kind, start, self.pos);
            return;
        }

        // Numbers & durations
        if b.is_ascii_digit() {
            self.lex_number_or_duration();
            return;
        }

        // Multi- and single-character punctuation / operators
        let kind = match b {
            b'(' => {
                self.pos += 1;
                SyntaxKind::L_PAREN
            }
            b')' => {
                self.pos += 1;
                SyntaxKind::R_PAREN
            }
            b'[' => {
                self.pos += 1;
                SyntaxKind::L_BRACKET
            }
            b']' => {
                self.pos += 1;
                SyntaxKind::R_BRACKET
            }
            b',' => {
                self.pos += 1;
                SyntaxKind::COMMA
            }
            b':' => {
                self.pos += 1;
                SyntaxKind::COLON
            }
            b';' => {
                self.pos += 1;
                SyntaxKind::SEMI
            }
            b'#' => {
                self.pos += 1;
                SyntaxKind::HASH
            }
            b'@' => {
                self.pos += 1;
                SyntaxKind::AT
            }
            b'*' => {
                self.pos += 1;
                SyntaxKind::STAR
            }
            b'/' => {
                self.pos += 1;
                SyntaxKind::SLASH
            }
            b'%' => {
                self.pos += 1;
                SyntaxKind::PERCENT
            }
            b'|' => {
                self.pos += 1;
                SyntaxKind::PIPE
            }
            b'.' => {
                if self.peek_at(1) == Some(b'.') {
                    if self.peek_at(2) == Some(b'=') {
                        self.pos += 3;
                        SyntaxKind::DOT_DOT_EQ
                    } else {
                        self.pos += 2;
                        SyntaxKind::DOT_DOT
                    }
                } else {
                    self.pos += 1;
                    SyntaxKind::DOT
                }
            }
            b'?' => {
                if self.peek_at(1) == Some(b'?') {
                    self.pos += 2;
                    SyntaxKind::QUESTION_QUESTION
                } else {
                    self.pos += 1;
                    SyntaxKind::QUESTION
                }
            }
            b'=' => match self.peek_at(1) {
                Some(b'=') => {
                    self.pos += 2;
                    SyntaxKind::EQ_EQ
                }
                Some(b'>') => {
                    self.pos += 2;
                    SyntaxKind::FAT_ARROW
                }
                _ => {
                    self.pos += 1;
                    SyntaxKind::EQ
                }
            },
            b'!' => {
                if self.peek_at(1) == Some(b'=') {
                    self.pos += 2;
                    SyntaxKind::BANG_EQ
                } else {
                    self.pos += 1;
                    self.error(
                        "unexpected character '!' (use 'not' for logical negation)",
                        start,
                        self.pos,
                    );
                    SyntaxKind::ERROR_TOKEN
                }
            }
            b'<' => {
                if self.peek_at(1) == Some(b'=') {
                    self.pos += 2;
                    SyntaxKind::LT_EQ
                } else {
                    self.pos += 1;
                    SyntaxKind::LT
                }
            }
            b'>' => {
                if self.peek_at(1) == Some(b'=') {
                    self.pos += 2;
                    SyntaxKind::GT_EQ
                } else {
                    self.pos += 1;
                    SyntaxKind::GT
                }
            }
            b'+' => {
                if self.peek_at(1) == Some(b'=') {
                    self.pos += 2;
                    SyntaxKind::PLUS_EQ
                } else {
                    self.pos += 1;
                    SyntaxKind::PLUS
                }
            }
            b'-' => match self.peek_at(1) {
                Some(b'=') => {
                    self.pos += 2;
                    SyntaxKind::MINUS_EQ
                }
                Some(b'>') => {
                    self.pos += 2;
                    SyntaxKind::ARROW
                }
                _ => {
                    self.pos += 1;
                    SyntaxKind::MINUS
                }
            },
            _ => {
                let ch = self.advance_char();
                self.error(format!("unexpected character '{ch}'"), start, self.pos);
                SyntaxKind::ERROR_TOKEN
            }
        };
        self.emit(kind, start, self.pos);
    }

    fn lex_number_or_duration(&mut self) {
        let start = self.pos;

        // Hexadecimal integer: 0x...
        if self.bytes[start] == b'0' && matches!(self.peek_at(1), Some(b'x' | b'X')) {
            self.pos += 2;
            let digits_start = self.pos;
            let mut has_digit = false;
            while let Some(c) = self.peek() {
                if c.is_ascii_hexdigit() {
                    has_digit = true;
                    self.pos += 1;
                } else if c == b'_' {
                    self.pos += 1;
                } else {
                    break;
                }
            }
            if !has_digit || self.pos == digits_start {
                self.error("expected hexadecimal digits after '0x'", start, self.pos);
            }
            self.emit(SyntaxKind::INT, start, self.pos);
            return;
        }

        // Try DURATION first: one or more <digits><unit> where unit in {ms, s, m, h}
        if let Some(dur_end) = try_scan_duration(self.bytes, start) {
            self.pos = dur_end;
            self.emit(SyntaxKind::DURATION, start, self.pos);
            return;
        }

        // Decimal digits with optional '_'
        while let Some(c) = self.peek() {
            if c.is_ascii_digit() || c == b'_' {
                self.pos += 1;
            } else {
                break;
            }
        }

        // Float only when '.' is followed by an ASCII digit (avoids eating '..' or '.method()')
        if self.peek() == Some(b'.') && self.peek_at(1).is_some_and(|c| c.is_ascii_digit()) {
            self.pos += 1; // '.'
            while let Some(c) = self.peek() {
                if c.is_ascii_digit() || c == b'_' {
                    self.pos += 1;
                } else {
                    break;
                }
            }
            if matches!(self.peek(), Some(b'e' | b'E')) {
                let exp_pos = self.pos;
                self.pos += 1;
                if matches!(self.peek(), Some(b'+' | b'-')) {
                    self.pos += 1;
                }
                let mut has_exp_digit = false;
                while let Some(c) = self.peek() {
                    if c.is_ascii_digit() {
                        has_exp_digit = true;
                        self.pos += 1;
                    } else {
                        break;
                    }
                }
                if !has_exp_digit {
                    self.error(
                        "expected exponent digits in float literal",
                        exp_pos,
                        self.pos,
                    );
                }
            }
            self.emit(SyntaxKind::FLOAT, start, self.pos);
            return;
        }

        self.emit(SyntaxKind::INT, start, self.pos);
    }

    fn lex_in_string(&mut self) {
        let start = self.pos;
        let b = self.bytes[self.pos];

        // Closing quote
        if b == b'"' {
            self.pos += 1;
            self.modes.pop();
            self.emit(SyntaxKind::STRING_END, start, self.pos);
            return;
        }

        // Unescaped newline terminates string recovery without consuming the newline
        if b == b'\n' || (b == b'\r' && self.peek_at(1) == Some(b'\n')) {
            self.modes.pop();
            return;
        }

        // Interpolation opening '{' (single '{', not '{{')
        if b == b'{' && self.peek_at(1) != Some(b'{') {
            self.pos += 1;
            self.emit(SyntaxKind::INTERP_START, start, self.pos);
            self.modes.push(LexMode::Normal { brace_depth: 0 });
            return;
        }

        // Accumulate STRING_TEXT until '"', single '{', newline, or EOF
        while self.pos < self.bytes.len() {
            let c = self.bytes[self.pos];
            if c == b'"' || c == b'\n' || (c == b'\r' && self.peek_at(1) == Some(b'\n')) {
                break;
            }
            if c == b'{' {
                if self.peek_at(1) == Some(b'{') {
                    self.pos += 2;
                    continue;
                }
                break;
            }
            if c == b'}' {
                if self.peek_at(1) == Some(b'}') {
                    self.pos += 2;
                } else {
                    let err_start = self.pos;
                    self.pos += 1;
                    self.error(
                        "unescaped '}' in string literal (use '}}' for a literal brace)",
                        err_start,
                        self.pos,
                    );
                }
                continue;
            }
            if c == b'\\' {
                self.lex_string_escape();
                continue;
            }
            self.advance_char();
        }

        if self.pos > start {
            self.emit(SyntaxKind::STRING_TEXT, start, self.pos);
        }
    }

    fn lex_string_escape(&mut self) {
        let esc_start = self.pos;
        self.pos += 1; // '\'
        let Some(next) = self.peek() else {
            self.error(
                "incomplete escape sequence at end of file",
                esc_start,
                self.pos,
            );
            return;
        };
        if next == b'\n' || (next == b'\r' && self.peek_at(1) == Some(b'\n')) {
            self.error(
                "incomplete escape sequence before end of line",
                esc_start,
                self.pos,
            );
            return;
        }
        match next {
            b'n' | b't' | b'r' | b'"' | b'\\' => {
                self.pos += 1;
            }
            b'u' => {
                self.pos += 1;
                if self.peek() == Some(b'{') {
                    self.pos += 1;
                    let hex_start = self.pos;
                    while let Some(c) = self.peek() {
                        if c.is_ascii_hexdigit() {
                            self.pos += 1;
                        } else {
                            break;
                        }
                    }
                    let hex_len = self.pos - hex_start;
                    if self.peek() == Some(b'}') {
                        self.pos += 1;
                        if hex_len == 0 || hex_len > 6 {
                            self.error(
                                "unicode escape must have 1 to 6 hex digits",
                                esc_start,
                                self.pos,
                            );
                        }
                    } else {
                        self.error("expected '}' to close unicode escape", esc_start, self.pos);
                    }
                } else {
                    self.error("expected '{' after '\\u'", esc_start, self.pos);
                }
            }
            _ => {
                let ch = self.advance_char();
                self.error(
                    format!("unknown escape sequence '\\{ch}'"),
                    esc_start,
                    self.pos,
                );
            }
        }
    }
}

/// Attempts to scan one or more `<digits><unit>` segments starting at `start`,
/// returning the exclusive end byte offset if a valid duration literal starts here.
fn try_scan_duration(bytes: &[u8], start: usize) -> Option<usize> {
    let mut pos = start;
    let mut matched_any = false;

    loop {
        let seg_start = pos;
        while pos < bytes.len() && bytes[pos].is_ascii_digit() {
            pos += 1;
        }
        if pos == seg_start {
            break;
        }

        let unit_len = if bytes.get(pos..pos + 2) == Some(b"ms") {
            2
        } else if matches!(bytes.get(pos), Some(b's' | b'm' | b'h')) {
            1
        } else {
            // Trailing digits without a unit: revert to the end of the previous valid segment
            // ONLY if we already matched a segment — wait: `1m30` should NOT silently split into
            // `1m` + `30` because `30` had no separator, so fail the duration match if digits
            // follow without a unit!
            return None;
        };

        let after_unit = pos + unit_len;
        // Unit must not be immediately followed by an ASCII letter or '_' (e.g. `10max` or `5sec`)
        if bytes
            .get(after_unit)
            .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        {
            return None;
        }

        pos = after_unit;
        matched_any = true;

        // Only continue chaining segments if the next byte is a digit (e.g. `1m30s`)
        if !bytes.get(pos).is_some_and(u8::is_ascii_digit) {
            break;
        }
    }

    matched_any.then_some(pos)
}

fn text_range(start: usize, end: usize) -> TextRange {
    TextRange::new(
        TextSize::try_from(start).expect("source exceeds 4 GiB"),
        TextSize::try_from(end).expect("source exceeds 4 GiB"),
    )
}
