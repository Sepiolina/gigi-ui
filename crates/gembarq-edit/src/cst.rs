//! Small helpers over the lossless CST: token lookup, line geometry and comment attachment.

use gembarq_syntax::{SyntaxKind, SyntaxNode, SyntaxToken, TextRange};
use rowan::NodeOrToken;

/// Byte offset of a `TextSize`/`TextRange` bound as `usize`.
pub(crate) fn off(t: gembarq_syntax::TextSize) -> usize {
    u32::from(t) as usize
}

/// First direct child token of `kind`.
pub(crate) fn token(node: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxToken> {
    node.children_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .find(|t| t.kind() == kind)
}

/// First direct child token that is identifier-like (`IDENT` or a keyword).
pub(crate) fn first_ident(node: &SyntaxNode) -> Option<SyntaxToken> {
    node.children_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .find(|t| t.kind().is_ident_like())
}

/// Direct child identifier-like tokens.
pub(crate) fn idents(node: &SyntaxNode) -> Vec<SyntaxToken> {
    node.children_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .filter(|t| t.kind().is_ident_like())
        .collect()
}

/// First direct child node of `kind`.
pub(crate) fn child(node: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxNode> {
    node.children().find(|c| c.kind() == kind)
}

/// Direct child nodes of `kind`.
pub(crate) fn children(node: &SyntaxNode, kind: SyntaxKind) -> Vec<SyntaxNode> {
    node.children().filter(|c| c.kind() == kind).collect()
}

/// Returns `true` for statement node kinds (`Stmt` in the grammar).
pub(crate) fn is_stmt(kind: SyntaxKind) -> bool {
    matches!(
        kind,
        SyntaxKind::SUB_EVENT
            | SyntaxKind::SET_ACTION
            | SyntaxKind::RESET_ACTION
            | SyntaxKind::LET_ACTION
            | SyntaxKind::GOTO_ACTION
            | SyntaxKind::WAIT_ACTION
            | SyntaxKind::STOP_ACTION
            | SyntaxKind::FOR_ACTION
            | SyntaxKind::MATCH_STMT
            | SyntaxKind::EXPR_ACTION
    )
}

/// Returns `true` for expression node kinds (`Expr` in the grammar).
pub(crate) fn is_expr(kind: SyntaxKind) -> bool {
    matches!(
        kind,
        SyntaxKind::IF_EXPR
            | SyntaxKind::MATCH_EXPR
            | SyntaxKind::BINARY_EXPR
            | SyntaxKind::UNARY_EXPR
            | SyntaxKind::AWAIT_EXPR
            | SyntaxKind::FIELD_EXPR
            | SyntaxKind::CALL_EXPR
            | SyntaxKind::INDEX_EXPR
            | SyntaxKind::PAREN_EXPR
            | SyntaxKind::LITERAL_EXPR
            | SyntaxKind::IDENT_EXPR
            | SyntaxKind::SCOPE_EXPR
            | SyntaxKind::LIST_LIT
            | SyntaxKind::RECORD_LIT
            | SyntaxKind::STRING_LIT
    )
}

/// Statements directly inside a `BLOCK`.
pub(crate) fn block_stmts(block: &SyntaxNode) -> Vec<SyntaxNode> {
    block.children().filter(|c| is_stmt(c.kind())).collect()
}

/// Start of the line containing byte offset `at`.
pub(crate) fn line_start(text: &str, at: usize) -> usize {
    text[..at].rfind('\n').map_or(0, |i| i + 1)
}

/// Offset of the `\n` ending the line containing `at` (or `text.len()`).
pub(crate) fn line_end(text: &str, at: usize) -> usize {
    text[at..].find('\n').map_or(text.len(), |i| at + i)
}

/// `true` if only spaces/tabs sit between the start of the line and `at`.
pub(crate) fn only_ws_before(text: &str, at: usize) -> bool {
    text[line_start(text, at)..at]
        .chars()
        .all(|c| c == ' ' || c == '\t')
}

/// Leading whitespace width (columns; a tab counts as 2) of the line containing `at`.
pub(crate) fn line_indent_cols(text: &str, at: usize) -> usize {
    let ls = line_start(text, at);
    text[ls..]
        .chars()
        .take_while(|c| *c == ' ' || *c == '\t')
        .map(|c| if c == '\t' { 2 } else { 1 })
        .sum()
}

/// Indentation level (2 columns per level) of the line containing `at`.
pub(crate) fn line_level(text: &str, at: usize) -> usize {
    line_indent_cols(text, at).div_ceil(2)
}

/// Column (in chars) of byte offset `at` within its line.
pub(crate) fn column(text: &str, at: usize) -> usize {
    text[line_start(text, at)..at].chars().count()
}

/// `level` indentation as spaces.
pub(crate) fn indent(level: usize) -> String {
    " ".repeat(level * 2)
}

/// Start of the comment lines attached directly above `node` (no blank line in between), or the
/// node's own start. Comments that share a line with earlier code are not attached.
pub(crate) fn attached_start(text: &str, node: &SyntaxNode) -> usize {
    let mut start = off(node.text_range().start());
    let mut el = node.prev_sibling_or_token();
    let mut newlines = 0usize;
    while let Some(e) = el {
        match &e {
            NodeOrToken::Token(t) => match t.kind() {
                SyntaxKind::WHITESPACE => {}
                SyntaxKind::NEWLINE => {
                    newlines += 1;
                    if newlines >= 2 {
                        break;
                    }
                }
                SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT | SyntaxKind::BLOCK_COMMENT => {
                    let s = off(t.text_range().start());
                    if newlines == 0 || !only_ws_before(text, s) {
                        break;
                    }
                    start = s;
                    newlines = 0;
                }
                _ => break,
            },
            NodeOrToken::Node(_) => break,
        }
        el = e.prev_sibling_or_token();
    }
    start
}

/// End of `node` extended over trailing same-line separators (`,` `;`), whitespace and a
/// trailing comment. Does not include the newline.
pub(crate) fn trailing_end(node: &SyntaxNode) -> usize {
    let mut end = off(node.text_range().end());
    let mut el = node.next_sibling_or_token();
    while let Some(e) = el {
        match &e {
            NodeOrToken::Token(t) => match t.kind() {
                SyntaxKind::WHITESPACE => {}
                SyntaxKind::COMMA | SyntaxKind::SEMI => end = off(t.text_range().end()),
                SyntaxKind::LINE_COMMENT | SyntaxKind::BLOCK_COMMENT => {
                    end = off(t.text_range().end());
                    if t.kind() == SyntaxKind::LINE_COMMENT {
                        break;
                    }
                }
                _ => break,
            },
            NodeOrToken::Node(_) => break,
        }
        el = e.next_sibling_or_token();
    }
    end
}

/// `true` if the node's body (between its braces) holds a comment token.
pub(crate) fn has_comment_child(node: &SyntaxNode) -> bool {
    node.children_with_tokens().any(|e| {
        matches!(
            e.kind(),
            SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT | SyntaxKind::BLOCK_COMMENT
        )
    })
}

/// Smallest node of one of `kinds` that contains `range`.
pub(crate) fn enclosing(
    root: &SyntaxNode,
    range: TextRange,
    kinds: &[SyntaxKind],
) -> Option<SyntaxNode> {
    let el = root.covering_element(range);
    let start = match el {
        NodeOrToken::Node(n) => n,
        NodeOrToken::Token(t) => t.parent()?,
    };
    start.ancestors().find(|n| kinds.contains(&n.kind()))
}

/// First node of `kind` in preorder that starts at byte offset `at`.
pub(crate) fn node_at(root: &SyntaxNode, at: usize, kind: SyntaxKind) -> Option<SyntaxNode> {
    root.descendants()
        .find(|n| n.kind() == kind && off(n.text_range().start()) == at)
}
