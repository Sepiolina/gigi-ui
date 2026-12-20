//! Lexer, lossless `rowan` CST, and resilient recursive-descent parser for `.gembarq`.
//!
//! Guarantees:
//! - **Lossless round-trip:** `parse(src).syntax().text().to_string() == src` for every input,
//!   including malformed files, CRLF/LF line endings, comments, and arbitrary UTF-8.
//! - **Resilient recovery:** never panics on invalid or fuzzed inputs; emits structured
//!   [`SyntaxError`] diagnostics with byte spans.

pub mod ast;
pub mod fmt;
mod grammar;
mod lexer;
mod parser;
pub mod report;
mod syntax_kind;

use std::fmt::Write as _;

use rowan::{GreenNode, NodeOrToken};

pub use crate::ast::AstNode;
pub use crate::fmt::{format_node, format_node_at, format_parse, format_source};
pub use crate::lexer::SyntaxError;
pub use crate::report::{primary_errors, syntax_help};
pub use crate::syntax_kind::{GembarqLanguage, SyntaxElement, SyntaxKind, SyntaxNode, SyntaxToken};
pub use rowan::{TextRange, TextSize};

/// Supported `.gembarq` language schema version.
pub const LANG_VERSION: u32 = 1;

/// Returns the crate identifier and language version.
#[must_use]
pub fn crate_info() -> (&'static str, u32) {
    ("gembarq-syntax", LANG_VERSION)
}

/// Result of parsing a `.gembarq` source string into a lossless CST.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Parse {
    green: GreenNode,
    errors: Vec<SyntaxError>,
}

impl Parse {
    /// Returns the immutable red-tree root [`SyntaxNode`] (`SOURCE_FILE`).
    #[must_use]
    pub fn syntax(&self) -> SyntaxNode {
        SyntaxNode::new_root(self.green.clone())
    }

    /// Returns the typed [`ast::SourceFile`] root view over the CST.
    #[must_use]
    pub fn tree(&self) -> ast::SourceFile {
        ast::SourceFile::cast(self.syntax()).expect("root node is always SOURCE_FILE")
    }

    /// Returns the underlying `rowan::GreenNode`.
    #[must_use]
    pub fn green(&self) -> &GreenNode {
        &self.green
    }

    /// Returns all lexical and syntactic errors collected during parsing.
    #[must_use]
    pub fn errors(&self) -> &[SyntaxError] {
        &self.errors
    }

    /// Returns `true` if parsing succeeded with zero errors.
    #[must_use]
    pub fn is_ok(&self) -> bool {
        self.errors.is_empty()
    }

    /// Reconstructs the exact source text from the lossless CST.
    #[must_use]
    pub fn text(&self) -> String {
        self.syntax().text().to_string()
    }

    /// Formats the CST (and any syntax errors) into a deterministic human-readable tree dump,
    /// used by `gembarq-c parse --dump-cst` and golden snapshot tests.
    #[must_use]
    pub fn dump_cst(&self) -> String {
        let mut out = String::new();
        dump_node(&self.syntax(), 0, &mut out);
        if !self.errors.is_empty() {
            out.push_str("--- errors ---\n");
            for err in &self.errors {
                let start: u32 = err.range.start().into();
                let end: u32 = err.range.end().into();
                let _ = writeln!(out, "{start}..{end}: {}", err.message);
            }
        }
        out
    }
}

/// Parses `.gembarq` source text into a lossless `rowan` CST.
#[must_use]
pub fn parse(src: &str) -> Parse {
    let (tokens, lex_errors) = lexer::lex(src);
    let mut p = parser::Parser::new(tokens, lex_errors, src.len());
    grammar::source_file(&mut p);
    let (green, errors) = p.finish();
    Parse { green, errors }
}

fn dump_node(node: &SyntaxNode, indent: usize, out: &mut String) {
    let range = node.text_range();
    let start: u32 = range.start().into();
    let end: u32 = range.end().into();
    let _ = writeln!(
        out,
        "{:indent$}{:?}@{start}..{end}",
        "",
        node.kind(),
        indent = indent
    );
    for child in node.children_with_tokens() {
        match child {
            NodeOrToken::Node(n) => dump_node(&n, indent + 2, out),
            NodeOrToken::Token(t) => {
                let tr = t.text_range();
                let ts: u32 = tr.start().into();
                let te: u32 = tr.end().into();
                let _ = writeln!(
                    out,
                    "{:indent$}{:?}@{ts}..{te} {:?}",
                    "",
                    t.kind(),
                    t.text(),
                    indent = indent + 2
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_language_version() {
        assert_eq!(crate_info(), ("gembarq-syntax", 1));
    }

    #[test]
    fn minimal_app_parses_without_errors() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n";
        let parsed = parse(src);
        assert!(parsed.is_ok(), "unexpected errors: {:?}", parsed.errors());
        assert_eq!(parsed.text(), src);
    }

    #[test]
    fn string_interpolation_nesting_roundtrips() {
        let src = concat!(
            "app \"Interp\" version \"0.1.0\" start Main\n",
            "station Main {\n",
            "  local {\n",
            "    s: String = \"outer {\"inner {1 + 2}\"} {{escaped}} ไทย\"\n",
            "  }\n",
            "}\n",
        );
        let parsed = parse(src);
        assert!(parsed.is_ok(), "unexpected errors: {:?}", parsed.errors());
        assert_eq!(parsed.text(), src);
    }

    #[test]
    fn newline_stops_binary_operator_outside_delims() {
        let src = concat!(
            "app \"NL\" version \"0.1.0\" start Main\n",
            "station Main {\n",
            "  local { x: Int = 0 }\n",
            "  events {\n",
            "    on station.enter {\n",
            "      set local.x = 1\n",
            "      -2\n",
            "    }\n",
            "  }\n",
            "}\n",
        );
        let parsed = parse(src);
        assert!(parsed.is_ok(), "unexpected errors: {:?}", parsed.errors());
        assert_eq!(parsed.text(), src);
        let dump = parsed.dump_cst();
        assert!(dump.contains("SET_ACTION"));
        assert!(dump.contains("EXPR_ACTION"));
        assert!(dump.contains("UNARY_EXPR"));
    }
}
