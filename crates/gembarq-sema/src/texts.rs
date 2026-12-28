//! The texts an app shows and their translations (A-68).
//!
//! A `language th { "Save" = "บันทึก" }` block gives the translations of one language. A text with
//! values in it is written with numbers for them: `"Received {1} of {2}"`. What an operator can
//! read comes from the descriptors: settings and arguments marked `shown`.

use std::collections::{HashMap, HashSet};

use gembarq_behaviors::{DescriptorRegistry, ParamDescriptor};
use gembarq_syntax::TextRange;

use crate::diag::{Diagnostic, DiagnosticCode};
use crate::hir::*;

/// A text of the app that operators can read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShownText {
    /// What its translations are found by: the source between the quotes, values as `{1}`, `{2}`.
    pub key: String,
    /// Where it is first written.
    pub range: TextRange,
    /// The screen it is first shown on; `None` when only events of the app show it.
    pub station: Option<StationId>,
    /// Kept in a value first and shown from there. Such a value may also hold something that is
    /// not a text for people, so it is offered for translation but never asked for.
    pub kept: bool,
}

/// Every text operators can read, each once, in the order of the file.
#[must_use]
pub fn shown_texts(hir: &HirApp, registry: &DescriptorRegistry) -> Vec<ShownText> {
    let mut c = Collector {
        hir,
        found: Vec::new(),
        locals: HashSet::new(),
        globals: HashSet::new(),
    };
    for (id, st) in hir.stations.iter() {
        if let Some(t) = st.title {
            c.shown(t, Some(id), false);
        }
    }
    for (_, w) in hir.widgets.iter() {
        for (name, value, _) in &w.args {
            if registry.widget_prop(&w.kind, name).is_some_and(|p| p.shown) {
                c.shown(*value, Some(w.station), false);
            }
        }
    }
    for h in handlers(hir) {
        c.calls(&h.body, station_of(h), registry);
    }
    // Then the texts that are kept in a value which some place above shows.
    for (slot, l) in hir.locals.iter() {
        if let Some(init) = l.init.filter(|_| c.locals.contains(&slot)) {
            c.shown(init, Some(l.station), true);
        }
    }
    for (slot, g) in hir.globals.iter() {
        if let Some(init) = g.init.filter(|_| c.globals.contains(&slot)) {
            c.shown(init, None, true);
        }
    }
    for h in handlers(hir) {
        c.kept(&h.body, station_of(h));
    }

    let mut best: HashMap<String, ShownText> = HashMap::new();
    for t in c.found {
        match best.get_mut(&t.key) {
            Some(b) if (b.kept, b.range.start()) <= (t.kept, t.range.start()) => {}
            Some(b) => *b = t,
            None => {
                best.insert(t.key.clone(), t);
            }
        }
    }
    let mut out: Vec<ShownText> = best.into_values().collect();
    out.sort_by_key(|t| t.range.start());
    out
}

/// Whether a text must be translated for its language to be complete: it has a word in it, and is
/// not a code such as `L01` or `PO-1234`.
#[must_use]
pub fn needs_translation(t: &ShownText) -> bool {
    let words = without_values(&t.key);
    let code = words.chars().any(|c| c.is_ascii_digit())
        && !words.chars().any(|c| c.is_lowercase() || c.is_whitespace());
    !t.kept && !code
}

fn handlers(hir: &HirApp) -> impl Iterator<Item = &HandlerDef> {
    let app = hir.app_handlers.iter().map(|(_, h)| h);
    app.chain(hir.station_handlers.iter().map(|(_, h)| h))
}

fn station_of(h: &HandlerDef) -> Option<StationId> {
    match h.owner {
        WriterScope::App => None,
        WriterScope::Station(s) => Some(s),
    }
}

/// The text of a key without its `{1}` and its escapes.
fn without_values(key: &str) -> String {
    let mut out = String::new();
    let mut chars = key.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                // `\u{e01}` is one letter, written by its number.
                if chars.next() == Some('u') {
                    let code: String = chars.by_ref().take_while(|c| *c != '}').collect();
                    let code = code.trim_start_matches('{');
                    out.extend(u32::from_str_radix(code, 16).ok().and_then(char::from_u32));
                }
            }
            '{' if chars.peek().is_some_and(char::is_ascii_digit) => {
                for c in chars.by_ref() {
                    if c == '}' {
                        break;
                    }
                }
            }
            _ => out.push(c),
        }
    }
    out
}

struct Collector<'a> {
    hir: &'a HirApp,
    found: Vec<ShownText>,
    /// Values that are shown as they are.
    locals: HashSet<LocalSlot>,
    globals: HashSet<GlobalSlot>,
}

impl Collector<'_> {
    /// `e` is shown: finds the texts it can be. A comparison or an argument is not shown.
    fn shown(&mut self, e: ExprId, station: Option<StationId>, kept: bool) {
        let expr = &self.hir.exprs[e];
        match &expr.kind {
            ExprKind::StringLit { key, interps, .. } => {
                // A text put together before it is kept cannot be taken apart again to translate it.
                let whole = !kept || interps.is_empty();
                if whole && without_values(key).chars().any(char::is_alphabetic) {
                    self.found.push(ShownText {
                        key: key.clone(),
                        range: expr.range,
                        station,
                        kept,
                    });
                }
                if !kept {
                    for &i in interps {
                        self.shown(i, station, kept);
                    }
                }
            }
            ExprKind::If {
                then_branch,
                else_branch,
                ..
            } => {
                self.shown(*then_branch, station, kept);
                self.shown(*else_branch, station, kept);
            }
            ExprKind::Match { arms, .. } => {
                for (_, v) in arms {
                    self.shown(*v, station, kept);
                }
            }
            ExprKind::Binary { lhs, op, rhs } if op == "??" || (op == "+" && !kept) => {
                self.shown(*lhs, station, kept);
                self.shown(*rhs, station, kept);
            }
            ExprKind::List(items) => {
                for &i in items {
                    self.shown(i, station, kept);
                }
            }
            ExprKind::Record(fields) => {
                for (_, v) in fields {
                    self.shown(*v, station, kept);
                }
            }
            ExprKind::LocalField(s) if !kept => {
                self.locals.insert(*s);
            }
            ExprKind::GlobalField(s) if !kept => {
                self.globals.insert(*s);
            }
            _ => {}
        }
    }

    /// Messages and popups in a list of steps.
    fn calls(
        &mut self,
        stmts: &[StmtId],
        station: Option<StationId>,
        registry: &DescriptorRegistry,
    ) {
        let hir = self.hir;
        for &id in stmts {
            match &hir.stmts[id].kind {
                StmtKind::Expr(e)
                | StmtKind::Let { value: e, .. }
                | StmtKind::Set { value: e, .. } => self.call(*e, station, registry),
                StmtKind::SubEvent { branches } => {
                    for b in branches {
                        self.calls(&b.body, station, registry);
                    }
                }
                StmtKind::For { body, .. } => self.calls(body, station, registry),
                StmtKind::Match { scrutinee, arms } => {
                    self.call(*scrutinee, station, registry);
                    for (_, body) in arms {
                        self.calls(body, station, registry);
                    }
                }
                _ => {}
            }
        }
    }

    fn call(&mut self, e: ExprId, station: Option<StationId>, registry: &DescriptorRegistry) {
        let hir = self.hir;
        let e = match hir.exprs[e].kind {
            ExprKind::Await(inner) => inner,
            _ => e,
        };
        let action = |on: &ResolvedSymbol, name: &str| match on {
            ResolvedSymbol::Singleton(s) => registry.singleton(s)?.actions.get(name),
            // A message in a banner (A-82).
            ResolvedSymbol::Widget(w) => {
                let kind = &hir.widgets[*w].kind;
                registry.widget(kind)?.actions.get(name)
            }
            _ => None,
        };
        if let ExprKind::Call { callee, args } = &hir.exprs[e].kind
            && let ExprKind::Field { base, field } = &hir.exprs[*callee].kind
            && let ExprKind::Symbol(on) = &hir.exprs[*base].kind
            && let Some(action) = action(on, field)
        {
            let is_shown = |p: &ParamDescriptor| p.shown;
            for (arg, _) in args.iter().zip(&action.args).filter(|(_, p)| is_shown(p)) {
                self.shown(*arg, station, false);
            }
        }
    }

    /// Texts put into a value that is shown.
    fn kept(&mut self, stmts: &[StmtId], station: Option<StationId>) {
        let hir = self.hir;
        for &id in stmts {
            match &hir.stmts[id].kind {
                StmtKind::Set { place, op, value } if op == "=" => {
                    let is_shown = match place {
                        PlaceTarget::Local { slot, fields } => {
                            fields.is_empty() && self.locals.contains(slot)
                        }
                        PlaceTarget::Global { slot, fields } => {
                            fields.is_empty() && self.globals.contains(slot)
                        }
                        PlaceTarget::Error => false,
                    };
                    if is_shown {
                        self.shown(*value, station, true);
                    }
                }
                StmtKind::SubEvent { branches } => {
                    for b in branches {
                        self.kept(&b.body, station);
                    }
                }
                StmtKind::For { body, .. } => self.kept(body, station),
                StmtKind::Match { arms, .. } => {
                    for (_, body) in arms {
                        self.kept(body, station);
                    }
                }
                _ => {}
            }
        }
    }
}

/// Checks the `language` blocks: every language and text once, only values the text has, and
/// nothing left without a translation.
pub(crate) fn check(hir: &HirApp, registry: &DescriptorRegistry, diags: &mut Vec<Diagnostic>) {
    if hir.languages.is_empty() {
        return;
    }
    let texts = shown_texts(hir, registry);
    let own = hir.main_language();
    let mut seen = HashSet::from([own.to_lowercase()]);
    for l in &hir.languages {
        if !seen.insert(l.code.to_lowercase()) {
            let (message, help) = if l.code.eq_ignore_ascii_case(own) {
                (
                    format!("the app itself is written in `{own}`"),
                    "Remove this block. If the app is written in another language, say so in its first lines, such as `language = \"th\"`.",
                )
            } else {
                (
                    format!("the language `{}` has two blocks", l.code),
                    "Put all translations of a language in one block.",
                )
            };
            diags.push(
                Diagnostic::error(DiagnosticCode::E2058, l.code_range, message).with_help(help),
            );
        }
        entries(l, &texts, diags);

        let done: HashSet<&str> = l
            .texts
            .iter()
            .filter(|t| !t.is_empty())
            .map(|t| t.key.as_str())
            .collect();
        let open: Vec<&ShownText> = texts
            .iter()
            .filter(|t| needs_translation(t) && !done.contains(t.key.as_str()))
            .collect();
        if let Some(first) = open.first() {
            let rest = match open.len() {
                1 => String::new(),
                2 => " and 1 more".to_string(),
                n => format!(" and {} more", n - 1),
            };
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W2059,
                    l.code_range,
                    format!("no `{}` translation yet for \"{}\"{rest}", l.code, first.key),
                )
                .with_help("Until there is one, the text is shown as the app has it. In Studio, Languages lists what is missing."),
            );
        }
    }
}

fn entries(l: &LanguageDef, texts: &[ShownText], diags: &mut Vec<Diagnostic>) {
    let mut seen = HashSet::new();
    for t in &l.texts {
        if !seen.insert(t.key.as_str()) {
            diags.push(
                Diagnostic::error(
                    DiagnosticCode::E2058,
                    t.range,
                    format!("\"{}\" is translated twice", t.key),
                )
                .with_help("Keep one of the two."),
            );
        }
        if let Some(at) = t.wrong_value {
            let message = if t.values == 0 {
                "this text has no values in it".to_string()
            } else {
                "only the values of the text can stand here".to_string()
            };
            let help = match t.values {
                0 => "Write { twice to show one: {{.".to_string(),
                1 => "Write {1} where the value goes.".to_string(),
                n => format!("Write {{1}} to {{{n}}} where the values go, in any order."),
            };
            diags.push(Diagnostic::error(DiagnosticCode::E2058, at, message).with_help(help));
            continue;
        }
        if !t.is_empty()
            && let Some(n) = (1..=t.values).find(|n| !t.uses(*n))
        {
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W2059,
                    t.range,
                    format!("the translation leaves out {{{n}}}"),
                )
                .with_help("Operators who read it do not see that value."),
            );
        }
        // A plain text may be a word the server sends, so only these can be known to be unused.
        if t.values > 0 && !texts.iter().any(|s| s.key == t.key) {
            diags.push(
                Diagnostic::warning(
                    DiagnosticCode::W2060,
                    t.range,
                    "the app does not show this text",
                )
                .with_help("The text may have changed since. A text with values can only be translated where it is shown, not when it is kept in a value first."),
            );
        }
    }
}
