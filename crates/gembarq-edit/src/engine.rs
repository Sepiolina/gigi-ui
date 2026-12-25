//! The stateful [`Engine`]: open documents, versioned snapshots, text edits and commands
//! (RFC-001 §8.3).

use std::collections::BTreeMap;
use std::rc::Rc;

use gembarq_sema::{FixIt, SemaResult, Severity};
use gembarq_syntax::{Parse, SyntaxNode};

use crate::api::{
    Applied, CommandResult, DiagnosticView, EditCommand, NodeRef, RejectReason, Rejected, Snapshot,
    Span, SymbolInfo, TextApplied, TextResult, TokenLegend, True,
};
use crate::commands::{CmdError, Ctx, PostCheck};
use crate::cst::{node_at, off};
use crate::ops::{Select, container_items};
use crate::path::{is_stable, path_of, resolve};
use crate::say::{Texts, speaking};
use crate::symbols::{SymbolIndex, TOKEN_MODIFIERS, TOKEN_TYPES, semantic_tokens};
use crate::text::{
    OffsetEncoding, OffsetMap, TextEdit, apply_edits, diff_minimal, normalize_edits,
};
use crate::view::{ViewBuilder, ViewModel};

/// One open document.
#[derive(Debug, Clone)]
struct Document {
    text: String,
    version: u64,
    parse: Parse,
    sema: Option<SemaResult>,
    map: OffsetMap,
    index: SymbolIndex,
    view: ViewModel,
    view_version: u64,
    diagnostics: Vec<DiagnosticView>,
    fixits: Vec<(String, Vec<FixIt>)>,
    tokens: Vec<u32>,
}

impl Document {
    fn analyze(
        text: String,
        version: u64,
        encoding: OffsetEncoding,
        prev: Option<&Document>,
    ) -> Self {
        let parse = gembarq_syntax::parse(&text);
        let map = OffsetMap::new(&text, encoding);
        let sema = parse.is_ok().then(|| gembarq_sema::analyze(&parse));
        let root = parse.syntax();
        let index = SymbolIndex::build(&root, sema.as_ref());

        let (view, view_version) = match prev {
            Some(p) if !parse.is_ok() => (p.view.clone(), p.view_version),
            _ => {
                let vb = ViewBuilder {
                    text: &text,
                    map: &map,
                    version,
                };
                let mut view = vb.build(&root);
                if let Some(s) = &sema {
                    view.languages = crate::languages::languages(&s.hir);
                    view.texts = crate::languages::texts(&s.hir);
                }
                (view, version)
            }
        };

        let span = |r: gembarq_syntax::TextRange| Span {
            from: map.to_public(r.start().into()),
            to: map.to_public(r.end().into()),
        };
        let mut diagnostics = Vec::new();
        let mut fixits = Vec::new();
        let mut seen: BTreeMap<String, usize> = BTreeMap::new();
        let mut make_id = |code: &str, s: Span| {
            let key = format!("{code}@{}-{}", s.from, s.to);
            let n = seen.entry(key.clone()).or_insert(0);
            *n += 1;
            format!("{key}#{}", *n - 1)
        };
        // One error per mistake, with a help line (A-36).
        for e in gembarq_syntax::primary_errors(&text, parse.errors()) {
            let s = span(e.range);
            diagnostics.push(DiagnosticView {
                id: make_id("syntax", s),
                code: "syntax".into(),
                severity: "error".into(),
                span: s,
                message: e.message.clone(),
                help: gembarq_syntax::syntax_help(&e.message).map(str::to_string),
                notes: Vec::new(),
                fixits: Vec::new(),
            });
        }
        if let Some(sema) = &sema {
            for d in &sema.diagnostics {
                let s = span(d.range);
                let id = make_id(d.code.as_str(), s);
                if !d.fixits.is_empty() {
                    fixits.push((id.clone(), d.fixits.clone()));
                }
                diagnostics.push(DiagnosticView {
                    id,
                    code: d.code.as_str().into(),
                    severity: match d.severity {
                        Severity::Error => "error",
                        Severity::Warning => "warning",
                    }
                    .into(),
                    span: s,
                    message: d.message.clone(),
                    help: d.help.clone(),
                    notes: d.notes.clone(),
                    fixits: d.fixits.iter().map(|f| f.title.clone()).collect(),
                });
            }
        }

        let mut tokens = Vec::new();
        for (s, e, ty, m) in semantic_tokens(&root, &index) {
            let from = map.to_public(s as u32);
            tokens.extend_from_slice(&[from, map.to_public(e as u32) - from, ty, m]);
        }

        Self {
            text,
            version,
            parse,
            sema,
            map,
            index,
            view,
            view_version,
            diagnostics,
            fixits,
            tokens,
        }
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            version: self.version,
            parse_ok: self.parse.is_ok(),
            view: self.view.clone(),
            view_version: self.view_version,
            diagnostics: self.diagnostics.clone(),
            semantic_tokens: self.tokens.clone(),
        }
    }

    fn error_count(&self) -> usize {
        self.sema.as_ref().map_or(0, SemaResult::error_count)
    }
}

/// Multi-document edit engine. Offsets in every input and output use the engine's
/// [`OffsetEncoding`].
#[derive(Debug, Clone, Default)]
pub struct Engine {
    encoding: OffsetEncoding,
    docs: BTreeMap<String, Document>,
    texts: Rc<Texts>,
}

fn reject(reason: RejectReason, msg: impl Into<String>) -> Rejected {
    Rejected::new(reason, msg)
}

impl Engine {
    /// Creates an engine using `encoding` for all offsets.
    #[must_use]
    pub fn new(encoding: OffsetEncoding) -> Self {
        Self {
            encoding,
            docs: BTreeMap::new(),
            texts: Rc::default(),
        }
    }

    /// Words triggers, conditions, diagrams and test steps with these translations from now on
    /// (A-69); none is English. A snapshot made before keeps its words. Generated docs, command
    /// titles and messages stay English: they end up in files, or Studio translates them itself.
    pub fn set_texts(&mut self, texts: Texts) {
        self.texts = Rc::new(texts);
    }

    /// The offset encoding.
    #[must_use]
    pub fn encoding(&self) -> OffsetEncoding {
        self.encoding
    }

    /// Semantic token legend.
    #[must_use]
    pub fn legend() -> TokenLegend {
        TokenLegend {
            token_types: TOKEN_TYPES.iter().map(ToString::to_string).collect(),
            token_modifiers: TOKEN_MODIFIERS.iter().map(ToString::to_string).collect(),
        }
    }

    /// Opens (or replaces) a document. Re-opening keeps versions increasing.
    pub fn open(&mut self, uri: &str, text: &str) -> Snapshot {
        let prev = self.docs.remove(uri);
        let version = prev.as_ref().map_or(0, |d| d.version + 1);
        let doc = speaking(&self.texts, || {
            Document::analyze(text.to_string(), version, self.encoding, prev.as_ref())
        });
        let snap = doc.snapshot();
        self.docs.insert(uri.to_string(), doc);
        snap
    }

    /// Closes a document.
    pub fn close(&mut self, uri: &str) -> bool {
        self.docs.remove(uri).is_some()
    }

    /// Current text of a document.
    #[must_use]
    pub fn text(&self, uri: &str) -> Option<&str> {
        self.docs.get(uri).map(|d| d.text.as_str())
    }

    /// Current snapshot of a document.
    #[must_use]
    pub fn snapshot(&self, uri: &str) -> Option<Snapshot> {
        self.docs.get(uri).map(Document::snapshot)
    }

    /// Current version of a document.
    #[must_use]
    pub fn version(&self, uri: &str) -> Option<u64> {
        self.docs.get(uri).map(|d| d.version)
    }

    fn doc(&self, uri: &str) -> Result<&Document, Rejected> {
        self.docs.get(uri).ok_or_else(|| {
            reject(
                RejectReason::UnknownDocument,
                format!("`{uri}` is not open"),
            )
        })
    }

    fn to_utf8_edits(&self, doc: &Document, edits: &[TextEdit]) -> Result<Vec<TextEdit>, Rejected> {
        edits
            .iter()
            .map(|e| {
                let from = doc.map.to_utf8(e.from);
                let to = doc.map.to_utf8(e.to);
                match (from, to) {
                    (Some(f), Some(t)) => Ok(TextEdit::new(f, t, e.insert.clone())),
                    _ => Err(reject(
                        RejectReason::InvalidTarget,
                        format!(
                            "edit {}..{} is outside the document or splits a character",
                            e.from, e.to
                        ),
                    )),
                }
            })
            .collect()
    }

    fn to_public_edits(map: &OffsetMap, edits: &[TextEdit]) -> Vec<TextEdit> {
        edits
            .iter()
            .map(|e| TextEdit::new(map.to_public(e.from), map.to_public(e.to), e.insert.clone()))
            .collect()
    }

    /// Applies text edits from the text view (CodeMirror).
    pub fn apply_text(&mut self, uri: &str, base_version: u64, edits: &[TextEdit]) -> TextResult {
        match self.apply_text_inner(uri, base_version, edits) {
            Ok(snapshot) => TextResult::Applied(Box::new(TextApplied { ok: True, snapshot })),
            Err(r) => TextResult::Rejected(r),
        }
    }

    fn apply_text_inner(
        &mut self,
        uri: &str,
        base_version: u64,
        edits: &[TextEdit],
    ) -> Result<Snapshot, Rejected> {
        let doc = self.doc(uri)?;
        if doc.version != base_version {
            return Err(reject(
                RejectReason::StaleVersion,
                format!(
                    "base version {base_version} is not the current version {}",
                    doc.version
                ),
            ));
        }
        let utf8 = self.to_utf8_edits(doc, edits)?;
        let new_text =
            apply_edits(&doc.text, &utf8).map_err(|e| reject(RejectReason::InvalidTarget, e.0))?;
        let next = speaking(&self.texts, || {
            Document::analyze(new_text, doc.version + 1, self.encoding, Some(doc))
        });
        let snap = next.snapshot();
        self.docs.insert(uri.to_string(), next);
        Ok(snap)
    }

    /// Applies a semantic command from a visual pane.
    pub fn apply_command(
        &mut self,
        uri: &str,
        base_version: u64,
        cmd: &EditCommand,
    ) -> CommandResult {
        match self.apply_command_inner(uri, base_version, cmd) {
            Ok(a) => CommandResult::Applied(Box::new(a)),
            Err(r) => CommandResult::Rejected(r),
        }
    }

    fn apply_command_inner(
        &mut self,
        uri: &str,
        base_version: u64,
        cmd: &EditCommand,
    ) -> Result<Applied, Rejected> {
        let doc = self.doc(uri)?;
        if doc.version != base_version {
            return Err(reject(
                RejectReason::StaleVersion,
                format!(
                    "base version {base_version} is not the current version {}",
                    doc.version
                ),
            ));
        }
        if !doc.parse.is_ok() {
            return Err(reject(
                RejectReason::TextHasErrors,
                "Text has errors — fix to resume visual editing",
            ));
        }
        let ctx = Ctx {
            text: &doc.text,
            root: doc.parse.syntax(),
            version: doc.version,
            map: &doc.map,
            index: &doc.index,
            fixits: &doc.fixits,
        };
        let (plan, post) = ctx.run(cmd).map_err(|e| match e {
            CmdError::Stale(m) => reject(RejectReason::StaleVersion, m),
            CmdError::Invalid(m) => reject(RejectReason::InvalidTarget, m),
            CmdError::NotParse(m) => reject(RejectReason::WouldNotParse, m),
        })?;
        let sorted = normalize_edits(doc.text.len(), &plan.edits)
            .map_err(|e| reject(RejectReason::InvalidTarget, e.0))?;
        let new_text = apply_edits(&doc.text, &sorted)
            .map_err(|e| reject(RejectReason::InvalidTarget, e.0))?;
        let check = gembarq_syntax::parse(&new_text);
        if let Some(e) = check.errors().first() {
            return Err(reject(
                RejectReason::WouldNotParse,
                format!("the edit would not parse: {}", e.message),
            ));
        }
        let next = speaking(&self.texts, || {
            Document::analyze(new_text, doc.version + 1, self.encoding, Some(doc))
        });

        if let PostCheck::Rename { symbol, ranges } = &post {
            let mut got: Vec<(usize, usize)> = next.index.of(symbol).map(|o| o.range).collect();
            got.sort_unstable();
            if &got != ranges || next.error_count() > doc.error_count() {
                return Err(reject(
                    RejectReason::InvalidTarget,
                    format!(
                        "renaming to `{}` would change what other names refer to",
                        symbol.name()
                    ),
                ));
            }
        }

        let select = resolve_select(&plan, &next.parse.syntax()).map(|path| NodeRef {
            path,
            version: next.version,
        });
        // Minimal edits (common prefix/suffix trimmed), in public offsets of the old text.
        let minimal: Vec<TextEdit> = sorted
            .iter()
            .filter_map(|e| {
                diff_minimal(&doc.text[e.from as usize..e.to as usize], &e.insert)
                    .map(|m| TextEdit::new(m.from + e.from, m.to + e.from, m.insert))
            })
            .collect();
        let edits = Self::to_public_edits(&doc.map, &minimal);
        let snapshot = next.snapshot();
        self.docs.insert(uri.to_string(), next);
        Ok(Applied {
            ok: True,
            title: cmd.title(),
            edits,
            snapshot,
            select,
        })
    }

    /// Formatting edits for the whole document, or for the statements/items that overlap
    /// `range`. The document is not changed; send the edits back through `apply_text`.
    pub fn format(&self, uri: &str, range: Option<Span>) -> Result<Vec<TextEdit>, Rejected> {
        let doc = self.doc(uri)?;
        if !doc.parse.is_ok() {
            return Err(reject(
                RejectReason::TextHasErrors,
                "Text has errors — cannot format",
            ));
        }
        let edits = match range {
            None => {
                let formatted =
                    gembarq_syntax::format_parse(&doc.parse).unwrap_or_else(|_| doc.text.clone());
                diff_minimal(&doc.text, &formatted).into_iter().collect()
            }
            Some(r) => {
                let (Some(s), Some(e)) = (doc.map.to_utf8(r.from), doc.map.to_utf8(r.to)) else {
                    return Err(reject(
                        RejectReason::InvalidTarget,
                        "range is outside the document",
                    ));
                };
                crate::format::format_range(&doc.text, &doc.parse.syntax(), s as usize, e as usize)
            }
        };
        Ok(Self::to_public_edits(&doc.map, &edits))
    }

    /// What the app does, for diagrams and documentation (A-35). Built from the current text,
    /// errors and all.
    #[must_use]
    pub fn flow(&self, uri: &str) -> Option<crate::flow::FlowModel> {
        let doc = self.docs.get(uri)?;
        let vb = ViewBuilder {
            text: &doc.text,
            map: &doc.map,
            version: doc.version,
        };
        let root = doc.parse.syntax();
        speaking(&self.texts, || {
            let view = vb.build(&root);
            Some(crate::flow::FlowBuilder::new(&vb, &view).build(&root, &view))
        })
    }

    /// The diagrams this document has (A-35).
    #[must_use]
    pub fn diagram_index(&self, uri: &str) -> Option<Vec<crate::diagram::DiagramRef>> {
        let m = self.flow(uri)?;
        Some(speaking(&self.texts, || crate::diagram::index(&m)))
    }

    /// One diagram by id (see [`crate::diagram::index`]).
    #[must_use]
    pub fn diagram(&self, uri: &str, id: &str) -> Option<crate::diagram::Diagram> {
        self.diagram_in(uri, id, crate::diagram::DiagramStyle::Modern)
    }

    /// One diagram by id in a style (A-37).
    #[must_use]
    pub fn diagram_in(
        &self,
        uri: &str,
        id: &str,
        style: crate::diagram::DiagramStyle,
    ) -> Option<crate::diagram::Diagram> {
        let m = self.flow(uri)?;
        speaking(&self.texts, || crate::diagram::diagram_in(&m, id, style))
    }

    /// The tests in the text of a tests file (see [`crate::read_tests`]), with their steps in the
    /// language of [`Engine::set_texts`].
    #[must_use]
    pub fn read_tests(&self, text: &str) -> crate::AppTests {
        speaking(&self.texts, || crate::read_tests(text))
    }

    /// Markdown documentation pages for an open document (same output as `gembarq-c doc`).
    /// `file` names the source in the generated header; `near` is what lies next to it.
    #[must_use]
    pub fn docs(
        &self,
        uri: &str,
        file: &str,
        near: crate::docs::DocsNear<'_>,
        style: crate::diagram::DiagramStyle,
    ) -> Option<Vec<crate::docs::DocFile>> {
        self.text(uri)
            .map(|t| crate::docs::docs(t, file, near, style))
    }

    /// Span of the node a reference points to (for reveal/selection), if it still resolves.
    #[must_use]
    pub fn resolve(&self, uri: &str, node: &NodeRef) -> Option<Span> {
        let doc = self.docs.get(uri)?;
        if node.version != doc.version && !is_stable(&node.path) {
            return None;
        }
        let n = resolve(&doc.parse.syntax(), &node.path)?;
        let r = n.text_range();
        Some(Span {
            from: doc.map.to_public(r.start().into()),
            to: doc.map.to_public(r.end().into()),
        })
    }

    /// Path of the innermost addressable node at an offset (text → visual selection sync).
    #[must_use]
    pub fn node_at(&self, uri: &str, at: u32) -> Option<NodeRef> {
        let doc = self.docs.get(uri)?;
        let b = doc.map.to_utf8(at)?;
        let root = doc.parse.syntax();
        let tok = root.token_at_offset(b.into()).right_biased()?;
        tok.parent_ancestors().find_map(|n| {
            path_of(&n).filter(|p| !p.is_empty()).map(|path| NodeRef {
                path,
                version: doc.version,
            })
        })
    }

    /// The symbol at an offset and all its occurrences.
    #[must_use]
    pub fn symbol_at(&self, uri: &str, at: u32) -> Option<SymbolInfo> {
        let doc = self.docs.get(uri)?;
        let b = doc.map.to_utf8(at)? as usize;
        let occ = doc.index.at(b)?;
        let mut all: Vec<_> = doc.index.of(&occ.symbol).collect();
        all.sort_by_key(|o| (!o.decl, o.range));
        Some(SymbolInfo {
            symbol: occ.symbol.clone(),
            occurrences: all
                .iter()
                .map(|o| Span {
                    from: doc.map.to_public(o.range.0 as u32),
                    to: doc.map.to_public(o.range.1 as u32),
                })
                .collect(),
        })
    }
}

/// Offset in the new text of byte `k` of `edits[i].insert` (edits in any order).
fn new_offset(edits: &[TextEdit], i: usize, k: usize) -> usize {
    let target = &edits[i];
    let p = target.from as i64;
    let mut pos = p;
    for (j, e) in edits.iter().enumerate() {
        if j == i {
            continue;
        }
        let before = (e.to as i64) <= p && !(e.from == e.to && e.from == target.from && j > i);
        if before {
            pos += e.insert.len() as i64 - i64::from(e.to - e.from);
        }
    }
    (pos + k as i64) as usize
}

fn resolve_select(plan: &Plan, root: &SyntaxNode) -> Option<String> {
    let node = match &plan.select {
        Select::None => return None,
        Select::Path(p) => resolve(root, p)?,
        Select::At { edit, k, kind } => {
            let at = new_offset(&plan.edits, *edit, *k);
            node_at(root, at, *kind)?
        }
        Select::ChildOf {
            edit,
            container,
            index,
            item,
        } => {
            let at = new_offset(&plan.edits, *edit, 0);
            let c = node_at(root, at, *container)?;
            let items = container_items(&c);
            let it = items.get(*index).or_else(|| items.last())?;
            if it.kind() == *item {
                it.clone()
            } else {
                it.descendants().find(|d| d.kind() == *item)?
            }
        }
    };
    let _ = off(node.text_range().start());
    path_of(&node)
}

use crate::ops::Plan;
