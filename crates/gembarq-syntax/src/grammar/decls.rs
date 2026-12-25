//! Declarations: types, enums, config, global/local state, APIs, behaviors, stations, layouts.

use crate::grammar::{events, exprs, path};
use crate::parser::Parser;
use crate::syntax_kind::SyntaxKind;

/// `EnumDecl = "enum" IDENT "{" Variant { "," Variant } [ "," ] "}"`
pub(crate) fn enum_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::ENUM_DECL);
    p.expect(SyntaxKind::ENUM_KW);
    p.expect_ident();
    if p.expect(SyntaxKind::L_BRACE) {
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT) {
                p.start_node(SyntaxKind::ENUM_VARIANT);
                p.bump();
                if p.eat(SyntaxKind::EQ) {
                    if p.at(SyntaxKind::STRING_START) {
                        exprs::string_lit(p);
                    } else {
                        p.error("expected string literal for enum wire value");
                    }
                }
                p.finish_node();
                if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_BRACE) && !p.at_eof() {
                    p.error("expected ',' or '}' after enum variant");
                }
            } else {
                p.bump_error("expected enum variant name");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in enum");
            }
        }
        p.leave_delim();
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `LanguageDecl = "language" IDENT "{" { STRING "=" STRING Terminator } "}"` (A-68)
///
/// `language` is a contextual keyword: it stays free to use as a name everywhere else.
pub(crate) fn language_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::LANGUAGE_DECL);
    p.expect(SyntaxKind::IDENT); // 'language'
    p.expect_ident_like();
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::STRING_START) {
                p.start_item_node(SyntaxKind::TEXT_ENTRY);
                exprs::string_lit(p);
                p.expect(SyntaxKind::EQ);
                if p.at(SyntaxKind::STRING_START) {
                    exprs::string_lit(p);
                } else {
                    p.error("expected the translation in quotes");
                }
                p.eat_terminator();
                p.finish_node();
            } else {
                p.bump_error("expected a text of the app in quotes");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in language block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `TypeDecl = "type" IDENT "=" TypeExpr Terminator`
pub(crate) fn type_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::TYPE_DECL);
    p.expect(SyntaxKind::TYPE_KW);
    p.expect_ident();
    p.expect(SyntaxKind::EQ);
    type_expr(p);
    p.eat_terminator();
    p.finish_node();
}

/// `TypeExpr = ( TypeRef | RecordType ) [ "?" ]`
pub(crate) fn type_expr(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    let cp = p.checkpoint();
    match p.current() {
        SyntaxKind::L_BRACE => record_type(p),
        SyntaxKind::IDENT => type_ref(p),
        _ => {
            p.error("expected type");
            p.leave_recursion();
            return;
        }
    }
    while p.at(SyntaxKind::QUESTION) {
        p.start_node_at(cp, SyntaxKind::OPT_TYPE);
        p.bump();
        p.finish_node();
    }
    p.leave_recursion();
}

fn type_ref(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::TYPE_REF);
    path(p);
    if p.at(SyntaxKind::LT) {
        p.start_node(SyntaxKind::TYPE_ARG_LIST);
        p.bump(); // '<'
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::GT) {
            let before = p.pos();
            type_expr(p);
            if !p.eat(SyntaxKind::COMMA) {
                break;
            }
            if p.pos() == before {
                p.bump_error("unexpected token in type argument list");
            }
        }
        p.leave_delim();
        p.expect(SyntaxKind::GT);
        p.finish_node();
    }
    p.finish_node();
}

/// `[ "as" STRING ]`: the name the server uses.
fn wire_name(p: &mut Parser<'_>) {
    if p.eat(SyntaxKind::AS_KW) {
        if p.at(SyntaxKind::STRING_START) {
            exprs::string_lit(p);
        } else {
            p.error("expected string literal after 'as'");
        }
    }
}

fn record_type(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::RECORD_TYPE);
    p.expect(SyntaxKind::L_BRACE);
    p.enter_delim();
    while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
        p.eat_trivia_before_item();
        if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
            break;
        }
        let before = p.pos();
        if p.current().is_ident_like() {
            p.start_node(SyntaxKind::FIELD_TYPE);
            p.bump();
            wire_name(p);
            p.expect(SyntaxKind::COLON);
            type_expr(p);
            p.finish_node();
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_BRACE) && !p.at_eof() {
                p.error("expected ',' or '}' after record field");
            }
        } else {
            p.bump_error("expected record field name");
        }
        if p.pos() == before {
            p.bump_error("unexpected token in record type");
        }
    }
    p.leave_delim();
    p.eat_trivia();
    p.expect(SyntaxKind::R_BRACE);
    p.finish_node();
}

/// `ConfigBlock = "config" "{" { IDENT ":" TypeExpr [ "=" Literal ] Terminator } "}"`
pub(crate) fn config_block(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::CONFIG_BLOCK);
    p.expect(SyntaxKind::CONFIG_KW);
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT)
                || (p.current().is_ident_like() && p.nth(1) == SyntaxKind::COLON)
            {
                p.start_item_node(SyntaxKind::CONFIG_FIELD);
                p.bump();
                p.expect(SyntaxKind::COLON);
                type_expr(p);
                if p.eat(SyntaxKind::EQ) {
                    exprs::literal(p);
                }
                p.eat_terminator();
                p.finish_node();
            } else {
                p.bump_error("expected config field name");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in config block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `GlobalBlock = "global" "{" { StateField } "}"`
pub(crate) fn global_block(p: &mut Parser<'_>) {
    state_block(p, SyntaxKind::GLOBAL_BLOCK, SyntaxKind::GLOBAL_KW);
}

/// `LocalBlock = "local" "{" { StateField } "}"`
pub(crate) fn local_block(p: &mut Parser<'_>) {
    state_block(p, SyntaxKind::LOCAL_BLOCK, SyntaxKind::LOCAL_KW);
}

fn state_block(p: &mut Parser<'_>, node_kind: SyntaxKind, kw: SyntaxKind) {
    p.start_item_node(node_kind);
    p.expect(kw);
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT)
                || (p.current().is_ident_like() && p.nth(1) == SyntaxKind::COLON)
            {
                state_field(p);
            } else {
                p.bump_error("expected state field declaration");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in state block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `StateField = IDENT ":" TypeExpr "=" Expr [ WritableBy ] Terminator`
fn state_field(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::STATE_FIELD);
    p.bump();
    p.expect(SyntaxKind::COLON);
    type_expr(p);
    p.expect(SyntaxKind::EQ);
    exprs::expr(p);
    if p.at(SyntaxKind::WRITABLE_BY_KW) {
        writable_by(p);
    }
    p.eat_terminator();
    p.finish_node();
}

/// `WritableBy = "writable_by" "[" ScopeRef { "," ScopeRef } [ "," ] "]"`
fn writable_by(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::WRITABLE_BY);
    p.expect(SyntaxKind::WRITABLE_BY_KW);
    if p.expect(SyntaxKind::L_BRACKET) {
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACKET) {
            let before = p.pos();
            if p.at(SyntaxKind::AT) {
                p.start_node(SyntaxKind::SCOPE_REF);
                p.bump();
                if p.at(SyntaxKind::APP_KW) {
                    p.bump();
                } else {
                    p.error("expected 'app' after '@'");
                }
                p.finish_node();
            } else if p.at(SyntaxKind::IDENT) {
                p.start_node(SyntaxKind::SCOPE_REF);
                p.bump();
                p.finish_node();
            } else {
                p.bump_error("expected station name or '@app'");
            }
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_BRACKET) && !p.at_eof() {
                p.error("expected ',' or ']' in writable_by list");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in writable_by list");
            }
        }
        p.leave_delim();
        p.expect(SyntaxKind::R_BRACKET);
    }
    p.finish_node();
}

/// `ApiDecl = "api" IDENT "{" { ApiSetting } { Endpoint } "}"`
pub(crate) fn api_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::API_DECL);
    p.expect(SyntaxKind::API_KW);
    p.expect_ident();
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if at_http_method(p) && p.nth(1) != SyntaxKind::EQ {
                endpoint_decl(p);
            } else if p.current().is_ident_like() {
                api_setting(p);
            } else {
                p.bump_error("expected API setting or endpoint declaration");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in api block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

fn at_http_method(p: &Parser<'_>) -> bool {
    p.current() == SyntaxKind::IDENT
        && matches!(
            p.current_text(),
            "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "SSE"
        )
}

fn at_body_mode(p: &Parser<'_>) -> bool {
    p.current() == SyntaxKind::IDENT && matches!(p.current_text(), "json" | "multipart" | "form")
}

fn at_param_kind(p: &Parser<'_>) -> bool {
    p.current() == SyntaxKind::IDENT
        && matches!(
            p.current_text(),
            "path" | "query" | "header" | "body" | "part"
        )
        && p.nth(1).is_ident_like()
        && matches!(p.nth(2), SyntaxKind::COLON | SyntaxKind::AS_KW)
}

fn api_setting(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::API_SETTING);
    p.expect_ident_like();
    p.expect(SyntaxKind::EQ);
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

/// `Endpoint = HttpMethod IDENT "(" [ Param... ] ")" STRING [ BodyMode ] "->" TypeExpr [ "{" ApiSetting* "}" ] Terminator`
fn endpoint_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::ENDPOINT_DECL);
    p.bump(); // HttpMethod
    p.expect_ident_like();
    if p.at(SyntaxKind::L_PAREN) {
        p.start_node(SyntaxKind::PARAM_LIST);
        p.bump();
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
            let before = p.pos();
            if p.current().is_ident_like() {
                p.start_node(SyntaxKind::PARAM);
                if at_param_kind(p) {
                    p.bump();
                }
                p.expect_ident_like();
                wire_name(p);
                p.expect(SyntaxKind::COLON);
                type_expr(p);
                p.finish_node();
                if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_PAREN) && !p.at_eof() {
                    p.error("expected ',' or ')' after parameter");
                }
            } else {
                p.bump_error("expected endpoint parameter");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in endpoint parameter list");
            }
        }
        p.leave_delim();
        p.expect(SyntaxKind::R_PAREN);
        p.finish_node();
    } else {
        p.error("expected '(' for endpoint parameter list");
    }

    if p.at(SyntaxKind::STRING_START) {
        exprs::string_lit(p);
    } else {
        p.error("expected endpoint path string literal");
    }

    if at_body_mode(p) {
        p.bump();
    }

    p.expect(SyntaxKind::ARROW);
    type_expr(p);

    if p.at(SyntaxKind::L_BRACE) {
        endpoint_settings(p);
    }

    p.eat_terminator();
    p.finish_node();
}

fn endpoint_settings(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::ENDPOINT_SETTINGS);
    p.expect(SyntaxKind::L_BRACE);
    while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
        p.eat_trivia_before_item();
        if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
            break;
        }
        let before = p.pos();
        if p.current().is_ident_like() {
            api_setting(p);
        } else {
            p.bump_error("expected endpoint setting");
        }
        if p.pos() == before {
            p.bump_error("unexpected token in endpoint settings");
        }
    }
    p.eat_trivia();
    p.expect(SyntaxKind::R_BRACE);
    p.finish_node();
}

/// `BehaviorsBlock = "behaviors" "{" { BehaviorInst } "}"`
pub(crate) fn behaviors_block(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::BEHAVIORS_BLOCK);
    p.expect(SyntaxKind::BEHAVIORS_KW);
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT) {
                p.start_node(SyntaxKind::BEHAVIOR_INST);
                p.bump(); // Behavior kind
                p.expect_ident(); // Instance name
                if p.at(SyntaxKind::L_BRACE) {
                    exprs::record_lit(p);
                }
                p.eat_terminator();
                p.finish_node();
            } else {
                p.bump_error("expected behavior declaration");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in behaviors block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `StationDecl = "station" IDENT "{" { StationItem } "}"`
pub(crate) fn station_decl(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::STATION_DECL);
    p.expect(SyntaxKind::STATION_KW);
    p.expect_ident();
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            match p.current() {
                SyntaxKind::TITLE_KW => title_item(p),
                SyntaxKind::LOCAL_KW => local_block(p),
                SyntaxKind::LAYOUT_KW => layout_block(p),
                SyntaxKind::BEHAVIORS_KW => behaviors_block(p),
                SyntaxKind::EVENTS_KW => events::events_block(p),
                _ => p.bump_error(
                    "expected station item ('title', 'local', 'layout', 'behaviors', or 'events')",
                ),
            }
            if p.pos() == before {
                p.bump_error("unexpected token in station");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

fn title_item(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::TITLE_ITEM);
    p.expect(SyntaxKind::TITLE_KW);
    p.expect(SyntaxKind::EQ);
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

/// `LayoutBlock = "layout" "{" { Widget } "}"`
fn layout_block(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::LAYOUT_BLOCK);
    p.expect(SyntaxKind::LAYOUT_KW);
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT) {
                widget(p);
            } else {
                p.bump_error("expected widget");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in layout block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `Widget = IDENT [ "#" IDENT ] [ "(" Arg* ")" ] [ "{" Widget* "}" ] Terminator`
fn widget(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    p.start_item_node(SyntaxKind::WIDGET);
    p.expect_ident();

    if p.at(SyntaxKind::HASH) {
        p.start_node(SyntaxKind::WIDGET_ID);
        p.bump();
        p.expect_ident_like();
        p.finish_node();
    }

    if p.at(SyntaxKind::L_PAREN) {
        p.start_node(SyntaxKind::ARG_LIST);
        p.bump();
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_PAREN) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.current().is_ident_like() {
                p.start_node(SyntaxKind::ARG);
                p.bump();
                p.expect(SyntaxKind::COLON);
                exprs::expr(p);
                p.finish_node();
                if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_PAREN) && !p.at_eof() {
                    p.error("expected ',' or ')' after widget argument");
                }
            } else {
                p.bump_error("expected widget argument name");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in widget argument list");
            }
        }
        p.leave_delim();
        p.eat_trivia();
        p.expect(SyntaxKind::R_PAREN);
        p.finish_node();
    }

    if p.at(SyntaxKind::L_BRACE) {
        p.start_node(SyntaxKind::WIDGET_CHILDREN);
        p.bump();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::IDENT) {
                widget(p);
            } else {
                p.bump_error("expected child widget");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in widget children");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
        p.finish_node();
    }

    p.eat_terminator();
    p.finish_node();
    p.leave_recursion();
}
