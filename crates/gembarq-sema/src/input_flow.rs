//! `InputFlow` checks (`E2040`–`W2045`, Amendment A-31) and the portable input-pattern
//! validator shared by every `TextInput(pattern: ...)`.
//!
//! An `InputFlow` lists named input widgets of its own station in the order the operator
//! fills them in. Widgets that are not listed keep working as free inputs, and a station
//! may hold several independent flows, but one widget belongs to at most one flow.

use std::collections::BTreeMap;

use gembarq_syntax::TextRange;

use crate::diag::{Diagnostic, DiagnosticCode};
use crate::hir::{ExprId, ExprKind, HirApp, ResolvedSymbol, StringPartHir, WidgetId};

/// Widget kinds that may be a step of an `InputFlow`.
pub const STEP_KINDS: &[&str] = &["TextInput", "NumberInput", "Select", "Toggle", "Button"];

/// Runs all `InputFlow` and `pattern` checks over the lowered app.
#[must_use]
pub fn check(hir: &HirApp) -> Vec<Diagnostic> {
    let mut diags = Vec::new();

    // Every TextInput pattern must be valid, whether or not the widget is in a flow.
    for (_, w) in hir.widgets.iter() {
        if w.kind == "TextInput"
            && let Some((_, eid, _)) = w.args.iter().find(|(n, _, _)| n == "pattern")
        {
            let _ = pattern_of(hir, *eid, &mut diags);
        }
    }

    for (_, st) in hir.stations.iter() {
        // widget → (flow name, range of its entry in `steps`)
        let mut owner: BTreeMap<WidgetId, (String, TextRange)> = BTreeMap::new();
        for &bid in &st.behaviors {
            let bdef = &hir.station_behaviors[bid];
            if bdef.kind != "InputFlow" {
                continue;
            }
            let flow_auto = bool_prop(hir, &bdef.props, "auto_advance").unwrap_or(Some(false));
            let Some((_, steps_eid, steps_range)) =
                bdef.props.iter().find(|(n, _, _)| n == "steps")
            else {
                continue; // missing required prop is reported by the generic prop check
            };
            let ExprKind::List(entries) = &hir.exprs[*steps_eid].kind else {
                diags.push(Diagnostic::error(
                    DiagnosticCode::E2040,
                    *steps_range,
                    format!(
                        "'{}.steps' must be a list of input widgets, e.g. 'steps: [badge, line]'",
                        bdef.name
                    ),
                ));
                continue;
            };
            if entries.is_empty() {
                diags.push(Diagnostic::error(
                    DiagnosticCode::E2040,
                    *steps_range,
                    format!("'{}.steps' needs at least one input widget", bdef.name),
                ));
                continue;
            }

            let last = entries.len() - 1;
            for (i, &entry) in entries.iter().enumerate() {
                let range = hir.exprs[entry].range;
                let wid = match &hir.exprs[entry].kind {
                    ExprKind::Symbol(ResolvedSymbol::Widget(wid)) => *wid,
                    // Unresolved names and other-station names already have a diagnostic.
                    ExprKind::Symbol(ResolvedSymbol::Error) | ExprKind::Error => continue,
                    _ => {
                        diags.push(Diagnostic::error(
                            DiagnosticCode::E2040,
                            range,
                            "a flow step must name an input widget of this station by its '#id'",
                        ));
                        continue;
                    }
                };
                let w = &hir.widgets[wid];
                let wname = w.id.clone().unwrap_or_default();

                if !STEP_KINDS.contains(&w.kind.as_str()) {
                    diags.push(
                        Diagnostic::error(
                            DiagnosticCode::E2041,
                            range,
                            format!(
                                "'{}' is a {}, which cannot be a flow step",
                                wname, w.kind
                            ),
                        )
                        .with_note(
                            "steps can be TextInput, NumberInput, Select, Toggle, or a Button as the last step",
                        ),
                    );
                    continue;
                }
                if w.kind == "Button" && i != last {
                    diags.push(Diagnostic::error(
                        DiagnosticCode::E2041,
                        range,
                        format!("button '{wname}' can only be the last step of a flow"),
                    ));
                    continue;
                }

                if let Some((prev_flow, prev_range)) = owner.get(&wid) {
                    let msg = if *prev_flow == bdef.name {
                        format!("'{wname}' is listed twice in flow '{}'", bdef.name)
                    } else {
                        format!(
                            "'{wname}' is already a step of flow '{prev_flow}'; an input can belong to one flow only"
                        )
                    };
                    diags.push(
                        Diagnostic::error(DiagnosticCode::E2042, range, msg)
                            .with_label(*prev_range, "first listed here"),
                    );
                    continue;
                }
                owner.insert(wid, (bdef.name.clone(), range));

                // Auto-advance needs a way to know the value is complete.
                if w.kind == "TextInput" {
                    let auto = match bool_prop(hir, &w.args, "auto_advance") {
                        Some(v) => v,
                        None => flow_auto,
                    };
                    if auto == Some(true) {
                        check_auto_advance_end(hir, wid, &wname, &mut diags);
                    }
                }
            }
        }
    }
    diags
}

fn check_auto_advance_end(hir: &HirApp, wid: WidgetId, wname: &str, diags: &mut Vec<Diagnostic>) {
    let w = &hir.widgets[wid];
    let has_max_length = w.args.iter().any(|(n, _, _)| n == "max_length");
    let pattern = w.args.iter().find(|(n, _, _)| n == "pattern");
    match pattern {
        None if !has_max_length => {
            diags.push(
                Diagnostic::error(
                    DiagnosticCode::E2044,
                    w.range,
                    format!(
                        "'{wname}' moves on automatically but has no 'pattern' or 'max_length' to tell when its value is complete"
                    ),
                )
                .with_note("add e.g. 'pattern: \"[0-9]{{8}}\"' or 'max_length: 8', or set 'auto_advance: false'"),
            );
        }
        Some((_, eid, prange)) if !has_max_length => {
            let mut scratch = Vec::new();
            if let Some(Some(info)) =
                pattern_of(hir, *eid, &mut scratch).map(|p| p.ok().map(|f| f.info))
                && info.max_len != Some(info.min_len)
            {
                diags.push(
                    Diagnostic::warning(
                        DiagnosticCode::W2045,
                        *prange,
                        format!(
                            "'{wname}' moves on at the first value that matches, but this pattern can match longer values"
                        ),
                    )
                    .with_note(
                        "use a fixed-length pattern such as '[0-9]{{8}}', add 'max_length', or set 'auto_advance: false'",
                    ),
                );
            }
        }
        _ => {}
    }
}

/// Reads a `Bool` literal prop: `None` = absent, `Some(None)` = present but not a literal.
fn bool_prop(
    hir: &HirApp,
    props: &[(String, ExprId, TextRange)],
    name: &str,
) -> Option<Option<bool>> {
    let (_, eid, _) = props.iter().find(|(n, _, _)| n == name)?;
    Some(match &hir.exprs[*eid].kind {
        ExprKind::Literal(raw) if raw == "true" => Some(true),
        ExprKind::Literal(raw) if raw == "false" => Some(false),
        _ => None,
    })
}

/// Validates a `pattern:` expression. Returns `None` when it is not a plain string literal
/// (diagnosed), otherwise the validation result of its text.
pub(crate) fn pattern_of(
    hir: &HirApp,
    eid: ExprId,
    diags: &mut Vec<Diagnostic>,
) -> Option<Result<PatternFacts, String>> {
    let expr = &hir.exprs[eid];
    let ExprKind::StringLit { raw, parts, .. } = &expr.kind else {
        diags.push(Diagnostic::error(
            DiagnosticCode::E2043,
            expr.range,
            "a pattern must be written here in quotes, such as \"[0-9]+\"",
        ));
        return None;
    };
    if parts.iter().any(|p| matches!(p, StringPartHir::Expr(_))) {
        diags.push(
            Diagnostic::error(
                DiagnosticCode::E2043,
                expr.range,
                "'{...}' in a string is interpolation; write '{{' and '}}' for pattern braces",
            )
            .with_note("for example, eight digits is written 'pattern: \"[0-9]{{8}}\"'"),
        );
        return None;
    }
    let result = measure_pattern(raw);
    if let Err(msg) = &result {
        diags.push(Diagnostic::error(
            DiagnosticCode::E2043,
            expr.range,
            format!("invalid pattern: {msg}"),
        ));
    }
    Some(result)
}

// ---------------------------------------------------------------------------------------------
// Portable pattern subset
// ---------------------------------------------------------------------------------------------

/// Facts about a valid input pattern.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PatternInfo {
    /// Fewest characters a matching value can have.
    pub min_len: u32,
    /// Most characters a matching value can have (`None` = unbounded).
    pub max_len: Option<u32>,
}

/// Validates an input pattern against the portable subset that behaves identically in the
/// Rust compiler and in a browser `RegExp` with the `u` flag. The whole value must match
/// (the runtime anchors it), so `^` and `$` are accepted but never needed.
///
/// Supported: literals, `.`, `\d \D \w \W \s \S \n \r \t`, escaped syntax characters,
/// the edge of a word `\b`, classes `[a-z0-9_]` / `[^...]`, groups `( )` and `(?: )`, `|`, and the quantifiers
/// `* + ? {n} {n,} {n,m}` (optionally lazy).
///
/// # Errors
/// Returns a plain-language message for the first unsupported or malformed construct.
pub fn validate_pattern(src: &str) -> Result<PatternInfo, String> {
    measure_pattern(src).map(|f| f.info)
}

/// More about a valid pattern, for the functions that use one (A-62).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct PatternFacts {
    /// Lengths of what it matches.
    pub info: PatternInfo,
    /// Number of `( )` groups.
    pub groups: u32,
    /// `true` if it repeats something that can match nothing, as `(a*)*` does.
    pub repeats_empty: bool,
    /// Size once every repeat count is written out.
    pub steps: u32,
}

/// [`validate_pattern`] with everything that is known about the pattern.
pub(crate) fn measure_pattern(src: &str) -> Result<PatternFacts, String> {
    if src.is_empty() {
        return Err("the pattern is empty".to_string());
    }
    let chars: Vec<char> = src.chars().collect();
    let mut p = PatParser {
        chars,
        pos: 0,
        groups: 0,
        repeats_empty: false,
        steps: 0,
    };
    let info = p.alternation()?;
    if p.pos < p.chars.len() {
        return Err(format!("unexpected '{}'", p.chars[p.pos]));
    }
    Ok(PatternFacts {
        info,
        groups: p.groups,
        repeats_empty: p.repeats_empty,
        steps: p.steps,
    })
}

struct PatParser {
    chars: Vec<char>,
    pos: usize,
    groups: u32,
    repeats_empty: bool,
    steps: u32,
}

const SYNTAX_CHARS: &[char] = &[
    '^', '$', '\\', '.', '*', '+', '?', '(', ')', '[', ']', '{', '}', '|', '/',
];

impl PatParser {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn alternation(&mut self) -> Result<PatternInfo, String> {
        let mut acc = self.concat()?;
        while self.peek() == Some('|') {
            self.pos += 1;
            let next = self.concat()?;
            acc = PatternInfo {
                min_len: acc.min_len.min(next.min_len),
                max_len: match (acc.max_len, next.max_len) {
                    (Some(a), Some(b)) => Some(a.max(b)),
                    _ => None,
                },
            };
        }
        Ok(acc)
    }

    fn concat(&mut self) -> Result<PatternInfo, String> {
        let mut acc = PatternInfo {
            min_len: 0,
            max_len: Some(0),
        };
        while let Some(c) = self.peek() {
            if c == '|' || c == ')' {
                break;
            }
            let before = self.steps;
            let atom = self.atom()?;
            self.steps = self.steps.saturating_add(1);
            let item = self.quantified(atom, before)?;
            acc = PatternInfo {
                min_len: acc.min_len.saturating_add(item.min_len),
                max_len: match (acc.max_len, item.max_len) {
                    (Some(a), Some(b)) => Some(a.saturating_add(b)),
                    _ => None,
                },
            };
        }
        Ok(acc)
    }

    /// Parses one atom; anchors return a zero-width atom marked as not quantifiable.
    fn atom(&mut self) -> Result<(PatternInfo, bool), String> {
        let one = PatternInfo {
            min_len: 1,
            max_len: Some(1),
        };
        let c = self.peek().ok_or("unexpected end of pattern")?;
        self.pos += 1;
        match c {
            '^' | '$' => Ok((
                PatternInfo {
                    min_len: 0,
                    max_len: Some(0),
                },
                false,
            )),
            '.' => Ok((one, true)),
            '\\' if self.peek() == Some('b') => {
                self.pos += 1;
                Ok((
                    PatternInfo {
                        min_len: 0,
                        max_len: Some(0),
                    },
                    false,
                ))
            }
            '\\' => {
                self.escape(false)?;
                Ok((one, true))
            }
            '[' => {
                self.class()?;
                Ok((one, true))
            }
            '(' => {
                if self.peek() == Some('?') {
                    if self.chars.get(self.pos + 1) == Some(&':') {
                        self.pos += 2;
                    } else {
                        return Err("only plain '( )' and '(?: )' groups are supported".to_string());
                    }
                } else {
                    self.groups += 1;
                }
                let inner = self.alternation()?;
                if self.peek() != Some(')') {
                    return Err("missing ')'".to_string());
                }
                self.pos += 1;
                Ok((inner, true))
            }
            ')' => Err("unmatched ')'".to_string()),
            '*' | '+' | '?' => Err(format!("'{c}' has nothing to repeat")),
            '{' => Err("'{' must follow something to repeat, or be written '\\{'".to_string()),
            '}' | ']' => Err(format!("write '\\{c}' for a literal '{c}'")),
            _ => Ok((one, true)),
        }
    }

    fn quantified(
        &mut self,
        (atom, quantifiable): (PatternInfo, bool),
        before: u32,
    ) -> Result<PatternInfo, String> {
        let Some(c) = self.peek() else {
            return Ok(atom);
        };
        let (lo, hi): (u32, Option<u32>) = match c {
            '*' => {
                self.pos += 1;
                (0, None)
            }
            '+' => {
                self.pos += 1;
                (1, None)
            }
            '?' => {
                self.pos += 1;
                (0, Some(1))
            }
            '{' => {
                self.pos += 1;
                let lo = self.number().ok_or("expected a number after '{'")?;
                let hi = if self.peek() == Some(',') {
                    self.pos += 1;
                    if self.peek() == Some('}') {
                        None
                    } else {
                        Some(self.number().ok_or("expected a number after ','")?)
                    }
                } else {
                    Some(lo)
                };
                if self.peek() != Some('}') {
                    return Err("missing '}' in a repeat count".to_string());
                }
                self.pos += 1;
                if let Some(h) = hi
                    && h < lo
                {
                    return Err(format!("repeat count {{{lo},{h}}} is backwards"));
                }
                (lo, hi)
            }
            _ => return Ok(atom),
        };
        if !quantifiable {
            return Err("'^', '$' and '\\b' cannot be repeated".to_string());
        }
        if self.peek() == Some('?') {
            self.pos += 1; // lazy quantifier: same lengths
        }
        if matches!(self.peek(), Some('*' | '+' | '?' | '{')) {
            return Err("two repeat operators in a row".to_string());
        }
        self.repeats_empty |= atom.min_len == 0;
        // `x{2,}` is written out as `xxx*`.
        let copies = hi.unwrap_or(lo.saturating_add(1)).max(1);
        self.steps = before.saturating_add((self.steps - before).saturating_mul(copies));
        Ok(PatternInfo {
            min_len: atom.min_len.saturating_mul(lo),
            max_len: match (atom.max_len, hi) {
                (Some(0), _) => Some(0),
                (Some(a), Some(h)) => Some(a.saturating_mul(h)),
                _ => None,
            },
        })
    }

    fn number(&mut self) -> Option<u32> {
        let start = self.pos;
        while matches!(self.peek(), Some('0'..='9')) {
            self.pos += 1;
        }
        if self.pos == start || self.pos - start > 4 {
            return None;
        }
        self.chars[start..self.pos]
            .iter()
            .collect::<String>()
            .parse()
            .ok()
    }

    /// Parses an escape after `\`. Returns `true` for a class escape (`\d`, `\w`, …).
    fn escape(&mut self, in_class: bool) -> Result<bool, String> {
        let c = self.peek().ok_or("pattern ends with '\\'")?;
        self.pos += 1;
        match c {
            'd' | 'D' | 'w' | 'W' | 's' | 'S' => Ok(true),
            'n' | 'r' | 't' => Ok(false),
            '-' if in_class => Ok(false),
            c if SYNTAX_CHARS.contains(&c) => Ok(false),
            c => Err(format!("'\\{c}' is not supported")),
        }
    }

    fn class(&mut self) -> Result<(), String> {
        if self.peek() == Some('^') {
            self.pos += 1;
        }
        let mut first = true;
        loop {
            let c = self.peek().ok_or("missing ']'")?;
            if c == ']' && !first {
                self.pos += 1;
                return Ok(());
            }
            if c == ']' {
                return Err("empty character class '[]'".to_string());
            }
            first = false;
            if c == '[' {
                return Err("write '\\[' for a literal '[' inside a class".to_string());
            }
            let (lo, lo_is_class) = self.class_atom()?;
            if self.peek() == Some('-') && self.chars.get(self.pos + 1).is_some_and(|&n| n != ']') {
                self.pos += 1;
                let (hi, hi_is_class) = self.class_atom()?;
                if lo_is_class || hi_is_class {
                    return Err(
                        "a range cannot start or end with '\\d', '\\w' or '\\s'".to_string()
                    );
                }
                if lo > hi {
                    return Err(format!("range '{lo}-{hi}' is backwards"));
                }
            }
        }
    }

    /// Returns the class member char (or `'\0'` for class escapes) and whether it is a class escape.
    fn class_atom(&mut self) -> Result<(char, bool), String> {
        let c = self.peek().ok_or("missing ']'")?;
        self.pos += 1;
        if c == '\\' {
            let esc = self.chars.get(self.pos).copied().unwrap_or('\\');
            let is_class = self.escape(true)?;
            let ch = match esc {
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                other => other,
            };
            return Ok((if is_class { '\0' } else { ch }, is_class));
        }
        Ok((c, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(min: u32, max: Option<u32>) -> PatternInfo {
        PatternInfo {
            min_len: min,
            max_len: max,
        }
    }

    #[test]
    fn measures_common_patterns() {
        assert_eq!(validate_pattern("[0-9]{8}"), Ok(info(8, Some(8))));
        assert_eq!(validate_pattern("SN-\\d{6}"), Ok(info(9, Some(9))));
        assert_eq!(validate_pattern("[A-Z]{2}-[0-9]+"), Ok(info(4, None)));
        assert_eq!(validate_pattern("L0[1-3]|L1[0-2]"), Ok(info(3, Some(3))));
        assert_eq!(validate_pattern("(?:ab)?c"), Ok(info(1, Some(3))));
        assert_eq!(validate_pattern("^\\d{2,4}$"), Ok(info(2, Some(4))));
        assert_eq!(validate_pattern("[^\\s]{1,}"), Ok(info(1, None)));
        assert_eq!(validate_pattern("a\\.b"), Ok(info(3, Some(3))));
        assert_eq!(validate_pattern("[a\\-z]"), Ok(info(1, Some(1))));
        assert_eq!(validate_pattern("\\bFAIL\\b"), Ok(info(4, Some(4))));
    }

    #[test]
    fn knows_groups_empty_repeats_and_size() {
        let f = |p| measure_pattern(p).unwrap();
        assert_eq!(f("(a)(?:b)([(])").groups, 2);
        assert!(f("(a*)*").repeats_empty && f("(?:\\d*)?").repeats_empty);
        assert!(!f("(a*b)*").repeats_empty);
        assert!(f("[0-9]{8}").steps < 20);
        assert_eq!(f("((a{9999}){9999}){9999}").steps, u32::MAX);
    }

    #[test]
    fn rejects_non_portable_or_malformed_patterns() {
        for bad in [
            "", "(?i)abc", "(?<n>a)", "\\A", "\\p{L}", "a{", "a{3,1}", "[z-a]", "[]", "(ab", "ab)",
            "*a", "a**", "[\\d-z]", "}", "]", "\\", "^*", "\\b+", "[\\b]", "\\B",
        ] {
            assert!(validate_pattern(bad).is_err(), "should reject {bad:?}");
        }
    }
}
