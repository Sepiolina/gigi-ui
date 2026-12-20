//! `gembarq-c check --format json` (A-36): one JSON object per problem, for CI, editors and the
//! Studio helper. Locations are 1-based `line`/`col` (columns count characters) plus byte offsets.

use gembarq_sema::{Diagnostic, Severity};
use gembarq_syntax::{SyntaxError, TextRange};
use serde_json::{Value, json};

/// Problems of one file as JSON values (syntax errors first, cascades collapsed).
pub(crate) fn problems(
    path: &str,
    src: &str,
    syntax: &[SyntaxError],
    diags: &[Diagnostic],
) -> Vec<Value> {
    let mut out: Vec<Value> = gembarq_syntax::primary_errors(src, syntax)
        .into_iter()
        .map(|e| {
            let mut v = base(path, src, "syntax", "error", &e.message, e.range);
            if let Some(h) = gembarq_syntax::syntax_help(&e.message) {
                v["help"] = json!(h);
            }
            v
        })
        .collect();
    for d in diags {
        let sev = match d.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
        };
        let mut v = base(path, src, d.code.as_str(), sev, &d.message, d.range);
        if let Some(h) = &d.help {
            v["help"] = json!(h);
        }
        if !d.notes.is_empty() {
            v["notes"] = json!(d.notes);
        }
        if !d.labels.is_empty() {
            v["related"] = Value::Array(
                d.labels
                    .iter()
                    .map(|l| {
                        let (line, col) = line_col(src, l.range.start().into());
                        json!({ "message": l.message, "line": line, "col": col })
                    })
                    .collect(),
            );
        }
        if !d.fixits.is_empty() {
            v["fixes"] = Value::Array(
                d.fixits
                    .iter()
                    .map(|f| {
                        json!({
                            "title": f.title,
                            "start": u32::from(f.range.start()),
                            "end": u32::from(f.range.end()),
                            "replacement": f.replacement,
                        })
                    })
                    .collect(),
            );
        }
        out.push(v);
    }
    out
}

fn base(
    path: &str,
    src: &str,
    code: &str,
    severity: &str,
    message: &str,
    range: TextRange,
) -> Value {
    let (line, col) = line_col(src, range.start().into());
    let (end_line, end_col) = line_col(src, range.end().into());
    json!({
        "file": path,
        "code": code,
        "severity": severity,
        "message": message,
        "line": line,
        "col": col,
        "endLine": end_line,
        "endCol": end_col,
        "start": u32::from(range.start()),
        "end": u32::from(range.end()),
    })
}

fn line_col(src: &str, offset: u32) -> (usize, usize) {
    let off = (offset as usize).min(src.len());
    let before = &src[..off];
    let line = before.matches('\n').count() + 1;
    let line_start = before.rfind('\n').map_or(0, |i| i + 1);
    (line, before[line_start..].chars().count() + 1)
}
