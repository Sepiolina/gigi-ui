//! Parses user-supplied source fragments (expressions, statements, widgets, …) in a synthetic
//! wrapper file and checks that each fragment is exactly one node of the expected shape, so a
//! fragment can never close a block or smuggle extra items into the document.

use gembarq_syntax::{Parse, SyntaxKind, SyntaxNode};

use crate::cst::{block_stmts, child, children, is_expr, off};

const HEADER: &str = "app \"_\" version \"0\" start _S\n";

/// A validated fragment: the wrapper parse and the fragment's node inside it.
pub(crate) struct Snippet {
    _parse: Parse,
    pub node: SyntaxNode,
}

fn wrap(
    prefix: &str,
    src: &str,
    suffix: &str,
    what: &str,
    pick: impl Fn(&SyntaxNode) -> Option<SyntaxNode>,
) -> Result<Snippet, String> {
    let src = src.trim();
    if src.is_empty() {
        return Err(format!("{what} is empty"));
    }
    let full = format!("{HEADER}{prefix}{src}{suffix}");
    let parse = gembarq_syntax::parse(&full);
    if let Some(e) = parse.errors().first() {
        return Err(format!(
            "`{src}` is not finished or has a typo ({})",
            e.message
        ));
    }
    let root = parse.syntax();
    let node = pick(&root).ok_or_else(|| format!("`{src}` is not a single {what}"))?;
    let start = HEADER.len() + prefix.len();
    let r = node.text_range();
    if off(r.start()) != start || off(r.end()) != start + src.len() {
        return Err(format!("`{src}` is not a single {what}"));
    }
    Ok(Snippet {
        _parse: parse,
        node,
    })
}

fn station(root: &SyntaxNode) -> Option<SyntaxNode> {
    child(root, SyntaxKind::STATION_DECL)
}

/// One expression.
pub(crate) fn expr(src: &str) -> Result<Snippet, String> {
    wrap(
        "station _S {\n  title = ",
        src,
        "\n}\n",
        "expression",
        |r| {
            let t = child(&station(r)?, SyntaxKind::TITLE_ITEM)?;
            let mut exprs = t.children().filter(|c| is_expr(c.kind()));
            let e = exprs.next()?;
            exprs.next().is_none().then_some(e)
        },
    )
}

/// One statement (action or sub-event).
pub(crate) fn stmt(src: &str) -> Result<Snippet, String> {
    wrap(
        "station _S {\n  events {\n    on station.enter {\n",
        src,
        "\n    }\n  }\n}\n",
        "statement",
        |r| {
            let ev = child(
                &child(&station(r)?, SyntaxKind::EVENTS_BLOCK)?,
                SyntaxKind::EVENT,
            )?;
            let stmts = block_stmts(&child(&ev, SyntaxKind::BLOCK)?);
            (stmts.len() == 1).then(|| stmts[0].clone())
        },
    )
}

/// One widget.
pub(crate) fn widget(src: &str) -> Result<Snippet, String> {
    wrap(
        "station _S {\n  layout {\n",
        src,
        "\n  }\n}\n",
        "widget",
        |r| {
            let ws = children(
                &child(&station(r)?, SyntaxKind::LAYOUT_BLOCK)?,
                SyntaxKind::WIDGET,
            );
            (ws.len() == 1).then(|| ws[0].clone())
        },
    )
}

/// One event.
pub(crate) fn event(src: &str) -> Result<Snippet, String> {
    wrap(
        "station _S {\n  events {\n",
        src,
        "\n  }\n}\n",
        "event",
        |r| {
            let es = children(
                &child(&station(r)?, SyntaxKind::EVENTS_BLOCK)?,
                SyntaxKind::EVENT,
            );
            (es.len() == 1).then(|| es[0].clone())
        },
    )
}

/// One state field.
pub(crate) fn state_field(src: &str) -> Result<Snippet, String> {
    wrap("global {\n", src, "\n}\n", "state field", |r| {
        let fs = children(
            &child(r, SyntaxKind::GLOBAL_BLOCK)?,
            SyntaxKind::STATE_FIELD,
        );
        (fs.len() == 1).then(|| fs[0].clone())
    })
}

/// One behavior instance.
pub(crate) fn behavior(src: &str) -> Result<Snippet, String> {
    wrap("behaviors {\n", src, "\n}\n", "behavior", |r| {
        let bs = children(
            &child(r, SyntaxKind::BEHAVIORS_BLOCK)?,
            SyntaxKind::BEHAVIOR_INST,
        );
        (bs.len() == 1).then(|| bs[0].clone())
    })
}

/// One config value.
pub(crate) fn config_field(src: &str) -> Result<Snippet, String> {
    wrap("config {\n", src, "\n}\n", "config value", |r| {
        let fs = children(
            &child(r, SyntaxKind::CONFIG_BLOCK)?,
            SyntaxKind::CONFIG_FIELD,
        );
        (fs.len() == 1).then(|| fs[0].clone())
    })
}

/// One top-level declaration of one of `kinds`.
pub(crate) fn decl(src: &str, kinds: &[SyntaxKind], what: &str) -> Result<Snippet, String> {
    wrap("", src, "\n", what, |r| {
        let items: Vec<_> = r
            .children()
            .filter(|n| n.kind() != SyntaxKind::APP_HEADER)
            .collect();
        (items.len() == 1 && kinds.contains(&items[0].kind())).then(|| items[0].clone())
    })
}

/// One endpoint of an api.
pub(crate) fn endpoint(src: &str) -> Result<Snippet, String> {
    wrap("api _A {\n", src, "\n}\n", "request", |r| {
        let items: Vec<_> = child(r, SyntaxKind::API_DECL)?.children().collect();
        (items.len() == 1 && items[0].kind() == SyntaxKind::ENDPOINT_DECL).then(|| items[0].clone())
    })
}

/// One station item (`title = …`, `local {…}`, …) — used to create blocks.
pub(crate) fn station_item(src: &str) -> Result<Snippet, String> {
    wrap("station _S {\n", src, "\n}\n", "station item", |r| {
        let s = station(r)?;
        let items: Vec<_> = s.children().collect();
        (items.len() == 1).then(|| items[0].clone())
    })
}

/// `true` if `name` is a plain identifier (not a keyword).
pub(crate) fn is_ident(name: &str) -> bool {
    is_word(name) && SyntaxKind::from_keyword(name).is_none()
}

fn is_word(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && name != "_"
}

/// Checks a name where the language also takes its own words, such as a parameter `version`.
pub(crate) fn check_word(name: &str, what: &str) -> Result<(), String> {
    if is_word(name) {
        Ok(())
    } else {
        Err(format!("`{name}` is not a valid {what} name"))
    }
}

/// Checks a name, returning a user-facing error.
pub(crate) fn check_ident(name: &str, what: &str) -> Result<(), String> {
    if is_ident(name) {
        Ok(())
    } else {
        Err(format!("`{name}` is not a valid {what} name"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_single_fragments_and_rejects_injection() {
        assert!(expr("1 + 2").is_ok());
        assert!(expr("\"a {local.x}\"").is_ok());
        assert!(expr("1\n}\nstation X {").is_err());
        assert!(expr("").is_err());
        assert!(stmt("set local.x = 1").is_ok());
        assert!(stmt("set local.x = 1\nstop").is_err());
        assert!(stmt("}").is_err());
        assert!(widget("Button#b(text: \"x\")").is_ok());
        assert!(widget("Button Label").is_err());
        assert!(event("on x.click { stop }").is_ok());
        assert!(state_field("x: Int = 0 writable_by [A]").is_ok());
        assert!(behavior("Timer t { every: 5s }").is_ok());
        assert!(is_ident("scan_2"));
        assert!(!is_ident("2x"));
        assert!(!is_ident("local"));
        assert!(!is_ident("a-b"));
    }
}
