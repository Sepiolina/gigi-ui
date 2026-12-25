//! Range formatting: formats the outermost statements/items inside a range, or the innermost
//! one containing it.

use gembarq_syntax::{SyntaxKind, SyntaxNode, format_node_at};

use crate::cst::{column, is_stmt, line_level, off};
use crate::text::{TextEdit, diff_minimal};

fn is_unit(k: SyntaxKind) -> bool {
    is_stmt(k)
        || matches!(
            k,
            SyntaxKind::APP_HEADER
                | SyntaxKind::ENUM_DECL
                | SyntaxKind::TYPE_DECL
                | SyntaxKind::LANGUAGE_DECL
                | SyntaxKind::TEXT_ENTRY
                | SyntaxKind::CONFIG_BLOCK
                | SyntaxKind::CONFIG_FIELD
                | SyntaxKind::GLOBAL_BLOCK
                | SyntaxKind::LOCAL_BLOCK
                | SyntaxKind::STATE_FIELD
                | SyntaxKind::API_DECL
                | SyntaxKind::ENDPOINT_DECL
                | SyntaxKind::BEHAVIORS_BLOCK
                | SyntaxKind::BEHAVIOR_INST
                | SyntaxKind::EVENTS_BLOCK
                | SyntaxKind::EVENT
                | SyntaxKind::STATION_DECL
                | SyntaxKind::TITLE_ITEM
                | SyntaxKind::LAYOUT_BLOCK
                | SyntaxKind::WIDGET
                | SyntaxKind::MATCH_STMT_ARM
        )
}

/// UTF-8 edits formatting the units that overlap `s..e`.
pub(crate) fn format_range(text: &str, root: &SyntaxNode, s: usize, e: usize) -> Vec<TextEdit> {
    let units: Vec<SyntaxNode> = root
        .descendants()
        .filter(|n| is_unit(n.kind()))
        .filter(|n| {
            let (ns, ne) = (off(n.text_range().start()), off(n.text_range().end()));
            ns >= s && ne <= e && ne > ns
        })
        .collect();
    // Keep only outermost contained units.
    let mut chosen: Vec<SyntaxNode> = Vec::new();
    for u in units {
        if !chosen.iter().any(|c| u.ancestors().any(|a| a == *c)) {
            chosen.push(u);
        }
    }
    if chosen.is_empty() {
        // Innermost unit containing the range.
        if let Some(u) = root
            .descendants()
            .filter(|n| is_unit(n.kind()))
            .filter(|n| off(n.text_range().start()) <= s && off(n.text_range().end()) >= e)
            .last()
        {
            chosen.push(u);
        }
    }
    chosen
        .iter()
        .filter_map(|u| {
            let us = off(u.text_range().start());
            let ue = off(u.text_range().end());
            let formatted = format_node_at(u, line_level(text, us), column(text, us));
            diff_minimal(&text[us..ue], &formatted)
                .map(|m| TextEdit::new(m.from + us as u32, m.to + us as u32, m.insert))
        })
        .collect()
}
