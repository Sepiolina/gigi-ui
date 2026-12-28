//! `EditCommand` → [`Plan`] (minimal text edits + selection) — RFC-001 §8.3.

use gembarq_sema::FixIt;
use gembarq_syntax::ast::{self, AstNode};
use gembarq_syntax::{SyntaxKind, SyntaxNode, TextRange, TextSize, format_node_at};

use crate::api::{
    ApiSpec, BehaviorSpec, EditCommand, EndpointSpec, EventSpec, NodeRef, PolicySpec, PropSpec,
    Scope, ScopeKeyword, SettingSpec, StateFieldSpec, SymbolRef, TranslationSpec, WidgetSpec,
};
use crate::cst::{
    attached_start, child, children, column, enclosing, first_ident, idents, indent, is_stmt,
    line_end, line_level, off, only_ws_before, token, trailing_end,
};
use crate::ops::{
    Container, OpError, Plan, Select, container_items, delete_edit, delete_range,
    has_multiline_string, plan_insert, rank, reindent, splice_and_format, stmt_container,
    with_kind,
};
use crate::path::{is_stable, path_of, resolve, scope_items};
use crate::snippet;
use crate::symbols::{Symbol, SymbolIndex};
use crate::text::{OffsetMap, TextEdit};

/// Command failure (mapped to `RejectReason`).
#[derive(Debug, Clone)]
pub(crate) enum CmdError {
    Stale(String),
    Invalid(String),
    NotParse(String),
}

impl From<OpError> for CmdError {
    fn from(e: OpError) -> Self {
        match e {
            OpError::Invalid(m) => CmdError::Invalid(m),
            OpError::NotParse(m) => CmdError::NotParse(m),
        }
    }
}

fn invalid<T>(msg: impl Into<String>) -> Result<T, CmdError> {
    Err(CmdError::Invalid(msg.into()))
}

fn bad_src(e: String) -> CmdError {
    CmdError::NotParse(e)
}

/// Everything a command needs about the current document.
pub(crate) struct Ctx<'a> {
    pub text: &'a str,
    pub root: SyntaxNode,
    pub version: u64,
    pub map: &'a OffsetMap,
    pub index: &'a SymbolIndex,
    pub fixits: &'a [(String, Vec<FixIt>)],
}

/// Extra checks the engine runs after applying a plan.
pub(crate) enum PostCheck {
    None,
    /// After a rename: the new symbol's occurrences must be exactly these (new-text) ranges,
    /// and the number of semantic errors must not grow.
    Rename {
        symbol: Symbol,
        ranges: Vec<(usize, usize)>,
    },
}

impl Ctx<'_> {
    fn node(&self, r: &NodeRef) -> Result<SyntaxNode, CmdError> {
        if r.version != self.version && !is_stable(&r.path) {
            return Err(CmdError::Stale(format!(
                "`{}` is an index path from version {}; the document is at version {}",
                r.path, r.version, self.version
            )));
        }
        resolve(&self.root, &r.path)
            .ok_or_else(|| CmdError::Invalid(format!("no node at `{}`", r.path)))
    }

    fn station(&self, name: &str) -> Result<SyntaxNode, CmdError> {
        resolve(&self.root, &format!("station:{name}"))
            .ok_or_else(|| CmdError::Invalid(format!("no station `{name}`")))
    }

    fn fmt(node: &SyntaxNode, level: usize, col: usize) -> String {
        format_node_at(node, level, col)
    }

    pub(crate) fn run(&self, cmd: &EditCommand) -> Result<(Plan, PostCheck), CmdError> {
        let plan = match cmd {
            EditCommand::InsertWidget {
                parent,
                index,
                widget,
            } => self.insert_widget(parent, *index as usize, widget)?,
            EditCommand::MoveNode {
                node,
                new_parent,
                index,
            } => self.move_node(node, new_parent, *index as usize)?,
            EditCommand::DeleteNode { node } => self.delete_node(node)?,
            EditCommand::SetProp {
                node,
                prop,
                expr_src,
            } => self.set_prop(node, prop, expr_src.as_deref())?,
            EditCommand::UpsertStateField { scope, field } => {
                self.upsert_state_field(scope, field)?
            }
            EditCommand::UpsertBehavior { scope, behavior } => {
                self.upsert_behavior(scope, behavior)?
            }
            EditCommand::SetTranslations { language, texts } => {
                self.set_translations(language, texts)?
            }
            EditCommand::UpsertApi { api, config } => self.upsert_api(api, config.as_ref())?,
            EditCommand::UpsertEndpoint {
                api,
                endpoint,
                decls,
                api_settings,
            } => self.upsert_endpoint(api, endpoint, decls, api_settings)?,
            EditCommand::InsertEvent {
                scope,
                index,
                event,
            } => self.insert_event(scope, *index as usize, event)?,
            EditCommand::InsertStmt {
                block,
                index,
                stmt_src,
            } => self.insert_stmt(block, *index as usize, stmt_src)?,
            EditCommand::ReplaceStmt { node, stmt_src } => self.replace_stmt(node, stmt_src)?,
            EditCommand::SetTrigger { event, trigger_src } => {
                self.set_trigger(event, trigger_src)?
            }
            EditCommand::SetCondition { node, cond_src } => {
                self.set_condition(node, cond_src.as_deref())?
            }
            EditCommand::AddBranch { node, cond_src } => {
                self.add_branch(node, cond_src.as_deref())?
            }
            EditCommand::SetPolicy { event, policy } => self.set_policy(event, policy)?,
            EditCommand::RenameSymbol { symbol, new_name } => return self.rename(symbol, new_name),
            EditCommand::SetDoc { node, text } => self.set_doc(node, text)?,
            EditCommand::ApplyFixit {
                diagnostic,
                fix_index,
            } => self.apply_fixit(diagnostic, *fix_index as usize)?,
        };
        Ok((plan, PostCheck::None))
    }

    // ---- widgets ----

    fn widget_src(spec: &WidgetSpec, level: usize) -> Result<String, CmdError> {
        snippet::check_ident(&spec.kind, "widget kind").map_err(CmdError::Invalid)?;
        let mut s = spec.kind.clone();
        if let Some(id) = &spec.id {
            snippet::check_ident(id, "widget id").map_err(CmdError::Invalid)?;
            s.push('#');
            s.push_str(id);
        }
        if !spec.props.is_empty() {
            s.push('(');
            s.push_str(&props_src(&spec.props)?);
            s.push(')');
        }
        if !spec.children.is_empty() {
            s.push_str(" {\n");
            for c in &spec.children {
                s.push_str(&indent(level + 1));
                s.push_str(&Self::widget_src(c, level + 1)?);
                s.push('\n');
            }
            s.push_str(&indent(level));
            s.push('}');
        }
        Ok(s)
    }

    fn widget_container(&self, target: &SyntaxNode) -> Result<Container, CmdError> {
        Ok(match target.kind() {
            SyntaxKind::LAYOUT_BLOCK | SyntaxKind::WIDGET_CHILDREN => {
                Container::Existing(target.clone())
            }
            SyntaxKind::WIDGET => match child(target, SyntaxKind::WIDGET_CHILDREN) {
                Some(c) => Container::Existing(c),
                None => Container::WidgetChildren(target.clone()),
            },
            SyntaxKind::STATION_DECL => match child(target, SyntaxKind::LAYOUT_BLOCK) {
                Some(l) => Container::Existing(l),
                None => Container::Block {
                    scope: target.clone(),
                    kind: SyntaxKind::LAYOUT_BLOCK,
                },
            },
            _ => return invalid("widgets go into a layout, a station or a container widget"),
        })
    }

    fn insert_widget(
        &self,
        parent: &NodeRef,
        index: usize,
        spec: &WidgetSpec,
    ) -> Result<Plan, CmdError> {
        let target = self.node(parent)?;
        let container = self.widget_container(&target)?;
        let src = Self::widget_src(spec, 0)?;
        let snip = snippet::widget(&src).map_err(bad_src)?;
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        Ok(with_kind(
            plan_insert(self.text, &container, index, &make)?,
            SyntaxKind::WIDGET,
        ))
    }

    // ---- move / delete ----

    fn move_container(
        &self,
        node: &SyntaxNode,
        target: &SyntaxNode,
    ) -> Result<Container, CmdError> {
        let k = node.kind();
        let scope_block = |block: SyntaxKind| -> Result<Container, CmdError> {
            match target.kind() {
                t if t == block => Ok(Container::Existing(target.clone())),
                SyntaxKind::STATION_DECL => Ok(match child(target, block) {
                    Some(b) => Container::Existing(b),
                    None => Container::Block {
                        scope: target.clone(),
                        kind: block,
                    },
                }),
                _ => invalid(format!("cannot move {k:?} into {:?}", target.kind())),
            }
        };
        match k {
            SyntaxKind::WIDGET => self.widget_container(target),
            k if is_stmt(k) => stmt_container(target).ok_or_else(|| {
                CmdError::Invalid("statements go into an event, branch, arm or loop".into())
            }),
            SyntaxKind::EVENT => scope_block(SyntaxKind::EVENTS_BLOCK),
            SyntaxKind::BEHAVIOR_INST => scope_block(SyntaxKind::BEHAVIORS_BLOCK),
            SyntaxKind::STATE_FIELD => match target.kind() {
                SyntaxKind::GLOBAL_BLOCK => Ok(Container::Existing(target.clone())),
                _ => scope_block(SyntaxKind::LOCAL_BLOCK),
            },
            SyntaxKind::MATCH_STMT_ARM if target.kind() == SyntaxKind::MATCH_STMT => {
                Ok(Container::Existing(target.clone()))
            }
            _ => invalid(format!("{k:?} cannot be moved")),
        }
    }

    fn move_node(
        &self,
        node: &NodeRef,
        new_parent: &NodeRef,
        index: usize,
    ) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        let target = self.node(new_parent)?;
        if target.ancestors().any(|a| a == n) {
            return invalid("cannot move a node into itself");
        }
        let container = self.move_container(&n, &target)?;
        let mut idx = index;
        if let Container::Existing(c) = &container {
            let items = container_items(c);
            if let Some(old) = items.iter().position(|i| *i == n) {
                idx = idx.min(items.len() - 1);
                if old <= idx {
                    idx += 1;
                }
                if idx == old || idx == old + 1 {
                    // Already there.
                    return Ok(Plan {
                        edits: Vec::new(),
                        select: Select::Path(path_of(&n).unwrap_or_default()),
                    });
                }
            }
        }
        if let Container::ArmBlock(arm) = &container
            && n.parent().as_ref() == Some(arm)
        {
            return Ok(Plan {
                edits: Vec::new(),
                select: Select::Path(path_of(&n).unwrap_or_default()),
            });
        }
        let s = attached_start(self.text, &n);
        let e = off(n.text_range().end());
        let multiline_str = has_multiline_string(&n);
        let ns = off(n.text_range().start());
        let from_level = line_level(self.text, ns);
        let make = |level: usize, col: usize| {
            let lead = reindent(self.text, s, ns, level, level);
            let node_text = if multiline_str || level == from_level {
                // Same depth: move the node's text byte for byte.
                self.text[ns..e].to_string()
            } else {
                // New depth: format the node there, so line widths stay canonical.
                let node_col = if lead.contains('\n') {
                    level * 2
                } else {
                    col + lead.len()
                };
                Self::fmt(&n, level, node_col)
            };
            Ok((format!("{lead}{node_text}"), lead.len()))
        };
        let mut plan = with_kind(plan_insert(self.text, &container, idx, &make)?, n.kind());
        plan.edits.push(delete_edit(self.text, &n));
        crate::text::normalize_edits(self.text.len(), &plan.edits)
            .map_err(|e| CmdError::Invalid(format!("move overlaps itself: {e}")))?;
        Ok(plan)
    }

    fn delete_node(&self, node: &NodeRef) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        match n.kind() {
            SyntaxKind::SOURCE_FILE | SyntaxKind::BLOCK => {
                return invalid(format!("`{}` cannot be deleted", node.path));
            }
            _ => {}
        }
        Ok(Plan {
            edits: vec![delete_edit(self.text, &n)],
            select: Select::None,
        })
    }

    // ---- props ----

    fn set_prop(&self, node: &NodeRef, prop: &str, expr: Option<&str>) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        if !prop.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || prop.is_empty() {
            return invalid(format!("`{prop}` is not a valid prop name"));
        }
        let snip = match expr {
            Some(src) => Some(snippet::expr(src).map_err(bad_src)?),
            None => None,
        };
        let select = Select::Path(path_of(&n).unwrap_or_default());
        let edits = match n.kind() {
            SyntaxKind::WIDGET => {
                let anchor = child(&n, SyntaxKind::WIDGET_ID)
                    .map(|w| off(w.text_range().end()))
                    .or_else(|| first_ident(&n).map(|t| off(t.text_range().end())))
                    .unwrap_or(off(n.text_range().start()));
                self.set_list_entry(
                    child(&n, SyntaxKind::ARG_LIST),
                    SyntaxKind::ARG,
                    prop,
                    snip.as_ref().map(|s| &s.node),
                    anchor,
                    ("(", ")"),
                    "",
                )?
            }
            SyntaxKind::BEHAVIOR_INST => {
                let anchor = idents(&n)
                    .get(1)
                    .map(|t| off(t.text_range().end()))
                    .ok_or_else(|| CmdError::Invalid("behavior has no name".into()))?;
                self.set_list_entry(
                    child(&n, SyntaxKind::RECORD_LIT),
                    SyntaxKind::RECORD_ENTRY,
                    prop,
                    snip.as_ref().map(|s| &s.node),
                    anchor,
                    ("{ ", " }"),
                    " ",
                )?
            }
            SyntaxKind::STATION_DECL if prop == "title" => {
                match (child(&n, SyntaxKind::TITLE_ITEM), &snip) {
                    (Some(t), Some(s)) => {
                        let e = t
                            .children()
                            .find(|c| crate::cst::is_expr(c.kind()))
                            .ok_or_else(|| CmdError::Invalid("title has no value".into()))?;
                        let raw = TextEdit::new(
                            off(e.text_range().start()) as u32,
                            off(e.text_range().end()) as u32,
                            Self::fmt(&s.node, 0, 0),
                        );
                        vec![splice_and_format(
                            self.text,
                            &raw,
                            off(t.text_range().start()),
                            SyntaxKind::TITLE_ITEM,
                        )?]
                    }
                    (Some(t), None) => vec![delete_edit(self.text, &t)],
                    (None, Some(s)) => {
                        let item = format!("title = {}", Self::fmt(&s.node, 1, 10));
                        let item_snip = snippet::station_item(&item).map_err(bad_src)?;
                        let make = |level: usize, col: usize| {
                            Ok((Self::fmt(&item_snip.node, level, col), 0))
                        };
                        plan_insert(self.text, &Container::Existing(n.clone()), 0, &make)?.edits
                    }
                    (None, None) => Vec::new(),
                }
            }
            SyntaxKind::APP_HEADER
                if matches!(prop, "theme" | "color" | "corners" | "window" | "language") =>
            {
                self.set_meta(&n, prop, snip.as_ref().map(|s| &s.node))?
            }
            _ => {
                return invalid(
                    "props can be set on widgets, behaviors, a station's title, and the app's theme, color, corners, window and language",
                );
            }
        };
        Ok(Plan { edits, select })
    }

    /// Sets or removes a text of the app header, such as `theme = "…"` (A-55) or `color = "…"` (A-70), adding or
    /// dropping the `{ }` block.
    fn set_meta(
        &self,
        header: &SyntaxNode,
        name: &str,
        value: Option<&SyntaxNode>,
    ) -> Result<Vec<TextEdit>, CmdError> {
        let block = child(header, SyntaxKind::META_BLOCK);
        let entries: Vec<SyntaxNode> = block
            .iter()
            .flat_map(|b| children(b, SyntaxKind::META_ENTRY))
            .collect();
        let theme = entries
            .iter()
            .find(|e| first_ident(e).is_some_and(|t| t.text() == name));
        let end = |n: &SyntaxNode| off(n.text_range().end()) as u32;
        let start = |n: &SyntaxNode| off(n.text_range().start()) as u32;
        let raw = match (theme, value) {
            (None, None) => return Ok(Vec::new()),
            (_, Some(v)) if v.kind() != SyntaxKind::STRING_LIT => {
                return invalid(format!(
                    "`{name}` is a text in quotes, such as \"midnight\", \"#e4002b\" or \"en\""
                ));
            }
            (Some(t), Some(v)) => {
                let old = t
                    .children()
                    .find(|c| crate::cst::is_expr(c.kind()))
                    .ok_or_else(|| CmdError::Invalid(format!("{name} has no value")))?;
                TextEdit::new(start(&old), end(&old), Self::fmt(v, 0, 0))
            }
            (None, Some(v)) => {
                let entry = format!("{name} = {}", Self::fmt(v, 0, 0));
                match &block {
                    // Before the closing brace, on a line of its own.
                    Some(b) => {
                        let brace = end(b) - 1;
                        let from = self.text[..brace as usize].trim_end().len() as u32;
                        TextEdit::new(from, brace, format!("\n  {entry}\n"))
                    }
                    None => {
                        let at = self.text[..end(header) as usize].trim_end().len() as u32;
                        TextEdit::new(at, at, format!(" {{\n  {entry}\n}}"))
                    }
                }
            }
            (Some(t), None) if entries.len() > 1 => return Ok(vec![delete_edit(self.text, t)]),
            (Some(_), None) => {
                let b = block.as_ref().expect("the entry is in a block");
                let from = self.text[..start(b) as usize].trim_end().len() as u32;
                return Ok(vec![TextEdit::new(from, end(b), String::new())]);
            }
        };
        Ok(vec![splice_and_format(
            self.text,
            &raw,
            off(header.text_range().start()),
            SyntaxKind::APP_HEADER,
        )?])
    }

    #[allow(clippy::too_many_arguments)]
    fn set_list_entry(
        &self,
        list: Option<SyntaxNode>,
        item_kind: SyntaxKind,
        name: &str,
        expr: Option<&SyntaxNode>,
        create_at: usize,
        delims: (&str, &str),
        create_sep: &str,
    ) -> Result<Vec<TextEdit>, CmdError> {
        let entries: Vec<SyntaxNode> = list
            .as_ref()
            .map(|l| l.children().filter(|c| c.kind() == item_kind).collect())
            .unwrap_or_default();
        let existing = entries.iter().find(|e| {
            first_ident(e).is_some_and(|t| t.text() == name)
                && token(e, SyntaxKind::COLON).is_some()
        });
        let expr_text = |level: usize, col: usize| expr.map(|e| Self::fmt(e, level, col));
        match (existing, expr) {
            (Some(entry), Some(_)) => {
                let old = entry
                    .children()
                    .find(|c| crate::cst::is_expr(c.kind()))
                    .ok_or_else(|| CmdError::Invalid(format!("`{name}` has no value")))?;
                let list = list.expect("entry implies list");
                let raw = TextEdit::new(
                    off(old.text_range().start()) as u32,
                    off(old.text_range().end()) as u32,
                    expr_text(0, 0).unwrap_or_default(),
                );
                Ok(vec![splice_and_format(
                    self.text,
                    &raw,
                    off(list.text_range().start()),
                    list.kind(),
                )?])
            }
            (Some(entry), None) => {
                let list = list.expect("entry implies list");
                if entries.len() == 1 && !crate::cst::has_comment_child(&list) {
                    // Remove the whole list (and the space before `{` for records).
                    let mut s = off(list.text_range().start());
                    if create_sep == " " && self.text[..s].ends_with(' ') {
                        s -= 1;
                    }
                    Ok(vec![TextEdit::delete(
                        s as u32,
                        off(list.text_range().end()) as u32,
                    )])
                } else {
                    let (f, t) = delete_range(self.text, entry);
                    Ok(vec![TextEdit::delete(f as u32, t as u32)])
                }
            }
            (None, None) => Ok(Vec::new()),
            (None, Some(_)) => {
                let value = expr_text(0, 0).unwrap_or_default();
                let kind = if item_kind == SyntaxKind::ARG {
                    SyntaxKind::ARG_LIST
                } else {
                    SyntaxKind::RECORD_LIT
                };
                let Some(list) = list else {
                    let ins = format!("{create_sep}{}{name}: {value}{}", delims.0, delims.1);
                    let raw = TextEdit::insert(create_at as u32, ins);
                    return Ok(vec![splice_and_format(
                        self.text,
                        &raw,
                        create_at + create_sep.len(),
                        kind,
                    )?]);
                };
                let close = list
                    .last_token()
                    .filter(|t| matches!(t.kind(), SyntaxKind::R_PAREN | SyntaxKind::R_BRACE))
                    .ok_or_else(|| CmdError::Invalid("list is not closed".into()))?;
                let trailing_comma = list
                    .children_with_tokens()
                    .filter(|e| !e.kind().is_trivia() && e.kind() != close.kind())
                    .last()
                    .is_some_and(|e| e.kind() == SyntaxKind::COMMA);
                // After the last entry (and its comma), before any trailing comment.
                let at = match entries.last() {
                    Some(last) => {
                        let mut at = off(last.text_range().end());
                        if trailing_comma {
                            at = list
                                .children_with_tokens()
                                .filter(|e| e.kind() == SyntaxKind::COMMA)
                                .last()
                                .map_or(at, |c| off(c.text_range().end()));
                        }
                        at
                    }
                    None => off(close.text_range().start()),
                };
                let sep = if entries.is_empty() {
                    ""
                } else if trailing_comma {
                    " "
                } else {
                    ", "
                };
                let tail = if trailing_comma { "," } else { "" };
                let raw = TextEdit::insert(at as u32, format!("{sep}{name}: {value}{tail}"));
                Ok(vec![splice_and_format(
                    self.text,
                    &raw,
                    off(list.text_range().start()),
                    list.kind(),
                )?])
            }
        }
    }

    // ---- state fields & behaviors ----

    fn state_container(
        &self,
        scope: &Scope,
    ) -> Result<(Container, Vec<SyntaxNode>, String), CmdError> {
        match scope {
            Scope::Keyword(ScopeKeyword::Global) => {
                let fields = scope_items(
                    &self.root,
                    SyntaxKind::GLOBAL_BLOCK,
                    SyntaxKind::STATE_FIELD,
                );
                let c = match child(&self.root, SyntaxKind::GLOBAL_BLOCK) {
                    Some(b) => Container::Existing(b),
                    None => Container::Block {
                        scope: self.root.clone(),
                        kind: SyntaxKind::GLOBAL_BLOCK,
                    },
                };
                Ok((c, fields, "global".into()))
            }
            Scope::Station { station } => {
                let s = self.station(station)?;
                let fields = scope_items(&s, SyntaxKind::LOCAL_BLOCK, SyntaxKind::STATE_FIELD);
                let c = match child(&s, SyntaxKind::LOCAL_BLOCK) {
                    Some(b) => Container::Existing(b),
                    None => Container::Block {
                        scope: s.clone(),
                        kind: SyntaxKind::LOCAL_BLOCK,
                    },
                };
                Ok((c, fields, format!("station:{station}/local")))
            }
            Scope::Keyword(ScopeKeyword::App) => {
                invalid("state fields live in \"global\" or a station")
            }
        }
    }

    fn upsert_state_field(&self, scope: &Scope, f: &StateFieldSpec) -> Result<Plan, CmdError> {
        snippet::check_ident(&f.name, "field").map_err(CmdError::Invalid)?;
        let mut src = format!("{}: {} = {}", f.name, f.type_src.trim(), f.init_src.trim());
        if let Some(wb) = &f.writable_by {
            for w in wb {
                if w != "@app" {
                    snippet::check_ident(w, "station").map_err(CmdError::Invalid)?;
                }
            }
            src.push_str(&format!(" writable_by [{}]", wb.join(", ")));
        }
        let snip = snippet::state_field(&src).map_err(bad_src)?;
        let ty_ok = snip
            .node
            .children()
            .find(|c| {
                matches!(
                    c.kind(),
                    SyntaxKind::TYPE_REF | SyntaxKind::RECORD_TYPE | SyntaxKind::OPT_TYPE
                )
            })
            .is_some_and(|t| t.text() == f.type_src.trim());
        let init_ok = snip
            .node
            .children()
            .find(|c| crate::cst::is_expr(c.kind()))
            .is_some_and(|e| e.text() == f.init_src.trim());
        if !ty_ok || !init_ok {
            return Err(CmdError::NotParse(format!(
                "`{src}` does not split into type and initializer"
            )));
        }
        let (container, fields, prefix) = self.state_container(scope)?;
        let select = Select::Path(format!("{prefix}/{}", f.name));
        if let Some(old) = fields
            .iter()
            .find(|x| crate::path::decl_name(x).as_deref() == Some(f.name.as_str()))
        {
            let s = off(old.text_range().start());
            let formatted = Self::fmt(&snip.node, line_level(self.text, s), column(self.text, s));
            return Ok(Plan {
                edits: vec![TextEdit::new(
                    s as u32,
                    off(old.text_range().end()) as u32,
                    formatted,
                )],
                select,
            });
        }
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        let mut plan = plan_insert(self.text, &container, usize::MAX, &make)?;
        plan.select = select;
        Ok(plan)
    }

    fn scope_node(&self, scope: &Scope) -> Result<(SyntaxNode, String), CmdError> {
        match scope {
            Scope::Keyword(ScopeKeyword::App) => Ok((self.root.clone(), String::new())),
            Scope::Station { station } => {
                Ok((self.station(station)?, format!("station:{station}/")))
            }
            Scope::Keyword(ScopeKeyword::Global) => invalid("use \"app\" or a station scope"),
        }
    }

    fn block_container(scope: &SyntaxNode, kind: SyntaxKind) -> Container {
        match child(scope, kind) {
            Some(b) => Container::Existing(b),
            None => Container::Block {
                scope: scope.clone(),
                kind,
            },
        }
    }

    fn upsert_behavior(&self, scope: &Scope, b: &BehaviorSpec) -> Result<Plan, CmdError> {
        snippet::check_ident(&b.kind, "behavior kind").map_err(CmdError::Invalid)?;
        snippet::check_ident(&b.name, "behavior").map_err(CmdError::Invalid)?;
        let mut src = format!("{} {}", b.kind, b.name);
        if !b.props.is_empty() {
            src.push_str(&format!(" {{ {} }}", props_src(&b.props)?));
        }
        let snip = snippet::behavior(&src).map_err(bad_src)?;
        let (scope_node, prefix) = self.scope_node(scope)?;
        let select = Select::Path(format!("{prefix}behaviors/{}", b.name));
        let existing = scope_items(
            &scope_node,
            SyntaxKind::BEHAVIORS_BLOCK,
            SyntaxKind::BEHAVIOR_INST,
        )
        .into_iter()
        .find(|x| crate::path::decl_name(x).as_deref() == Some(b.name.as_str()));
        if let Some(old) = existing {
            let s = off(old.text_range().start());
            let formatted = Self::fmt(&snip.node, line_level(self.text, s), column(self.text, s));
            return Ok(Plan {
                edits: vec![TextEdit::new(
                    s as u32,
                    off(old.text_range().end()) as u32,
                    formatted,
                )],
                select,
            });
        }
        let container = Self::block_container(&scope_node, SyntaxKind::BEHAVIORS_BLOCK);
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        let mut plan = plan_insert(self.text, &container, usize::MAX, &make)?;
        plan.select = select;
        Ok(plan)
    }

    // ---- languages (A-68) ----

    fn set_translations(
        &self,
        language: &str,
        texts: &[TranslationSpec],
    ) -> Result<Plan, CmdError> {
        let path = format!("language:{language}");
        let old = resolve(&self.root, &path);
        let line = |t: &TranslationSpec| {
            let typed = t.translation.as_deref().unwrap_or_default().trim();
            (!typed.is_empty())
                .then(|| format!("\"{}\" = \"{}\"", t.key, crate::languages::text_src(typed)))
        };
        let Some(old) = old else {
            let lines: Vec<String> = texts.iter().filter_map(line).collect();
            let src = format!(
                "language {} {{\n{}\n}}",
                language.replace('-', "_"),
                lines.join("\n")
            );
            let snip =
                snippet::decl(&src, &[SyntaxKind::LANGUAGE_DECL], "language").map_err(bad_src)?;
            return Ok(Plan {
                edits: self.insert_top_level(&snip.node)?,
                select: Select::Path(path),
            });
        };

        // The block is written again as a whole: comments and the order of its lines stay.
        let from = off(old.text_range().start());
        let mut edits = Vec::new();
        let mut new = String::new();
        let entries = children(&old, SyntaxKind::TEXT_ENTRY);
        for t in texts {
            let entry = entries.iter().find(|e| {
                ast::TextEntry::cast((*e).clone())
                    .and_then(|e| e.text())
                    .is_some_and(|s| s.text_key() == t.key)
            });
            match (entry, line(t)) {
                (Some(e), Some(l)) => {
                    // From the text on: a comment above it stays.
                    let first = child(e, SyntaxKind::STRING_LIT)
                        .map_or(e.text_range().start(), |s| s.text_range().start());
                    edits.push(TextEdit::new(first.into(), e.text_range().end().into(), l));
                }
                (Some(e), None) => edits.push(delete_edit(self.text, e)),
                (None, Some(l)) => new.push_str(&format!("{l}\n")),
                (None, None) => {}
            }
        }
        let close = off(old.text_range().end()) - 1;
        if !new.is_empty() {
            let sep = if self.text[..close].ends_with('\n') {
                ""
            } else {
                "\n"
            };
            edits.push(TextEdit::insert(close as u32, format!("{sep}{new}")));
        }
        edits.sort_by_key(|e| e.from);
        let end = off(old.text_range().end());
        let mut src = String::new();
        let mut at = from;
        for e in &edits {
            src.push_str(&self.text[at..e.from as usize]);
            src.push_str(&e.insert);
            at = e.to as usize;
        }
        src.push_str(&self.text[at..end]);
        let snip =
            snippet::decl(&src, &[SyntaxKind::LANGUAGE_DECL], "language").map_err(bad_src)?;
        Ok(Plan {
            edits: vec![TextEdit::new(
                from as u32,
                end as u32,
                Self::fmt(&snip.node, 0, 0),
            )],
            select: Select::Path(path),
        })
    }

    // ---- server connections ----

    /// Edits that declare or replace a config value.
    fn declare_config(&self, f: &StateFieldSpec) -> Result<Vec<TextEdit>, CmdError> {
        snippet::check_ident(&f.name, "config value").map_err(CmdError::Invalid)?;
        let mut src = format!("{}: {}", f.name, f.type_src.trim());
        if !f.init_src.trim().is_empty() {
            src.push_str(&format!(" = {}", f.init_src.trim()));
        }
        let snip = snippet::config_field(&src).map_err(bad_src)?;
        if let Some(old) = resolve(&self.root, &format!("config/{}", f.name)) {
            // From the name to the value: a comment above or behind it stays.
            let from =
                first_ident(&old).map_or(old.text_range().start(), |t| t.text_range().start());
            let to = old
                .children()
                .last()
                .map_or(old.text_range().end(), |c| c.text_range().end());
            let text = Self::fmt(&snip.node, 1, 0);
            return Ok(vec![TextEdit::new(from.into(), to.into(), text)]);
        }
        let container = Self::block_container(&self.root, SyntaxKind::CONFIG_BLOCK);
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        Ok(plan_insert(self.text, &container, usize::MAX, &make)?.edits)
    }

    fn check_setting(s: &SettingSpec) -> Result<Option<String>, CmdError> {
        snippet::check_ident(&s.name, "setting").map_err(CmdError::Invalid)?;
        match &s.expr_src {
            None => Ok(None),
            Some(src) => {
                let snip = snippet::expr(src).map_err(bad_src)?;
                Ok(Some(format!(
                    "{} = {}",
                    s.name,
                    Self::fmt(&snip.node, 1, 0)
                )))
            }
        }
    }

    fn upsert_api(&self, api: &ApiSpec, config: Option<&StateFieldSpec>) -> Result<Plan, CmdError> {
        snippet::check_ident(&api.name, "connection").map_err(CmdError::Invalid)?;
        let mut edits = match config {
            Some(f) => self.declare_config(f)?,
            None => Vec::new(),
        };
        let select = Select::Path(format!("api:{}", api.name));
        if let Some(old) = resolve(&self.root, &select_path(&select)) {
            for s in &api.settings {
                edits.extend(self.set_api_setting(&old, s)?);
            }
            return Ok(Plan { edits, select });
        }
        let mut lines = Vec::new();
        for s in &api.settings {
            lines.extend(Self::check_setting(s)?);
        }
        let src = format!("api {} {{\n{}\n}}", api.name, lines.join("\n"));
        let snip = snippet::decl(&src, &[SyntaxKind::API_DECL], "connection").map_err(bad_src)?;
        edits.extend(self.insert_top_level(&snip.node)?);
        Ok(Plan { edits, select })
    }

    /// Inserts a formatted top-level item where its kind usually goes.
    fn insert_top_level(&self, node: &SyntaxNode) -> Result<Vec<TextEdit>, CmdError> {
        let r = rank(node.kind(), false);
        let at = container_items(&self.root)
            .iter()
            .position(|i| rank(i.kind(), false) > r)
            .unwrap_or(usize::MAX);
        let make = |level: usize, col: usize| Ok((Self::fmt(node, level, col), 0));
        let container = Container::Existing(self.root.clone());
        Ok(plan_insert(self.text, &container, at, &make)?.edits)
    }

    fn set_api_setting(
        &self,
        api: &SyntaxNode,
        s: &SettingSpec,
    ) -> Result<Vec<TextEdit>, CmdError> {
        let line = Self::check_setting(s)?;
        let settings = children(api, SyntaxKind::API_SETTING);
        let old = settings
            .iter()
            .find(|x| first_ident(x).is_some_and(|t| t.text() == s.name));
        match (old, line) {
            (None, None) => Ok(Vec::new()),
            (Some(old), None) => Ok(vec![delete_edit(self.text, old)]),
            (Some(old), Some(line)) => {
                // The value only: the name may have a comment in front of it.
                let value = old
                    .children()
                    .find(|c| crate::cst::is_expr(c.kind()))
                    .ok_or_else(|| CmdError::Invalid(format!("`{}` has no value", s.name)))?;
                let text = &line[s.name.len() + " = ".len()..];
                let r = value.text_range();
                Ok(vec![TextEdit::new(r.start().into(), r.end().into(), text)])
            }
            (None, Some(line)) => {
                let open = token(api, SyntaxKind::L_BRACE)
                    .map(|t| off(t.text_range().end()))
                    .ok_or_else(|| CmdError::Invalid("the connection has no `{`".into()))?;
                let (at, own_line) = match settings.last() {
                    Some(last) => (
                        trailing_end(last),
                        only_ws_before(self.text, off(last.text_range().start())),
                    ),
                    None => (open, true),
                };
                let rest = &self.text[at..line_end(self.text, at)];
                if own_line && rest.trim().is_empty() {
                    let end = line_end(self.text, at);
                    let gap =
                        if settings.is_empty() && child(api, SyntaxKind::ENDPOINT_DECL).is_some() {
                            "\n"
                        } else {
                            ""
                        };
                    let ins = format!("\n{}{line}{gap}", indent(1));
                    return Ok(vec![TextEdit::insert(end as u32, ins)]);
                }
                let raw = TextEdit::insert(at as u32, format!("\n{line}\n"));
                let start = off(api.text_range().start());
                Ok(vec![splice_and_format(
                    self.text,
                    &raw,
                    start,
                    SyntaxKind::API_DECL,
                )?])
            }
        }
    }

    fn upsert_endpoint(
        &self,
        api: &NodeRef,
        ep: &EndpointSpec,
        decls: &[String],
        api_settings: &[SettingSpec],
    ) -> Result<Plan, CmdError> {
        let api_node = self.node(api)?;
        if api_node.kind() != SyntaxKind::API_DECL {
            return invalid(format!("`{}` is not a server connection", api.path));
        }
        let snip = snippet::endpoint(&endpoint_src(ep)?).map_err(bad_src)?;
        let mut edits = self.declare_types(decls)?;
        for s in api_settings {
            edits.extend(self.set_api_setting(&api_node, s)?);
        }
        let path = format!("{}/{}", path_of(&api_node).unwrap_or_default(), ep.name);
        if let Some(old) = resolve(&self.root, &path) {
            // From the method on: a description above it stays.
            let from =
                first_ident(&old).map_or(old.text_range().start(), |t| t.text_range().start());
            let at = off(from);
            let text = Self::fmt(&snip.node, line_level(self.text, at), column(self.text, at));
            edits.push(TextEdit::new(
                from.into(),
                old.text_range().end().into(),
                text,
            ));
        } else {
            let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
            let first = child(&api_node, SyntaxKind::ENDPOINT_DECL).is_none()
                && child(&api_node, SyntaxKind::API_SETTING).is_some();
            let mut plan =
                plan_insert(self.text, &Container::Existing(api_node), usize::MAX, &make)?;
            // Settings and requests are kept apart by a blank line.
            if first && plan.edits[0].from == plan.edits[0].to {
                plan.edits[0].insert.insert(0, '\n');
            }
            edits.extend(plan.edits);
        }
        Ok(Plan {
            edits,
            select: Select::Path(path),
        })
    }

    /// One edit that declares new types after the ones the file has.
    fn declare_types(&self, decls: &[String]) -> Result<Vec<TextEdit>, CmdError> {
        const KINDS: [SyntaxKind; 2] = [SyntaxKind::TYPE_DECL, SyntaxKind::ENUM_DECL];
        let snips = decls
            .iter()
            .map(|d| snippet::decl(d, &KINDS, "type").map_err(bad_src))
            .collect::<Result<Vec<_>, _>>()?;
        let Some(first) = snips.first() else {
            return Ok(Vec::new());
        };
        let mut taken: Vec<String> = container_items(&self.root)
            .iter()
            .filter(|n| KINDS.contains(&n.kind()))
            .filter_map(crate::path::decl_name)
            .collect();
        for s in &snips {
            let name = crate::path::decl_name(&s.node).unwrap_or_default();
            if taken.contains(&name) {
                return invalid(format!("there is already a type `{name}`"));
            }
            taken.push(name);
        }
        let text = snips
            .iter()
            .map(|s| Self::fmt(&s.node, 0, 0))
            .collect::<Vec<_>>()
            .join("\n");
        let last = container_items(&self.root)
            .into_iter()
            .rfind(|n| KINDS.contains(&n.kind()));
        if let Some(last) = last {
            let at = trailing_end(&last);
            if self.text[at..line_end(self.text, at)].trim().is_empty() {
                let end = line_end(self.text, at);
                return Ok(vec![TextEdit::insert(end as u32, format!("\n{text}"))]);
            }
        }
        let mut edits = self.insert_top_level(&first.node)?;
        let one = Self::fmt(&first.node, 0, 0);
        edits[0].insert = edits[0].insert.replacen(&one, &text, 1);
        Ok(edits)
    }

    // ---- events & statements ----

    fn insert_event(&self, scope: &Scope, index: usize, ev: &EventSpec) -> Result<Plan, CmdError> {
        let mut src = format!("on {}", ev.trigger_src.trim());
        if let Some(l) = &ev.label {
            snippet::check_ident(l, "label").map_err(CmdError::Invalid)?;
            src.push_str(&format!(" as {l}"));
        }
        let policy = ev.policy.as_ref().map(policy_src).transpose()?;
        if let Some(p) = &policy {
            src.push(' ');
            src.push_str(p);
        }
        if let Some(g) = &ev.guard_src {
            src.push_str(&format!(" when {}", g.trim()));
        }
        if ev.body.is_empty() {
            src.push_str(" {}");
        } else {
            src.push_str(" {\n");
            for s in &ev.body {
                snippet::stmt(s).map_err(bad_src)?;
                src.push_str(s.trim());
                src.push('\n');
            }
            src.push('}');
        }
        let snip = snippet::event(&src).map_err(bad_src)?;
        let n = &snip.node;
        let trig_ok =
            crate::path::event_trigger(n).is_some_and(|t| t.text() == ev.trigger_src.trim());
        let guard_ok = match &ev.guard_src {
            Some(g) => child(n, SyntaxKind::COND_LIST).is_some_and(|c| c.text() == g.trim()),
            None => child(n, SyntaxKind::COND_LIST).is_none(),
        };
        let policy_ok = match &policy {
            Some(p) => child(n, SyntaxKind::POLICY).is_some_and(|c| c.text() == p.as_str()),
            None => child(n, SyntaxKind::POLICY).is_none(),
        };
        if !trig_ok || !guard_ok || !policy_ok {
            return Err(CmdError::NotParse(format!(
                "`{src}` does not split into the given trigger, policy and guard"
            )));
        }
        let (scope_node, _) = self.scope_node(scope)?;
        let container = Self::block_container(&scope_node, SyntaxKind::EVENTS_BLOCK);
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        Ok(with_kind(
            plan_insert(self.text, &container, index, &make)?,
            SyntaxKind::EVENT,
        ))
    }

    fn insert_stmt(&self, block: &NodeRef, index: usize, src: &str) -> Result<Plan, CmdError> {
        let holder = self.node(block)?;
        let container = stmt_container(&holder).ok_or_else(|| {
            CmdError::Invalid(format!("`{}` does not hold statements", block.path))
        })?;
        let snip = snippet::stmt(src).map_err(bad_src)?;
        let kind = snip.node.kind();
        let make = |level: usize, col: usize| Ok((Self::fmt(&snip.node, level, col), 0));
        Ok(with_kind(
            plan_insert(self.text, &container, index, &make)?,
            kind,
        ))
    }

    fn replace_stmt(&self, node: &NodeRef, src: &str) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        if !is_stmt(n.kind()) {
            return invalid(format!("`{}` is not a statement", node.path));
        }
        let snip = snippet::stmt(src).map_err(bad_src)?;
        let (s, e) = (off(n.text_range().start()), off(n.text_range().end()));
        let new = Self::fmt(&snip.node, line_level(self.text, s), column(self.text, s));
        Ok(Plan {
            edits: vec![TextEdit::new(s as u32, e as u32, new)],
            select: Select::At {
                edit: 0,
                k: 0,
                kind: snip.node.kind(),
            },
        })
    }

    fn event_node(&self, event: &NodeRef) -> Result<SyntaxNode, CmdError> {
        let n = self.node(event)?;
        if n.kind() != SyntaxKind::EVENT {
            return invalid(format!("`{}` is not an event", event.path));
        }
        Ok(n)
    }

    fn set_trigger(&self, event: &NodeRef, src: &str) -> Result<Plan, CmdError> {
        let n = self.event_node(event)?;
        let old = crate::path::event_trigger(&n)
            .ok_or_else(|| CmdError::Invalid("event has no trigger".into()))?;
        let src = src.trim();
        let check = snippet::event(&format!("on {src} {{}}")).map_err(bad_src)?;
        if !crate::path::event_trigger(&check.node).is_some_and(|t| t.text() == src) {
            return Err(CmdError::NotParse(format!("`{src}` is not a trigger")));
        }
        let r = old.text_range();
        let raw = TextEdit::new(r.start().into(), r.end().into(), src);
        Ok(Plan {
            edits: vec![self.format_unit(&raw, &n)?],
            select: Select::Path(path_of(&n).unwrap_or_default()),
        })
    }

    /// Applies `raw` inside `unit` (an event, sub-event or match arm) and re-formats that unit,
    /// so a long header wraps (or unwraps) the same way `fmt` would. The engine trims the
    /// result to the changed characters.
    fn format_unit(&self, raw: &TextEdit, unit: &SyntaxNode) -> Result<TextEdit, CmdError> {
        Ok(splice_and_format(
            self.text,
            raw,
            off(unit.text_range().start()),
            unit.kind(),
        )?)
    }

    /// Validates a condition list; returns it trimmed.
    fn cond_src(src: &str) -> Result<&str, CmdError> {
        let src = src.trim();
        let check = snippet::stmt(&format!("when {src} {{}}")).map_err(bad_src)?;
        if !child(&check.node, SyntaxKind::COND_LIST).is_some_and(|c| c.text() == src) {
            return Err(CmdError::NotParse(format!(
                "`{src}` is not a condition list"
            )));
        }
        Ok(src)
    }

    /// Validates a match-arm pattern; returns it trimmed.
    fn pattern_src(src: &str) -> Result<&str, CmdError> {
        let src = src.trim();
        let check = snippet::stmt(&format!("match _x {{\n{src} => {{}}\n}}")).map_err(bad_src)?;
        let arms = children(&check.node, SyntaxKind::MATCH_STMT_ARM);
        if arms.len() != 1 || arms[0].first_child().is_none_or(|p| p.text() != src) {
            return Err(CmdError::NotParse(format!("`{src}` is not a pattern")));
        }
        Ok(src)
    }

    /// Edit that removes ` when <conds>` (the `when` keyword, its conditions and the
    /// whitespace before the keyword).
    fn remove_when(&self, holder: &SyntaxNode, conds: &SyntaxNode) -> Result<TextEdit, CmdError> {
        let kw = token(holder, SyntaxKind::WHEN_KW)
            .ok_or_else(|| CmdError::Invalid("no `when` keyword".into()))?;
        let mut from = off(kw.text_range().start());
        let bytes = self.text.as_bytes();
        while from > 0 && matches!(bytes[from - 1], b' ' | b'\t') {
            from -= 1;
        }
        Ok(TextEdit::delete(
            from as u32,
            off(conds.text_range().end()) as u32,
        ))
    }

    fn set_condition(&self, node: &NodeRef, src: Option<&str>) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        let replace = |c: &SyntaxNode, s: &str| {
            let r = c.text_range();
            TextEdit::new(r.start().into(), r.end().into(), s)
        };
        let unit = match n.kind() {
            SyntaxKind::BLOCK | SyntaxKind::ELSE_BRANCH => n.parent().unwrap_or_else(|| n.clone()),
            _ => n.clone(),
        };
        let edit = match n.kind() {
            SyntaxKind::EVENT => match (child(&n, SyntaxKind::COND_LIST), src) {
                (Some(c), Some(s)) => replace(&c, Self::cond_src(s)?),
                (Some(c), None) => self.remove_when(&n, &c)?,
                (None, Some(s)) => {
                    let s = Self::cond_src(s)?;
                    let after = child(&n, SyntaxKind::POLICY)
                        .or_else(|| child(&n, SyntaxKind::EVENT_LABEL))
                        .or_else(|| crate::path::event_trigger(&n))
                        .ok_or_else(|| CmdError::Invalid("event has no trigger".into()))?;
                    TextEdit::insert(off(after.text_range().end()) as u32, format!(" when {s}"))
                }
                (None, None) => TextEdit::insert(0, ""),
            },
            SyntaxKind::BLOCK
                if n.parent()
                    .is_some_and(|p| p.kind() == SyntaxKind::SUB_EVENT) =>
            {
                let sub = n.parent().unwrap_or_else(|| n.clone());
                let s = src.ok_or_else(|| {
                    CmdError::Invalid("a sub-event's first branch needs a condition".into())
                })?;
                let c = child(&sub, SyntaxKind::COND_LIST)
                    .ok_or_else(|| CmdError::Invalid("sub-event has no condition".into()))?;
                replace(&c, Self::cond_src(s)?)
            }
            SyntaxKind::ELSE_BRANCH => match (child(&n, SyntaxKind::COND_LIST), src) {
                (Some(c), Some(s)) => replace(&c, Self::cond_src(s)?),
                (Some(c), None) => self.remove_when(&n, &c)?,
                (None, Some(s)) => {
                    let s = Self::cond_src(s)?;
                    let kw = token(&n, SyntaxKind::ELSE_KW)
                        .ok_or_else(|| CmdError::Invalid("no `else` keyword".into()))?;
                    TextEdit::insert(off(kw.text_range().end()) as u32, format!(" when {s}"))
                }
                (None, None) => TextEdit::insert(0, ""),
            },
            SyntaxKind::MATCH_STMT_ARM => {
                let s =
                    src.ok_or_else(|| CmdError::Invalid("a match arm needs a pattern".into()))?;
                let pat = n
                    .first_child()
                    .ok_or_else(|| CmdError::Invalid("match arm has no pattern".into()))?;
                replace(&pat, Self::pattern_src(s)?)
            }
            _ => {
                return invalid(format!(
                    "`{}` is not an event, a sub-event branch or a match arm",
                    node.path
                ));
            }
        };
        Ok(Plan {
            edits: if edit.from == edit.to && edit.insert.is_empty() {
                Vec::new()
            } else {
                vec![self.format_unit(&edit, &unit)?]
            },
            select: Select::Path(path_of(&n).unwrap_or_default()),
        })
    }

    fn add_branch(&self, node: &NodeRef, src: Option<&str>) -> Result<Plan, CmdError> {
        let n = self.node(node)?;
        let base = path_of(&n).unwrap_or_default();
        match n.kind() {
            SyntaxKind::SUB_EVENT => {
                let elses = children(&n, SyntaxKind::ELSE_BRANCH);
                let trailing_else = elses
                    .last()
                    .filter(|b| child(b, SyntaxKind::COND_LIST).is_none());
                let end = off(n.text_range().end()) as u32;
                let (edit, k) = match (src, trailing_else) {
                    (None, Some(_)) => return invalid("the sub-event already has an `else`"),
                    (None, None) => (TextEdit::insert(end, " else {}"), elses.len() + 1),
                    (Some(s), None) => (
                        TextEdit::insert(end, format!(" else when {} {{}}", Self::cond_src(s)?)),
                        elses.len() + 1,
                    ),
                    (Some(s), Some(e)) => (
                        TextEdit::insert(
                            off(e.text_range().start()) as u32,
                            format!("else when {} {{}} ", Self::cond_src(s)?),
                        ),
                        elses.len(),
                    ),
                };
                Ok(Plan {
                    edits: vec![self.format_unit(&edit, &n)?],
                    select: Select::Path(format!("{base}/branch/{k}")),
                })
            }
            SyntaxKind::MATCH_STMT => {
                let s =
                    src.ok_or_else(|| CmdError::Invalid("a match arm needs a pattern".into()))?;
                let check = snippet::stmt(&format!(
                    "match _x {{\n{} => {{}}\n}}",
                    Self::pattern_src(s)?
                ))
                .map_err(bad_src)?;
                let arm = child(&check.node, SyntaxKind::MATCH_STMT_ARM)
                    .ok_or_else(|| CmdError::NotParse(format!("`{s}` is not a pattern")))?;
                let count = children(&n, SyntaxKind::MATCH_STMT_ARM).len();
                let make = |level: usize, col: usize| Ok((Self::fmt(&arm, level, col), 0));
                let mut plan = with_kind(
                    plan_insert(self.text, &Container::Existing(n.clone()), count, &make)?,
                    SyntaxKind::MATCH_STMT_ARM,
                );
                if matches!(plan.select, Select::None) {
                    plan.select = Select::Path(format!("{base}/arm/{count}"));
                }
                Ok(plan)
            }
            _ => invalid(format!(
                "`{}` is not a sub-event or a match statement",
                node.path
            )),
        }
    }

    fn set_policy(&self, event: &NodeRef, policy: &PolicySpec) -> Result<Plan, CmdError> {
        let n = self.node(event)?;
        if n.kind() != SyntaxKind::EVENT {
            return invalid(format!("`{}` is not an event", event.path));
        }
        let p = policy_src(policy)?;
        let check = snippet::event(&format!("on station.enter {p} {{}}")).map_err(bad_src)?;
        if !child(&check.node, SyntaxKind::POLICY).is_some_and(|c| c.text() == p.as_str()) {
            return Err(CmdError::NotParse(format!("`{p}` is not a policy")));
        }
        let edit = match child(&n, SyntaxKind::POLICY) {
            Some(old) => TextEdit::new(
                off(old.text_range().start()) as u32,
                off(old.text_range().end()) as u32,
                p,
            ),
            None => {
                let after = child(&n, SyntaxKind::EVENT_LABEL)
                    .or_else(|| crate::path::event_trigger(&n))
                    .ok_or_else(|| CmdError::Invalid("event has no trigger".into()))?;
                TextEdit::insert(off(after.text_range().end()) as u32, format!(" {p}"))
            }
        };
        Ok(Plan {
            edits: vec![edit],
            select: Select::Path(path_of(&n).unwrap_or_default()),
        })
    }

    // ---- descriptions (A-35) ----

    /// Replaces the `///` lines above an item (inside its node or just before it) with `text`.
    fn set_doc(&self, node: &NodeRef, text: &str) -> Result<Plan, CmdError> {
        use rowan::NodeOrToken;
        let n = self.node(node)?;
        if n.parent().is_none() {
            return invalid("the whole file has no description; describe the app header instead");
        }
        let trivia = |k: SyntaxKind| matches!(k, SyntaxKind::WHITESPACE | SyntaxKind::NEWLINE);
        let mut docs: Vec<TextRange> = Vec::new();
        let mut item = None;
        for el in n.children_with_tokens() {
            match el.kind() {
                SyntaxKind::DOC_COMMENT => docs.push(el.text_range()),
                k if trivia(k) => {}
                _ => {
                    item = Some(el.text_range().start());
                    break;
                }
            }
        }
        if docs.is_empty() {
            let mut prev = n.prev_sibling_or_token();
            while let Some(el) = prev {
                match &el {
                    NodeOrToken::Token(t) if t.kind() == SyntaxKind::DOC_COMMENT => {
                        docs.insert(0, t.text_range());
                    }
                    NodeOrToken::Token(t) if trivia(t.kind()) => {}
                    _ => break,
                }
                prev = el.prev_sibling_or_token();
            }
        }
        let item = off(item.unwrap_or_else(|| n.text_range().start()));
        let line_start = self.text[..item].rfind('\n').map_or(0, |i| i + 1);
        let indent = &self.text[line_start..item];
        if !indent.chars().all(|c| c == ' ' || c == '\t') {
            return invalid("put the item on its own line to give it a description");
        }
        let lines: Vec<String> = text
            .trim_end()
            .lines()
            .map(|l| {
                let l = l.trim_end();
                if l.is_empty() {
                    "///".to_string()
                } else {
                    format!("/// {l}")
                }
            })
            .collect();
        let body: String = if text.trim().is_empty() {
            String::new()
        } else {
            lines.iter().map(|l| format!("{l}\n{indent}")).collect()
        };
        let from = docs.first().map_or(item, |r| off(r.start()));
        Ok(Plan {
            edits: vec![TextEdit::new(from as u32, item as u32, body)],
            select: Select::Path(path_of(&n).unwrap_or_default()),
        })
    }

    // ---- rename ----

    fn rename(&self, sref: &SymbolRef, new_name: &str) -> Result<(Plan, PostCheck), CmdError> {
        snippet::check_ident(new_name, "symbol").map_err(CmdError::Invalid)?;
        let symbol = match sref {
            SymbolRef::At { at } => {
                let b = self.map.to_utf8(*at).ok_or_else(|| {
                    CmdError::Invalid(format!("offset {at} is outside the document"))
                })?;
                self.index
                    .at(b as usize)
                    .map(|o| o.symbol.clone())
                    .ok_or_else(|| CmdError::Invalid("no renameable symbol here".into()))?
            }
            SymbolRef::Node { node } => {
                let n = self.node(node)?;
                let (s, e) = (off(n.text_range().start()), off(n.text_range().end()));
                self.index
                    .occurrences()
                    .iter()
                    .find(|o| o.decl && o.range.0 >= s && o.range.1 <= e)
                    .map(|o| o.symbol.clone())
                    .ok_or_else(|| {
                        CmdError::Invalid(format!("`{}` declares no symbol", node.path))
                    })?
            }
        };
        if symbol.name() == new_name {
            return Ok((
                Plan {
                    edits: Vec::new(),
                    select: Select::None,
                },
                PostCheck::None,
            ));
        }
        if !self.index.is_declared(&symbol) {
            return invalid(format!("`{}` is not declared in this file", symbol.name()));
        }
        let renamed = symbol.renamed(new_name);
        if self.index.is_declared(&renamed) {
            return invalid(format!("`{new_name}` is already declared in this scope"));
        }
        let mut occ: Vec<(usize, usize)> = self.index.of(&symbol).map(|o| o.range).collect();
        occ.sort_unstable();
        let edits: Vec<TextEdit> = occ
            .iter()
            .map(|&(s, e)| TextEdit::new(s as u32, e as u32, new_name))
            .collect();
        // Ranges in the new text.
        let delta = new_name.len() as i64 - symbol.name().len() as i64;
        let ranges = occ
            .iter()
            .enumerate()
            .map(|(i, &(s, _))| {
                let ns = (s as i64 + delta * i as i64) as usize;
                (ns, ns + new_name.len())
            })
            .collect();
        Ok((
            Plan {
                edits,
                select: Select::None,
            },
            PostCheck::Rename {
                symbol: renamed,
                ranges,
            },
        ))
    }

    // ---- fix-its ----

    fn apply_fixit(&self, id: &str, index: usize) -> Result<Plan, CmdError> {
        let (_, fixes) =
            self.fixits.iter().find(|(d, _)| d == id).ok_or_else(|| {
                CmdError::Invalid(format!("no diagnostic `{id}` in this version"))
            })?;
        let fix = fixes
            .get(index)
            .ok_or_else(|| CmdError::Invalid(format!("diagnostic `{id}` has no fix #{index}")))?;
        let raw = TextEdit::new(
            fix.range.start().into(),
            fix.range.end().into(),
            fix.replacement.clone(),
        );
        let units = [
            SyntaxKind::MATCH_STMT,
            SyntaxKind::MATCH_EXPR,
            SyntaxKind::SET_ACTION,
            SyntaxKind::LET_ACTION,
            SyntaxKind::EXPR_ACTION,
            SyntaxKind::STATE_FIELD,
            SyntaxKind::CONFIG_FIELD,
            SyntaxKind::ARG,
            SyntaxKind::WIDGET,
            SyntaxKind::EVENT,
        ];
        let range = TextRange::new(fix.range.start(), fix.range.end().max(fix.range.start()));
        let probe = if range.is_empty() && range.start() > TextSize::from(0) {
            TextRange::new(range.start() - TextSize::from(1), range.start())
        } else {
            range
        };
        let edit = match enclosing(&self.root, probe, &units) {
            Some(unit) => {
                splice_and_format(self.text, &raw, off(unit.text_range().start()), unit.kind())?
            }
            None => raw,
        };
        Ok(Plan {
            edits: vec![edit],
            select: Select::None,
        })
    }
}

fn props_src(props: &[PropSpec]) -> Result<String, CmdError> {
    let mut parts = Vec::with_capacity(props.len());
    for p in props {
        if p.name.is_empty()
            || !p
                .name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return invalid(format!("`{}` is not a valid prop name", p.name));
        }
        snippet::expr(&p.expr_src).map_err(bad_src)?;
        parts.push(format!("{}: {}", p.name, p.expr_src.trim()));
    }
    Ok(parts.join(", "))
}

fn select_path(s: &Select) -> String {
    match s {
        Select::Path(p) => p.clone(),
        _ => String::new(),
    }
}

fn endpoint_src(ep: &EndpointSpec) -> Result<String, CmdError> {
    snippet::check_word(&ep.name, "request").map_err(CmdError::Invalid)?;
    if !["GET", "POST", "PUT", "PATCH", "DELETE", "SSE"].contains(&ep.method.as_str()) {
        return invalid(format!("`{}` is not a request method", ep.method));
    }
    if ep.path.contains(['"', '\\', '\n', '\r']) {
        return invalid("a path cannot contain quotes, backslashes or line breaks");
    }
    let mut params = Vec::new();
    for p in &ep.params {
        snippet::check_word(&p.name, "parameter").map_err(CmdError::Invalid)?;
        let kind = match p.kind.as_deref() {
            None => String::new(),
            Some(k @ ("path" | "query" | "header" | "body" | "part")) => format!("{k} "),
            Some(k) => return invalid(format!("`{k}` is not a kind of parameter")),
        };
        let wire = match p.wire.as_deref() {
            None => String::new(),
            Some(w) if w.is_empty() || w.contains(['"', '\\', '\n', '\r']) => {
                return invalid(
                    "a server name cannot be empty or contain quotes, backslashes or line breaks",
                );
            }
            Some(w) if w == p.name => String::new(),
            Some(w) => format!(" as \"{w}\""),
        };
        params.push(format!("{kind}{}{wire}: {}", p.name, p.type_src.trim()));
    }
    let mode = match ep.body_mode.as_deref() {
        None => String::new(),
        Some(m @ ("json" | "multipart" | "form")) => format!(" {m}"),
        Some(m) => return invalid(format!("`{m}` is not a body mode")),
    };
    let mut src = format!(
        "{} {}({}) \"{}\"{mode} -> {}",
        ep.method,
        ep.name,
        params.join(", "),
        ep.path,
        ep.response_src.trim()
    );
    if !ep.settings.is_empty() {
        let mut lines = Vec::new();
        for s in &ep.settings {
            snippet::check_ident(&s.name, "setting").map_err(CmdError::Invalid)?;
            snippet::expr(&s.expr_src).map_err(bad_src)?;
            lines.push(format!("{} = {}", s.name, s.expr_src.trim()));
        }
        src.push_str(&format!(" {{\n{}\n}}", lines.join("\n")));
    }
    Ok(src)
}

fn policy_src(p: &PolicySpec) -> Result<String, CmdError> {
    let mut s = p.kind.as_str().to_string();
    if !p.args.is_empty() {
        let mut parts = Vec::new();
        for a in &p.args {
            snippet::expr(&a.expr_src).map_err(bad_src)?;
            if a.name.is_empty() {
                parts.push(a.expr_src.trim().to_string());
            } else {
                snippet::check_ident(&a.name, "policy argument").map_err(CmdError::Invalid)?;
                parts.push(format!("{}: {}", a.name, a.expr_src.trim()));
            }
        }
        s.push_str(&format!("({})", parts.join(", ")));
    }
    Ok(s)
}
