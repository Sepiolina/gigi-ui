//! Expressions (Pratt / precedence climbing), string interpolation, literals, and patterns.

use crate::grammar::path;
use crate::parser::Parser;
use crate::syntax_kind::SyntaxKind;

/// Returns `true` if `kind` can begin an expression.
pub(crate) fn can_start_expr(kind: SyntaxKind) -> bool {
    matches!(
        kind,
        SyntaxKind::IF_KW
            | SyntaxKind::MATCH_KW
            | SyntaxKind::NOT_KW
            | SyntaxKind::MINUS
            | SyntaxKind::AWAIT_KW
            | SyntaxKind::INT
            | SyntaxKind::FLOAT
            | SyntaxKind::DURATION
            | SyntaxKind::STRING_START
            | SyntaxKind::TRUE_KW
            | SyntaxKind::FALSE_KW
            | SyntaxKind::NONE_KW
            | SyntaxKind::IDENT
            | SyntaxKind::GLOBAL_KW
            | SyntaxKind::LOCAL_KW
            | SyntaxKind::CONFIG_KW
            | SyntaxKind::L_PAREN
            | SyntaxKind::L_BRACKET
            | SyntaxKind::L_BRACE
    )
}

/// Parses an expression allowing top-level record literals.
pub(crate) fn expr(p: &mut Parser<'_>) {
    expr_with_opts(p, true);
}

/// Parses an expression forbidding a top-level bare record literal (`when x {`, `match x {`, `for x in y {`).
pub(crate) fn expr_no_record(p: &mut Parser<'_>) {
    expr_with_opts(p, false);
}

fn expr_with_opts(p: &mut Parser<'_>, allow_record: bool) {
    if !p.enter_recursion() {
        return;
    }
    match p.current() {
        SyntaxKind::IF_KW => if_expr(p, allow_record),
        SyntaxKind::MATCH_KW => match_expr(p),
        _ => expr_bp(p, 0, allow_record),
    }
    p.leave_recursion();
}

/// `IfExpr = "if" Expr "then" Expr "else" Expr`
fn if_expr(p: &mut Parser<'_>, allow_record: bool) {
    p.start_node(SyntaxKind::IF_EXPR);
    p.expect(SyntaxKind::IF_KW);
    expr_with_opts(p, true);
    p.expect(SyntaxKind::THEN_KW);
    expr_with_opts(p, true);
    p.expect(SyntaxKind::ELSE_KW);
    expr_with_opts(p, allow_record);
    p.finish_node();
}

/// `MatchExpr = "match" ExprNoRecord "{" Pattern "=>" Expr { "," Pattern "=>" Expr } [ "," ] "}"`
fn match_expr(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::MATCH_EXPR);
    p.expect(SyntaxKind::MATCH_KW);
    expr_no_record(p);
    if p.expect(SyntaxKind::L_BRACE) {
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            p.start_node(SyntaxKind::MATCH_EXPR_ARM);
            pattern(p);
            if p.expect(SyntaxKind::FAT_ARROW) {
                expr_with_opts(p, true);
            }
            p.finish_node();
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_BRACE) && !p.at_eof() {
                // Allow newline-separated arms resiliently, but report missing comma if on same line.
                if !p.has_newline_before_current() {
                    p.error("expected ',' or '}' after match arm");
                }
            }
            if p.pos() == before {
                p.bump_error("unexpected token in match expression");
            }
        }
        p.leave_delim();
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// Precedence-climbing expression parser (RFC-001 §5.4).
fn expr_bp(p: &mut Parser<'_>, min_bp: u8, allow_record: bool) {
    let cp = p.checkpoint();

    // Prefix operators: not, -, await
    match p.current() {
        SyntaxKind::NOT_KW => {
            p.start_node(SyntaxKind::UNARY_EXPR);
            p.bump();
            expr_bp(p, 6, allow_record);
            p.finish_node();
        }
        SyntaxKind::MINUS => {
            p.start_node(SyntaxKind::UNARY_EXPR);
            p.bump();
            expr_bp(p, 16, allow_record);
            p.finish_node();
        }
        SyntaxKind::AWAIT_KW => {
            p.start_node(SyntaxKind::AWAIT_EXPR);
            p.bump();
            expr_bp(p, 16, allow_record);
            p.finish_node();
        }
        _ => {
            primary(p, allow_record);
            postfix(p, cp);
        }
    }

    // Infix operators
    let mut prev_was_cmp = false;
    loop {
        if !p.can_continue_expr_op() {
            break;
        }
        let Some((l_bp, r_bp, is_cmp)) = infix_binding_power(p.current()) else {
            break;
        };
        if l_bp < min_bp {
            break;
        }
        if is_cmp && prev_was_cmp {
            p.error("comparison operators cannot be chained");
            break;
        }
        p.start_node_at(cp, SyntaxKind::BINARY_EXPR);
        p.bump();
        expr_bp(p, r_bp, allow_record);
        p.finish_node();
        prev_was_cmp = is_cmp;
    }
}

/// Returns `(left_bp, right_bp, is_comparison)` for binary operators.
fn infix_binding_power(kind: SyntaxKind) -> Option<(u8, u8, bool)> {
    match kind {
        SyntaxKind::OR_KW => Some((2, 3, false)),
        SyntaxKind::AND_KW => Some((4, 5, false)),
        SyntaxKind::EQ_EQ
        | SyntaxKind::BANG_EQ
        | SyntaxKind::LT
        | SyntaxKind::LT_EQ
        | SyntaxKind::GT
        | SyntaxKind::GT_EQ => Some((7, 8, true)),
        // Right-associative `??`
        SyntaxKind::QUESTION_QUESTION => Some((10, 9, false)),
        SyntaxKind::PLUS | SyntaxKind::MINUS => Some((12, 13, false)),
        SyntaxKind::STAR | SyntaxKind::SLASH | SyntaxKind::PERCENT => Some((14, 15, false)),
        _ => None,
    }
}

/// `Postfix = Primary { "." ident_like | "(" args ")" | "[" expr "]" }`
fn postfix(p: &mut Parser<'_>, cp: rowan::Checkpoint) {
    loop {
        if !p.can_continue_expr_op() {
            break;
        }
        match p.current() {
            SyntaxKind::DOT => {
                p.start_node_at(cp, SyntaxKind::FIELD_EXPR);
                p.bump();
                p.expect_ident_like();
                p.finish_node();
            }
            SyntaxKind::L_PAREN => {
                p.start_node_at(cp, SyntaxKind::CALL_EXPR);
                call_arg_list(p);
                p.finish_node();
            }
            SyntaxKind::L_BRACKET => {
                p.start_node_at(cp, SyntaxKind::INDEX_EXPR);
                p.bump();
                p.enter_delim();
                expr_with_opts(p, true);
                p.leave_delim();
                p.expect(SyntaxKind::R_BRACKET);
                p.finish_node();
            }
            _ => break,
        }
    }
}

fn call_arg_list(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::CALL_ARG_LIST);
    p.expect(SyntaxKind::L_PAREN);
    p.enter_delim();
    while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
        let before = p.pos();
        expr_with_opts(p, true);
        if !p.eat(SyntaxKind::COMMA) {
            break;
        }
        if p.pos() == before {
            p.bump_error("unexpected token in call argument list");
        }
    }
    p.leave_delim();
    p.expect(SyntaxKind::R_PAREN);
    p.finish_node();
}

fn primary(p: &mut Parser<'_>, allow_record: bool) {
    match p.current() {
        SyntaxKind::INT
        | SyntaxKind::FLOAT
        | SyntaxKind::DURATION
        | SyntaxKind::TRUE_KW
        | SyntaxKind::FALSE_KW
        | SyntaxKind::NONE_KW => {
            p.start_node(SyntaxKind::LITERAL_EXPR);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::STRING_START => string_lit(p),
        SyntaxKind::IDENT => {
            p.start_node(SyntaxKind::IDENT_EXPR);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::GLOBAL_KW | SyntaxKind::LOCAL_KW | SyntaxKind::CONFIG_KW => {
            p.start_node(SyntaxKind::SCOPE_EXPR);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::L_PAREN => {
            p.start_node(SyntaxKind::PAREN_EXPR);
            p.bump();
            p.enter_delim();
            expr_with_opts(p, true);
            p.leave_delim();
            p.expect(SyntaxKind::R_PAREN);
            p.finish_node();
        }
        SyntaxKind::L_BRACKET => list_lit(p),
        SyntaxKind::L_BRACE if allow_record => record_lit(p),
        SyntaxKind::ERROR_TOKEN => {
            // Lexer already emitted a diagnostic for ERROR_TOKEN; consume it cleanly.
            p.start_node(SyntaxKind::ERROR);
            p.bump();
            p.finish_node();
        }
        _ => {
            p.error("expected expression");
        }
    }
}

/// Parses a scalar or string literal (used in `MetaBlock` and `ConfigBlock`).
pub(crate) fn literal(p: &mut Parser<'_>) {
    match p.current() {
        SyntaxKind::INT
        | SyntaxKind::FLOAT
        | SyntaxKind::DURATION
        | SyntaxKind::TRUE_KW
        | SyntaxKind::FALSE_KW
        | SyntaxKind::NONE_KW => {
            p.start_node(SyntaxKind::LITERAL_EXPR);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::MINUS if matches!(p.nth(1), SyntaxKind::INT | SyntaxKind::FLOAT) => {
            p.start_node(SyntaxKind::UNARY_EXPR);
            p.bump();
            p.start_node(SyntaxKind::LITERAL_EXPR);
            p.bump();
            p.finish_node();
            p.finish_node();
        }
        SyntaxKind::STRING_START => string_lit(p),
        _ => p.error("expected literal"),
    }
}

/// Parses a string literal with optional nested `{ expr }` interpolations.
pub(crate) fn string_lit(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::STRING_LIT);
    if p.raw_current() != SyntaxKind::STRING_START {
        p.error("expected string literal");
        p.finish_node();
        return;
    }
    let str_start = p.current_range().start();
    p.bump_raw(); // '"'

    let mut closed = false;
    while p.raw_current() != SyntaxKind::EOF {
        match p.raw_current() {
            SyntaxKind::STRING_END => {
                p.bump_raw();
                closed = true;
                break;
            }
            SyntaxKind::STRING_TEXT => {
                p.bump_raw();
            }
            SyntaxKind::INTERP_START => {
                p.start_item_node(SyntaxKind::STRING_INTERP);
                p.bump_raw(); // '{'
                p.enter_delim();
                if p.current() != SyntaxKind::INTERP_END && !p.at_eof() {
                    expr_with_opts(p, true);
                } else {
                    p.error("expected expression inside string interpolation");
                }
                p.leave_delim();
                p.eat_trivia();
                if p.raw_current() == SyntaxKind::INTERP_END {
                    p.bump_raw();
                } else {
                    p.error("expected '}' to close string interpolation");
                    p.skip_interpolation();
                    if p.raw_current() == SyntaxKind::INTERP_END {
                        p.bump_raw();
                    }
                }
                p.finish_node();
            }
            _ => break,
        }
    }

    if !closed {
        let range = rowan::TextRange::new(str_start, p.prev_end());
        p.error_at("unterminated string literal", range);
    }
    p.finish_node();
}

/// `ListLit = "[" [ Expr { "," Expr } [ "," ] ] "]"`
fn list_lit(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::LIST_LIT);
    p.expect(SyntaxKind::L_BRACKET);
    p.enter_delim();
    while !p.at_eof() && !p.at(SyntaxKind::R_BRACKET) {
        let before = p.pos();
        expr_with_opts(p, true);
        if !p.eat(SyntaxKind::COMMA) {
            break;
        }
        if p.pos() == before {
            p.bump_error("unexpected token in list literal");
        }
    }
    p.leave_delim();
    p.expect(SyntaxKind::R_BRACKET);
    p.finish_node();
}

/// `RecordLit = "{" [ RecordEntry { "," RecordEntry } [ "," ] ] "}"`
pub(crate) fn record_lit(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::RECORD_LIT);
    p.expect(SyntaxKind::L_BRACE);
    p.enter_delim();
    while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
        p.eat_trivia_before_item();
        if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
            break;
        }
        let before = p.pos();
        if p.current().is_ident_like() || p.at(SyntaxKind::STRING_START) {
            p.start_node(SyntaxKind::RECORD_ENTRY);
            if p.at(SyntaxKind::STRING_START) {
                string_lit(p);
            } else {
                p.bump();
            }
            p.expect(SyntaxKind::COLON);
            expr_with_opts(p, true);
            p.finish_node();
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_BRACE) && !p.at_eof() {
                p.error("expected ',' or '}' after record entry");
            }
        } else {
            p.bump_error("expected record field name or string key");
        }
        if p.pos() == before {
            p.bump_error("unexpected token in record literal");
        }
    }
    p.leave_delim();
    p.eat_trivia();
    p.expect(SyntaxKind::R_BRACE);
    p.finish_node();
}

/// `Pattern = PatAtom { "|" PatAtom }`
pub(crate) fn pattern(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    let cp = p.checkpoint();
    pat_atom(p);
    if p.at(SyntaxKind::PIPE) {
        p.start_node_at(cp, SyntaxKind::OR_PAT);
        while p.eat(SyntaxKind::PIPE) {
            pat_atom(p);
        }
        p.finish_node();
    }
    p.leave_recursion();
}

fn pat_atom(p: &mut Parser<'_>) {
    match p.current() {
        SyntaxKind::IDENT if p.current_text() == "_" => {
            p.start_node(SyntaxKind::WILDCARD_PAT);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::INT => {
            if matches!(p.nth(1), SyntaxKind::DOT_DOT | SyntaxKind::DOT_DOT_EQ) {
                p.start_node(SyntaxKind::RANGE_PAT);
                p.bump(); // start INT
                p.bump(); // '..' or '..='
                if p.at(SyntaxKind::INT) {
                    p.bump();
                } else {
                    p.error("expected integer literal for range end");
                }
                p.finish_node();
            } else {
                p.start_node(SyntaxKind::LITERAL_PAT);
                p.bump();
                p.finish_node();
            }
        }
        SyntaxKind::MINUS if matches!(p.nth(1), SyntaxKind::INT | SyntaxKind::FLOAT) => {
            p.start_node(SyntaxKind::LITERAL_PAT);
            p.bump();
            p.bump();
            p.finish_node();
        }
        SyntaxKind::FLOAT
        | SyntaxKind::DURATION
        | SyntaxKind::TRUE_KW
        | SyntaxKind::FALSE_KW
        | SyntaxKind::NONE_KW => {
            p.start_node(SyntaxKind::LITERAL_PAT);
            p.bump();
            p.finish_node();
        }
        SyntaxKind::STRING_START => {
            p.start_node(SyntaxKind::LITERAL_PAT);
            string_lit(p);
            p.finish_node();
        }
        SyntaxKind::IDENT => {
            if matches!(p.nth(1), SyntaxKind::DOT | SyntaxKind::L_PAREN) {
                p.start_node(SyntaxKind::VARIANT_PAT);
                path(p);
                if p.at(SyntaxKind::L_PAREN) {
                    p.start_node(SyntaxKind::PAT_ARG_LIST);
                    p.bump();
                    p.enter_delim();
                    while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
                        let before = p.pos();
                        pattern(p);
                        if !p.eat(SyntaxKind::COMMA) {
                            break;
                        }
                        if p.pos() == before {
                            p.bump_error("unexpected token in pattern arguments");
                        }
                    }
                    p.leave_delim();
                    p.expect(SyntaxKind::R_PAREN);
                    p.finish_node();
                }
                p.finish_node();
            } else {
                p.start_node(SyntaxKind::IDENT_PAT);
                p.bump();
                p.finish_node();
            }
        }
        _ => {
            p.error("expected pattern");
        }
    }
}
