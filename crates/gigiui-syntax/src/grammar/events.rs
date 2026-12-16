//! Event sheet grammar: events, triggers, concurrency policies, sub-events, and actions.

use crate::grammar::{decls, exprs};
use crate::parser::Parser;
use crate::syntax_kind::SyntaxKind;

/// `EventsBlock = "events" "{" { Event } "}"`
pub(crate) fn events_block(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::EVENTS_BLOCK);
    p.expect(SyntaxKind::EVENTS_KW);
    if p.expect(SyntaxKind::L_BRACE) {
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            if p.at(SyntaxKind::ON_KW) {
                event(p);
            } else {
                p.bump_error("expected 'on' event handler");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in events block");
            }
        }
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
}

/// `Event = "on" Trigger [ "as" IDENT ] [ Policy ] [ "when" CondList ] Block`
fn event(p: &mut Parser<'_>) {
    p.start_item_node(SyntaxKind::EVENT);
    p.expect(SyntaxKind::ON_KW);
    trigger(p);

    if p.at(SyntaxKind::AS_KW) {
        p.start_node(SyntaxKind::EVENT_LABEL);
        p.bump();
        p.expect_ident();
        p.finish_node();
    }

    if matches!(
        p.current(),
        SyntaxKind::DROP_IF_BUSY_KW | SyntaxKind::CANCEL_PREVIOUS_KW | SyntaxKind::QUEUE_KW
    ) {
        policy(p);
    }

    if p.eat(SyntaxKind::WHEN_KW) {
        cond_list(p);
    }

    block(p);
    p.finish_node();
}

/// `Trigger = Path [ "(" binders ")" ] | "change" Place [ "(" binders ")" ]`
fn trigger(p: &mut Parser<'_>) {
    if p.at(SyntaxKind::CHANGE_KW) {
        p.start_node(SyntaxKind::CHANGE_TRIGGER);
        p.bump();
        place(p);
        if p.at(SyntaxKind::L_PAREN) {
            binder_list(p);
        }
        p.finish_node();
        return;
    }

    p.start_node(SyntaxKind::TRIGGER);
    trigger_path(p);
    if p.at(SyntaxKind::L_PAREN) {
        binder_list(p);
    }
    p.finish_node();
}

fn trigger_path(p: &mut Parser<'_>) {
    p.eat_trivia();
    p.start_node(SyntaxKind::PATH);
    if matches!(
        p.current(),
        SyntaxKind::IDENT | SyntaxKind::APP_KW | SyntaxKind::STATION_KW
    ) {
        p.bump();
    } else {
        p.error("expected trigger target");
    }
    while p.at(SyntaxKind::DOT) {
        p.bump();
        p.expect_ident_like();
    }
    p.finish_node();
}

fn binder_list(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::BINDER_LIST);
    p.expect(SyntaxKind::L_PAREN);
    p.enter_delim();
    while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
        let before = p.pos();
        if p.at(SyntaxKind::IDENT) {
            p.bump();
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_PAREN) && !p.at_eof() {
                p.error("expected ',' or ')' after trigger binder");
            }
        } else {
            p.bump_error("expected binder identifier");
        }
        if p.pos() == before {
            p.bump_error("unexpected token in binder list");
        }
    }
    p.leave_delim();
    p.expect(SyntaxKind::R_PAREN);
    p.finish_node();
}

/// `Policy = ( "drop_if_busy" | "cancel_previous" | "queue" ) [ "(" PolicyArg... ")" ]`
fn policy(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::POLICY);
    p.bump();
    if p.at(SyntaxKind::L_PAREN) {
        p.start_node(SyntaxKind::POLICY_ARG_LIST);
        p.bump();
        p.enter_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_PAREN) {
            let before = p.pos();
            p.start_node(SyntaxKind::POLICY_ARG);
            if p.current().is_ident_like() && p.nth(1) == SyntaxKind::COLON {
                p.bump(); // arg name
                p.bump(); // ':'
                exprs::expr(p);
            } else if p.at(SyntaxKind::INT)
                || p.at_contextual("drop_newest")
                || p.at_contextual("drop_oldest")
            {
                p.bump();
            } else {
                exprs::expr(p);
            }
            p.finish_node();
            if !p.eat(SyntaxKind::COMMA) && !p.at(SyntaxKind::R_PAREN) && !p.at_eof() {
                p.error("expected ',' or ')' after policy argument");
            }
            if p.pos() == before {
                p.bump_error("unexpected token in policy arguments");
            }
        }
        p.leave_delim();
        p.expect(SyntaxKind::R_PAREN);
        p.finish_node();
    }
    p.finish_node();
}

/// `Block = "{" { Stmt } "}"`
pub(crate) fn block(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    p.start_node(SyntaxKind::BLOCK);
    if p.expect(SyntaxKind::L_BRACE) {
        let prev_delim = p.push_block_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            stmt(p);
            if p.pos() == before {
                p.bump_error("unexpected token in block");
            }
        }
        p.pop_block_delim(prev_delim);
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.finish_node();
    p.leave_recursion();
}

/// `Stmt = SubEvent | Action`
pub(crate) fn stmt(p: &mut Parser<'_>) {
    match p.current() {
        SyntaxKind::WHEN_KW => sub_event(p),
        SyntaxKind::SET_KW => set_action(p),
        SyntaxKind::RESET_KW => reset_action(p),
        SyntaxKind::LET_KW => let_action(p),
        SyntaxKind::GOTO_KW => goto_action(p),
        SyntaxKind::WAIT_KW => wait_action(p),
        SyntaxKind::STOP_KW => stop_action(p),
        SyntaxKind::FOR_KW => for_action(p),
        SyntaxKind::MATCH_KW => match_stmt(p),
        SyntaxKind::SEMI => p.bump(),
        k if exprs::can_start_expr(k) => expr_action(p),
        _ => p.bump_error("expected statement"),
    }
}

/// `SubEvent = "when" CondList Block { "else" "when" CondList Block } [ "else" Block ]`
fn sub_event(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    p.start_node(SyntaxKind::SUB_EVENT);
    p.expect(SyntaxKind::WHEN_KW);
    cond_list(p);
    block(p);
    while p.at(SyntaxKind::ELSE_KW) {
        p.start_node(SyntaxKind::ELSE_BRANCH);
        p.bump(); // 'else'
        if p.eat(SyntaxKind::WHEN_KW) {
            cond_list(p);
            block(p);
            p.finish_node();
        } else {
            block(p);
            p.finish_node();
            break;
        }
    }
    p.finish_node();
    p.leave_recursion();
}

/// `CondList = Condition { "," Condition }`
fn cond_list(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::COND_LIST);
    loop {
        p.start_node(SyntaxKind::CONDITION);
        exprs::expr_no_record(p);
        if p.eat(SyntaxKind::IS_KW) {
            exprs::pattern(p);
        }
        p.finish_node();
        if !p.eat(SyntaxKind::COMMA) {
            break;
        }
    }
    p.finish_node();
}

fn set_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::SET_ACTION);
    p.expect(SyntaxKind::SET_KW);
    place(p);
    if matches!(
        p.current(),
        SyntaxKind::EQ | SyntaxKind::PLUS_EQ | SyntaxKind::MINUS_EQ
    ) {
        p.bump();
    } else {
        p.error("expected '=', '+=' or '-='");
    }
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

fn reset_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::RESET_ACTION);
    p.expect(SyntaxKind::RESET_KW);
    place(p);
    p.eat_terminator();
    p.finish_node();
}

fn let_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::LET_ACTION);
    p.expect(SyntaxKind::LET_KW);
    p.expect_ident();
    if p.eat(SyntaxKind::COLON) {
        decls::type_expr(p);
    }
    p.expect(SyntaxKind::EQ);
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

fn goto_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::GOTO_ACTION);
    p.expect(SyntaxKind::GOTO_KW);
    p.expect_ident();
    p.eat_terminator();
    p.finish_node();
}

fn wait_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::WAIT_ACTION);
    p.expect(SyntaxKind::WAIT_KW);
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

fn stop_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::STOP_ACTION);
    p.expect(SyntaxKind::STOP_KW);
    p.eat_terminator();
    p.finish_node();
}

fn for_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::FOR_ACTION);
    p.expect(SyntaxKind::FOR_KW);
    p.expect_ident();
    p.expect(SyntaxKind::IN_KW);
    exprs::expr_no_record(p);
    block(p);
    p.eat(SyntaxKind::SEMI);
    p.finish_node();
}

fn match_stmt(p: &mut Parser<'_>) {
    if !p.enter_recursion() {
        return;
    }
    p.start_node(SyntaxKind::MATCH_STMT);
    p.expect(SyntaxKind::MATCH_KW);
    exprs::expr_no_record(p);
    if p.expect(SyntaxKind::L_BRACE) {
        let prev_delim = p.push_block_delim();
        while !p.at_eof() && !p.at(SyntaxKind::R_BRACE) {
            p.eat_trivia_before_item();
            if p.at(SyntaxKind::R_BRACE) || p.at_eof() {
                break;
            }
            let before = p.pos();
            p.start_node(SyntaxKind::MATCH_STMT_ARM);
            exprs::pattern(p);
            if p.expect(SyntaxKind::FAT_ARROW) {
                if p.at(SyntaxKind::L_BRACE) {
                    block(p);
                } else {
                    stmt(p);
                }
            }
            p.eat(SyntaxKind::COMMA);
            p.finish_node();
            if p.pos() == before {
                p.bump_error("unexpected token in match statement");
            }
        }
        p.pop_block_delim(prev_delim);
        p.eat_trivia();
        p.expect(SyntaxKind::R_BRACE);
    }
    p.eat(SyntaxKind::SEMI);
    p.finish_node();
    p.leave_recursion();
}

fn expr_action(p: &mut Parser<'_>) {
    p.start_node(SyntaxKind::EXPR_ACTION);
    exprs::expr(p);
    p.eat_terminator();
    p.finish_node();
}

/// `Place = ( "global" | "local" ) "." IDENT { "." IDENT }`
pub(crate) fn place(p: &mut Parser<'_>) {
    p.eat_trivia();
    p.start_node(SyntaxKind::PLACE);
    if matches!(p.current(), SyntaxKind::GLOBAL_KW | SyntaxKind::LOCAL_KW) {
        p.bump();
    } else {
        p.error("expected 'global' or 'local'");
    }
    if p.expect(SyntaxKind::DOT) {
        p.expect_ident_like();
        while p.at(SyntaxKind::DOT) {
            p.bump();
            p.expect_ident_like();
        }
    }
    p.finish_node();
}
