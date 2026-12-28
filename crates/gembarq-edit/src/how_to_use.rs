//! The page of the generated docs for the people who work with the app (A-66): what to fill in
//! on each screen, what each button, key and scan does, and what the messages mean. It names
//! things as the operator sees them and leaves out how the app does its work.

use std::fmt::Write as _;

use crate::flow::{FlowEvent, FlowModel, FlowStation, FlowStep};
use crate::words::{event_words, split_all};

/// A text of the app as the operator reads it: `"{saved.id} saved"` → `… saved`. `None` when it
/// is not a plain text.
fn shown_text(literal: &str) -> Option<String> {
    let out = without_values(literal.trim().strip_prefix('"')?.strip_suffix('"')?);
    // Only values and signs, such as `{a}: {b}`: that says nothing on paper.
    out.chars().any(char::is_alphabetic).then_some(out)
}

/// The inside of a text literal with `…` for each value it puts in.
fn without_values(inner: &str) -> String {
    let mut out = String::new();
    let mut depth = 0u32;
    let mut chars = inner.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' if depth == 0 && chars.peek() == Some(&'{') => {
                chars.next();
                out.push('{');
            }
            '}' if depth == 0 && chars.peek() == Some(&'}') => {
                chars.next();
                out.push('}');
            }
            '{' => {
                if depth == 0 {
                    out.push('…');
                }
                depth += 1;
            }
            '}' => depth = depth.saturating_sub(1),
            _ if depth > 0 => {}
            '\\' => match chars.next() {
                Some('n' | 'r' | 't') => out.push(' '),
                Some(e) => out.push(e),
                None => {}
            },
            c => out.push(c),
        }
    }
    out.trim().to_string()
}

fn first_argument(src: &str) -> Option<String> {
    let args = src.split_once('(')?.1;
    shown_text(split_all(args.trim_end().strip_suffix(')')?, &[","]).first()?)
}

/// What an event leads to, as the operator sees it.
#[derive(Default)]
struct Outcome {
    asks: Vec<String>,
    opens: Vec<String>,
    messages: Vec<String>,
    problems: Vec<String>,
}

fn add(list: &mut Vec<String>, item: String) {
    if !list.contains(&item) {
        list.push(item);
    }
}

fn collect(steps: &[FlowStep], failed: bool, out: &mut Outcome) {
    for s in steps {
        if let Some(g) = &s.goto {
            add(&mut out.opens, g.clone());
        }
        let src = s.src.trim();
        let src = src.strip_prefix("await ").unwrap_or(src);
        // `match await alert.ask(…)` asks before it goes on.
        let src = src.strip_prefix("match await ").unwrap_or(src);
        // `let line = await alert.choose(…)` keeps what was chosen.
        let src = match src.split_once("= await alert.") {
            Some((lead, _)) if lead.starts_with("let ") => &src[lead.len() + "= await ".len()..],
            _ => src,
        };
        // `info.fail("…")` says it in a banner of the screen (A-82).
        let banner = src
            .split_once('.')
            .filter(|_| s.calls.iter().any(|c| c.kind == "widget"))
            .map(|(_, call)| call);
        let said = src
            .strip_prefix("toast.")
            .or_else(|| src.strip_prefix("alert."))
            .or(banner)
            .and_then(|call| Some((call.split_once('(')?.0, first_argument(call)?)));
        if let Some((how, text)) = said {
            let bad = failed || matches!(how, "error" | "warn" | "fail" | "hold" | "unlock");
            let list = match how {
                "ask" | "choose" => &mut out.asks,
                _ if bad => &mut out.problems,
                _ => &mut out.messages,
            };
            add(list, text);
        }
        // An answer that went wrong is often kept in a field that a banner shows.
        if failed
            && let Some(set) = &s.set
            && let Some(text) = shown_text(&set.value).filter(|t| t.contains(' '))
        {
            add(&mut out.problems, text);
        }
        for b in &s.branches {
            collect(
                &b.steps,
                failed || b.label.trim_start().starts_with("Err"),
                out,
            );
        }
    }
}

fn title_of(s: &FlowStation) -> &str {
    s.title
        .as_deref()
        .filter(|t| !t.is_empty())
        .unwrap_or(&s.name)
}

/// What the operator does to start an event, or `None` when the app starts it by itself.
fn does(e: &FlowEvent, s: Option<&FlowStation>) -> Option<String> {
    let t = &e.trigger;
    let label = s
        .and_then(|s| s.widgets.iter().find(|w| w.id == t.source))
        .and_then(|w| w.label.as_deref().map(without_values))
        .filter(|l| !l.is_empty());
    let (head, _) = event_words(t, e.guard.as_deref());
    match (t.kind.as_str(), t.member.as_str()) {
        ("widget", "click") => Some(match label {
            Some(l) => format!("Press \"{l}\""),
            None => head,
        }),
        ("widget", "submit") => Some(match label {
            Some(l) => format!("Press Enter in \"{l}\""),
            None => head,
        }),
        ("widget", "row_selected") => Some("Pick a row in the list".into()),
        ("widget", "picked") => Some(match label {
            Some(l) => format!("Pick a file in \"{l}\""),
            None => "Pick a file".into(),
        }),
        ("widget", "file_opened") => Some("Open a file with a double click".into()),
        ("widget", "dropped") => Some("Drop files on the screen".into()),
        ("behavior", "scan") => Some("Scan a code".into()),
        ("behavior", "hotkey") => Some(
            head.strip_prefix("When ")
                .and_then(|h| h.strip_suffix(" is pressed"))
                .filter(|k| !k.contains(' '))
                .map_or_else(
                    || "Press a shortcut key".into(),
                    |k| format!("Press the {k} key"),
                ),
        ),
        ("behavior", "completed") => Some("Finish the last field".into()),
        _ => None,
    }
}

fn screen_title(m: &FlowModel, name: &str) -> String {
    let title = m
        .stations
        .iter()
        .find(|s| s.name == name)
        .map_or(name, title_of);
    format!("\"{title}\"")
}

fn event_lines(m: &FlowModel, s: Option<&FlowStation>, events: &[FlowEvent], out: &mut String) {
    let mut wrote = false;
    for e in events {
        let Some(what) = does(e, s) else { continue };
        if !wrote {
            out.push_str("What you can do:\n\n");
            wrote = true;
        }
        let mut o = Outcome::default();
        collect(&e.steps, false, &mut o);
        let mut then = vec![];
        if let Some(d) = e
            .doc
            .as_deref()
            .and_then(|d| d.lines().map(str::trim).find(|l| !l.is_empty()))
        {
            then.push(d.trim_end_matches('.').to_string());
        }
        if !o.asks.is_empty() {
            then.push(format!("the app asks {}", quoted(&o.asks)));
        }
        if !o.messages.is_empty() {
            then.push(format!("you see {}", quoted(&o.messages)));
        }
        for g in &o.opens {
            then.push(format!("the screen {} opens", screen_title(m, g)));
        }
        let _ = write!(out, "- **{what}**");
        if !then.is_empty() {
            let _ = write!(out, ": {}", then.join("; "));
        }
        out.push_str(".\n");
    }
    if wrote {
        out.push('\n');
    }
}

fn quoted(list: &[String]) -> String {
    list.iter()
        .map(|t| format!("\"{}\"", t.trim_end_matches('.')))
        .collect::<Vec<_>>()
        .join(" or ")
}

/// Messages about problems, with what the operator was doing.
fn problem_rows(s: Option<&FlowStation>, events: &[FlowEvent], out: &mut String) {
    let mut rows: Vec<(String, String)> = vec![];
    for e in events {
        let mut o = Outcome::default();
        collect(&e.steps, false, &mut o);
        let when = does(e, s).unwrap_or_else(|| {
            let own = e.trigger.kind == "station" && e.trigger.member == "enter";
            if own { "The screen opens" } else { "By itself" }.into()
        });
        for p in o.problems {
            if !rows.iter().any(|(text, _)| *text == p) {
                rows.push((p, when.clone()));
            }
        }
    }
    if rows.is_empty() {
        return;
    }
    out.push_str("When something is wrong:\n\n| You see | After |\n|---|---|\n");
    for (text, when) in rows {
        let _ = writeln!(
            out,
            "| {} | {} |",
            text.replace('|', "\\|"),
            when.replace('|', "\\|")
        );
    }
    out.push('\n');
}

/// The body of `how-to-use.md` (without the "generated" line).
pub(crate) fn page(m: &FlowModel, file: &str) -> String {
    let mut out = String::new();
    let name = if m.name.is_empty() { file } else { &m.name };
    let _ = writeln!(out, "# How to use {name}\n");
    if let Some(d) = &m.doc {
        let _ = writeln!(out, "{}\n", d.trim());
    }
    if let Some(first) = m
        .start
        .as_deref()
        .and_then(|n| m.stations.iter().find(|s| s.name == n))
    {
        let _ = writeln!(
            out,
            "The app starts with the screen \"{}\".\n",
            title_of(first)
        );
    }
    for s in &m.stations {
        let _ = writeln!(out, "## {}\n", title_of(s));
        if let Some(d) = &s.doc {
            let _ = writeln!(out, "{}\n", d.trim());
        }
        let inputs: Vec<String> = s
            .widgets
            .iter()
            .filter(|w| {
                matches!(
                    w.kind.as_str(),
                    "TextInput" | "NumberInput" | "Select" | "Toggle" | "FileField" | "FolderField"
                )
            })
            .filter_map(|w| w.label.as_deref().map(without_values))
            .filter(|l| !l.is_empty())
            .collect();
        if !inputs.is_empty() {
            let _ = writeln!(out, "Fields: {}.\n", inputs.join(", "));
        }
        if s.widgets.iter().any(|w| w.kind == "LockPanel") {
            out.push_str("Values that stay the same are entered once: \"Lock values\" keeps them and turns them grey, and \"Change\" opens them for new ones.\n\n");
        }
        if !s.input_flows.is_empty() {
            out.push_str("The fields open one after the other. Enter goes to the next one; Backspace in an empty field goes back.\n\n");
        }
        event_lines(m, Some(s), &s.events, &mut out);
        problem_rows(Some(s), &s.events, &mut out);
    }
    if m.events.iter().any(|e| does(e, None).is_some()) {
        out.push_str("## On every screen\n\n");
        event_lines(m, None, &m.events, &mut out);
        problem_rows(None, &m.events, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texts_read_as_on_the_screen() {
        assert_eq!(
            shown_text("\"{saved.id} saved\"").as_deref(),
            Some("… saved")
        );
        assert_eq!(
            shown_text("\"Use {{x}} \\\"now\\\"\"").as_deref(),
            Some("Use {x} \"now\"")
        );
        assert_eq!(shown_text("\"{a}: {b}\""), None);
        assert_eq!(shown_text("local.x"), None);
    }

    #[test]
    fn the_page_is_for_operators() {
        let src = include_str!("../../../examples/rest_orders.gembarq");
        let p = page(&crate::flow::flow_model(src), "rest_orders.gembarq");
        for want in [
            "The app starts with the screen \"Work orders\".",
            "Fields: Quantity, Status, Note.",
            "- **Press \"Save\"**: you see \"… saved\"; the screen \"Work orders\" opens.",
            "- **Press \"Delete order\"**: the app asks \"Delete this order?\"; you see \"… deleted\"; the screen \"Work orders\" opens.",
            "| Somebody else changed this order. Open it again to see what is new. | Press \"Save\" |",
            "| The orders could not be loaded: … | By itself |",
        ] {
            assert!(p.contains(want), "{want}\n{p}");
        }
        assert!(!p.contains("local.") && !p.contains("OrderServer"), "{p}");
    }

    #[test]
    fn a_record_station_reads_like_its_screen() {
        let src = include_str!("../../../examples/batch_record.gembarq");
        let p = page(&crate::flow::flow_model(src), "batch_record.gembarq");
        for want in [
            "\"Lock values\" keeps them and turns them grey",
            // A banner that says what is wrong is in the table of problems.
            "| Fill in … first | Press \"SAVE\" |",
        ] {
            assert!(p.contains(want), "{want}\n{p}");
        }
        assert!(!p.contains("info."), "{p}");
    }
}
