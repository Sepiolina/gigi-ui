//! Strict checks (A-36): code that compiles but is probably a mistake. They are warnings
//! (`W50xx`); `gembarq-c check --strict` and Studio's "Strict checks" setting make them errors
//! ([`apply_strict`]).
//!
//! - `W5001` a `local` or `global` field is never read
//! - `W5002` a `set` is overwritten by the next statement before anything reads it
//! - `W5003` an event does nothing
//! - `W5004` a `let`, `for` or trigger name hides another name in the same handler
//! - `W5005` a condition is always true or always false
//! - `W5006` a line works something out and does nothing with it

use std::collections::HashSet;

use crate::diag::{Diagnostic, DiagnosticCode, Severity};
use crate::hir::*;

/// Runs the strict checks over a lowered app.
pub(crate) fn check(hir: &HirApp, diags: &mut Vec<Diagnostic>) {
    unused_fields(hir, diags);
    for (_, h) in hir.app_handlers.iter().chain(hir.station_handlers.iter()) {
        if h.body.is_empty() && !matches!(h.trigger, TriggerTarget::Error) {
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W5003,
                    h.trigger_range,
                    "this event does nothing",
                )
                .with_help("Add what should happen, or remove the event."),
            );
        }
        for g in &h.guards {
            constant_condition(hir, g.expr, diags);
        }
        let mut names: Vec<String> = h.binders.iter().map(|(n, _)| n.clone()).collect();
        block(hir, &h.body, &mut names, diags);
    }
}

/// Makes the strict checks errors (`--strict`, Studio's strict setting).
pub fn apply_strict(diags: &mut [Diagnostic]) {
    for d in diags {
        if is_strict_code(d.code) {
            d.severity = Severity::Error;
        }
    }
}

/// `true` for the strict-check codes (`W50xx`).
#[must_use]
pub const fn is_strict_code(code: DiagnosticCode) -> bool {
    matches!(
        code,
        DiagnosticCode::W5001
            | DiagnosticCode::W5002
            | DiagnosticCode::W5003
            | DiagnosticCode::W5004
            | DiagnosticCode::W5005
            | DiagnosticCode::W5006
    )
}

fn unused_fields(hir: &HirApp, diags: &mut Vec<Diagnostic>) {
    let mut read_locals = HashSet::new();
    let mut read_globals = HashSet::new();
    for (_, e) in hir.exprs.iter() {
        match e.kind {
            ExprKind::LocalField(s) => {
                read_locals.insert(s);
            }
            ExprKind::GlobalField(s) => {
                read_globals.insert(s);
            }
            _ => {}
        }
    }
    // `on change local.x` watches the field: that counts as using it.
    for (_, h) in hir.app_handlers.iter().chain(hir.station_handlers.iter()) {
        match &h.trigger {
            TriggerTarget::Change(PlaceTarget::Local { slot, .. }) => {
                read_locals.insert(*slot);
            }
            TriggerTarget::Change(PlaceTarget::Global { slot, .. }) => {
                read_globals.insert(*slot);
            }
            _ => {}
        }
    }
    for (slot, l) in hir.locals.iter() {
        if !read_locals.contains(&slot) {
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W5001,
                    l.range,
                    format!("local field '{}' is never read", l.name),
                )
                .with_help(
                    "Show it on the screen or use it in an event; if nothing needs it, remove it.",
                ),
            );
        }
    }
    for (slot, g) in hir.globals.iter() {
        if !read_globals.contains(&slot) {
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W5001,
                    g.range,
                    format!("global field '{}' is never read", g.name),
                )
                .with_help(
                    "Show it on a screen or use it in an event; if nothing needs it, remove it.",
                ),
            );
        }
    }
}

/// A value that is worked out and dropped. Names alone are errors of their own.
fn no_effect(hir: &HirApp, e: ExprId) -> bool {
    match &hir.exprs[e].kind {
        ExprKind::Error | ExprKind::ScopeRoot(_) | ExprKind::Symbol(_) | ExprKind::Await(_) => {
            false
        }
        ExprKind::Field { base, .. } => !matches!(hir.exprs[*base].kind, ExprKind::Symbol(_)),
        ExprKind::Call { callee, .. } => matches!(
            hir.exprs[*callee].kind,
            ExprKind::Symbol(
                ResolvedSymbol::BuiltinFunction(_) | ResolvedSymbol::BuiltinConstructor(_)
            )
        ),
        _ => true,
    }
}

fn block(hir: &HirApp, stmts: &[StmtId], names: &mut Vec<String>, diags: &mut Vec<Diagnostic>) {
    let depth = names.len();
    for (i, &id) in stmts.iter().enumerate() {
        let s = &hir.stmts[id];
        match &s.kind {
            StmtKind::Set { place, op, value } if op == "=" => {
                if let Some(&next) = stmts.get(i + 1)
                    && let StmtKind::Set {
                        place: p2,
                        op: op2,
                        value: v2,
                    } = &hir.stmts[next].kind
                    && op2 == "="
                    && same_place(place, p2)
                    && !matches!(place, PlaceTarget::Error)
                    && !reads_place(hir, *v2, place)
                    && !reads_place(hir, *value, place)
                {
                    diags.push(
                        Diagnostic::warning(
                            DiagnosticCode::W5002,
                            s.range,
                            "this value is replaced by the next line before anything reads it",
                        )
                        .with_help("Remove this `set`, or keep only the one you mean."),
                    );
                }
            }
            StmtKind::Expr(e) if no_effect(hir, *e) => diags.push(
                Diagnostic::warning(DiagnosticCode::W5006, s.range, "this line does nothing")
                    .with_help("Keep the result with `let` or `set`, or remove the line."),
            ),
            StmtKind::Let { name, .. } => {
                shadow(name, s.range, names, diags);
                names.push(name.clone());
            }
            StmtKind::SubEvent { branches } => {
                for b in branches {
                    for c in b.conditions.iter().flatten() {
                        constant_condition(hir, c.expr, diags);
                    }
                    block(hir, &b.body, names, diags);
                }
            }
            StmtKind::For { binder, body, .. } => {
                shadow(binder, s.range, names, diags);
                names.push(binder.clone());
                block(hir, body, names, diags);
                names.pop();
            }
            StmtKind::Match { arms, .. } => {
                for (_, body) in arms {
                    block(hir, body, names, diags);
                }
            }
            _ => {}
        }
    }
    names.truncate(depth);
}

fn shadow(
    name: &str,
    range: gembarq_syntax::TextRange,
    names: &[String],
    diags: &mut Vec<Diagnostic>,
) {
    if name != "_" && names.iter().any(|n| n == name) {
        diags.push(
            Diagnostic::warning(
                DiagnosticCode::W5004,
                range,
                format!("'{name}' hides another '{name}' in this event"),
            )
            .with_help("Give it a different name, so each name means one thing."),
        );
    }
}

fn constant_condition(hir: &HirApp, e: ExprId, diags: &mut Vec<Diagnostic>) {
    let expr = &hir.exprs[e];
    let always = match &expr.kind {
        ExprKind::Literal(l) if l == "true" => Some(true),
        ExprKind::Literal(l) if l == "false" => Some(false),
        ExprKind::Binary { lhs, op, rhs } if matches!(op.as_str(), "==" | "!=") => {
            let l = literal(hir, *lhs);
            let r = literal(hir, *rhs);
            match (l, r) {
                (Some(a), Some(b)) => Some((a == b) == (op == "==")),
                _ => None,
            }
        }
        _ => None,
    };
    if let Some(v) = always {
        diags.push(
            Diagnostic::warning(
                DiagnosticCode::W5005,
                expr.range,
                format!("this condition is always {v}"),
            )
            .with_help(if v {
                "Remove the condition and keep its code, or compare against the value you meant."
            } else {
                "This code never runs. Remove it, or compare against the value you meant."
            }),
        );
    }
}

fn literal(hir: &HirApp, e: ExprId) -> Option<String> {
    match &hir.exprs[e].kind {
        ExprKind::Literal(l) => Some(l.clone()),
        ExprKind::StringLit { raw, interps, .. } if interps.is_empty() => {
            Some(format!("\"{raw}\""))
        }
        _ => None,
    }
}

fn same_place(a: &PlaceTarget, b: &PlaceTarget) -> bool {
    a == b
}

/// Whether an expression reads the field a place writes (whole field, any sub-path).
fn reads_place(hir: &HirApp, e: ExprId, place: &PlaceTarget) -> bool {
    let mut stack = vec![e];
    while let Some(id) = stack.pop() {
        match &hir.exprs[id].kind {
            ExprKind::LocalField(s) => {
                if matches!(place, PlaceTarget::Local { slot, .. } if slot == s) {
                    return true;
                }
            }
            ExprKind::GlobalField(s) => {
                if matches!(place, PlaceTarget::Global { slot, .. } if slot == s) {
                    return true;
                }
            }
            ExprKind::StringLit { interps, .. } => stack.extend(interps),
            ExprKind::Field { base, .. } => stack.push(*base),
            ExprKind::Call { callee, args } => {
                stack.push(*callee);
                stack.extend(args);
            }
            ExprKind::Index { base, index } => stack.extend([*base, *index]),
            ExprKind::Binary { lhs, rhs, .. } => stack.extend([*lhs, *rhs]),
            ExprKind::Unary { expr, .. } | ExprKind::Await(expr) => stack.push(*expr),
            ExprKind::If {
                cond,
                then_branch,
                else_branch,
            } => stack.extend([*cond, *then_branch, *else_branch]),
            ExprKind::Match { scrutinee, arms } => {
                stack.push(*scrutinee);
                stack.extend(arms.iter().map(|(_, v)| *v));
            }
            ExprKind::List(items) => stack.extend(items),
            ExprKind::Record(fields) => stack.extend(fields.iter().map(|(_, v)| *v)),
            _ => {}
        }
    }
    false
}
