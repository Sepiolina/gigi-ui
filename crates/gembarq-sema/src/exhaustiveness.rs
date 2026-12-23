//! Maranget pattern-usefulness matrix for `match` exhaustiveness (`E3001` + `FixIt`)
//! and unreachable arm detection (`W3002`) (RFC-001 §6.4).

use gembarq_syntax::{TextRange, TextSize};

use crate::diag::{Diagnostic, DiagnosticCode};
use crate::hir::{EnumId, HirApp, PatId, PatKind};
use crate::types::{BuiltinEnumKind, Ty};

/// Normalized constructor for Maranget matrix specialization.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Ctor {
    Bool(bool),
    OptSome,
    OptNone,
    ResultOk,
    ResultErr,
    UserEnum {
        enum_id: EnumId,
        variant_idx: usize,
    },
    BuiltinVariant {
        kind: BuiltinEnumKind,
        variant_idx: usize,
    },
    IntRange(i64, i64),
    Lit(String),
}

/// Normalized pattern cell inside the Maranget pattern matrix.
#[derive(Debug, Clone)]
enum NormPat {
    Wild,
    Ctor(Ctor, Vec<NormPat>),
    Or(Vec<NormPat>),
}

/// Concrete uncovered pattern witness returned by [`find_witnesses`].
#[derive(Debug, Clone)]
enum Witness {
    Wild,
    Ctor(Ctor, Vec<Witness>),
}

impl Witness {
    fn render(&self, hir: &HirApp) -> String {
        match self {
            Self::Wild => "_".to_string(),
            Self::Ctor(ctor, args) => match ctor {
                Ctor::Bool(true) => "true".to_string(),
                Ctor::Bool(false) => "false".to_string(),
                Ctor::OptNone => "None".to_string(),
                Ctor::OptSome => format!("Some({})", render_args(args, hir)),
                Ctor::ResultOk => format!("Ok({})", render_args(args, hir)),
                Ctor::ResultErr => format!("Err({})", render_args(args, hir)),
                Ctor::UserEnum {
                    enum_id,
                    variant_idx,
                } => {
                    let e = &hir.enums[*enum_id];
                    format!("{}.{}", e.name, e.variants[*variant_idx].0)
                }
                Ctor::BuiltinVariant { kind, variant_idx } => {
                    let variants = kind.variants();
                    let (vname, _) = &variants[*variant_idx];
                    if matches!(
                        kind,
                        BuiltinEnumKind::HttpError
                            | BuiltinEnumKind::FileError
                            | BuiltinEnumKind::SaveOutcome
                    ) {
                        if args.is_empty() {
                            (*vname).to_string()
                        } else {
                            format!("{vname}({})", render_args(args, hir))
                        }
                    } else {
                        format!("{}.{vname}", kind.as_str())
                    }
                }
                Ctor::IntRange(a, b) if a == b => a.to_string(),
                Ctor::IntRange(a, b) => format!("{a}..={b}"),
                Ctor::Lit(s) => s.clone(),
            },
        }
    }
}

fn render_args(args: &[Witness], hir: &HirApp) -> String {
    args.iter()
        .map(|w| w.render(hir))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Checks a `match` expression or statement for unreachable arms (`W3002`) and non-exhaustiveness
/// (`E3001` with a machine-applicable `FixIt`). `texts` are the only texts a `String` scrutinee
/// can have, if they are known: the buttons of `alert.ask` (A-54).
pub(crate) fn check_match(
    hir: &HirApp,
    scrutinee_ty: &Ty,
    texts: Option<&[String]>,
    arms: &[PatId],
    match_range: TextRange,
    is_expr: bool,
    diagnostics: &mut Vec<Diagnostic>,
) {
    if matches!(scrutinee_ty, Ty::Error) {
        return;
    }

    let col_tys = vec![scrutinee_ty.clone()];
    let mut matrix: Vec<Vec<NormPat>> = Vec::new();

    for &pat_id in arms {
        let norm = normalize_pat(hir, pat_id, scrutinee_ty);
        let row = vec![norm];
        if !is_useful(hir, &matrix, &row, &col_tys) {
            diagnostics.push(Diagnostic::warning(
                DiagnosticCode::W3002,
                hir.pats[pat_id].range,
                "unreachable match arm",
            ));
        } else {
            push_expanded_rows(&mut matrix, row);
        }
    }

    let missing: Vec<String> = match texts {
        Some(texts) => texts
            .iter()
            .map(|t| format!("\"{t}\""))
            .filter(|t| {
                let row = [NormPat::Ctor(Ctor::Lit(t.clone()), vec![])];
                is_useful(hir, &matrix, &row, &col_tys)
            })
            .map(|t| quoted(&t[1..t.len() - 1]))
            .collect(),
        None => find_witnesses(hir, &matrix, &col_tys, 8)
            .iter()
            .filter_map(|row| row.first().map(|w| w.render(hir)))
            .collect(),
    };
    if !missing.is_empty() {
        let summary = missing.join(", ");

        // Build FixIt inserting missing arms right before the closing `}` of the match.
        let insert_at = if match_range.end() > match_range.start() {
            TextRange::empty(match_range.end() - TextSize::from(1))
        } else {
            TextRange::empty(match_range.end())
        };
        let mut fix_text = String::new();
        for m in &missing {
            if is_expr {
                fix_text.push_str(&format!("  {m} => _,\n"));
            } else {
                fix_text.push_str(&format!("  {m} => stop\n"));
            }
        }

        diagnostics.push(
            Diagnostic::error(
                DiagnosticCode::E3001,
                match_range,
                format!("non-exhaustive match: missing {summary}"),
            )
            .with_fixit("Add missing match arms", insert_at, fix_text),
        );
    }
}

/// A text as it is written in a file.
fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '{' => out.push_str("{{"),
            '}' => out.push_str("}}"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn push_expanded_rows(matrix: &mut Vec<Vec<NormPat>>, row: Vec<NormPat>) {
    if let Some(NormPat::Or(alts)) = row.first() {
        let tail = &row[1..];
        for alt in alts {
            let mut next = Vec::with_capacity(row.len());
            next.push(alt.clone());
            next.extend_from_slice(tail);
            push_expanded_rows(matrix, next);
        }
    } else {
        matrix.push(row);
    }
}

/// Converts a HIR pattern into a [`NormPat`] typed against `expected_ty`.
fn normalize_pat(hir: &HirApp, pat_id: PatId, expected_ty: &Ty) -> NormPat {
    let pat = &hir.pats[pat_id];
    match &pat.kind {
        PatKind::Wildcard | PatKind::Bind(_) | PatKind::Error => NormPat::Wild,
        PatKind::Or(subs) => NormPat::Or(
            subs.iter()
                .map(|&s| normalize_pat(hir, s, expected_ty))
                .collect(),
        ),
        PatKind::Literal(raw) => match expected_ty {
            Ty::Bool => match raw.as_str() {
                "true" => NormPat::Ctor(Ctor::Bool(true), vec![]),
                "false" => NormPat::Ctor(Ctor::Bool(false), vec![]),
                _ => NormPat::Wild,
            },
            Ty::Opt(_) if raw == "none" => NormPat::Ctor(Ctor::OptNone, vec![]),
            Ty::Int => {
                if let Some(n) = parse_int_pat(raw) {
                    NormPat::Ctor(Ctor::IntRange(n, n), vec![])
                } else {
                    NormPat::Ctor(Ctor::Lit(raw.clone()), vec![])
                }
            }
            _ => NormPat::Ctor(Ctor::Lit(raw.clone()), vec![]),
        },
        PatKind::Range {
            start,
            end,
            inclusive,
        } => {
            if let (Some(a), Some(b)) = (parse_int_pat(start), parse_int_pat(end)) {
                let hi = if *inclusive { b } else { b.saturating_sub(1) };
                NormPat::Ctor(Ctor::IntRange(a, hi), vec![])
            } else {
                NormPat::Wild
            }
        }
        PatKind::BuiltinUnitVariant(name) => match (expected_ty, name.as_str()) {
            (Ty::Opt(_), "None") => NormPat::Ctor(Ctor::OptNone, vec![]),
            (Ty::BuiltinEnum(kind), vname) => {
                if let Some((idx, _)) = kind
                    .variants()
                    .iter()
                    .enumerate()
                    .find(|(_, (n, _))| *n == vname)
                {
                    NormPat::Ctor(
                        Ctor::BuiltinVariant {
                            kind: *kind,
                            variant_idx: idx,
                        },
                        vec![],
                    )
                } else {
                    NormPat::Wild
                }
            }
            _ => NormPat::Wild,
        },
        PatKind::Variant { path, args } => {
            let vname = path.last().map(String::as_str).unwrap_or("");
            match expected_ty {
                Ty::Opt(inner) => match vname {
                    "Some" => {
                        let sub = args
                            .first()
                            .map_or(NormPat::Wild, |&a| normalize_pat(hir, a, inner));
                        NormPat::Ctor(Ctor::OptSome, vec![sub])
                    }
                    "None" => NormPat::Ctor(Ctor::OptNone, vec![]),
                    _ => NormPat::Wild,
                },
                Ty::Result { ok, err } => match vname {
                    "Ok" => {
                        let sub = args
                            .first()
                            .map_or(NormPat::Wild, |&a| normalize_pat(hir, a, ok));
                        NormPat::Ctor(Ctor::ResultOk, vec![sub])
                    }
                    "Err" => {
                        let sub = args
                            .first()
                            .map_or(NormPat::Wild, |&a| normalize_pat(hir, a, err));
                        NormPat::Ctor(Ctor::ResultErr, vec![sub])
                    }
                    _ => NormPat::Wild,
                },
                Ty::Enum(enum_id) => {
                    let e = &hir.enums[*enum_id];
                    if let Some((idx, _)) = e
                        .variants
                        .iter()
                        .enumerate()
                        .find(|(_, (n, _, _))| n == vname)
                    {
                        NormPat::Ctor(
                            Ctor::UserEnum {
                                enum_id: *enum_id,
                                variant_idx: idx,
                            },
                            vec![],
                        )
                    } else {
                        NormPat::Wild
                    }
                }
                Ty::BuiltinEnum(kind) => {
                    let variants = kind.variants();
                    if let Some((idx, (_, payload_tys))) =
                        variants.iter().enumerate().find(|(_, (n, _))| *n == vname)
                    {
                        let sub_pats: Vec<NormPat> = payload_tys
                            .iter()
                            .enumerate()
                            .map(|(i, pty)| {
                                args.get(i)
                                    .map_or(NormPat::Wild, |&a| normalize_pat(hir, a, pty))
                            })
                            .collect();
                        NormPat::Ctor(
                            Ctor::BuiltinVariant {
                                kind: *kind,
                                variant_idx: idx,
                            },
                            sub_pats,
                        )
                    } else {
                        NormPat::Wild
                    }
                }
                _ => NormPat::Wild,
            }
        }
    }
}

fn parse_int_pat(raw: &str) -> Option<i64> {
    let cleaned = raw.replace('_', "");
    if let Some(hex) = cleaned
        .strip_prefix("0x")
        .or_else(|| cleaned.strip_prefix("0X"))
    {
        i64::from_str_radix(hex, 16).ok()
    } else {
        cleaned.parse::<i64>().ok()
    }
}

/// Returns all constructors and their field types if `ty` has a finite, enumerable domain.
fn all_ctors(hir: &HirApp, ty: &Ty) -> Option<Vec<(Ctor, Vec<Ty>)>> {
    match ty {
        Ty::Bool => Some(vec![
            (Ctor::Bool(true), vec![]),
            (Ctor::Bool(false), vec![]),
        ]),
        Ty::Opt(inner) => Some(vec![
            (Ctor::OptSome, vec![(**inner).clone()]),
            (Ctor::OptNone, vec![]),
        ]),
        Ty::Result { ok, err } => Some(vec![
            (Ctor::ResultOk, vec![(**ok).clone()]),
            (Ctor::ResultErr, vec![(**err).clone()]),
        ]),
        Ty::Enum(enum_id) => {
            let e = &hir.enums[*enum_id];
            Some(
                (0..e.variants.len())
                    .map(|idx| {
                        (
                            Ctor::UserEnum {
                                enum_id: *enum_id,
                                variant_idx: idx,
                            },
                            vec![],
                        )
                    })
                    .collect(),
            )
        }
        Ty::BuiltinEnum(kind) => Some(
            kind.variants()
                .into_iter()
                .enumerate()
                .map(|(idx, (_, tys))| {
                    (
                        Ctor::BuiltinVariant {
                            kind: *kind,
                            variant_idx: idx,
                        },
                        tys,
                    )
                })
                .collect(),
        ),
        _ => None,
    }
}

fn ctor_field_tys(ty: &Ty, ctor: &Ctor) -> Vec<Ty> {
    match (ty, ctor) {
        (Ty::Opt(inner), Ctor::OptSome) => vec![(**inner).clone()],
        (Ty::Result { ok, .. }, Ctor::ResultOk) => vec![(**ok).clone()],
        (Ty::Result { err, .. }, Ctor::ResultErr) => vec![(**err).clone()],
        (_, Ctor::BuiltinVariant { kind, variant_idx }) => kind.variants()[*variant_idx].1.clone(),
        _ => vec![],
    }
}

fn ctor_matches(matrix_ctor: &Ctor, target: &Ctor) -> bool {
    match (matrix_ctor, target) {
        (Ctor::IntRange(a1, b1), Ctor::IntRange(a2, b2)) => *a1 <= *a2 && *b2 <= *b1,
        _ => matrix_ctor == target,
    }
}

fn specialize_matrix(matrix: &[Vec<NormPat>], ctor: &Ctor, arity: usize) -> Vec<Vec<NormPat>> {
    let mut out = Vec::new();
    for row in matrix {
        match &row[0] {
            NormPat::Wild => {
                let mut next = vec![NormPat::Wild; arity];
                next.extend_from_slice(&row[1..]);
                out.push(next);
            }
            NormPat::Ctor(c, sub) if ctor_matches(c, ctor) => {
                let mut next = Vec::with_capacity(arity + row.len() - 1);
                for i in 0..arity {
                    next.push(sub.get(i).cloned().unwrap_or(NormPat::Wild));
                }
                next.extend_from_slice(&row[1..]);
                push_expanded_rows(&mut out, next);
            }
            NormPat::Ctor(_, _) => {}
            NormPat::Or(alts) => {
                for alt in alts {
                    let mut expanded = vec![alt.clone()];
                    expanded.extend_from_slice(&row[1..]);
                    out.extend(specialize_matrix(&[expanded], ctor, arity));
                }
            }
        }
    }
    out
}

fn default_matrix(matrix: &[Vec<NormPat>]) -> Vec<Vec<NormPat>> {
    let mut out = Vec::new();
    for row in matrix {
        if matches!(row[0], NormPat::Wild) {
            out.push(row[1..].to_vec());
        }
    }
    out
}

fn is_useful(hir: &HirApp, matrix: &[Vec<NormPat>], row: &[NormPat], col_tys: &[Ty]) -> bool {
    if row.is_empty() {
        return matrix.is_empty();
    }

    match &row[0] {
        NormPat::Or(alts) => alts.iter().any(|alt| {
            let mut next = Vec::with_capacity(row.len());
            next.push(alt.clone());
            next.extend_from_slice(&row[1..]);
            is_useful(hir, matrix, &next, col_tys)
        }),
        NormPat::Ctor(ctor, sub) => {
            let field_tys = ctor_field_tys(&col_tys[0], ctor);
            let arity = field_tys.len();
            let spec_m = specialize_matrix(matrix, ctor, arity);
            let mut spec_row = Vec::with_capacity(arity + row.len() - 1);
            for i in 0..arity {
                spec_row.push(sub.get(i).cloned().unwrap_or(NormPat::Wild));
            }
            spec_row.extend_from_slice(&row[1..]);
            let mut spec_tys = field_tys;
            spec_tys.extend_from_slice(&col_tys[1..]);
            is_useful(hir, &spec_m, &spec_row, &spec_tys)
        }
        NormPat::Wild => {
            if let Some(finite_ctors) = all_ctors(hir, &col_tys[0]) {
                let present_complete = finite_ctors.iter().all(|(c, _)| {
                    matrix
                        .iter()
                        .any(|r| matches!(&r[0], NormPat::Ctor(mc, _) if mc == c))
                });
                if present_complete {
                    return finite_ctors.iter().any(|(c, ftys)| {
                        let arity = ftys.len();
                        let spec_m = specialize_matrix(matrix, c, arity);
                        let mut spec_row = vec![NormPat::Wild; arity];
                        spec_row.extend_from_slice(&row[1..]);
                        let mut spec_tys = ftys.clone();
                        spec_tys.extend_from_slice(&col_tys[1..]);
                        is_useful(hir, &spec_m, &spec_row, &spec_tys)
                    });
                }
            }
            let def_m = default_matrix(matrix);
            is_useful(hir, &def_m, &row[1..], &col_tys[1..])
        }
    }
}

fn find_witnesses(
    hir: &HirApp,
    matrix: &[Vec<NormPat>],
    col_tys: &[Ty],
    limit: usize,
) -> Vec<Vec<Witness>> {
    if limit == 0 {
        return Vec::new();
    }
    if col_tys.is_empty() {
        return if matrix.is_empty() {
            vec![vec![]]
        } else {
            vec![]
        };
    }

    if let Some(finite_ctors) = all_ctors(hir, &col_tys[0]) {
        let mut present: Vec<&Ctor> = Vec::new();
        for row in matrix {
            if let NormPat::Ctor(c, _) = &row[0]
                && !present.contains(&c)
            {
                present.push(c);
            }
        }

        if present.is_empty() {
            // Only wildcards in column 0: check default matrix.
            let def_m = default_matrix(matrix);
            return find_witnesses(hir, &def_m, &col_tys[1..], limit)
                .into_iter()
                .map(|mut tail| {
                    tail.insert(0, Witness::Wild);
                    tail
                })
                .collect();
        }

        let mut missing_ctors: Vec<(Ctor, Vec<Ty>)> = Vec::new();
        for (c, ftys) in &finite_ctors {
            if !present.contains(&c) {
                missing_ctors.push((c.clone(), ftys.clone()));
            }
        }

        let mut results = Vec::new();
        if missing_ctors.is_empty() {
            // Every top-level constructor appears at least once; recurse into each to find nested gaps.
            for (c, ftys) in &finite_ctors {
                if results.len() >= limit {
                    break;
                }
                let arity = ftys.len();
                let spec_m = specialize_matrix(matrix, c, arity);
                let mut spec_tys = ftys.clone();
                spec_tys.extend_from_slice(&col_tys[1..]);
                let sub = find_witnesses(hir, &spec_m, &spec_tys, limit - results.len());
                for mut w_row in sub {
                    let arg_w: Vec<Witness> = w_row.drain(..arity).collect();
                    w_row.insert(0, Witness::Ctor(c.clone(), arg_w));
                    results.push(w_row);
                }
            }
        } else {
            // Some constructors are completely missing AND some present constructors might have nested gaps.
            let def_m = default_matrix(matrix);
            if !def_m.is_empty() {
                // There is a wildcard row; check if any present ctor still has gaps not covered by wildcard,
                // plus whether default matrix covers the missing ctors.
                let def_witnesses = find_witnesses(hir, &def_m, &col_tys[1..], limit);
                for (c, ftys) in &missing_ctors {
                    for tail in &def_witnesses {
                        if results.len() >= limit {
                            break;
                        }
                        let mut row = Vec::with_capacity(1 + tail.len());
                        row.push(Witness::Ctor(c.clone(), vec![Witness::Wild; ftys.len()]));
                        row.extend_from_slice(tail);
                        results.push(row);
                    }
                }
            } else {
                // No wildcard in column 0: first check nested gaps on present constructors, then report missing constructors.
                for (c, ftys) in &finite_ctors {
                    if results.len() >= limit {
                        break;
                    }
                    if present.contains(&c) {
                        let arity = ftys.len();
                        let spec_m = specialize_matrix(matrix, c, arity);
                        let mut spec_tys = ftys.clone();
                        spec_tys.extend_from_slice(&col_tys[1..]);
                        let sub = find_witnesses(hir, &spec_m, &spec_tys, limit - results.len());
                        for mut w_row in sub {
                            let arg_w: Vec<Witness> = w_row.drain(..arity).collect();
                            w_row.insert(0, Witness::Ctor(c.clone(), arg_w));
                            results.push(w_row);
                        }
                    } else {
                        let tail = find_witnesses(hir, &[], &col_tys[1..], 1);
                        if let Some(t) = tail.into_iter().next() {
                            let mut row = Vec::with_capacity(1 + t.len());
                            row.push(Witness::Ctor(c.clone(), vec![Witness::Wild; ftys.len()]));
                            row.extend(t);
                            results.push(row);
                        }
                    }
                }
            }
        }
        results
    } else {
        // Infinite domain (`Int`, `String`, `Float`, …): requires a wildcard row in column 0.
        let def_m = default_matrix(matrix);
        find_witnesses(hir, &def_m, &col_tys[1..], limit)
            .into_iter()
            .map(|mut tail| {
                tail.insert(0, Witness::Wild);
                tail
            })
            .collect()
    }
}
