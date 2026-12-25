//! Text-splicing primitives behind every command: insert into a vertical container, delete a
//! node with its line, re-indent moved text, and "splice then format only that subtree".
//!
//! All offsets here are UTF-8 bytes into the current document text.

use gembarq_syntax::{SyntaxKind, SyntaxNode, format_node_at};
use rowan::NodeOrToken;

use crate::cst::{
    attached_start, child, children, column, has_comment_child, indent, is_stmt, line_end,
    line_level, line_start, node_at, off, only_ws_before, token, trailing_end,
};
use crate::text::{TextEdit, apply_edits};

/// How to find the node to select after a plan is applied.
#[derive(Debug, Clone)]
pub(crate) enum Select {
    /// Nothing to select.
    None,
    /// Node of `kind` starting `k` bytes into the insert text of `plan.edits[edit]`.
    At {
        edit: usize,
        k: usize,
        kind: SyntaxKind,
    },
    /// `index`-th `item` child of the `container` node that starts where `plan.edits[edit]`
    /// starts (used after a container is reformatted).
    ChildOf {
        edit: usize,
        container: SyntaxKind,
        index: usize,
        item: SyntaxKind,
    },
    /// A path that is valid in the new tree.
    Path(String),
}

/// Edits produced by a command plus what to select afterwards.
#[derive(Debug, Clone)]
pub(crate) struct Plan {
    pub edits: Vec<TextEdit>,
    pub select: Select,
}

/// Where an item goes.
#[derive(Debug, Clone)]
pub(crate) enum Container {
    /// An existing braced container (or `SOURCE_FILE`).
    Existing(SyntaxNode),
    /// A widget without `{ … }` children yet.
    WidgetChildren(SyntaxNode),
    /// A missing block (`global`, `local`, `behaviors`, `layout`, `events`) in a scope.
    Block { scope: SyntaxNode, kind: SyntaxKind },
    /// A match arm whose body is a single statement (becomes `{ … }`).
    ArmBlock(SyntaxNode),
}

/// Produces an item's text for a given indentation level and start column, plus the offset
/// of the selectable node inside that text.
pub(crate) type MakeItem<'a> = dyn Fn(usize, usize) -> Result<(String, usize), String> + 'a;

pub(crate) type OpResult<T> = Result<T, OpError>;

/// Internal error kinds mapped to `RejectReason`.
#[derive(Debug, Clone)]
pub(crate) enum OpError {
    Invalid(String),
    NotParse(String),
}

impl From<String> for OpError {
    fn from(s: String) -> Self {
        OpError::NotParse(s)
    }
}

/// Item nodes held by a container.
pub(crate) fn container_items(c: &SyntaxNode) -> Vec<SyntaxNode> {
    match c.kind() {
        SyntaxKind::SOURCE_FILE => c
            .children()
            .filter(|n| n.kind() != SyntaxKind::ERROR)
            .collect(),
        SyntaxKind::STATION_DECL => c.children().collect(),
        SyntaxKind::LAYOUT_BLOCK | SyntaxKind::WIDGET_CHILDREN => children(c, SyntaxKind::WIDGET),
        SyntaxKind::BLOCK => c.children().filter(|n| is_stmt(n.kind())).collect(),
        SyntaxKind::MATCH_STMT => children(c, SyntaxKind::MATCH_STMT_ARM),
        SyntaxKind::EVENTS_BLOCK => children(c, SyntaxKind::EVENT),
        SyntaxKind::GLOBAL_BLOCK | SyntaxKind::LOCAL_BLOCK => children(c, SyntaxKind::STATE_FIELD),
        SyntaxKind::CONFIG_BLOCK => children(c, SyntaxKind::CONFIG_FIELD),
        SyntaxKind::BEHAVIORS_BLOCK => children(c, SyntaxKind::BEHAVIOR_INST),
        SyntaxKind::API_DECL => c
            .children()
            .filter(|n| {
                matches!(
                    n.kind(),
                    SyntaxKind::API_SETTING | SyntaxKind::ENDPOINT_DECL
                )
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// Item kind a container holds (for selection after reformatting).
fn container_item_kind(c: SyntaxKind) -> Option<SyntaxKind> {
    Some(match c {
        SyntaxKind::LAYOUT_BLOCK | SyntaxKind::WIDGET_CHILDREN => SyntaxKind::WIDGET,
        SyntaxKind::MATCH_STMT => SyntaxKind::MATCH_STMT_ARM,
        SyntaxKind::EVENTS_BLOCK => SyntaxKind::EVENT,
        SyntaxKind::GLOBAL_BLOCK | SyntaxKind::LOCAL_BLOCK => SyntaxKind::STATE_FIELD,
        SyntaxKind::BEHAVIORS_BLOCK => SyntaxKind::BEHAVIOR_INST,
        SyntaxKind::API_DECL => SyntaxKind::ENDPOINT_DECL,
        _ => return None,
    })
}

/// Canonical order of station items and top-level items (new blocks go in this order).
pub(crate) fn rank(kind: SyntaxKind, in_station: bool) -> u8 {
    if in_station {
        match kind {
            SyntaxKind::TITLE_ITEM => 0,
            SyntaxKind::LOCAL_BLOCK => 1,
            SyntaxKind::BEHAVIORS_BLOCK => 2,
            SyntaxKind::LAYOUT_BLOCK => 3,
            _ => 4,
        }
    } else {
        match kind {
            SyntaxKind::APP_HEADER => 0,
            SyntaxKind::LANGUAGE_DECL => 8,
            SyntaxKind::CONFIG_BLOCK => 1,
            SyntaxKind::ENUM_DECL | SyntaxKind::TYPE_DECL => 2,
            SyntaxKind::GLOBAL_BLOCK => 3,
            SyntaxKind::API_DECL => 4,
            SyntaxKind::BEHAVIORS_BLOCK => 5,
            SyntaxKind::EVENTS_BLOCK => 6,
            _ => 7,
        }
    }
}

fn block_keyword(kind: SyntaxKind) -> &'static str {
    match kind {
        SyntaxKind::GLOBAL_BLOCK => "global",
        SyntaxKind::LOCAL_BLOCK => "local",
        SyntaxKind::BEHAVIORS_BLOCK => "behaviors",
        SyntaxKind::LAYOUT_BLOCK => "layout",
        SyntaxKind::EVENTS_BLOCK => "events",
        _ => "config",
    }
}

/// Indentation level of a container's items.
fn item_level(text: &str, c: &SyntaxNode) -> usize {
    if c.kind() == SyntaxKind::SOURCE_FILE {
        0
    } else {
        owner_level(text, c) + 1
    }
}

/// Indentation level of the first ancestor-or-self of `n` that starts its own line (a block's
/// `{` may sit on a wrapped `when …` line; its items still indent from the event).
pub(crate) fn owner_level(text: &str, n: &SyntaxNode) -> usize {
    let owner = n
        .ancestors()
        .find(|a| only_ws_before(text, off(a.text_range().start())))
        .unwrap_or_else(|| n.clone());
    line_level(text, off(owner.text_range().start()))
}

/// Plans the insertion of one item at `index` in `container`.
pub(crate) fn plan_insert(
    text: &str,
    container: &Container,
    index: usize,
    make: &MakeItem<'_>,
) -> OpResult<Plan> {
    match container {
        Container::Existing(c) => insert_existing(text, c, index, make),
        Container::WidgetChildren(w) => {
            let level = owner_level(text, w);
            let at = off(w.text_range().end());
            let head = format!(" {{\n{}", indent(level + 1));
            let (item, k) = make(level + 1, (level + 1) * 2)?;
            let ins = format!("{head}{item}\n{}}}", indent(level));
            Ok(Plan {
                edits: vec![TextEdit::insert(at as u32, ins)],
                select: Select::At {
                    edit: 0,
                    k: head.len() + k,
                    kind: SyntaxKind::WIDGET,
                },
            })
        }
        Container::Block { scope, kind } => {
            let in_station = scope.kind() == SyntaxKind::STATION_DECL;
            let r = rank(*kind, in_station);
            let items = container_items(scope);
            let idx = items
                .iter()
                .position(|i| rank(i.kind(), in_station) > r)
                .unwrap_or(items.len());
            let kw = block_keyword(*kind);
            let make_block = |level: usize, _col: usize| -> Result<(String, usize), String> {
                let head = format!("{kw} {{\n{}", indent(level + 1));
                let (item, k) = make(level + 1, (level + 1) * 2)?;
                Ok((format!("{head}{item}\n{}}}", indent(level)), head.len() + k))
            };
            insert_existing(text, scope, idx, &make_block)
        }
        Container::ArmBlock(arm) => {
            let stmt = arm
                .children()
                .find(|c| is_stmt(c.kind()))
                .ok_or_else(|| OpError::Invalid("match arm has no statement".into()))?;
            let level = owner_level(text, arm);
            let (s, e) = (off(stmt.text_range().start()), off(stmt.text_range().end()));
            let old = reindent(text, s, e, level + 1, level + 1);
            let (item, k) = make(level + 1, (level + 1) * 2)?;
            let ind = indent(level + 1);
            let (body, k) = if index == 0 {
                let head = format!("{{\n{ind}");
                (
                    format!("{head}{item}\n{ind}{old}\n{}}}", indent(level)),
                    head.len() + k,
                )
            } else {
                let head = format!("{{\n{ind}{old}\n{ind}");
                (format!("{head}{item}\n{}}}", indent(level)), head.len() + k)
            };
            Ok(Plan {
                edits: vec![TextEdit::new(s as u32, e as u32, body)],
                select: Select::At {
                    edit: 0,
                    k,
                    kind: SyntaxKind::WIDGET, // replaced by caller with the real kind
                },
            })
        }
    }
}

/// Whether the author keeps a blank line between all items of a block, as many do for events. A new
/// or moved item then gets one too.
fn spaced_out(text: &str, items: &[SyntaxNode]) -> bool {
    items.len() > 1
        && items.windows(2).all(|w| {
            let (from, to) = (off(w[0].text_range().end()), attached_start(text, &w[1]));
            from <= to && text[from..to].matches('\n').count() > 1
        })
}

fn insert_existing(
    text: &str,
    c: &SyntaxNode,
    index: usize,
    make: &MakeItem<'_>,
) -> OpResult<Plan> {
    let items = container_items(c);
    let index = index.min(items.len());
    let level = item_level(text, c);
    let blank = matches!(c.kind(), SyntaxKind::SOURCE_FILE | SyntaxKind::STATION_DECL)
        || spaced_out(text, &items);
    let ind = indent(level);
    let select_kind = SyntaxKind::WIDGET; // patched by callers via `with_kind`

    if index < items.len() {
        let anchor = attached_start(text, &items[index]);
        if only_ws_before(text, anchor) {
            let p = line_start(text, anchor);
            let (item, k) = make(level, level * 2)?;
            let ins = format!("{ind}{item}\n{}", if blank { "\n" } else { "" });
            return Ok(Plan {
                edits: vec![TextEdit::insert(p as u32, ins)],
                select: Select::At {
                    edit: 0,
                    k: ind.len() + k,
                    kind: select_kind,
                },
            });
        }
        return reformat_container(text, c, anchor, index, make);
    }

    if c.kind() == SyntaxKind::SOURCE_FILE {
        let (item, k) = make(0, 0)?;
        let mut head = String::new();
        if !text.is_empty() && !text.ends_with('\n') {
            head.push('\n');
        }
        if !items.is_empty() {
            head.push('\n');
        }
        return Ok(Plan {
            edits: vec![TextEdit::insert(
                text.len() as u32,
                format!("{head}{item}\n"),
            )],
            select: Select::At {
                edit: 0,
                k: head.len() + k,
                kind: select_kind,
            },
        });
    }

    let close = closing_brace(c)
        .ok_or_else(|| OpError::Invalid("container has no closing brace".into()))?;
    if only_ws_before(text, close) && (!items.is_empty() || has_comment_child(c)) {
        let p = line_start(text, close);
        let (item, k) = make(level, level * 2)?;
        let head = format!(
            "{}{ind}",
            if blank && !items.is_empty() { "\n" } else { "" }
        );
        return Ok(Plan {
            edits: vec![TextEdit::insert(p as u32, format!("{head}{item}\n"))],
            select: Select::At {
                edit: 0,
                k: head.len() + k,
                kind: select_kind,
            },
        });
    }
    reformat_container(text, c, close, index, make)
}

/// The container's own closing `}` offset.
fn closing_brace(c: &SyntaxNode) -> Option<usize> {
    c.children_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .filter(|t| t.kind() == SyntaxKind::R_BRACE)
        .last()
        .map(|t| off(t.text_range().start()))
}

/// Fallback for single-line or empty containers: splice the item in raw, then format the
/// container subtree.
fn reformat_container(
    text: &str,
    c: &SyntaxNode,
    pos: usize,
    index: usize,
    make: &MakeItem<'_>,
) -> OpResult<Plan> {
    let level = item_level(text, c);
    let (item, _) = make(level, level * 2)?;
    let raw = TextEdit::insert(pos as u32, format!("\n{item}\n"));
    let start = off(c.text_range().start());
    let edit = splice_and_format(text, &raw, start, c.kind())?;
    Ok(Plan {
        edits: vec![edit],
        select: Select::ChildOf {
            edit: 0,
            container: c.kind(),
            index,
            item: container_item_kind(c.kind()).unwrap_or(SyntaxKind::SET_ACTION),
        },
    })
}

/// Applies `raw` to `text`, re-parses, formats the node of `kind` that starts at `start`
/// (which must contain the raw edit), and returns one edit replacing that node's original
/// range with the formatted text.
pub(crate) fn splice_and_format(
    text: &str,
    raw: &TextEdit,
    start: usize,
    kind: SyntaxKind,
) -> OpResult<TextEdit> {
    let tmp = apply_edits(text, std::slice::from_ref(raw)).map_err(|e| OpError::Invalid(e.0))?;
    let parse = gembarq_syntax::parse(&tmp);
    if let Some(e) = parse.errors().first() {
        return Err(OpError::NotParse(e.message.clone()));
    }
    let root = parse.syntax();
    let node = node_at(&root, start, kind)
        .ok_or_else(|| OpError::Invalid(format!("lost {kind:?} while reformatting")))?;
    let delta = raw.insert.len() as i64 - i64::from(raw.to - raw.from);
    let tmp_end = off(node.text_range().end());
    let orig_end = (tmp_end as i64 - delta) as usize;
    if orig_end < raw.to as usize || start > raw.from as usize {
        return Err(OpError::Invalid("edit escapes the formatted node".into()));
    }
    // A block's `{` may sit on a wrapped `when …` line: its level is the owner's.
    let level = owner_level(&tmp, &node);
    let col = column(&tmp, start);
    let formatted = format_node_at(&node, level, col);
    Ok(TextEdit::new(start as u32, orig_end as u32, formatted))
}

/// Returns `text[s..e]` with every line after the first moved from the indentation of the
/// line containing `s` to `to_level` levels; `first_level` is unused for the first line
/// (callers place it). String literal contents are never touched.
pub(crate) fn reindent(
    text: &str,
    s: usize,
    e: usize,
    _first_level: usize,
    to_level: usize,
) -> String {
    let from_cols = crate::cst::line_indent_cols(text, s) as i64;
    let to_cols = (to_level * 2) as i64;
    let delta = to_cols - from_cols;
    let seg = &text[s..e];
    if delta == 0 || !seg.contains('\n') {
        return seg.to_string();
    }
    let mut out = String::with_capacity(seg.len());
    let count = seg.split('\n').count();
    for (i, line) in seg.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
            let lead = line.len() - line.trim_start_matches([' ', '\t']).len();
            if i + 1 == count && line.trim().is_empty() {
                // Indentation of the line the segment's node starts on.
                out.push_str(&" ".repeat(to_cols as usize));
                continue;
            }
            if line.trim().is_empty() {
                out.push_str(line.trim_start_matches([' ', '\t']));
                continue;
            }
            let new = (lead as i64 + delta).max(0) as usize;
            out.push_str(&" ".repeat(new));
            out.push_str(&line[lead..]);
        } else {
            out.push_str(line);
        }
    }
    out
}

/// `true` if a string literal spans a line break inside `s..e` (re-indenting would change it).
pub(crate) fn has_multiline_string(node: &SyntaxNode) -> bool {
    node.descendants_with_tokens()
        .filter_map(NodeOrToken::into_token)
        .any(|t| t.kind() == SyntaxKind::STRING_TEXT && t.text().contains('\n'))
}

/// Range to delete for `node`: its attached comments and whole line(s) when it sits on its
/// own lines, otherwise the node plus one adjacent separator.
pub(crate) fn delete_range(text: &str, node: &SyntaxNode) -> (usize, usize) {
    let s = attached_start(text, node);
    let e = trailing_end(node);
    let rest_blank = text[e..line_end(text, e)].trim().is_empty();
    if only_ws_before(text, s) && rest_blank {
        let mut from = line_start(text, s);
        let mut to = (line_end(text, e) + 1).min(text.len());
        let prev_blank = from > 0 && {
            let ps = line_start(text, from - 1);
            text[ps..from - 1].trim().is_empty()
        };
        let next_line = &text[to..line_end(text, to)];
        let next_blank = to < text.len() && next_line.trim().is_empty();
        let prev_opens = from > 0 && {
            let ps = line_start(text, from - 1);
            text[ps..from - 1].trim_end().ends_with('{')
        };
        if next_blank && (prev_blank || prev_opens || from == 0) {
            to = (line_end(text, to) + 1).min(text.len());
        } else if prev_blank && next_line.trim_start().starts_with('}') {
            from = line_start(text, from - 1);
        }
        return (from, to);
    }
    // Inline: node plus a trailing comma, or a preceding comma.
    let ns = off(node.text_range().start());
    let mut from = ns;
    let mut to = e;
    let consumed_comma = text[off(node.text_range().end())..e].contains(',');
    if !consumed_comma {
        // `a, b` deleting `b`: remove the `, ` before it.
        let mut prev = node.prev_sibling_or_token();
        while let Some(p) = prev {
            match p.kind() {
                SyntaxKind::WHITESPACE | SyntaxKind::NEWLINE => prev = p.prev_sibling_or_token(),
                SyntaxKind::COMMA => {
                    from = off(p.text_range().start());
                    break;
                }
                _ => break,
            }
        }
    }
    let bytes = text.as_bytes();
    if from == ns && to < text.len() && bytes[to] == b' ' {
        to += 1;
    } else if from > 0
        && bytes[from - 1] == b' '
        && (to >= text.len() || matches!(bytes[to], b'\n' | b'\r' | b' '))
    {
        from -= 1;
    }
    (from, to)
}

/// Deletion edit for `node`; an arm's lone statement becomes `{}`; collapses its container to `{}` when nothing but whitespace
/// would be left between the braces.
pub(crate) fn delete_edit(text: &str, node: &SyntaxNode) -> TextEdit {
    if is_stmt(node.kind())
        && node
            .parent()
            .is_some_and(|p| p.kind() == SyntaxKind::MATCH_STMT_ARM)
    {
        // `Pat => stmt` keeps a body: `Pat => {}`.
        let r = node.text_range();
        return TextEdit::new(r.start().into(), r.end().into(), "{}");
    }
    let (f, t) = delete_range(text, node);
    if let Some(parent) = node.parent()
        && parent.kind() != SyntaxKind::SOURCE_FILE
        && let (Some(l), Some(r)) = (token(&parent, SyntaxKind::L_BRACE), closing_brace(&parent))
    {
        let l_end = off(l.text_range().end());
        if l_end <= f && t <= r && text[l_end..f].trim().is_empty() && text[t..r].trim().is_empty()
        {
            return TextEdit::delete(l_end as u32, r as u32);
        }
    }
    TextEdit::delete(f as u32, t as u32)
}

/// Statement block of a holder, or the container to create.
pub(crate) fn stmt_container(holder: &SyntaxNode) -> Option<Container> {
    match holder.kind() {
        SyntaxKind::BLOCK => Some(Container::Existing(holder.clone())),
        SyntaxKind::EVENT
        | SyntaxKind::SUB_EVENT
        | SyntaxKind::ELSE_BRANCH
        | SyntaxKind::FOR_ACTION => child(holder, SyntaxKind::BLOCK).map(Container::Existing),
        SyntaxKind::MATCH_STMT_ARM => Some(match child(holder, SyntaxKind::BLOCK) {
            Some(b) => Container::Existing(b),
            None => Container::ArmBlock(holder.clone()),
        }),
        _ => None,
    }
}

/// Patches a plan's selection kind.
pub(crate) fn with_kind(mut plan: Plan, kind: SyntaxKind) -> Plan {
    match &mut plan.select {
        Select::At { kind: k, .. } => *k = kind,
        Select::ChildOf { item, .. } => *item = kind,
        _ => {}
    }
    plan
}
