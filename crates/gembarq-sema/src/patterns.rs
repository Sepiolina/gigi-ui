//! Checks on the text functions (A-62): a pattern is written in place, so it can be checked here,
//! and one that would only surprise the author is refused with the reason.

use gembarq_behaviors::DescriptorRegistry;
use gembarq_syntax::TextRange;

use crate::diag::{Diagnostic, DiagnosticCode};
use crate::hir::{ExprKind, HirApp, ResolvedSymbol};
use crate::input_flow::{PatternFacts, pattern_of};

/// Most steps the matcher may take for one character. It keeps a pattern such as
/// `(a{999}){999}` from filling the memory.
const MOST_STEPS: u32 = 2000;

/// Checks every pattern that is handed to a function.
pub(crate) fn check(hir: &HirApp, registry: &DescriptorRegistry, diags: &mut Vec<Diagnostic>) {
    for (_, e) in hir.exprs.iter() {
        let ExprKind::Call { callee, args } = &e.kind else {
            continue;
        };
        let ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(name)) = &hir.exprs[*callee].kind
        else {
            continue;
        };
        let Some(f) = registry.function(name) else {
            continue;
        };
        for (param, &arg) in f.args.iter().zip(args) {
            if param.ty != "Pattern" {
                continue;
            }
            let Some(Ok(facts)) = pattern_of(hir, arg, diags) else {
                continue;
            };
            let at = hir.exprs[arg].range;
            if let Some(problem) = refused(name, &facts) {
                diags.push(Diagnostic::error(DiagnosticCode::E2043, at, problem));
            } else if let ExprKind::StringLit { raw, .. } = &hir.exprs[arg].kind {
                wildcard(name, raw, at, diags);
            }
        }
    }
}

/// Why this function cannot use the pattern.
fn refused(function: &str, p: &PatternFacts) -> Option<String> {
    if p.repeats_empty {
        return Some(
            "the pattern repeats a part that can be empty, such as '(a*)*'; remove one of the two repeats"
                .to_string(),
        );
    }
    if p.steps > MOST_STEPS {
        return Some("the pattern is too large; repeat fewer times, or use '+'".to_string());
    }
    if function == "matches" {
        return None;
    }
    if p.info.min_len == 0 {
        return Some(format!(
            "this pattern fits an empty text, so '{function}' would find nothing everywhere; use '+' instead of '*', or add what must be there"
        ));
    }
    match (function, p.groups) {
        ("find" | "find_all", 2..) => Some(format!(
            "'{function}' gives back one part, but the pattern has {} pairs of '( )'; use 'find_parts', or write '(?: )' for the others",
            p.groups
        )),
        ("find_parts", 0) => {
            Some("put '( )' around each part of the pattern that you want back".to_string())
        }
        _ => None,
    }
}

/// `SN-*` is a file-name wildcard. As a pattern it means "SN and any number of dashes".
fn wildcard(function: &str, raw: &str, at: TextRange, diags: &mut Vec<Diagnostic>) {
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | ' ' | '*' | '?');
    if !raw.contains('*') || !raw.chars().all(plain) {
        return;
    }
    let help = if function == "matches" {
        format!("use like(…, \"{raw}\"), or write '.*' for any text")
    } else {
        "write '.*' for any text".to_string()
    };
    diags.push(
        Diagnostic::warning(
            DiagnosticCode::W2056,
            at,
            format!("in a pattern, '*' repeats the letter before it, so \"{raw}\" does not mean 'any text'"),
        )
        .with_help(help),
    );
}
