//! `gembarq-c corpus` (A-36): checked training records for a small model that writes one event
//! at a time, in the same chat format the Studio helper uses.
//!
//! Three kinds of record, one JSON object per line:
//! - `write_event`: an event's trigger with an empty body, its steps in words, and the event.
//! - `repair_event`: a wrong version of an event (one name misspelt), the compiler's readable
//!   problems as the helper sends them back, and the right event.
//! - `fix`: the example and the fix from each `gembarq-c explain` page.
//!
//! Every record is checked: the right code compiles without errors, and the wrong code in a
//! repair or fix record has the problem it claims. Files with errors are skipped. A stable hash
//! puts about one record in ten in the `eval` split.

use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use gembarq_edit::api::{DiagnosticView, Snapshot, Span};
use gembarq_edit::flow::{FlowEvent, FlowStep};
use gembarq_edit::view::{EventView, StationView, WidgetView};
use gembarq_edit::{Engine, OffsetEncoding, ViewModel, flow_model};
use gembarq_sema::DiagnosticCode;
use serde_json::{Value, json};

/// The helper's system message. Studio's copy (`packages/studio-ide/src/model/helper.ts`) is
/// checked against this one by a test, so training and use see the same words.
pub const LANGUAGE_SHEET: &str = r#"You edit one event of a Gembarq station app. Gembarq is a small language for factory screens.
Event: on <trigger> [as label] [drop_if_busy|cancel_previous|queue] [when <condition>] { statements }
Triggers: station.enter, station.exit, <widget>.click, <widget>.changed(v), <behavior>.<event>(args), change local.x
Statements, one per line:
  set local.x = value   set local.n += 1   reset local.x   let name = value
  goto Station   stop   wait 2s
  when cond { ... } else when cond { ... } else { ... }
  match value { Pattern => statement ... }   (one arm per line; a block arm is Pattern => { ... })
  for item in list { ... }
  toast.info("text")  toast.error("text")  audio.play(Cue.Pass)
  log.info("text {local.x}")  log.warn("text")  log.error("text")  log.debug("text")   (to the station log)
API calls take time: match await Api.endpoint(args) { Ok(r) => ...  Err(e) => ... }
Values: local.x, global.x, config.x, "text {local.x}", 3, 2.5, true, none, Enum.Value, [a, b], { field: v }
Optional values (T?): x ?? fallback, or match x { Some(v) => ...  None => ... }
Operators: + - * / == != < <= > >= and or not. Keywords such as start, title, type cannot be names.
Only use names listed under "Names in scope".
Reply with the whole new event in one ```gembarq block and nothing else."#;

/// `gembarq-c corpus [--out <file.jsonl>] [--eval-every <n>] <file-or-dir...>`
pub fn cmd_corpus(args: &[String]) -> ExitCode {
    let mut out: Option<PathBuf> = None;
    let mut every: u64 = 10;
    let mut inputs: Vec<&str> = Vec::new();
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--out" => match it.next() {
                Some(p) => out = Some(PathBuf::from(p)),
                None => return usage_error("--out needs a file"),
            },
            "--eval-every" => match it.next().and_then(|n| n.parse::<u64>().ok()) {
                Some(n) if n >= 2 => every = n,
                _ => return usage_error("--eval-every needs a number of 2 or more"),
            },
            "--help" | "-h" => {
                println!("{}", crate::usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                return usage_error(&format!("unknown option `{other}`"));
            }
            path => inputs.push(path),
        }
    }

    let mut files = Vec::new();
    for raw in &inputs {
        if let Err(err) = crate::collect_gembarq_files(Path::new(raw), &mut files) {
            eprintln!("gembarq-c corpus: {err}");
            return ExitCode::from(1);
        }
    }

    let mut records = fix_records();
    let mut skipped = 0usize;
    for file in &files {
        let Ok(src) = fs::read_to_string(file) else {
            eprintln!("gembarq-c corpus: cannot read `{}`", file.display());
            return ExitCode::from(1);
        };
        match file_records(&src) {
            Some(r) => records.extend(r),
            None => {
                eprintln!(
                    "gembarq-c corpus: skipped `{}`: it has errors (see `gembarq-c check`)",
                    file.display()
                );
                skipped += 1;
            }
        }
    }

    let mut text = String::new();
    let (mut train, mut eval) = (0usize, 0usize);
    for mut r in records {
        let split = if fnv1a(r["code"].as_str().unwrap_or_default()).is_multiple_of(every) {
            eval += 1;
            "eval"
        } else {
            train += 1;
            "train"
        };
        r["split"] = json!(split);
        let _ = writeln!(text, "{r}");
    }

    let written = match &out {
        Some(path) => fs::write(path, &text).map_err(|e| e.to_string()),
        None => std::io::stdout()
            .write_all(text.as_bytes())
            .map_err(|e| e.to_string()),
    };
    if let Err(e) = written {
        eprintln!("gembarq-c corpus: {e}");
        return ExitCode::from(1);
    }
    eprintln!(
        "gembarq-c corpus: {} records ({train} train, {eval} eval) from {} file(s){}",
        train + eval,
        files.len() - skipped,
        if skipped > 0 {
            format!(", {skipped} skipped")
        } else {
            String::new()
        }
    );
    ExitCode::SUCCESS
}

fn usage_error(msg: &str) -> ExitCode {
    eprintln!("gembarq-c corpus: {msg}\n{}", crate::usage());
    ExitCode::from(2)
}

/// FNV-1a: a stable split that does not depend on file order.
fn fnv1a(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

fn open(text: &str) -> Snapshot {
    let mut e = Engine::new(OffsetEncoding::Utf8);
    e.open("corpus:check", text)
}

fn has_errors(s: &Snapshot) -> bool {
    s.diagnostics.iter().any(|d| d.severity == "error")
}

fn slice(text: &str, span: Span) -> &str {
    text.get(span.from as usize..span.to as usize)
        .unwrap_or_default()
}

/// The event as a model writes it: the first line at column 0, the rest relative to it.
/// Same as Studio's `eventSource`.
fn event_source(text: &str, span: Span) -> String {
    let code = slice(text, span);
    let line_start = text[..span.from as usize].rfind('\n').map_or(0, |i| i + 1);
    let indent = &text[line_start..span.from as usize];
    if !indent.chars().all(char::is_whitespace) || indent.is_empty() {
        return code.to_owned();
    }
    code.split('\n')
        .map(|l| l.strip_prefix(indent).unwrap_or(l.trim_start()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// The `fix` records: the wrong and right example of every explain page.
fn fix_records() -> Vec<Value> {
    let mut out = Vec::new();
    for &code in DiagnosticCode::ALL {
        let Some((wrong, right)) = gembarq_sema::explain::examples(code) else {
            continue;
        };
        let w = open(wrong);
        let problems: Vec<String> = w
            .diagnostics
            .iter()
            .filter(|d| d.code == code.as_str())
            .map(problem_line_whole)
            .collect();
        if problems.is_empty() || has_errors(&open(right)) {
            continue;
        }
        let title = gembarq_sema::explain::title(code).unwrap_or_default();
        out.push(json!({
            "kind": "fix",
            "source": format!("explain {}", code.as_str()),
            "messages": [
                { "role": "system", "content": LANGUAGE_SHEET },
                { "role": "user", "content": format!(
                    "This file does not compile ({title}).\n```gembarq\n{}\n```\nThe compiler says:\n{}\nReply with the corrected whole file in one ```gembarq block.",
                    wrong.trim_end(),
                    bullets(&problems),
                ) },
                { "role": "assistant", "content": fenced(right) },
            ],
            "code": right.trim_end(),
        }));
    }
    out
}

/// The `write_event` and `repair_event` records of one file, or `None` if it has errors.
fn file_records(src: &str) -> Option<Vec<Value>> {
    let snap = open(src);
    if !snap.parse_ok || has_errors(&snap) {
        return None;
    }
    let flow = flow_model(src);
    let view = &snap.view;
    let mut out = Vec::new();
    let scoped = view
        .stations
        .iter()
        .flat_map(|s| s.events.iter().map(move |e| (e, Some(s))))
        .chain(view.events.iter().map(|e| (e, None)));
    for (ev, st) in scoped {
        let code = event_source(src, ev.span);
        let code = code.as_str();
        let Some(fe) = find_flow_event(&flow, ev.span) else {
            continue;
        };
        let header = scope_header(view, st.map(|s| s.name.as_str()));
        let words = event_words(fe);
        if let Some(stub) = stub_event(code, ev) {
            out.push(json!({
                "kind": "write_event",
                "source": format!("{} {}", st.map_or("app", |s| s.name.as_str()), ev.trigger_src),
                "messages": [
                    { "role": "system", "content": LANGUAGE_SHEET },
                    { "role": "user", "content": first_message(&header, &stub, &words) },
                    { "role": "assistant", "content": fenced(code) },
                ],
                "code": code,
            }));
        }
        if let Some((wrong, problems)) = misspelt(src, ev.span) {
            out.push(json!({
                "kind": "repair_event",
                "source": format!("{} {}", st.map_or("app", |s| s.name.as_str()), ev.trigger_src),
                "messages": [
                    { "role": "system", "content": LANGUAGE_SHEET },
                    { "role": "user", "content": first_message(&header, code, &words) },
                    { "role": "assistant", "content": fenced(&wrong) },
                    { "role": "user", "content": retry_message(&problems) },
                    { "role": "assistant", "content": fenced(code) },
                ],
                "code": code,
            }));
        }
    }
    Some(out)
}

fn find_flow_event(flow: &gembarq_edit::FlowModel, span: Span) -> Option<&FlowEvent> {
    flow.stations
        .iter()
        .flat_map(|s| s.events.iter())
        .chain(flow.events.iter())
        .find(|e| e.span.from == span.from)
}

/// The event with an empty body: what the author starts from. `code` is the event's source.
fn stub_event(code: &str, ev: &EventView) -> Option<String> {
    let first = ev.body.first()?;
    let head = code.get(..(first.span.from - ev.span.from) as usize)?;
    let open = head.rfind('{')?;
    Some(format!("{} {{\n}}", head[..open].trim_end()))
}

/// What an event does, in words: its description, else its trigger and steps.
fn event_words(ev: &FlowEvent) -> String {
    if let Some(doc) = ev.doc.as_deref().filter(|d| !d.trim().is_empty()) {
        return doc.trim().to_owned();
    }
    let mut s = String::new();
    steps_words(&ev.steps, &mut s);
    format!("{}: {}", ev.summary, s.trim_end_matches("; "))
}

fn steps_words(steps: &[FlowStep], out: &mut String) {
    for st in steps {
        if st.branches.is_empty() {
            let _ = write!(out, "{}; ", lower_first(&st.text));
        } else {
            let _ = write!(out, "{} (", lower_first(&st.text));
            for b in &st.branches {
                let mut inner = String::new();
                steps_words(&b.steps, &mut inner);
                let _ = write!(out, "{}: {}; ", b.label, inner.trim_end_matches("; "));
            }
            let trimmed = out.trim_end_matches("; ").len();
            out.truncate(trimmed);
            out.push_str("); ");
        }
    }
}

fn lower_first(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or_else(String::new, |f| {
        f.to_lowercase().chain(c).collect::<String>()
    })
}

/// Misspells the first `local.`/`global.` field or `goto` target in the event; returns the
/// wrong event and the problems the helper would send back. `None` when nothing fits or the
/// compiler does not notice.
fn misspelt(src: &str, span: Span) -> Option<(String, Vec<String>)> {
    let code = slice(src, span);
    let (at, len) = ["local.", "global.", "goto "].iter().find_map(|p| {
        let i = code.find(p)? + p.len();
        let n = code[i..]
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(code.len() - i);
        (n >= 4).then_some((i, n))
    })?;
    let name = &code[at..at + len];
    // Swap two letters in the middle: close enough for "Did you mean" to find the right one.
    let mid = len / 2;
    let mut b = name.as_bytes().to_vec();
    b.swap(mid - 1, mid);
    let typo = String::from_utf8(b).ok().filter(|t| t != name)?;
    let wrong = format!("{}{typo}{}", &code[..at], &code[at + len..]);
    let full = format!(
        "{}{wrong}{}",
        &src[..span.from as usize],
        &src[span.to as usize..]
    );
    let s = open(&full);
    let new_span = Span {
        from: span.from,
        to: span.from + u32::try_from(wrong.len()).ok()?,
    };
    let problems = problems_in(&full, &s.diagnostics, new_span);
    (!problems.is_empty()).then(|| (event_source(&full, new_span), problems))
}

/// Same as Studio's `problemsFor`: syntax errors anywhere, other errors inside the event.
fn problems_in(text: &str, diags: &[DiagnosticView], span: Span) -> Vec<String> {
    let line_of = |at: u32| {
        text.get(..at as usize)
            .map_or(1, |t| t.bytes().filter(|&b| b == b'\n').count() + 1)
    };
    diags
        .iter()
        .filter(|d| {
            d.severity == "error"
                && (d.code == "syntax" || (d.span.from >= span.from && d.span.from <= span.to))
        })
        .map(|d| {
            let line = line_of(d.span.from) - line_of(span.from) + 1;
            format!("line {line} of the event: {}", with_help(d))
        })
        .collect()
}

fn problem_line_whole(d: &DiagnosticView) -> String {
    with_help(d)
}

fn with_help(d: &DiagnosticView) -> String {
    match &d.help {
        Some(h) => format!("{} (fix: {})", d.message, h.replace('`', "")),
        None => d.message.clone(),
    }
}

fn bullets(lines: &[String]) -> String {
    lines
        .iter()
        .map(|l| format!("- {l}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn fenced(code: &str) -> String {
    format!("```gembarq\n{}\n```", code.trim_end())
}

/// Same words as Studio's `firstMessages`.
fn first_message(header: &str, event: &str, request: &str) -> String {
    format!(
        "Names in scope:\n{header}\n\nThe event now:\n```gembarq\n{event}\n```\n\nChange it so that: {}",
        request.trim()
    )
}

/// Same words as Studio's `retryMessages`.
fn retry_message(problems: &[String]) -> String {
    format!(
        "The compiler found these problems in your event:\n{}\nReply with the corrected whole event in one ```gembarq block.",
        bullets(problems)
    )
}

/// Same lines as Studio's `scopeHeader`.
fn scope_header(view: &ViewModel, station: Option<&str>) -> String {
    let mut lines = Vec::new();
    let field = |prefix: &str, f: &gembarq_edit::view::FieldView| {
        format!("{prefix}.{}: {}", f.name, f.type_src)
    };
    let st: Option<&StationView> = station.and_then(|n| view.stations.iter().find(|s| s.name == n));
    if let Some(st) = st {
        lines.push(format!("Screen: {}", st.name));
        if !st.locals.is_empty() {
            let l: Vec<_> = st.locals.iter().map(|f| field("local", f)).collect();
            lines.push(format!("local: {}", l.join(", ")));
        }
        let mut ws = Vec::new();
        flat_widgets(&st.widgets, &mut ws);
        let ws: Vec<_> = ws
            .iter()
            .filter_map(|w| w.id.as_ref().map(|id| format!("{id} ({})", w.kind)))
            .collect();
        if !ws.is_empty() {
            lines.push(format!("widgets: {}", ws.join(", ")));
        }
        if !st.behaviors.is_empty() {
            let b: Vec<_> = st
                .behaviors
                .iter()
                .map(|b| format!("{} ({})", b.name, b.kind))
                .collect();
            lines.push(format!("behaviors: {}", b.join(", ")));
        }
    }
    if !view.globals.is_empty() {
        let g: Vec<_> = view.globals.iter().map(|f| field("global", f)).collect();
        lines.push(format!("global: {}", g.join(", ")));
    }
    if !view.config.is_empty() {
        let c: Vec<_> = view.config.iter().map(|f| field("config", f)).collect();
        lines.push(format!("config: {}", c.join(", ")));
    }
    if !view.behaviors.is_empty() {
        let b: Vec<_> = view
            .behaviors
            .iter()
            .map(|b| format!("{} ({})", b.name, b.kind))
            .collect();
        lines.push(format!("app behaviors: {}", b.join(", ")));
    }
    for a in &view.apis {
        let e: Vec<_> = a.endpoints.iter().map(|e| e.src.as_str()).collect();
        lines.push(format!("api {}: {}", a.name, e.join("; ")));
    }
    for e in &view.enums {
        lines.push(format!("enum {}: {}", e.name, e.variants.join(", ")));
    }
    for t in &view.types {
        lines.push(t.src.clone());
    }
    let others: Vec<&str> = view
        .stations
        .iter()
        .map(|s| s.name.as_str())
        .filter(|n| Some(*n) != station)
        .collect();
    if !others.is_empty() {
        let all: Vec<&str> = station.into_iter().chain(others).collect();
        lines.push(format!("screens for goto: {}", all.join(", ")));
    }
    lines.join("\n")
}

fn flat_widgets<'a>(ws: &'a [WidgetView], out: &mut Vec<&'a WidgetView>) {
    for w in ws {
        out.push(w);
        flat_widgets(&w.children, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &str = "app \"C\" version \"0.1.0\" start Main\n\nstation Main {\n  title = \"Main\"\n\n  local {\n    count: Int = 0\n  }\n\n  layout {\n    Grid(cols: 12) {\n      Button#add(text: \"Add\")\n    }\n  }\n\n  events {\n    /// Counts presses.\n    on add.click {\n      set local.count += 1\n    }\n  }\n}\n";

    #[test]
    fn records_are_checked_and_match_the_helper() {
        let recs = file_records(APP).expect("compiles");
        assert_eq!(recs.len(), 2, "{recs:#?}");
        let write = &recs[0];
        assert_eq!(write["kind"], "write_event");
        let user = write["messages"][1]["content"].as_str().unwrap();
        assert!(user.contains("local: local.count: Int"), "{user}");
        assert!(user.contains("on add.click {\n}"), "{user}");
        assert!(
            user.ends_with("Change it so that: Counts presses."),
            "{user}"
        );
        assert_eq!(
            write["code"],
            "/// Counts presses.\non add.click {\n  set local.count += 1\n}"
        );

        let repair = &recs[1];
        assert_eq!(repair["kind"], "repair_event");
        let wrong = repair["messages"][2]["content"].as_str().unwrap();
        assert!(wrong.contains("local.cuont"), "{wrong}");
        let back = repair["messages"][3]["content"].as_str().unwrap();
        // Line 1 is the description.
        assert!(
            back.contains("- line 3 of the event: unknown local field 'cuont' in station 'Main' (fix: Did you mean count?)"),
            "{back}"
        );
    }

    #[test]
    fn files_with_errors_are_skipped() {
        assert!(file_records(&APP.replace("+= 1", "+= \"x\"")).is_none());
    }

    #[test]
    fn every_explain_page_gives_a_fix_record() {
        let recs = fix_records();
        assert!(recs.len() >= 50, "{}", recs.len());
        assert!(recs.iter().all(|r| r["kind"] == "fix"));
    }

    #[test]
    fn the_split_is_stable() {
        assert_eq!(fnv1a("abc"), fnv1a("abc"));
        assert_ne!(fnv1a("abc") % 10, fnv1a("abd") % 10);
    }
}
