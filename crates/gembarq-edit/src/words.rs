//! Plain words for triggers and conditions (A-40), shared by the flow model, the diagrams, the
//! generated docs and Studio's Event Sheet (through the view model).
//!
//! - Names read as words: `badge_scanner` → "the badge scanner", a `Button` named `sign_in` →
//!   "the sign in button".
//! - A condition reads as a statement ("the badge is empty") or a question ("Is the badge
//!   empty?").
//! - A key-press trigger takes its key from the guard: `app_keys.hotkey(key) when key == Key.F12`
//!   → "When F12 is pressed".

use crate::flow::FlowTrigger;
use crate::say::{self, say, text};
use gembarq_behaviors::{DescriptorRegistry, FunctionDescriptor};

/// `badge_scanner` → `badge scanner`, `badgeScanner` → `badge scanner`.
#[must_use]
pub fn name_words(name: &str) -> String {
    let mut out = String::with_capacity(name.len() + 4);
    let mut prev_lower = false;
    for c in name.chars() {
        if c == '_' {
            if !out.ends_with(' ') && !out.is_empty() {
                out.push(' ');
            }
            prev_lower = false;
            continue;
        }
        if c.is_uppercase() && prev_lower {
            out.push(' ');
            out.extend(c.to_lowercase());
        } else {
            out.push(c);
        }
        prev_lower = c.is_lowercase() || c.is_ascii_digit();
    }
    out.trim().to_string()
}

/// A widget or behavior as an author says it: `the sign in button`, `the badge scanner`.
/// The noun for each kind lives in its descriptor (`"noun"` in `gembarq-behaviors`), which
/// Studio reads too.
#[must_use]
pub fn noun(name: &str, kind: Option<&str>) -> String {
    let w = name_words(name);
    let Some(desc) = kind.and_then(|k| DescriptorRegistry::builtin().noun(k)) else {
        return say!("the {1}", w);
    };
    let last = w.rsplit(' ').next().unwrap_or("");
    let ends_with = |s: &str| {
        w.strip_suffix(s)
            .is_some_and(|b| b.is_empty() || b.ends_with(' '))
    };
    let mut word = say::phrase(&desc.word);
    // The part of the name that says the kind already: `scan button`, `scan btn`, or `drop` of a
    // `drop zone`.
    let said = if desc
        .word
        .strip_prefix(last)
        .is_some_and(|r| r.starts_with(' '))
    {
        last
    } else if ends_with(&desc.word) {
        &desc.word
    } else if w.ends_with(&desc.word) {
        return say!("the {1}", w);
    } else if desc.also.iter().any(|a| a == last) {
        // English keeps the author's own word for it.
        if say::in_english() {
            word = last.to_string();
        }
        last
    } else {
        ""
    };
    let own = w[..w.len() - said.len()].trim();
    if own.is_empty() {
        say!("the {1}", word)
    } else {
        say!("the {1} {2}", own, word)
    }
}

/// `local.lot` → `the lot`, `global.line_id` → `the line id`, `config.x` → `the x setting`,
/// `r.verdict` → `the verdict`; other expressions stay as written.
#[must_use]
pub fn subject_words(expr: &str) -> String {
    let e = expr.trim();
    let simple = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
    };
    if !simple(e) || e.is_empty() {
        return found_words(e).unwrap_or_else(|| e.to_string());
    }
    if let Some(r) = e.strip_prefix("config.") {
        return say!("the {1} setting", name_words(r));
    }
    if let Some(folder) = folder_of(e, "waiting") {
        return say!("the number of files that wait for {1}", folder);
    }
    let last = e.rsplit('.').next().unwrap_or(e);
    say!("the {1}", name_words(last))
}

/// A call of a built-in function: its descriptor and its arguments as written.
fn call(e: &str) -> Option<(&'static FunctionDescriptor, Vec<&str>)> {
    let (name, rest) = e.trim().split_once('(')?;
    let f = DescriptorRegistry::builtin().function(name.trim())?;
    let inner = rest.strip_suffix(')')?;
    // `f(a) + g(b)` also ends in a bracket, but not in its own.
    if split_top(&format!("({inner})."), ".").is_none_or(|(_, after)| !after.is_empty()) {
        return None;
    }
    let args = conditions(inner);
    (args.len() == f.args.len()).then_some((f, args))
}

/// `{0} contains {1}` with the arguments put in as words.
fn filled(form: &str, args: &[&str]) -> String {
    say::fill_slots(form, |slot| {
        args.get(slot.parse::<usize>().ok()?)
            .map(|a| argument_words(a))
    })
}

/// An argument as an author reads it: a text without its doubled braces and backslashes, and a
/// list without its brackets.
fn argument_words(a: &str) -> String {
    let a = a.trim();
    if a.len() > 1 && a.starts_with('"') && a.ends_with('"') {
        return a
            .replace("{{", "{")
            .replace("}}", "}")
            .replace("\\\\", "\\");
    }
    if let Some(list) = a.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
        let items: Vec<String> = conditions(list).iter().map(|i| argument_words(i)).collect();
        return items.join(", ");
    }
    if a.contains('(') {
        return subject_words(a);
    }
    value_words(a)
}

/// `find(local.log, "SN-[0-9]+")` → `the part of the log that fits "SN-[0-9]+"`.
fn found_words(e: &str) -> Option<String> {
    let (f, args) = call(e)?;
    let names = f.words.as_ref()?.names.as_ref()?;
    Some(filled(names, &args))
}

/// The value side of a comparison in words: `Verdict.Pass` → `Pass`, `local.limit` → `the limit`.
#[must_use]
pub fn value_words(v: &str) -> String {
    let v = v.trim();
    if let Some((_, variant)) = v.rsplit_once('.')
        && v.chars().next().is_some_and(char::is_uppercase)
        && variant
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return variant.to_string();
    }
    if v.starts_with(|c: char| c.is_ascii_lowercase()) && !v.contains(['(', ' ', '"']) {
        return subject_words(v);
    }
    v.to_string()
}

/// One condition as a question and as a statement, each a whole sentence: where the subject and
/// the value stand in it is up to the language.
struct Clause {
    question: String,
    statement: String,
}

/// A pair of sentences with `{1}` for the subject and `{2}` for the value.
type Forms = (&'static str, &'static str);

const EMPTY: Forms = (text!("is {1} empty"), text!("{1} is empty"));
const NOT_EMPTY: Forms = (text!("is {1} not empty"), text!("{1} is not empty"));
const THERE: Forms = (text!("is {1} there"), text!("{1} is there"));
const SET: Forms = (text!("is {1} set"), text!("{1} is set"));
const MISSING: Forms = (text!("is {1} missing"), text!("{1} is missing"));
const TRUE: Forms = (text!("is {1} true"), text!("{1} is true"));
const FALSE: Forms = (text!("is {1} false"), text!("{1} is false"));
const IS: Forms = (text!("is {1} {2}"), text!("{1} is {2}"));
const IS_NOT: Forms = (text!("is {1} not {2}"), text!("{1} is not {2}"));
const REACHED: Forms = (text!("can {1} be reached"), text!("{1} can be reached"));
const NOT_REACHED: Forms = (
    text!("can {1} not be reached"),
    text!("{1} cannot be reached"),
);
const WAITS: Forms = (text!("do files wait for {1}"), text!("files wait for {1}"));
const NOTHING_WAITS: Forms = (
    text!("do no files wait for {1}"),
    text!("no files wait for {1}"),
);
const MISSES: Forms = (
    text!("is something missing in {1}"),
    text!("something is missing in {1}"),
);
const MISSES_NOTHING: Forms = (
    text!("is nothing missing in {1}"),
    text!("nothing is missing in {1}"),
);
const LOCKED: Forms = (text!("is {1} locked"), text!("{1} is locked"));
const NOT_LOCKED: Forms = (text!("is {1} not locked"), text!("{1} is not locked"));
const SHOWN: Forms = (text!("is {1} shown"), text!("{1} is shown"));
const HIDDEN: Forms = (text!("is {1} hidden"), text!("{1} is hidden"));
const EQUAL: Forms = (text!("is {1} equal to {2}"), text!("{1} is equal to {2}"));
const NOT_EQUAL: Forms = (
    text!("is {1} not equal to {2}"),
    text!("{1} is not equal to {2}"),
);
const AT_LEAST: Forms = (text!("is {1} at least {2}"), text!("{1} is at least {2}"));
const AT_MOST: Forms = (text!("is {1} at most {2}"), text!("{1} is at most {2}"));
const MORE: Forms = (text!("is {1} more than {2}"), text!("{1} is more than {2}"));
const LESS: Forms = (text!("is {1} less than {2}"), text!("{1} is less than {2}"));

impl Clause {
    fn new((question, statement): Forms, subject: &str, value: &str) -> Self {
        Self {
            question: say::fill(question, &[subject, value]),
            statement: say::fill(statement, &[subject, value]),
        }
    }
    /// A yes-or-no function: `does the log contain "FAIL"` / `the log contains "FAIL"`.
    fn of_call(c: &str, not: bool) -> Option<Self> {
        let (f, args) = call(c)?;
        let words = f.words.as_ref()?;
        let (says, asks) = (words.says.as_ref()?, words.asks.as_ref()?);
        if !not {
            return Some(Self {
                question: filled(asks, &args),
                statement: filled(says, &args),
            });
        }
        // `does {0} contain {1}` → `{0} does not contain {1}`.
        let rest = asks.strip_prefix("does {0} ")?;
        Some(Self {
            question: filled(&format!("does {{0}} not {rest}"), &args),
            statement: filled(&format!("{{0}} does not {rest}"), &args),
        })
    }
}

/// `logs.reachable` → `the logs folder`: these two belong to a `Folder` (A-76).
fn folder_of(e: &str, prop: &str) -> Option<String> {
    owner(e, prop, "Folder")
}

/// `lot.missing` → `the lot panel`: these two belong to a `LockPanel` (A-82).
fn panel_of(e: &str, prop: &str) -> Option<String> {
    owner(e, prop, "LockPanel")
}

/// `save.shown` → `the save`: visibility belongs to widgets except popups and structural parts.
fn shown_of(e: &str) -> Option<String> {
    let (name, field) = e.trim().split_once('.')?;
    let plain = !["local", "global", "config"].contains(&name)
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    (plain && field == "shown").then(|| noun(name, None))
}

fn owner(e: &str, prop: &str, kind: &str) -> Option<String> {
    let (name, field) = e.trim().split_once('.')?;
    let plain = !["local", "global", "config"].contains(&name)
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    (plain && field == prop).then(|| noun(name, Some(kind)))
}

fn clause(c: &str) -> Clause {
    let c = c.trim();
    let simple = |s: &str| {
        s.chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '.')
    };
    if let Some(r) = c.strip_prefix("not ") {
        let r = r.trim();
        if let Some(own) = Clause::of_call(r, true) {
            return own;
        }
        if let Some(folder) = folder_of(r, "reachable") {
            return Clause::new(NOT_REACHED, &folder, "");
        }
        if let Some(panel) = panel_of(r, "locked") {
            return Clause::new(NOT_LOCKED, &panel, "");
        }
        if let Some(widget) = shown_of(r) {
            return Clause::new(HIDDEN, &widget, "");
        }
        if simple(r) {
            return Clause::new(FALSE, &subject_words(r), "");
        }
        return Clause {
            question: say!("is it false that {1}", r),
            statement: say!("it is false that {1}", r),
        };
    }
    if let Some(own) = Clause::of_call(c, false) {
        return own;
    }
    if let Some((lhs, pat)) = split_top(c, " is ") {
        let s = subject_words(lhs);
        let p = pat.trim();
        if let Some(panel) = panel_of(lhs, "missing") {
            let some = p.starts_with("Some");
            let forms = if some { MISSES } else { MISSES_NOTHING };
            return Clause::new(forms, &panel, "");
        }
        return if p.starts_with("Some") {
            let found = found_words(lhs).is_some();
            Clause::new(if found { THERE } else { SET }, &s, "")
        } else if p == "None" || p == "none" {
            Clause::new(MISSING, &s, "")
        } else {
            let alts = split_all(p, &[" | "]);
            Clause::new(IS, &s, &either(alts.iter().map(|a| value_words(a))))
        };
    }
    for (op, forms) in [
        ("==", IS),
        ("!=", IS_NOT),
        (">=", AT_LEAST),
        ("<=", AT_MOST),
        (">", MORE),
        ("<", LESS),
    ] {
        if let Some((lhs, rhs)) = split_top(c, &format!(" {op} ")) {
            let s = subject_words(lhs);
            let r = rhs.trim();
            let neg = op == "!=";
            let number = r.parse::<f64>().is_ok();
            if r == "none"
                && let Some(panel) = panel_of(lhs, "missing")
            {
                let forms = if neg { MISSES } else { MISSES_NOTHING };
                return Clause::new(forms, &panel, "");
            }
            let waits = folder_of(lhs, "waiting");
            if let Some(folder) = &waits
                && r == "0"
                && [">", "!=", "=="].contains(&op)
            {
                let forms = if op == "==" { NOTHING_WAITS } else { WAITS };
                return Clause::new(forms, folder, "");
            }
            let forms = match r {
                "\"\"" if neg => NOT_EMPTY,
                "\"\"" => EMPTY,
                "none" if neg && found_words(lhs).is_some() => THERE,
                "none" if neg => SET,
                "none" => MISSING,
                "true" if neg => FALSE,
                "true" => TRUE,
                "false" if neg => TRUE,
                "false" => FALSE,
                _ if number && op == "==" => EQUAL,
                _ if number && neg => NOT_EQUAL,
                _ => forms,
            };
            return Clause::new(forms, &s, &value_words(r));
        }
    }
    if let Some(folder) = folder_of(c, "reachable") {
        return Clause::new(REACHED, &folder, "");
    }
    if let Some(panel) = panel_of(c, "locked") {
        return Clause::new(LOCKED, &panel, "");
    }
    if let Some(widget) = shown_of(c) {
        return Clause::new(SHOWN, &widget, "");
    }
    if simple(c) {
        return Clause::new(TRUE, &subject_words(c), "");
    }
    Clause::new(TRUE, c, "")
}

/// `a and b`.
pub(crate) fn both(parts: impl IntoIterator<Item = String>) -> String {
    parts
        .into_iter()
        .reduce(|a, b| say!("{1} and {2}", a, b))
        .unwrap_or_default()
}

/// `a or b`.
pub(crate) fn either(parts: impl IntoIterator<Item = String>) -> String {
    parts
        .into_iter()
        .reduce(|a, b| say!("{1} or {2}", a, b))
        .unwrap_or_default()
}

/// Splits at the first `sep` outside brackets and strings.
#[must_use]
pub fn split_top<'a>(s: &'a str, sep: &str) -> Option<(&'a str, &'a str)> {
    let mut depth = 0i32;
    let mut in_str = false;
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        match c {
            // `"\""` does not end at its second quote.
            b'\\' if in_str => {
                i += 2;
                continue;
            }
            b'"' => in_str = !in_str,
            b'(' | b'[' | b'{' if !in_str => depth += 1,
            b')' | b']' | b'}' if !in_str => depth -= 1,
            _ => {}
        }
        if !in_str && depth == 0 && s[i..].starts_with(sep) {
            return Some((&s[..i], &s[i + sep.len()..]));
        }
        i += 1;
    }
    None
}

/// Every top-level part of `s` split by any of `seps`.
#[must_use]
pub fn split_all<'a>(s: &'a str, seps: &[&str]) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut rest = s;
    'outer: loop {
        for sep in seps {
            if let Some((a, b)) = split_top(rest, sep) {
                out.push(a);
                rest = b;
                continue 'outer;
            }
        }
        out.push(rest);
        return out;
    }
}

/// The top-level conditions of a `when` list, one per chip in the Event Sheet
/// (`model/sheet.ts::splitConditions` splits the same way).
#[must_use]
pub fn conditions(guard: &str) -> Vec<&str> {
    split_all(guard, &[","])
        .into_iter()
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .collect()
}

fn joined(cond: &str, form: fn(Clause) -> String) -> String {
    either(split_all(cond, &[" or "]).into_iter().map(|o| {
        both(
            split_all(o, &[", ", " and "])
                .into_iter()
                .map(|c| form(clause(c))),
        )
    }))
}

fn capitalized(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or_else(String::new, |f| {
        format!("{}{}", f.to_uppercase(), c.as_str())
    })
}

/// A condition as one plain yes/no question: `local.badge == ""` → `Is the badge empty?`.
#[must_use]
pub fn question(cond: &str) -> String {
    let q = joined(cond, |c| c.question);
    if q.is_empty() {
        return q;
    }
    say!("{1}?", capitalized(&q))
}

/// A condition as a statement: `local.badge == ""` → `the badge is empty`.
#[must_use]
pub fn statement(cond: &str) -> String {
    joined(cond, |c| c.statement)
}

/// `local.lot` → `the lot`, `global.line_id` → `the line id`.
fn place_noun(place: &str) -> String {
    subject_words(place)
}

/// A trigger in words. The wording of widget and behavior triggers is in
/// `gembarq-behaviors/descriptors/trigger-words.json`, which Studio's trigger picker reads too.
#[must_use]
pub fn trigger_words(t: &FlowTrigger) -> String {
    let n = noun(&t.source, t.source_kind.as_deref());
    match (t.kind.as_str(), t.member.as_str()) {
        ("change", _) => say!("When {1} changes", place_noun(&t.source)),
        ("station", "enter") => say!("When the screen opens"),
        ("station", "exit") => say!("When the screen closes"),
        ("app", "start") => say!("When the app starts"),
        ("app", "error") => say!("When something goes wrong"),
        (_, m) if let Some(w) = DescriptorRegistry::builtin().trigger_words(m) => {
            say::fill_slots(w, |slot| (slot == "name").then(|| n.clone()))
        }
        (_, m) if !m.is_empty() => say!("When {1}.{2} happens", t.source, m),
        _ => say!("When {1} happens", t.src),
    }
}

/// The binder names of a trigger: `app_keys.hotkey(key)` → `["key"]`.
pub(crate) fn binders(src: &str) -> Vec<&str> {
    src.split_once('(')
        .and_then(|(_, r)| r.rsplit_once(')'))
        .map(|(inner, _)| {
            inner
                .split(',')
                .map(str::trim)
                .filter(|b| !b.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// The key a condition picks: `key == Key.F12` (or `Key.F12 == key`) with `key` bound by the
/// trigger → `F12`.
fn key_of(cond: &str, binder: &str) -> Option<String> {
    let (a, b) = split_top(cond, " == ")?;
    let (a, b) = (a.trim(), b.trim());
    let other = if a == binder {
        b
    } else if b == binder {
        a
    } else {
        return None;
    };
    let key = other.strip_prefix("Key.")?;
    key.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
        .then(|| key.to_string())
}

/// An event's trigger and guard in words: the trigger sentence, and the conditions it did not
/// take up (a key press takes the condition that names its key).
#[must_use]
pub fn event_words<'g>(t: &FlowTrigger, guard: Option<&'g str>) -> (String, Vec<&'g str>) {
    let mut rest = guard.map(conditions).unwrap_or_default();
    if t.member == "hotkey"
        && let Some(binder) = binders(&t.src).first().copied()
        && let Some(i) = rest.iter().position(|c| key_of(c, binder).is_some())
    {
        let key = key_of(rest.remove(i), binder).unwrap_or_default();
        return (say!("When {1} is pressed", key), rest);
    }
    (trigger_words(t), rest)
}

/// An event in one line: `When the badge scanner reads a code, if the badge is empty`.
#[must_use]
pub fn event_summary(t: &FlowTrigger, guard: Option<&str>) -> String {
    let (head, rest) = event_words(t, guard);
    if rest.is_empty() {
        return head;
    }
    say!("{1}, if {2}", head, both(rest.iter().map(|c| statement(c))))
}

/// Parses a trigger's source into a [`FlowTrigger`], given the kinds of the names in scope.
#[must_use]
pub fn parse_trigger(src: &str, kind_of: &dyn Fn(&str) -> Option<(String, String)>) -> FlowTrigger {
    let src = src.trim().to_string();
    if let Some(r) = src.strip_prefix("change ") {
        let place = r.split('(').next().unwrap_or("").trim().to_string();
        return FlowTrigger {
            src,
            kind: "change".into(),
            source: place,
            member: String::new(),
            source_kind: None,
        };
    }
    let head = src.split('(').next().unwrap_or("");
    let (source, member) = head.split_once('.').unwrap_or((head, ""));
    let (source, member) = (source.trim().to_string(), member.trim().to_string());
    let (kind, source_kind) = if source == "station" || source == "app" {
        (source.clone(), None)
    } else if let Some((k, sk)) = kind_of(&source) {
        (k, Some(sk))
    } else {
        ("other".into(), None)
    };
    FlowTrigger {
        src,
        kind,
        source,
        member,
        source_kind,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(src: &str, kind: &str, source_kind: Option<&str>) -> FlowTrigger {
        parse_trigger(src, &|_| {
            source_kind.map(|k| (kind.to_string(), k.to_string()))
        })
    }

    #[test]
    fn names_read_as_words() {
        assert_eq!(name_words("badge_scanner"), "badge scanner");
        assert_eq!(name_words("badgeScanner"), "badge scanner");
        assert_eq!(name_words("po"), "po");
        assert_eq!(noun("sign_in", Some("Button")), "the sign in button");
        assert_eq!(noun("ok_button", Some("Button")), "the ok button");
        assert_eq!(noun("refresh", Some("Timer")), "the refresh timer");
        assert_eq!(noun("badge_input", Some("TextInput")), "the badge input");
        assert_eq!(noun("badge_scanner", Some("KeyInput")), "the badge scanner");
        assert_eq!(noun("drop", Some("FileDropZone")), "the drop zone");
        assert_eq!(noun("sign_in", Some("InputFlow")), "the sign in flow");
    }

    #[test]
    fn triggers_read_as_sentences() {
        let scan = t("badge_scanner.scan(code)", "behavior", Some("KeyInput"));
        assert_eq!(trigger_words(&scan), "When the badge scanner reads a code");
        let click = t("sign_in.click", "widget", Some("Button"));
        assert_eq!(trigger_words(&click), "When the sign in button is pressed");
        let tick = t("refresh.tick", "behavior", Some("Timer"));
        assert_eq!(trigger_words(&tick), "Every time the refresh timer ticks");
        let change = t("change global.line_id(old, new)", "", None);
        assert_eq!(trigger_words(&change), "When the line id changes");
        assert_eq!(
            trigger_words(&t("app.start", "", None)),
            "When the app starts"
        );
    }

    #[test]
    fn a_key_press_takes_its_key_from_the_guard() {
        let hk = t("app_keys.hotkey(key)", "behavior", Some("KeyInput"));
        assert_eq!(
            event_summary(&hk, Some("key == Key.F12")),
            "When F12 is pressed"
        );
        assert_eq!(
            event_summary(&hk, Some("Key.F5 == key, local.ready")),
            "When F5 is pressed, if the ready is true"
        );
        assert_eq!(event_summary(&hk, None), "When a key is pressed");
        assert_eq!(
            event_summary(&hk, Some("local.mode == Mode.Edit")),
            "When a key is pressed, if the mode is Edit"
        );
    }

    #[test]
    fn conditions_read_as_statements_and_questions() {
        assert_eq!(statement("local.badge == \"\""), "the badge is empty");
        assert_eq!(
            statement("global.line_id is Some(line)"),
            "the line id is set"
        );
        assert_eq!(
            statement("r.verdict is Verdict.Pass | Verdict.Rework"),
            "the verdict is Pass or Rework"
        );
        assert_eq!(statement("local.count >= 3"), "the count is at least 3");
        assert_eq!(statement("not local.busy"), "the busy is false");
        assert_eq!(question("local.badge == \"\""), "Is the badge empty?");
        assert_eq!(
            question("local.a == 1 or local.b != none"),
            "Is the a equal to 1 or is the b set?"
        );
        assert_eq!(conditions("a, f(b, c), d"), vec!["a", "f(b, c)", "d"]);
        assert_eq!(conditions(r#"f("\"", a), b"#), vec![r#"f("\"", a)"#, "b"]);
    }

    #[test]
    fn a_folder_that_can_be_away_reads_as_a_sentence() {
        for (src, says) in [
            ("logs.reachable", "the logs can be reached"),
            (
                "not nas_folder.reachable",
                "the nas folder cannot be reached",
            ),
            ("logs.waiting > 0", "files wait for the logs"),
            ("logs.waiting == 0", "no files wait for the logs"),
            (
                "logs.waiting >= 10",
                "the number of files that wait for the logs is at least 10",
            ),
            ("local.waiting > 0", "the waiting is more than 0"),
        ] {
            assert_eq!(statement(src), says);
        }
        assert_eq!(question("logs.reachable"), "Can the logs be reached?");
    }

    #[test]
    fn locked_values_read_as_sentences() {
        for (src, says) in [
            (
                "lot.missing is Some(name)",
                "something is missing in the lot panel",
            ),
            (
                "lot.missing != none",
                "something is missing in the lot panel",
            ),
            ("lot.missing == none", "nothing is missing in the lot panel"),
            ("lot.missing is None", "nothing is missing in the lot panel"),
            ("lot.locked", "the lot panel is locked"),
            ("not lot.locked", "the lot panel is not locked"),
            ("save.shown", "the save is shown"),
            ("not save.shown", "the save is hidden"),
            // A field of the app with that name is not one of a panel.
            ("local.missing != none", "the missing is set"),
        ] {
            assert_eq!(statement(src), says);
        }
        assert_eq!(question("lot.locked"), "Is the lot panel locked?");
        assert_eq!(question("save.shown"), "Is the save shown?");
        assert_eq!(question("not save.shown"), "Is the save hidden?");
    }

    #[test]
    fn text_functions_read_as_sentences() {
        for (src, says) in [
            (
                r#"contains(local.log, "FAIL")"#,
                r#"the log contains "FAIL""#,
            ),
            (
                r#"not like(local.serial, "SN-*")"#,
                r#"the serial does not look like "SN-*""#,
            ),
            (
                r#"matches(local.serial, "\\d{{6}}")"#,
                r#"the serial fits the pattern "\d{6}""#,
            ),
            (
                r#"contains_any(lower(local.log), ["fail", local.word])"#,
                r#"the log in small letters contains one of "fail", the word"#,
            ),
            (
                r#"find(local.log, "SN-[0-9]+") is Some(sn)"#,
                r#"the part of the log that fits "SN-[0-9]+" is there"#,
            ),
            (
                "to_int(local.count) == none",
                "the number in the count is missing",
            ),
            // Not one call, so it stays as written.
            (
                r#"starts_with(local.a, "x") == ends_with(local.b, "y")"#,
                r#"starts_with(local.a, "x") is ends_with(local.b, "y")"#,
            ),
        ] {
            assert_eq!(statement(src), says);
        }
        assert_eq!(
            question(r#"contains(local.log, "FAIL") and not starts_with(local.a, "x")"#),
            r#"Does the log contain "FAIL" and does the a not start with "x"?"#
        );
    }
}
