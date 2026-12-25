//! Checks on the settings of widgets and behaviors that go beyond their types: a setting that
//! must be there, a value the piece does not take, and a timer that nothing starts.
//!
//! What a setting takes comes from its descriptor (`required`, `values`, `min`, `max`). These are
//! warnings, because an app with such a setting still runs: the piece falls back to its usual look
//! or stays empty.

use gembarq_behaviors::{DescriptorRegistry, PropDescriptor, PropFormat, is_color};
use gembarq_syntax::{TextRange, TextSize};

use crate::diag::{Diagnostic, DiagnosticCode, did_you_mean};
use crate::hir::*;
use crate::typeck::TypeTable;
use crate::types::Ty;

/// How to write a colour (A-70).
pub(crate) const COLOR_HELP: &str =
    "Write a colour as # and six digits or letters from a to f, such as \"#e4002b\".";

type Props = [(String, ExprId, TextRange)];

/// Checks every widget and behavior of the app.
pub(crate) fn check(
    hir: &HirApp,
    registry: &DescriptorRegistry,
    types: &TypeTable,
    diags: &mut Vec<Diagnostic>,
) {
    for (_, w) in hir.widgets.iter() {
        let Some(desc) = registry.widget(&w.kind) else {
            continue;
        };
        let at = kind_range(w.range, &w.kind);
        required(&w.kind, desc.props.iter(), &w.args, at, diags);
        if w.kind == "PdfView" {
            one_of(&w.kind, ["src", "file"], &w.args, at, diags);
        }
        for (name, value, _) in &w.args {
            if let Some(p) = registry.widget_prop(&w.kind, name) {
                allowed(hir, name, p, *value, diags);
            }
        }
        if w.kind == "DataTable" {
            row_key(hir, types, &w.args, diags);
        }
    }
    let app = hir.app_behaviors.iter().map(|(id, b)| (id, true, b));
    let own = hir.station_behaviors.iter().map(|(id, b)| (id, false, b));
    for (id, in_app, b) in app.chain(own) {
        let Some(desc) = registry.behavior(&b.kind) else {
            continue;
        };
        let at = kind_range(b.range, &b.kind);
        required(&b.kind, desc.props.iter(), &b.props, at, diags);
        for (name, value, _) in &b.props {
            if let Some(p) = desc.props.get(name) {
                allowed(hir, name, p, *value, diags);
            }
        }
        if b.kind == "Timer" {
            one_of(&b.kind, ["every", "once"], &b.props, at, diags);
            if !starts(hir, id, in_app, &b.props) {
                diags.push(
                    Diagnostic::warning(
                        DiagnosticCode::W2055,
                        at,
                        format!("nothing starts the timer '{}'", b.name),
                    )
                    .with_help(format!(
                        "Add `autostart: true`, or call `{}.start()` in an event.",
                        b.name
                    )),
                );
            }
        }
    }
}

/// The first word of a piece, so that a warning does not underline all of it.
fn kind_range(whole: TextRange, kind: &str) -> TextRange {
    TextRange::at(whole.start(), TextSize::of(kind).min(whole.len()))
}

fn required<'a>(
    kind: &str,
    props: impl Iterator<Item = (&'a String, &'a PropDescriptor)>,
    given: &Props,
    at: TextRange,
    diags: &mut Vec<Diagnostic>,
) {
    let missing: Vec<String> = props
        .filter(|(name, p)| p.required && !given.iter().any(|(n, _, _)| n == *name))
        .map(|(name, _)| format!("`{name}`"))
        .collect();
    if !missing.is_empty() {
        diags.push(Diagnostic::warning(
            DiagnosticCode::W2055,
            at,
            format!("this {kind} needs {}", missing.join(" and ")),
        ));
    }
}

fn one_of(kind: &str, names: [&str; 2], given: &Props, at: TextRange, diags: &mut Vec<Diagnostic>) {
    if !given.iter().any(|(n, _, _)| names.contains(&n.as_str())) {
        diags.push(Diagnostic::warning(
            DiagnosticCode::W2055,
            at,
            format!("this {kind} needs `{}` or `{}`", names[0], names[1]),
        ));
    }
}

/// Looks at values written in place, also inside `{ sm: 12, lg: 6 }` and `if`. Others are known
/// only while the app runs.
fn allowed(
    hir: &HirApp,
    name: &str,
    p: &PropDescriptor,
    value: ExprId,
    diags: &mut Vec<Diagnostic>,
) {
    let expr = &hir.exprs[value];
    let mut wrong = |message: String, help: String| {
        diags.push(Diagnostic::warning(DiagnosticCode::W2054, expr.range, message).with_help(help));
    };
    match &expr.kind {
        ExprKind::StringLit { raw, interps, .. } if interps.is_empty() => {
            let icons = DescriptorRegistry::builtin().icons();
            let takes: Vec<&str> = match p.format {
                // An empty text is the same as leaving the setting out.
                Some(_) if raw.is_empty() => return,
                Some(PropFormat::Color) if is_color(raw) => return,
                Some(PropFormat::Color) => {
                    return wrong(
                        format!("`{name}` does not take \"{raw}\""),
                        COLOR_HELP.to_string(),
                    );
                }
                Some(PropFormat::Icon) => icons.iter().map(|i| i.name.as_str()).collect(),
                _ => p.values.iter().map(String::as_str).collect(),
            };
            if takes.is_empty() || takes.contains(&raw.as_str()) {
                return;
            }
            let close = did_you_mean(raw, takes.iter().copied()).filter(|_| raw.len() > 2);
            let help = match close {
                Some(best) => format!("Did you mean \"{best}\"?"),
                None => {
                    // All icons would fill the screen; Studio shows them with their drawings.
                    let shown = if takes.len() > 20 { 12 } else { takes.len() };
                    let known: Vec<String> =
                        takes[..shown].iter().map(|v| format!("\"{v}\"")).collect();
                    if shown < takes.len() {
                        format!(
                            "Use a name such as {}. Studio shows all of them.",
                            known.join(", ")
                        )
                    } else {
                        format!("Use one of {}.", known.join(", "))
                    }
                }
            };
            wrong(format!("`{name}` does not take \"{raw}\""), help);
        }
        ExprKind::Literal(raw) => {
            let time = parse_duration_ms(raw).and_then(|ms| i64::try_from(ms).ok());
            let Some(n) = time.or_else(|| raw.parse::<i64>().ok()) else {
                return;
            };
            let show = |v: i64| {
                if time.is_none() {
                    v.to_string()
                } else if v % 1000 == 0 {
                    format!("{}s", v / 1000)
                } else {
                    format!("{v}ms")
                }
            };
            let help = match (p.min, p.max) {
                (Some(lo), Some(hi)) => format!("Use {} to {}.", show(lo), show(hi)),
                (Some(lo), None) => format!("Use {} or more.", show(lo)),
                (None, Some(hi)) => format!("Use at most {}.", show(hi)),
                (None, None) => return,
            };
            if p.min.is_some_and(|lo| n < lo) {
                wrong(format!("`{name}` cannot be {raw}: it is too small"), help);
            } else if p.max.is_some_and(|hi| n > hi) {
                wrong(format!("`{name}` cannot be {raw}: it is too large"), help);
            }
        }
        ExprKind::Record(fields) => {
            for (_, v) in fields {
                allowed(hir, name, p, *v, diags);
            }
        }
        ExprKind::If {
            then_branch,
            else_branch,
            ..
        } => {
            allowed(hir, name, p, *then_branch, diags);
            allowed(hir, name, p, *else_branch, diags);
        }
        _ => {}
    }
}

/// `row_key: "serial"` names a field of the rows.
fn row_key(hir: &HirApp, types: &TypeTable, given: &Props, diags: &mut Vec<Diagnostic>) {
    let arg = |name: &str| given.iter().find(|(n, _, _)| n == name).map(|(_, e, _)| *e);
    let (Some(rows), Some(key)) = (arg("rows"), arg("row_key")) else {
        return;
    };
    let ExprKind::StringLit { raw, interps, .. } = &hir.exprs[key].kind else {
        return;
    };
    let Some(Ty::List(row)) = types.expr_tys.get(&rows) else {
        return;
    };
    let Ty::Record(fields) = row.as_ref() else {
        return;
    };
    if interps.is_empty() && !fields.contains_key(raw) {
        let names: Vec<&str> = fields.keys().map(String::as_str).collect();
        let help = match did_you_mean(raw, names.iter().copied()) {
            Some(best) => format!("Did you mean \"{best}\"?"),
            None => format!("The rows have: {}.", names.join(", ")),
        };
        diags.push(
            Diagnostic::warning(
                DiagnosticCode::W2054,
                hir.exprs[key].range,
                format!("the rows have no field '{raw}' for `row_key`"),
            )
            .with_help(help),
        );
    }
}

/// Whether a timer starts by itself or some event starts it.
fn starts(hir: &HirApp, id: BehaviorId, in_app: bool, given: &Props) -> bool {
    given.iter().any(|(n, v, _)| {
        n == "autostart" && !matches!(&hir.exprs[*v].kind, ExprKind::Literal(l) if l == "false")
    }) || hir.exprs.iter().any(|(_, e)| {
        let ExprKind::Field { base, field } = &e.kind else {
            return false;
        };
        let same = match &hir.exprs[*base].kind {
            ExprKind::Symbol(ResolvedSymbol::AppBehavior(b)) => in_app && *b == id,
            ExprKind::Symbol(ResolvedSymbol::StationBehavior(b)) => !in_app && *b == id,
            _ => false,
        };
        same && matches!(field.as_str(), "start" | "restart")
    })
}

/// Parses a `.gembarq` duration literal (`250ms`, `5s`, `1m30s`, `2h`) into milliseconds.
#[must_use]
pub fn parse_duration_ms(raw: &str) -> Option<u64> {
    if raw.is_empty() {
        return None;
    }
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    let mut total: u64 = 0;
    let mut saw_part = false;
    while i < bytes.len() {
        let num_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == num_start {
            return None;
        }
        let val: u64 = raw[num_start..i].parse().ok()?;
        let rest = &raw[i..];
        let (unit_len, mult) = if rest.starts_with("ms") {
            (2, 1u64)
        } else if rest.starts_with('s') {
            (1, 1_000u64)
        } else if rest.starts_with('m') {
            (1, 60_000u64)
        } else if rest.starts_with('h') {
            (1, 3_600_000u64)
        } else {
            return None;
        };
        total = total.checked_add(val.checked_mul(mult)?)?;
        i += unit_len;
        saw_part = true;
    }
    saw_part.then_some(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_durations_to_ms() {
        assert_eq!(parse_duration_ms("250ms"), Some(250));
        assert_eq!(parse_duration_ms("5s"), Some(5_000));
        assert_eq!(parse_duration_ms("1m30s"), Some(90_000));
        assert_eq!(parse_duration_ms("2h"), Some(7_200_000));
        assert_eq!(parse_duration_ms("123"), None);
    }
}
