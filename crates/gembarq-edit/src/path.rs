//! Semantic node paths (`NodeRef.path`) — RFC-001 §8.3.
//!
//! Grammar (segments separated by `/`):
//!
//! ```text
//! app                                 app header
//! config | config/<field>             config block / field
//! global | global/<field>             global block / state field
//! enum:<Name>[/<Variant>]             enum / variant
//! language:<code>                      translations into a language (`pt-BR`)
//! type:<Name>                         type alias
//! api:<Name>[/<endpoint>]             api / endpoint
//! behaviors[/<name>]                  app behaviors block / instance
//! events[/<i|label>[<body>]]          app events block / event
//! station:<Name>                      station
//!   /title | /local[/<field>] | /behaviors[/<name>]
//!   /layout[/#<id> | /<i>]*           layout block / widget (`#id` is absolute in the station)
//!   /events[/<i|label>[<body>]]
//! <body> := (/body/<i> | /branch/<k> | /arm/<k>)*
//! ```
//!
//! `branch/0` is the `when` block of a sub-event, `branch/k` (k ≥ 1) its k-th `else` branch.
//! Paths with no numeric segment are *stable*: they stay valid across versions.

use gembarq_syntax::{SyntaxKind, SyntaxNode};

use crate::cst::{block_stmts, child, children, first_ident, idents};

/// Returns `true` if `path` has no index segment, so it survives unrelated edits.
#[must_use]
pub fn is_stable(path: &str) -> bool {
    !path.split('/').any(|s| s.parse::<usize>().is_ok())
}

/// Name token text of a declaration-like node (`station Foo`, `enum Foo`, field `x`, …).
pub(crate) fn decl_name(node: &SyntaxNode) -> Option<String> {
    let tok = match node.kind() {
        SyntaxKind::STATION_DECL
        | SyntaxKind::ENUM_DECL
        | SyntaxKind::TYPE_DECL
        | SyntaxKind::API_DECL => idents(node).into_iter().nth(1),
        SyntaxKind::LANGUAGE_DECL => {
            return idents(node).get(1).map(|t| t.text().replace('_', "-"));
        }
        SyntaxKind::BEHAVIOR_INST | SyntaxKind::ENDPOINT_DECL => idents(node).into_iter().nth(1),
        SyntaxKind::STATE_FIELD
        | SyntaxKind::CONFIG_FIELD
        | SyntaxKind::ENUM_VARIANT
        | SyntaxKind::ARG
        | SyntaxKind::RECORD_ENTRY => first_ident(node),
        SyntaxKind::WIDGET => {
            return child(node, SyntaxKind::WIDGET_ID)
                .and_then(|w| first_ident(&w))
                .map(|t| t.text().to_string());
        }
        SyntaxKind::EVENT => {
            return child(node, SyntaxKind::EVENT_LABEL)
                .and_then(|l| idents(&l).pop())
                .map(|t| t.text().to_string());
        }
        _ => None,
    };
    tok.map(|t| t.text().to_string())
}

/// All items of `item_kind` inside every `block_kind` block directly under `scope`.
pub(crate) fn scope_items(
    scope: &SyntaxNode,
    block_kind: SyntaxKind,
    item_kind: SyntaxKind,
) -> Vec<SyntaxNode> {
    children(scope, block_kind)
        .iter()
        .flat_map(|b| children(b, item_kind))
        .collect()
}

/// Widgets directly under a layout block or a widget's children block.
pub(crate) fn widget_children(node: &SyntaxNode) -> Vec<SyntaxNode> {
    match node.kind() {
        SyntaxKind::WIDGET => child(node, SyntaxKind::WIDGET_CHILDREN)
            .map(|c| children(&c, SyntaxKind::WIDGET))
            .unwrap_or_default(),
        SyntaxKind::LAYOUT_BLOCK | SyntaxKind::WIDGET_CHILDREN => {
            children(node, SyntaxKind::WIDGET)
        }
        _ => Vec::new(),
    }
}

/// Root widgets of a station across all its `layout` blocks.
pub(crate) fn layout_roots(station: &SyntaxNode) -> Vec<SyntaxNode> {
    scope_items(station, SyntaxKind::LAYOUT_BLOCK, SyntaxKind::WIDGET)
}

/// The statement block a node holds (event body, branch, arm with a block, `for` body).
pub(crate) fn body_block(node: &SyntaxNode) -> Option<SyntaxNode> {
    match node.kind() {
        SyntaxKind::BLOCK => Some(node.clone()),
        SyntaxKind::EVENT
        | SyntaxKind::SUB_EVENT
        | SyntaxKind::ELSE_BRANCH
        | SyntaxKind::FOR_ACTION
        | SyntaxKind::MATCH_STMT_ARM => child(node, SyntaxKind::BLOCK),
        _ => None,
    }
}

/// Statements a body-holding node contains (an arm without a block holds its single statement).
pub(crate) fn body_stmts(node: &SyntaxNode) -> Vec<SyntaxNode> {
    if let Some(b) = body_block(node) {
        return block_stmts(&b);
    }
    if node.kind() == SyntaxKind::MATCH_STMT_ARM {
        return node
            .children()
            .filter(|c| crate::cst::is_stmt(c.kind()))
            .collect();
    }
    Vec::new()
}

fn station_by_name(root: &SyntaxNode, name: &str) -> Option<SyntaxNode> {
    children(root, SyntaxKind::STATION_DECL)
        .into_iter()
        .find(|s| decl_name(s).as_deref() == Some(name))
}

fn find_named(items: Vec<SyntaxNode>, name: &str) -> Option<SyntaxNode> {
    items
        .into_iter()
        .find(|n| decl_name(n).as_deref() == Some(name))
}

fn find_widget_by_id(station: &SyntaxNode, id: &str) -> Option<SyntaxNode> {
    station
        .descendants()
        .filter(|n| n.kind() == SyntaxKind::WIDGET)
        .find(|w| decl_name(w).as_deref() == Some(id))
}

/// Resolves a semantic path against the tree rooted at `root` (`SOURCE_FILE`).
#[must_use]
pub fn resolve(root: &SyntaxNode, path: &str) -> Option<SyntaxNode> {
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let (first, rest) = segs.split_first()?;
    if *first == "app" && rest.is_empty() {
        return child(root, SyntaxKind::APP_HEADER);
    }
    if let Some(name) = first.strip_prefix("station:") {
        let station = station_by_name(root, name)?;
        return resolve_in_scope(&station, rest);
    }
    if let Some(name) = first.strip_prefix("enum:") {
        let e = find_named(children(root, SyntaxKind::ENUM_DECL), name)?;
        return match rest {
            [] => Some(e),
            [v] => find_named(children(&e, SyntaxKind::ENUM_VARIANT), v),
            _ => None,
        };
    }
    if let Some(code) = first.strip_prefix("language:") {
        return rest
            .is_empty()
            .then(|| find_named(children(root, SyntaxKind::LANGUAGE_DECL), code))
            .flatten();
    }
    if let Some(name) = first.strip_prefix("type:") {
        return rest
            .is_empty()
            .then(|| find_named(children(root, SyntaxKind::TYPE_DECL), name))
            .flatten();
    }
    if let Some(name) = first.strip_prefix("api:") {
        let a = find_named(children(root, SyntaxKind::API_DECL), name)?;
        return match rest {
            [] => Some(a),
            [ep] => find_named(children(&a, SyntaxKind::ENDPOINT_DECL), ep),
            _ => None,
        };
    }
    match *first {
        "config" => match rest {
            [] => child(root, SyntaxKind::CONFIG_BLOCK),
            [f] => find_named(
                scope_items(root, SyntaxKind::CONFIG_BLOCK, SyntaxKind::CONFIG_FIELD),
                f,
            ),
            _ => None,
        },
        "global" => match rest {
            [] => child(root, SyntaxKind::GLOBAL_BLOCK),
            [f] => find_named(
                scope_items(root, SyntaxKind::GLOBAL_BLOCK, SyntaxKind::STATE_FIELD),
                f,
            ),
            _ => None,
        },
        _ => resolve_in_scope(root, &segs),
    }
}

/// Resolves `behaviors/…`, `events/…`, `local/…`, `layout/…`, `title` inside a scope node.
fn resolve_in_scope(scope: &SyntaxNode, segs: &[&str]) -> Option<SyntaxNode> {
    let Some((first, rest)) = segs.split_first() else {
        return Some(scope.clone());
    };
    let is_station = scope.kind() == SyntaxKind::STATION_DECL;
    match *first {
        "title" if is_station && rest.is_empty() => child(scope, SyntaxKind::TITLE_ITEM),
        "local" if is_station => match rest {
            [] => child(scope, SyntaxKind::LOCAL_BLOCK),
            [f] => find_named(
                scope_items(scope, SyntaxKind::LOCAL_BLOCK, SyntaxKind::STATE_FIELD),
                f,
            ),
            _ => None,
        },
        "behaviors" => match rest {
            [] => child(scope, SyntaxKind::BEHAVIORS_BLOCK),
            [b] => find_named(
                scope_items(
                    scope,
                    SyntaxKind::BEHAVIORS_BLOCK,
                    SyntaxKind::BEHAVIOR_INST,
                ),
                b,
            ),
            _ => None,
        },
        "layout" if is_station => {
            let mut cur = child(scope, SyntaxKind::LAYOUT_BLOCK)?;
            let mut first_level = true;
            for seg in rest {
                if let Some(id) = seg.strip_prefix('#') {
                    cur = find_widget_by_id(scope, id)?;
                } else {
                    let i: usize = seg.parse().ok()?;
                    let kids = if first_level {
                        layout_roots(scope)
                    } else {
                        widget_children(&cur)
                    };
                    cur = kids.get(i)?.clone();
                }
                first_level = false;
            }
            Some(cur)
        }
        "events" => {
            let Some((ev, body)) = rest.split_first() else {
                return child(scope, SyntaxKind::EVENTS_BLOCK);
            };
            let events = scope_items(scope, SyntaxKind::EVENTS_BLOCK, SyntaxKind::EVENT);
            let event = match ev.parse::<usize>() {
                Ok(i) => events.get(i)?.clone(),
                Err(_) => find_named(events, ev)?,
            };
            resolve_body(&event, body)
        }
        _ => None,
    }
}

fn resolve_body(start: &SyntaxNode, segs: &[&str]) -> Option<SyntaxNode> {
    let mut cur = start.clone();
    let mut it = segs.iter();
    while let Some(seg) = it.next() {
        let i: usize = it.next()?.parse().ok()?;
        cur = match *seg {
            "body" => body_stmts(&cur).get(i)?.clone(),
            "branch" if cur.kind() == SyntaxKind::SUB_EVENT => {
                if i == 0 {
                    child(&cur, SyntaxKind::BLOCK)?
                } else {
                    children(&cur, SyntaxKind::ELSE_BRANCH).get(i - 1)?.clone()
                }
            }
            "arm" if cur.kind() == SyntaxKind::MATCH_STMT => {
                children(&cur, SyntaxKind::MATCH_STMT_ARM).get(i)?.clone()
            }
            _ => return None,
        };
    }
    Some(cur)
}

/// Computes the semantic path of `node`, or `None` if the node kind is not addressable.
#[must_use]
pub fn path_of(node: &SyntaxNode) -> Option<String> {
    let parent = node.parent();
    match node.kind() {
        SyntaxKind::SOURCE_FILE => Some(String::new()),
        SyntaxKind::APP_HEADER => Some("app".into()),
        SyntaxKind::STATION_DECL => Some(format!("station:{}", decl_name(node)?)),
        SyntaxKind::ENUM_DECL => Some(format!("enum:{}", decl_name(node)?)),
        SyntaxKind::ENUM_VARIANT => Some(format!("{}/{}", path_of(&parent?)?, decl_name(node)?)),
        SyntaxKind::LANGUAGE_DECL => Some(format!("language:{}", decl_name(node)?)),
        SyntaxKind::TYPE_DECL => Some(format!("type:{}", decl_name(node)?)),
        SyntaxKind::API_DECL => Some(format!("api:{}", decl_name(node)?)),
        SyntaxKind::ENDPOINT_DECL => Some(format!("{}/{}", path_of(&parent?)?, decl_name(node)?)),
        SyntaxKind::CONFIG_BLOCK => Some("config".into()),
        SyntaxKind::CONFIG_FIELD => Some(format!("config/{}", decl_name(node)?)),
        SyntaxKind::GLOBAL_BLOCK => Some("global".into()),
        SyntaxKind::LOCAL_BLOCK
        | SyntaxKind::BEHAVIORS_BLOCK
        | SyntaxKind::EVENTS_BLOCK
        | SyntaxKind::LAYOUT_BLOCK
        | SyntaxKind::TITLE_ITEM => {
            let seg = match node.kind() {
                SyntaxKind::LOCAL_BLOCK => "local",
                SyntaxKind::BEHAVIORS_BLOCK => "behaviors",
                SyntaxKind::EVENTS_BLOCK => "events",
                SyntaxKind::LAYOUT_BLOCK => "layout",
                _ => "title",
            };
            Some(join(&scope_prefix(&parent?)?, seg))
        }
        SyntaxKind::STATE_FIELD => {
            let block = parent?;
            let name = decl_name(node)?;
            match block.kind() {
                SyntaxKind::GLOBAL_BLOCK => Some(format!("global/{name}")),
                SyntaxKind::LOCAL_BLOCK => {
                    Some(format!("{}/local/{name}", path_of(&block.parent()?)?))
                }
                _ => None,
            }
        }
        SyntaxKind::BEHAVIOR_INST => {
            let scope = parent?.parent()?;
            Some(join(
                &scope_prefix(&scope)?,
                &format!("behaviors/{}", decl_name(node)?),
            ))
        }
        SyntaxKind::WIDGET => {
            let station = node
                .ancestors()
                .find(|a| a.kind() == SyntaxKind::STATION_DECL)?;
            let sp = path_of(&station)?;
            if let Some(id) = decl_name(node) {
                return Some(format!("{sp}/layout/#{id}"));
            }
            let container = parent?;
            match container.kind() {
                SyntaxKind::LAYOUT_BLOCK => {
                    let i = layout_roots(&station).iter().position(|w| w == node)?;
                    Some(format!("{sp}/layout/{i}"))
                }
                SyntaxKind::WIDGET_CHILDREN => {
                    let owner = container.parent()?;
                    let i = widget_children(&owner).iter().position(|w| w == node)?;
                    Some(format!("{}/{i}", path_of(&owner)?))
                }
                _ => None,
            }
        }
        SyntaxKind::EVENT => {
            let scope = parent?.parent()?;
            let seg = match decl_name(node) {
                Some(label) => label,
                None => scope_items(&scope, SyntaxKind::EVENTS_BLOCK, SyntaxKind::EVENT)
                    .iter()
                    .position(|e| e == node)?
                    .to_string(),
            };
            Some(join(&scope_prefix(&scope)?, &format!("events/{seg}")))
        }
        SyntaxKind::BLOCK => {
            let p = parent?;
            if p.kind() == SyntaxKind::SUB_EVENT {
                Some(format!("{}/branch/0", path_of(&p)?))
            } else {
                // Event/else/for/arm blocks are addressed by their owner.
                path_of(&p)
            }
        }
        SyntaxKind::ELSE_BRANCH => {
            let p = parent?;
            let i = children(&p, SyntaxKind::ELSE_BRANCH)
                .iter()
                .position(|b| b == node)?;
            Some(format!("{}/branch/{}", path_of(&p)?, i + 1))
        }
        SyntaxKind::MATCH_STMT_ARM => {
            let p = parent?;
            let i = children(&p, SyntaxKind::MATCH_STMT_ARM)
                .iter()
                .position(|b| b == node)?;
            Some(format!("{}/arm/{i}", path_of(&p)?))
        }
        k if crate::cst::is_stmt(k) => {
            let p = parent?;
            let holder = if p.kind() == SyntaxKind::BLOCK {
                match p.parent() {
                    Some(pp) if pp.kind() == SyntaxKind::SUB_EVENT => p.clone(),
                    Some(pp) => pp,
                    None => return None,
                }
            } else {
                p.clone()
            };
            let i = body_stmts(&holder).iter().position(|s| s == node)?;
            Some(format!("{}/body/{i}", path_of(&holder)?))
        }
        _ => None,
    }
}

fn scope_prefix(scope: &SyntaxNode) -> Option<String> {
    match scope.kind() {
        SyntaxKind::SOURCE_FILE => Some(String::new()),
        SyntaxKind::STATION_DECL => path_of(scope),
        _ => None,
    }
}

fn join(prefix: &str, seg: &str) -> String {
    if prefix.is_empty() {
        seg.to_string()
    } else {
        format!("{prefix}/{seg}")
    }
}

/// Trigger source text of an event (`b.click(x)` / `change local.x`).
pub(crate) fn event_trigger(event: &SyntaxNode) -> Option<SyntaxNode> {
    event
        .children()
        .find(|c| matches!(c.kind(), SyntaxKind::TRIGGER | SyntaxKind::CHANGE_TRIGGER))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SRC: &str = r#"app "D" version "0.1.0" start Main
enum Phase { Idle, Busy }
global { n: Int = 0 }
events {
  on app.start { stop }
}
station Main {
  title = "x"
  local { x: Int = 0 }
  layout {
    Grid(cols: 12) {
      Button#b(text: "hi")
      Column {
        Label(text: "a")
      }
    }
  }
  events {
    on b.click as go {
      when local.x == 1 {
        stop
      } else {
        set local.x = 2
      }
      match local.x {
        1 => stop
        _ => { stop }
      }
    }
    on station.enter { stop }
  }
}
"#;

    #[test]
    fn resolve_and_path_roundtrip() {
        let parse = gembarq_syntax::parse(SRC);
        assert!(parse.is_ok(), "{:?}", parse.errors());
        let root = parse.syntax();
        let paths = [
            "app",
            "enum:Phase",
            "enum:Phase/Busy",
            "global",
            "global/n",
            "events",
            "events/0",
            "events/0/body/0",
            "station:Main",
            "station:Main/title",
            "station:Main/local/x",
            "station:Main/layout",
            "station:Main/layout/0",
            "station:Main/layout/#b",
            "station:Main/layout/0/1",
            "station:Main/layout/0/1/0",
            "station:Main/events/go",
            "station:Main/events/1",
            "station:Main/events/go/body/0",
            "station:Main/events/go/body/0/branch/0",
            "station:Main/events/go/body/0/branch/0/body/0",
            "station:Main/events/go/body/0/branch/1",
            "station:Main/events/go/body/0/branch/1/body/0",
            "station:Main/events/go/body/1/arm/0",
            "station:Main/events/go/body/1/arm/0/body/0",
            "station:Main/events/go/body/1/arm/1/body/0",
        ];
        for p in paths {
            let node = resolve(&root, p).unwrap_or_else(|| panic!("unresolved {p}"));
            assert_eq!(path_of(&node).as_deref(), Some(p), "{p}");
        }
        assert!(resolve(&root, "station:Main/layout/#nope").is_none());
        assert!(resolve(&root, "station:Nope").is_none());
        assert!(is_stable("station:Main/layout/#b"));
        assert!(!is_stable("station:Main/layout/0"));
    }
}
