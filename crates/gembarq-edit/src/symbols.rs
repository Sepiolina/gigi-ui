//! Scope-aware symbol index (declarations + references) built from the CST and the
//! name-resolved HIR, used for rename (RFC-001 §8.3) and semantic tokens.
//!
//! Names that cannot be shadowed (`global.x`, `local.x`, `config.x`, types, stations,
//! `Enum.Variant` patterns, `goto`, `writable_by`) are read from the CST. Bare identifiers,
//! whose meaning depends on lexical bindings, come from sema's resolution in the HIR.

use std::collections::BTreeMap;

use gembarq_sema::SemaResult;
use gembarq_sema::hir::{ExprKind, ResolvedSymbol, TriggerTarget, WriterScope};
use gembarq_syntax::{SyntaxKind, SyntaxNode, SyntaxToken};
use rowan::NodeOrToken;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::cst::{child, children, idents, off, token};
use crate::path::decl_name;

/// A renameable program symbol, identified by its scope and name.
#[derive(
    Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Symbol {
    /// `station Name`.
    Station {
        /// Station name.
        name: String,
    },
    /// `global { name: … }`.
    Global {
        /// Field name.
        name: String,
    },
    /// `config { name: … }`.
    Config {
        /// Field name.
        name: String,
    },
    /// `local { name: … }` of a station.
    Local {
        /// Owning station.
        station: String,
        /// Field name.
        name: String,
    },
    /// `enum Name`.
    Enum {
        /// Enum name.
        name: String,
    },
    /// Variant of a user enum.
    Variant {
        /// Enum name.
        r#enum: String,
        /// Variant name.
        name: String,
    },
    /// `type Name = …`.
    Type {
        /// Alias name.
        name: String,
    },
    /// `api Name`.
    Api {
        /// Api name.
        name: String,
    },
    /// Endpoint of an api.
    Endpoint {
        /// Api name.
        api: String,
        /// Endpoint name.
        name: String,
    },
    /// Behavior instance; `station: None` means app scope.
    Behavior {
        /// Owning station, or `None` for app scope.
        station: Option<String>,
        /// Instance name.
        name: String,
    },
    /// Widget `#id` of a station.
    Widget {
        /// Owning station.
        station: String,
        /// Widget id.
        name: String,
    },
    /// Event label; `station: None` means app scope.
    Label {
        /// Owning station, or `None` for app scope.
        station: Option<String>,
        /// Label name.
        name: String,
    },
}

impl Symbol {
    /// The symbol's current name.
    #[must_use]
    pub fn name(&self) -> &str {
        match self {
            Self::Station { name }
            | Self::Global { name }
            | Self::Config { name }
            | Self::Local { name, .. }
            | Self::Enum { name }
            | Self::Variant { name, .. }
            | Self::Type { name }
            | Self::Api { name }
            | Self::Endpoint { name, .. }
            | Self::Behavior { name, .. }
            | Self::Widget { name, .. }
            | Self::Label { name, .. } => name,
        }
    }

    /// The symbol with a different name in the same scope.
    #[must_use]
    pub fn renamed(&self, new: &str) -> Self {
        let mut s = self.clone();
        match &mut s {
            Self::Station { name }
            | Self::Global { name }
            | Self::Config { name }
            | Self::Local { name, .. }
            | Self::Enum { name }
            | Self::Variant { name, .. }
            | Self::Type { name }
            | Self::Api { name }
            | Self::Endpoint { name, .. }
            | Self::Behavior { name, .. }
            | Self::Widget { name, .. }
            | Self::Label { name, .. } => *name = new.to_string(),
        }
        s
    }
}

/// One occurrence of a [`Symbol`] in the text (UTF-8 byte range of the name token).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Occurrence {
    /// Byte range of the identifier token.
    pub range: (usize, usize),
    /// The symbol.
    pub symbol: Symbol,
    /// `true` for the declaring occurrence.
    pub decl: bool,
}

/// All symbol occurrences in a file, sorted by position.
#[derive(Debug, Clone, Default)]
pub struct SymbolIndex {
    occurrences: Vec<Occurrence>,
}

impl SymbolIndex {
    /// Builds the index from a parsed tree and its semantic analysis.
    #[must_use]
    pub fn build(root: &SyntaxNode, sema: Option<&SemaResult>) -> Self {
        let mut b = Builder {
            map: BTreeMap::new(),
        };
        b.cst_pass(root);
        if let Some(sema) = sema {
            b.hir_pass(root, sema);
        }
        let occurrences = b.map.into_values().collect();
        Self { occurrences }
    }

    /// All occurrences, sorted by start offset.
    #[must_use]
    pub fn occurrences(&self) -> &[Occurrence] {
        &self.occurrences
    }

    /// The occurrence whose token contains byte offset `at` (touching either end counts).
    #[must_use]
    pub fn at(&self, at: usize) -> Option<&Occurrence> {
        self.occurrences
            .iter()
            .find(|o| o.range.0 <= at && at <= o.range.1)
    }

    /// All occurrences of `symbol`.
    pub fn of<'a>(&'a self, symbol: &'a Symbol) -> impl Iterator<Item = &'a Occurrence> + 'a {
        self.occurrences.iter().filter(move |o| &o.symbol == symbol)
    }

    /// `true` if some declaration in the file declares `symbol`.
    #[must_use]
    pub fn is_declared(&self, symbol: &Symbol) -> bool {
        self.occurrences
            .iter()
            .any(|o| o.decl && &o.symbol == symbol)
    }

    /// Declared symbols.
    pub fn declarations(&self) -> impl Iterator<Item = &Symbol> {
        self.occurrences
            .iter()
            .filter(|o| o.decl)
            .map(|o| &o.symbol)
    }
}

struct Builder {
    map: BTreeMap<(usize, usize), Occurrence>,
}

fn station_of(node: &SyntaxNode) -> Option<String> {
    node.ancestors()
        .find(|a| a.kind() == SyntaxKind::STATION_DECL)
        .and_then(|s| decl_name(&s))
}

fn tok_range(t: &SyntaxToken) -> (usize, usize) {
    let r = t.text_range();
    (off(r.start()), off(r.end()))
}

impl Builder {
    fn add(&mut self, tok: &SyntaxToken, symbol: Symbol, decl: bool) {
        let range = tok_range(tok);
        self.map.entry(range).or_insert(Occurrence {
            range,
            symbol,
            decl,
        });
    }

    fn name_tok(node: &SyntaxNode) -> Option<SyntaxToken> {
        let name = decl_name(node)?;
        node.descendants_with_tokens()
            .filter_map(NodeOrToken::into_token)
            .find(|t| t.kind().is_ident_like() && t.text() == name)
            .filter(|t| {
                // For decls whose first ident is a keyword/kind, skip it.
                !matches!(
                    t.kind(),
                    SyntaxKind::STATION_KW
                        | SyntaxKind::ENUM_KW
                        | SyntaxKind::TYPE_KW
                        | SyntaxKind::API_KW
                )
            })
    }

    fn decl_tok(node: &SyntaxNode) -> Option<SyntaxToken> {
        match node.kind() {
            SyntaxKind::STATION_DECL
            | SyntaxKind::ENUM_DECL
            | SyntaxKind::TYPE_DECL
            | SyntaxKind::API_DECL
            | SyntaxKind::BEHAVIOR_INST
            | SyntaxKind::ENDPOINT_DECL => idents(node).into_iter().nth(1),
            SyntaxKind::WIDGET => child(node, SyntaxKind::WIDGET_ID).and_then(|w| idents(&w).pop()),
            SyntaxKind::EVENT => {
                child(node, SyntaxKind::EVENT_LABEL).and_then(|l| idents(&l).pop())
            }
            _ => Self::name_tok(node),
        }
    }

    fn cst_pass(&mut self, root: &SyntaxNode) {
        let enums: Vec<String> = children(root, SyntaxKind::ENUM_DECL)
            .iter()
            .filter_map(decl_name)
            .collect();
        let types: Vec<String> = children(root, SyntaxKind::TYPE_DECL)
            .iter()
            .filter_map(decl_name)
            .collect();

        for node in root.descendants() {
            let station = || station_of(&node);
            match node.kind() {
                SyntaxKind::APP_HEADER => {
                    if let Some(t) = token(&node, SyntaxKind::START_KW).and_then(|s| next_ident(&s))
                    {
                        self.add(
                            &t,
                            Symbol::Station {
                                name: t.text().into(),
                            },
                            false,
                        );
                    }
                }
                SyntaxKind::STATION_DECL => self.decl(&node, |n| Symbol::Station { name: n }),
                SyntaxKind::ENUM_DECL => {
                    let Some(en) = decl_name(&node) else { continue };
                    self.decl(&node, |n| Symbol::Enum { name: n });
                    for v in children(&node, SyntaxKind::ENUM_VARIANT) {
                        let e = en.clone();
                        self.decl(&v, move |n| Symbol::Variant { r#enum: e, name: n });
                    }
                }
                SyntaxKind::TYPE_DECL => self.decl(&node, |n| Symbol::Type { name: n }),
                SyntaxKind::API_DECL => {
                    let Some(api) = decl_name(&node) else {
                        continue;
                    };
                    self.decl(&node, |n| Symbol::Api { name: n });
                    for ep in children(&node, SyntaxKind::ENDPOINT_DECL) {
                        let a = api.clone();
                        self.decl(&ep, move |n| Symbol::Endpoint { api: a, name: n });
                    }
                }
                SyntaxKind::CONFIG_FIELD => self.decl(&node, |n| Symbol::Config { name: n }),
                SyntaxKind::STATE_FIELD => match node.parent().map(|p| p.kind()) {
                    Some(SyntaxKind::GLOBAL_BLOCK) => {
                        self.decl(&node, |n| Symbol::Global { name: n })
                    }
                    Some(SyntaxKind::LOCAL_BLOCK) => {
                        if let Some(st) = station() {
                            self.decl(&node, move |n| Symbol::Local {
                                station: st,
                                name: n,
                            });
                        }
                    }
                    _ => {}
                },
                SyntaxKind::BEHAVIOR_INST => {
                    let st = station();
                    self.decl(&node, move |n| Symbol::Behavior {
                        station: st,
                        name: n,
                    });
                }
                SyntaxKind::WIDGET => {
                    if let Some(st) = station() {
                        self.decl(&node, move |n| Symbol::Widget {
                            station: st,
                            name: n,
                        });
                    }
                }
                SyntaxKind::EVENT => {
                    let st = station();
                    self.decl(&node, move |n| Symbol::Label {
                        station: st,
                        name: n,
                    });
                }
                SyntaxKind::SCOPE_REF => {
                    if token(&node, SyntaxKind::AT).is_none()
                        && let Some(t) = idents(&node).pop()
                    {
                        self.add(
                            &t,
                            Symbol::Station {
                                name: t.text().into(),
                            },
                            false,
                        );
                    }
                }
                SyntaxKind::GOTO_ACTION => {
                    if let Some(t) = idents(&node).into_iter().nth(1) {
                        self.add(
                            &t,
                            Symbol::Station {
                                name: t.text().into(),
                            },
                            false,
                        );
                    }
                }
                SyntaxKind::TYPE_REF => {
                    if let Some(p) = child(&node, SyntaxKind::PATH) {
                        let ids = idents(&p);
                        if let [t] = ids.as_slice() {
                            let name = t.text().to_string();
                            if enums.contains(&name) {
                                self.add(t, Symbol::Enum { name }, false);
                            } else if types.contains(&name) {
                                self.add(t, Symbol::Type { name }, false);
                            }
                        }
                    }
                }
                SyntaxKind::VARIANT_PAT => {
                    if let Some(p) = child(&node, SyntaxKind::PATH)
                        && let [e, v] = idents(&p).as_slice()
                        && enums.iter().any(|n| n == e.text())
                    {
                        self.add(
                            e,
                            Symbol::Enum {
                                name: e.text().into(),
                            },
                            false,
                        );
                        self.add(
                            v,
                            Symbol::Variant {
                                r#enum: e.text().into(),
                                name: v.text().into(),
                            },
                            false,
                        );
                    }
                }
                SyntaxKind::PLACE => {
                    let mut toks = node
                        .children_with_tokens()
                        .filter_map(NodeOrToken::into_token)
                        .filter(|t| t.kind().is_ident_like());
                    let scope = toks.next();
                    let field = toks.next();
                    if let (Some(s), Some(f)) = (scope, field) {
                        self.scoped_field(&s, &f, station());
                    }
                }
                SyntaxKind::FIELD_EXPR => {
                    // `global.x` / `local.x` / `config.x`
                    if let Some(base) = node.children().next()
                        && base.kind() == SyntaxKind::SCOPE_EXPR
                        && let Some(s) = base.first_token()
                        && let Some(f) = idents(&node).pop()
                    {
                        self.scoped_field(&s, &f, station());
                    }
                }
                _ => {}
            }
        }
    }

    fn scoped_field(&mut self, scope: &SyntaxToken, field: &SyntaxToken, station: Option<String>) {
        let name = field.text().to_string();
        let sym = match scope.kind() {
            SyntaxKind::GLOBAL_KW => Symbol::Global { name },
            SyntaxKind::CONFIG_KW => Symbol::Config { name },
            SyntaxKind::LOCAL_KW => match station {
                Some(station) => Symbol::Local { station, name },
                None => return,
            },
            _ => return,
        };
        self.add(field, sym, false);
    }

    fn decl(&mut self, node: &SyntaxNode, make: impl FnOnce(String) -> Symbol) {
        if let Some(t) = Self::decl_tok(node) {
            let sym = make(t.text().to_string());
            self.add(&t, sym, true);
        }
    }

    fn hir_pass(&mut self, root: &SyntaxNode, sema: &SemaResult) {
        let hir = &sema.hir;
        let station_name = |scope: WriterScope| match scope {
            WriterScope::App => None,
            WriterScope::Station(id) => Some(hir.stations[id].name.clone()),
        };
        let symbol_for = |sym: &ResolvedSymbol| -> Option<Symbol> {
            Some(match sym {
                ResolvedSymbol::Enum(id) => Symbol::Enum {
                    name: hir.enums[*id].name.clone(),
                },
                ResolvedSymbol::Api(id) => Symbol::Api {
                    name: hir.apis[*id].name.clone(),
                },
                ResolvedSymbol::AppBehavior(id) => Symbol::Behavior {
                    station: None,
                    name: hir.app_behaviors[*id].name.clone(),
                },
                ResolvedSymbol::StationBehavior(id) => {
                    let b = &hir.station_behaviors[*id];
                    Symbol::Behavior {
                        station: station_name(b.owner),
                        name: b.name.clone(),
                    }
                }
                ResolvedSymbol::Widget(id) => {
                    let w = &hir.widgets[*id];
                    Symbol::Widget {
                        station: hir.stations[w.station].name.clone(),
                        name: w.id.clone()?,
                    }
                }
                ResolvedSymbol::EventLabel(scope, hid) => {
                    let h = match scope {
                        WriterScope::App => &hir.app_handlers[*hid],
                        WriterScope::Station(_) => &hir.station_handlers[*hid],
                    };
                    Symbol::Label {
                        station: station_name(*scope),
                        name: h.label.clone()?,
                    }
                }
                _ => return None,
            })
        };

        for (_, e) in hir.exprs.iter() {
            match &e.kind {
                ExprKind::Symbol(sym) => {
                    if let Some(s) = symbol_for(sym)
                        && let Some(t) = ident_in(root, e.range, true)
                    {
                        self.add(&t, s, false);
                    }
                }
                ExprKind::Field { base, field } => {
                    let sym = match &hir.exprs[*base].kind {
                        ExprKind::Symbol(ResolvedSymbol::Enum(id)) => Symbol::Variant {
                            r#enum: hir.enums[*id].name.clone(),
                            name: field.clone(),
                        },
                        ExprKind::Symbol(ResolvedSymbol::Api(id)) => Symbol::Endpoint {
                            api: hir.apis[*id].name.clone(),
                            name: field.clone(),
                        },
                        _ => continue,
                    };
                    if let Some(t) = ident_in(root, e.range, false) {
                        self.add(&t, sym, false);
                    }
                }
                _ => {}
            }
        }

        for h in hir
            .app_handlers
            .as_slice()
            .iter()
            .chain(hir.station_handlers.as_slice())
        {
            let sym = match &h.trigger {
                TriggerTarget::AppBehavior { behavior, .. } => Symbol::Behavior {
                    station: None,
                    name: hir.app_behaviors[*behavior].name.clone(),
                },
                TriggerTarget::StationBehavior { behavior, .. } => {
                    let b = &hir.station_behaviors[*behavior];
                    Symbol::Behavior {
                        station: station_name(b.owner),
                        name: b.name.clone(),
                    }
                }
                TriggerTarget::Widget { widget, .. } => {
                    let w = &hir.widgets[*widget];
                    let Some(id) = w.id.clone() else { continue };
                    Symbol::Widget {
                        station: hir.stations[w.station].name.clone(),
                        name: id,
                    }
                }
                _ => continue,
            };
            if let Some(t) = ident_in(root, h.trigger_range, true) {
                self.add(&t, sym, false);
            }
        }
    }
}

/// First (or last) identifier-like token inside `range`.
fn ident_in(
    root: &SyntaxNode,
    range: gembarq_syntax::TextRange,
    first: bool,
) -> Option<SyntaxToken> {
    if range.is_empty() || range.end() > root.text_range().end() {
        return None;
    }
    let el = root.covering_element(range);
    let mut toks: Vec<SyntaxToken> = match el {
        NodeOrToken::Token(t) => vec![t],
        NodeOrToken::Node(n) => n
            .descendants_with_tokens()
            .filter_map(NodeOrToken::into_token)
            .filter(|t| range.contains_range(t.text_range()))
            .collect(),
    };
    toks.retain(|t| t.kind().is_ident_like());
    if first {
        toks.into_iter().next()
    } else {
        toks.pop()
    }
}

fn next_ident(t: &SyntaxToken) -> Option<SyntaxToken> {
    let mut cur = t.next_token();
    while let Some(c) = cur {
        if c.kind().is_trivia() {
            cur = c.next_token();
            continue;
        }
        return c.kind().is_ident_like().then_some(c);
    }
    None
}

/// Semantic token type legend (index = token type id).
pub const TOKEN_TYPES: &[&str] = &[
    "keyword",
    "comment",
    "string",
    "number",
    "type",
    "enum",
    "enumMember",
    "station",
    "stateField",
    "widget",
    "behavior",
    "label",
    "api",
    "function",
    "parameter",
    "property",
    "variable",
];

/// Semantic token modifier legend (bit index = modifier).
pub const TOKEN_MODIFIERS: &[&str] = &["declaration", "readonly"];

fn type_id(name: &str) -> u32 {
    TOKEN_TYPES.iter().position(|t| *t == name).unwrap_or(0) as u32
}

/// Classifies every token into `(start, end, type, modifiers)` (UTF-8 byte ranges).
#[must_use]
pub fn semantic_tokens(root: &SyntaxNode, index: &SymbolIndex) -> Vec<(usize, usize, u32, u32)> {
    let mut out = Vec::new();
    let mut occ = index.occurrences().iter().peekable();
    for t in root
        .descendants_with_tokens()
        .filter_map(NodeOrToken::into_token)
    {
        let (s, e) = tok_range(&t);
        while occ
            .peek()
            .is_some_and(|o| o.range.1 <= s && o.range != (s, e))
        {
            occ.next();
        }
        if let Some(o) = occ.peek()
            && o.range == (s, e)
        {
            let ty = match &o.symbol {
                Symbol::Station { .. } => "station",
                Symbol::Global { .. } | Symbol::Local { .. } | Symbol::Config { .. } => {
                    "stateField"
                }
                Symbol::Enum { .. } => "enum",
                Symbol::Variant { .. } => "enumMember",
                Symbol::Type { .. } => "type",
                Symbol::Api { .. } => "api",
                Symbol::Endpoint { .. } => "function",
                Symbol::Behavior { .. } => "behavior",
                Symbol::Widget { .. } => "widget",
                Symbol::Label { .. } => "label",
            };
            let mut mods = u32::from(o.decl);
            if matches!(o.symbol, Symbol::Config { .. }) {
                mods |= 2;
            }
            out.push((s, e, type_id(ty), mods));
            continue;
        }
        let kind = t.kind();
        let ty = match kind {
            SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT | SyntaxKind::BLOCK_COMMENT => {
                "comment"
            }
            SyntaxKind::STRING_START | SyntaxKind::STRING_TEXT | SyntaxKind::STRING_END => "string",
            SyntaxKind::INT | SyntaxKind::FLOAT | SyntaxKind::DURATION => "number",
            SyntaxKind::IDENT => classify_ident(&t),
            k if k.is_keyword() => {
                // Keywords used as names (`title:` argument, `.start()` member) are properties.
                match t.parent().map(|p| p.kind()) {
                    Some(SyntaxKind::ARG | SyntaxKind::RECORD_ENTRY | SyntaxKind::FIELD_EXPR)
                        if t.prev_token().is_some_and(|p| p.kind() == SyntaxKind::DOT)
                            || t.next_token()
                                .is_some_and(|n| n.kind() == SyntaxKind::COLON) =>
                    {
                        "property"
                    }
                    _ => "keyword",
                }
            }
            _ => continue,
        };
        out.push((s, e, type_id(ty), 0));
    }
    out
}

fn classify_ident(t: &SyntaxToken) -> &'static str {
    let Some(parent) = t.parent() else {
        return "variable";
    };
    match parent.kind() {
        SyntaxKind::ARG
        | SyntaxKind::RECORD_ENTRY
        | SyntaxKind::FIELD_TYPE
        | SyntaxKind::META_ENTRY
        | SyntaxKind::API_SETTING
        | SyntaxKind::POLICY_ARG => "property",
        SyntaxKind::FIELD_EXPR => "property",
        SyntaxKind::WIDGET | SyntaxKind::BEHAVIOR_INST => "type",
        SyntaxKind::PATH => match parent.parent().map(|p| p.kind()) {
            Some(SyntaxKind::TYPE_REF) => "type",
            Some(SyntaxKind::VARIANT_PAT) => "enumMember",
            _ => "variable",
        },
        SyntaxKind::ENDPOINT_DECL => "keyword",
        SyntaxKind::BINDER_LIST
        | SyntaxKind::LET_ACTION
        | SyntaxKind::FOR_ACTION
        | SyntaxKind::IDENT_PAT
        | SyntaxKind::PARAM => "parameter",
        SyntaxKind::IDENT_EXPR
            if parent.parent().is_some_and(|p| {
                p.kind() == SyntaxKind::CALL_EXPR && p.first_child().as_ref() == Some(&parent)
            }) =>
        {
            "function"
        }
        _ => "variable",
    }
}
