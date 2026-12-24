//! Recursive-descent grammar rules for `.gembarq` (RFC-001 §5.4).

pub(crate) mod decls;
pub(crate) mod events;
pub(crate) mod exprs;

use crate::parser::Parser;
use crate::syntax_kind::SyntaxKind;

/// Parses a complete `.gembarq` source file into a `SOURCE_FILE` root CST node.
pub(crate) fn source_file(p: &mut Parser<'_>) {
    p.start_root(SyntaxKind::SOURCE_FILE);

    p.eat_trivia_before_item();
    if p.at(SyntaxKind::APP_KW) {
        app_header(p);
    } else if !p.at_eof() {
        p.error("expected 'app' header at start of file");
    }

    while !p.at_eof() {
        p.eat_trivia_before_item();
        if p.at_eof() {
            break;
        }
        let before = p.pos();
        match p.current() {
            SyntaxKind::ENUM_KW => decls::enum_decl(p),
            SyntaxKind::TYPE_KW => decls::type_decl(p),
            SyntaxKind::CONFIG_KW => decls::config_block(p),
            SyntaxKind::GLOBAL_KW => decls::global_block(p),
            SyntaxKind::API_KW => decls::api_decl(p),
            SyntaxKind::BEHAVIORS_KW => decls::behaviors_block(p),
            SyntaxKind::EVENTS_KW => events::events_block(p),
            SyntaxKind::STATION_KW => decls::station_decl(p),
            SyntaxKind::IDENT if p.at_contextual("language") => decls::language_decl(p),
            SyntaxKind::APP_KW => {
                p.error("duplicate 'app' header");
                app_header(p);
            }
            _ => p.bump_error("expected top-level declaration"),
        }
        if p.pos() == before {
            p.bump_error("unexpected token");
        }
    }

    p.eat_trivia();
    p.finish_node();
}

/// `AppHeader = "app" STRING "version" STRING "start" IDENT [ MetaBlock ]`
fn app_header(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::APP_HEADER);
    p.expect(SyntaxKind::APP_KW);
    if p.at(SyntaxKind::STRING_START) {
        exprs::string_lit(p);
    } else {
        p.error("expected app name string literal");
    }
    p.expect(SyntaxKind::VERSION_KW);
    if p.at(SyntaxKind::STRING_START) {
        exprs::string_lit(p);
    } else {
        p.error("expected version string literal");
    }
    p.expect(SyntaxKind::START_KW);
    p.expect_ident();
    if p.at(SyntaxKind::L_BRACE) {
        meta_block(p);
    }
    p.finish_node();
}

/// `MetaBlock = "{" { IDENT "=" Literal Terminator } "}"`
fn meta_block(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::META_BLOCK);
    p.expect(SyntaxKind::L_BRACE);
    while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
        p.eat_trivia_before_item();
        if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
            break;
        }
        let before = p.pos();
        if p.current().is_ident_like() {
            p.start_node(SyntaxKind::META_ENTRY);
            p.bump();
            p.expect(SyntaxKind::EQ);
            exprs::literal(p);
            p.eat_terminator();
            p.finish_node();
        } else {
            p.bump_error("expected metadata key");
        }
        if p.pos() == before {
            p.bump_error("unexpected token in app metadata block");
        }
    }
    p.eat_trivia();
    p.expect(SyntaxKind::R_BRACE);
    p.finish_node();
}

/// Parses a dotted path (`IDENT { "." ident_like }`).
pub(crate) fn path(p: &mut Parser<'_>) {
    p.eat_trivia();
    p.start_node(SyntaxKind::PATH);
    p.expect_ident();
    while p.at(SyntaxKind::DOT) {
        p.bump();
        p.expect_ident_like();
    }
    p.finish_node();
}
