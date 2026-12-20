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

/// What a widget or behavior of `kind` is called after its name ("the sign in button").
fn kind_noun(kind: &str) -> &'static str {
    match kind {
        "Button" => "button",
        "TextInput" | "NumberInput" => "field",
        "Select" => "list",
        "Toggle" => "switch",
        "DataTable" => "table",
        "FileDropZone" => "drop zone",
        "Timer" => "timer",
        "InputFlow" => "flow",
        _ => "",
    }
}

/// A widget or behavior as an author says it: `the sign in button`, `the badge scanner`.
#[must_use]
pub fn noun(name: &str, kind: Option<&str>) -> String {
    let w = name_words(name);
    let suffix = kind.map_or("", kind_noun);
    let last = w.rsplit(' ').next().unwrap_or("");
    // `drop` + `drop zone` → `the drop zone`.
    if let Some(rest) = suffix.strip_prefix(last)
        && rest.starts_with(' ')
    {
        return format!("the {w}{rest}");
    }
    let has = suffix.is_empty()
        || w.ends_with(suffix)
        || (suffix == "field" && matches!(last, "input" | "box" | "field"))
        || (suffix == "list" && matches!(last, "select" | "choice" | "picker"));
    if has {
        format!("the {w}")
    } else {
        format!("the {w} {suffix}")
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
        return e.to_string();
    }
    if let Some(r) = e.strip_prefix("config.") {
        return format!("the {} setting", name_words(r));
    }
    let last = e.rsplit('.').next().unwrap_or(e);
    format!("the {}", name_words(last))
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

/// One condition as subject and predicate, so it reads as a question or a statement.
struct Clause {
    subject: String,
    pred: String,
}

impl Clause {
    fn new(subject: String, pred: impl Into<String>) -> Self {
        Self {
            subject,
            pred: pred.into(),
        }
    }
    fn question(&self) -> String {
        format!("is {} {}", self.subject, self.pred)
    }
    fn statement(&self) -> String {
        format!("{} is {}", self.subject, self.pred)
    }
}

fn clause(c: &str) -> Clause {
    let c = c.trim();
    let simple = |s: &str| {
        s.chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '.')
    };
    if let Some(r) = c.strip_prefix("not ") {
        let r = r.trim();
        if simple(r) {
            return Clause::new(subject_words(r), "false");
        }
        return Clause::new("it".into(), format!("false that {r}"));
    }
    if let Some((lhs, pat)) = split_top(c, " is ") {
        let s = subject_words(lhs);
        let p = pat.trim();
        return if p.starts_with("Some") {
            Clause::new(s, "set")
        } else if p == "None" || p == "none" {
            Clause::new(s, "missing")
        } else {
            let alts: Vec<String> = split_all(p, &[" | "])
                .iter()
                .map(|a| value_words(a))
                .collect();
            Clause::new(s, alts.join(" or "))
        };
    }
    for (op, words) in [
        ("==", ""),
        ("!=", "not "),
        (">=", "at least "),
        ("<=", "at most "),
        (">", "more than "),
        ("<", "less than "),
    ] {
        if let Some((lhs, rhs)) = split_top(c, &format!(" {op} ")) {
            let s = subject_words(lhs);
            let r = rhs.trim();
            let neg = op == "!=";
            let not = if neg { "not " } else { "" };
            return match r {
                "\"\"" => Clause::new(s, format!("{not}empty")),
                "none" => Clause::new(s, if neg { "set" } else { "missing" }),
                "true" => Clause::new(s, if neg { "false" } else { "true" }),
                "false" => Clause::new(s, if neg { "true" } else { "false" }),
                _ if r.parse::<f64>().is_ok() && op == "==" => {
                    Clause::new(s, format!("equal to {r}"))
                }
                _ if r.parse::<f64>().is_ok() && neg => Clause::new(s, format!("not equal to {r}")),
                _ => Clause::new(s, format!("{words}{}", value_words(r))),
            };
        }
    }
    if simple(c) {
        return Clause::new(subject_words(c), "true");
    }
    Clause::new(c.to_string(), "true")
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

fn joined(cond: &str, form: fn(&Clause) -> String) -> String {
    split_all(cond, &[" or "])
        .iter()
        .map(|o| {
            split_all(o, &[", ", " and "])
                .iter()
                .map(|c| form(&clause(c)))
                .collect::<Vec<_>>()
                .join(" and ")
        })
        .collect::<Vec<_>>()
        .join(" or ")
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
    let q = joined(cond, Clause::question);
    if q.is_empty() {
        return q;
    }
    format!("{}?", capitalized(&q))
}

/// A condition as a statement: `local.badge == ""` → `the badge is empty`.
#[must_use]
pub fn statement(cond: &str) -> String {
    joined(cond, Clause::statement)
}

/// `local.lot` → `the lot`, `global.line_id` → `the line id`.
fn place_noun(place: &str) -> String {
    subject_words(place)
}

/// A trigger in words. Studio's trigger picker (`model/catalog.ts`) words new events the same.
#[must_use]
pub fn trigger_words(t: &FlowTrigger) -> String {
    let n = noun(&t.source, t.source_kind.as_deref());
    match (t.kind.as_str(), t.member.as_str()) {
        ("change", _) => format!("When {} changes", place_noun(&t.source)),
        ("station", "enter") => "When the screen opens".to_string(),
        ("station", "exit") => "When the screen closes".to_string(),
        ("app", "start") => "When the app starts".to_string(),
        ("app", "error") => "When something goes wrong".to_string(),
        (_, "click") => format!("When {n} is pressed"),
        (_, "submit") => format!("When Enter is pressed in {n}"),
        (_, "changed") => format!("When {n} changes"),
        (_, "row_selected") => format!("When a row of {n} is picked"),
        (_, "dropped") => format!("When files are dropped on {n}"),
        (_, "scan") => format!("When {n} reads a code"),
        (_, "hotkey") => "When a key is pressed".to_string(),
        (_, "tick") => format!("Every time {n} ticks"),
        (_, "message") => format!("When {n} gets a message"),
        (_, "closed") => format!("When {n} closes"),
        (_, "error") => format!("When {n} fails"),
        (_, "file_ready") => format!("When {n} sees a new file"),
        (_, "completed") => format!("When {n} is finished"),
        (_, "step_changed") => format!("When {n} moves to another step"),
        (_, m) if !m.is_empty() => format!("When {}.{m} happens", t.source),
        _ => format!("When {} happens", t.src),
    }
}

/// The binder names of a trigger: `app_keys.hotkey(key)` → `["key"]`.
fn binders(src: &str) -> Vec<&str> {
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
        return (format!("When {key} is pressed"), rest);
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
    let conds: Vec<String> = rest.iter().map(|c| statement(c)).collect();
    format!("{head}, if {}", conds.join(" and "))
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
    }
}
