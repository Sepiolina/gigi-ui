//! Tests of an app (A-66): reads `<app>.tests.json`, says in plain words what each step does,
//! and names what is wrong with the file.
//!
//! This is the only place that knows how a step is written. Studio, `gembarq-test` and the
//! generated docs all use the steps as they come out of [`read_tests`].

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::say::{self, say, text};
use crate::words::{name_words, subject_words};

/// What a step does or checks. The key it has in the file is its name here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TestStepKind {
    /// `{ "press": "Save" }`: a button on the screen or on a popup.
    Press,
    /// `{ "type": "WO-1", "into": "Order" }`
    Type,
    /// `{ "enter": "Order" }`: the Enter key in a field.
    Enter,
    /// `{ "choose": "Line 2", "in": "Line" }`
    Choose,
    /// `{ "turn_on": "Urgent" }`
    TurnOn,
    /// `{ "turn_off": "Urgent" }`
    TurnOff,
    /// `{ "open_tab": "Details" }`
    OpenTab,
    /// `{ "pick_row": "WO-1001" }`: the first row that shows this text.
    PickRow,
    /// `{ "pick_file": "log.csv" }`: in a file field or a file list.
    PickFile,
    /// `{ "open_file": "log.csv" }`: a double click in a file list.
    OpenFile,
    /// `{ "drop_files": ["log.csv"] }`
    DropFiles,
    /// `{ "scan": "SN-1" }`
    Scan,
    /// `{ "key": "F12" }`
    Key,
    /// `{ "unlock": "1234" }`: a code typed into a popup.
    Unlock,
    /// `{ "wait": "5s" }`
    Wait,
    /// `{ "scenario": "server_down" }`: how the made-up servers answer from now on.
    Scenario,
    /// `{ "answer": "Erp.save", "status": 500 }`: the next answer of one request.
    Answer,
    /// `{ "next_file": "log.csv" }`: the answer of the next file dialog (`null`: Cancel).
    NextFile,
    /// `{ "next_save": "cancelled" }`: the answer of the next Save As dialog.
    NextSave,
    /// `{ "message": { … } }`: a live message from a server.
    Message,
    /// `{ "new_file": "log.csv" }`: a file appears in a watched folder.
    NewFile,
    /// `{ "folder_away": "logs" }`: a folder cannot be reached any more (A-76).
    FolderAway,
    /// `{ "folder_back": "logs" }`: it can be reached again.
    FolderBack,
    /// `{ "screen": "Orders" }`
    Screen,
    /// `{ "see": "Order saved" }`
    See,
    /// `{ "not_see": "Error" }`
    NotSee,
    /// `{ "value": "global.order_id", "is": "WO-1" }`
    Value,
    /// `{ "can_press": "Save" }`
    CanPress,
    /// `{ "cannot_press": "Save" }`
    CannotPress,
    /// `{ "sent": "Erp.save", "with": { "body.status": "done" }, "times": 1 }`
    Sent,
    /// `{ "not_sent": "Erp.save" }`
    NotSent,
}

/// The fields a step may have next to its own, and which of them it must have.
struct Rule {
    key: &'static str,
    kind: TestStepKind,
    /// `true` for a check, `false` for something that is done.
    check: bool,
    /// Where the widget is named (`into`, `in`), if not in the step's own field.
    target: Option<(&'static str, bool)>,
    more: &'static [&'static str],
}

const fn act(key: &'static str, kind: TestStepKind) -> Rule {
    Rule {
        key,
        kind,
        check: false,
        target: None,
        more: &[],
    }
}

const fn check(key: &'static str, kind: TestStepKind) -> Rule {
    Rule {
        key,
        kind,
        check: true,
        target: None,
        more: &[],
    }
}

const RULES: &[Rule] = &[
    Rule {
        more: &["nth"],
        ..act("press", TestStepKind::Press)
    },
    Rule {
        target: Some(("into", true)),
        more: &["nth"],
        ..act("type", TestStepKind::Type)
    },
    Rule {
        more: &["nth"],
        ..act("enter", TestStepKind::Enter)
    },
    Rule {
        target: Some(("in", true)),
        more: &["nth"],
        ..act("choose", TestStepKind::Choose)
    },
    Rule {
        more: &["nth"],
        ..act("turn_on", TestStepKind::TurnOn)
    },
    Rule {
        more: &["nth"],
        ..act("turn_off", TestStepKind::TurnOff)
    },
    act("open_tab", TestStepKind::OpenTab),
    Rule {
        target: Some(("in", false)),
        more: &["nth"],
        ..act("pick_row", TestStepKind::PickRow)
    },
    Rule {
        target: Some(("in", false)),
        ..act("pick_file", TestStepKind::PickFile)
    },
    Rule {
        target: Some(("in", false)),
        ..act("open_file", TestStepKind::OpenFile)
    },
    act("drop_files", TestStepKind::DropFiles),
    act("scan", TestStepKind::Scan),
    act("key", TestStepKind::Key),
    act("unlock", TestStepKind::Unlock),
    act("wait", TestStepKind::Wait),
    act("scenario", TestStepKind::Scenario),
    Rule {
        more: &["status", "body", "fault"],
        ..act("answer", TestStepKind::Answer)
    },
    act("next_file", TestStepKind::NextFile),
    act("next_save", TestStepKind::NextSave),
    act("message", TestStepKind::Message),
    act("new_file", TestStepKind::NewFile),
    act("folder_away", TestStepKind::FolderAway),
    act("folder_back", TestStepKind::FolderBack),
    check("screen", TestStepKind::Screen),
    check("see", TestStepKind::See),
    check("not_see", TestStepKind::NotSee),
    Rule {
        more: &["is"],
        ..check("value", TestStepKind::Value)
    },
    Rule {
        more: &["nth"],
        ..check("can_press", TestStepKind::CanPress)
    },
    Rule {
        more: &["nth"],
        ..check("cannot_press", TestStepKind::CannotPress)
    },
    Rule {
        more: &["with", "times"],
        ..check("sent", TestStepKind::Sent)
    },
    check("not_sent", TestStepKind::NotSent),
];

/// One step, ready to run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TestStep {
    /// What it does or checks.
    pub kind: TestStepKind,
    /// The step in words: `Press "Save"`.
    pub words: String,
    /// It checks something; otherwise it does something.
    pub check: bool,
    /// The widget, request, screen or place the step is about: a text the operator sees, or
    /// `#name`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// Which one, when several fit (1 is the first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nth: Option<u32>,
    /// The text that is typed, chosen, scanned or looked for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Milliseconds of `wait`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ms: Option<u32>,
    /// Other data: the files, the message, the expected value (`is`), the answer, or what was
    /// sent (`with`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    /// How often a request was sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub times: Option<u32>,
}

/// One test of the app.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AppTest {
    /// What it proves: `An order can be saved`.
    pub name: String,
    /// Why it matters, if the author says so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
    /// The scenario of `<app>.mocks.json` it runs with (default: the first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    /// What is done and checked, in order.
    pub steps: Vec<TestStep>,
}

/// A tests file as read: its tests, or what is wrong with it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AppTests {
    /// The tests, in order. Those with a mistake are left out.
    pub tests: Vec<AppTest>,
    /// What is wrong, each with its place: `"Sign in", step 3: …`.
    pub errors: Vec<String>,
}

/// Reads the text of `<app>.tests.json`. An empty text is a file without tests.
#[must_use]
pub fn read_tests(text: &str) -> AppTests {
    let mut out = AppTests::default();
    if text.trim().is_empty() {
        return out;
    }
    let json: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(e) => {
            out.errors.push(format!("This is not valid JSON: {e}"));
            return out;
        }
    };
    let Some(tests) = json.get("tests").and_then(Value::as_array) else {
        out.errors
            .push("The file needs a list of tests: { \"tests\": [ … ] }".into());
        return out;
    };
    for k in json.as_object().into_iter().flat_map(Map::keys) {
        if k != "tests" {
            out.errors.push(format!("Unknown field \"{k}\""));
        }
    }
    let mut names = BTreeSet::new();
    for (i, t) in tests.iter().enumerate() {
        let before = out.errors.len();
        let test = read_test(t, i, &mut out.errors);
        if out.errors.len() > before {
            continue;
        }
        if !names.insert(test.name.clone()) {
            out.errors
                .push(format!("Two tests are called \"{}\"", test.name));
            continue;
        }
        out.tests.push(test);
    }
    out
}

fn read_test(v: &Value, index: usize, errors: &mut Vec<String>) -> AppTest {
    let mut test = AppTest {
        name: String::new(),
        about: None,
        scenario: None,
        steps: vec![],
    };
    let place = |name: &str| {
        if name.is_empty() {
            format!("Test {}", index + 1)
        } else {
            format!("\"{name}\"")
        }
    };
    let Some(o) = v.as_object() else {
        errors.push(format!("{}: must be an object", place("")));
        return test;
    };
    match o.get("name").and_then(Value::as_str).map(str::trim) {
        Some(n) if !n.is_empty() => test.name = n.to_string(),
        _ => errors.push(format!("{}: needs a \"name\"", place(""))),
    }
    let at = place(&test.name);
    for k in o.keys() {
        if !["name", "about", "scenario", "steps"].contains(&k.as_str()) {
            errors.push(format!("{at}: unknown field \"{k}\""));
        }
    }
    for (k, slot) in [("about", &mut test.about), ("scenario", &mut test.scenario)] {
        match o.get(k) {
            None => {}
            Some(Value::String(s)) => *slot = Some(s.clone()),
            Some(_) => errors.push(format!("{at}: \"{k}\" must be a text")),
        }
    }
    let Some(steps) = o.get("steps").and_then(Value::as_array) else {
        errors.push(format!("{at}: needs a list of \"steps\""));
        return test;
    };
    for (n, s) in steps.iter().enumerate() {
        match read_step(s) {
            Ok(step) => test.steps.push(step),
            Err(why) => errors.push(format!("{at}, step {}: {why}", n + 1)),
        }
    }
    test
}

fn text_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// `5s`, `250ms`, `2m`.
fn millis(s: &str) -> Option<u32> {
    let s = s.trim();
    let at = s.find(|c: char| !c.is_ascii_digit())?;
    let n: u32 = s[..at].parse().ok()?;
    let unit = match s[at..].trim() {
        "ms" => 1,
        "s" => 1_000,
        "m" => 60_000,
        "h" => 3_600_000,
        _ => return None,
    };
    // A day is more than any test needs.
    n.checked_mul(unit).filter(|ms| *ms <= 86_400_000)
}

fn count(o: &Map<String, Value>, key: &str, least: u32) -> Result<Option<u32>, String> {
    match o.get(key) {
        None => Ok(None),
        Some(v) => v
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n >= least)
            .map(Some)
            .ok_or_else(|| format!("\"{key}\" must be a whole number, {least} or more")),
    }
}

fn read_step(v: &Value) -> Result<TestStep, String> {
    let o = v
        .as_object()
        .ok_or("must be an object such as { \"press\": \"Save\" }")?;
    let mine: Vec<&Rule> = RULES.iter().filter(|r| o.contains_key(r.key)).collect();
    // `scenario` and `message` cannot be a second field of another step, so one name is enough.
    let rule = match mine.as_slice() {
        [one] => *one,
        [] => {
            let known: Vec<&str> = RULES.iter().map(|r| r.key).collect();
            let got: Vec<&str> = o.keys().map(String::as_str).collect();
            return Err(format!(
                "it does not say what to do ({}). A step is one of: {}",
                if got.is_empty() {
                    "it is empty".to_string()
                } else {
                    format!("found \"{}\"", got.join("\", \""))
                },
                known.join(", ")
            ));
        }
        [a, b, ..] => {
            return Err(format!(
                "\"{}\" and \"{}\" are two steps. Write one after the other",
                a.key, b.key
            ));
        }
    };
    for k in o.keys() {
        let known = k == rule.key
            || rule.target.is_some_and(|(t, _)| t == k)
            || rule.more.contains(&k.as_str());
        if !known {
            return Err(format!("\"{}\" does not take \"{k}\"", rule.key));
        }
    }
    let own = &o[rule.key];
    let mut step = TestStep {
        kind: rule.kind,
        words: String::new(),
        check: rule.check,
        target: None,
        nth: count(o, "nth", 1)?,
        text: None,
        ms: None,
        data: None,
        times: count(o, "times", 1)?,
    };
    if let Some((key, must)) = rule.target {
        step.target = match o.get(key) {
            Some(Value::String(s)) if !s.trim().is_empty() => Some(s.clone()),
            Some(_) => return Err(format!("\"{key}\" must name a field on the screen")),
            None if must => return Err(format!("\"{}\" also needs \"{key}\"", rule.key)),
            None => None,
        };
    }
    let own_text = || {
        text_of(own)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("\"{}\" must be a text", rule.key))
    };
    match rule.kind {
        TestStepKind::Press
        | TestStepKind::Enter
        | TestStepKind::TurnOn
        | TestStepKind::TurnOff
        | TestStepKind::CanPress
        | TestStepKind::CannotPress
        | TestStepKind::OpenTab
        | TestStepKind::Screen
        | TestStepKind::NotSent
        | TestStepKind::FolderAway
        | TestStepKind::FolderBack
        | TestStepKind::Scenario => step.target = Some(own_text()?),
        // An empty text empties the field.
        TestStepKind::Type => {
            step.text = Some(text_of(own).ok_or("\"type\" must be a text or a number")?);
        }
        TestStepKind::Choose
        | TestStepKind::PickRow
        | TestStepKind::PickFile
        | TestStepKind::OpenFile
        | TestStepKind::Scan
        | TestStepKind::Key
        | TestStepKind::Unlock
        | TestStepKind::NewFile
        | TestStepKind::See
        | TestStepKind::NotSee => step.text = Some(own_text()?),
        TestStepKind::Wait => {
            step.ms = Some(
                own.as_str()
                    .and_then(millis)
                    .ok_or("\"wait\" must be a time such as \"5s\" or \"300ms\"")?,
            );
        }
        TestStepKind::DropFiles => {
            let names: Option<Vec<&str>> = own
                .as_array()
                .map(|a| a.iter().map(Value::as_str).collect())
                .unwrap_or_else(|| own.as_str().map(|s| vec![s]));
            match names {
                Some(n) if !n.is_empty() => step.data = Some(n.into()),
                _ => return Err("\"drop_files\" must be a list of file names".into()),
            }
        }
        TestStepKind::NextFile => match own {
            Value::Null => {}
            _ => step.text = Some(own_text()?),
        },
        TestStepKind::NextSave => match own.as_str() {
            Some(s @ ("saved" | "cancelled")) => step.text = Some(s.into()),
            _ => return Err("\"next_save\" must be \"saved\" or \"cancelled\"".into()),
        },
        TestStepKind::Message => step.data = Some(own.clone()),
        TestStepKind::Value => {
            let place = own_text()?;
            if !place.starts_with("global.") && !place.starts_with("local.") {
                return Err(
                    "\"value\" must name a field, such as \"global.order_id\" or \"local.count\""
                        .into(),
                );
            }
            step.target = Some(place);
            step.data = Some(o.get("is").ok_or("\"value\" also needs \"is\"")?.clone());
        }
        TestStepKind::Answer => {
            step.target = Some(own_text()?);
            step.data = Some(answer(o)?);
        }
        TestStepKind::Sent => {
            step.target = Some(own_text()?);
            if let Some(with) = o.get("with") {
                if !with.is_object() {
                    return Err(
                        "\"with\" must be an object such as { \"body.status\": \"done\" }".into(),
                    );
                }
                step.data = Some(with.clone());
            }
        }
    }
    step.words = step_words(&step);
    Ok(step)
}

/// The mock rule of an `answer` step.
fn answer(o: &Map<String, Value>) -> Result<Value, String> {
    let mut rule = Map::new();
    match (o.get("fault"), o.get("status")) {
        (Some(_), Some(_)) => {
            return Err("an answer has a \"status\" or a \"fault\", not both".into());
        }
        (Some(f), None) => match f.as_str() {
            Some("timeout" | "network" | "denied") => {
                rule.insert("fault".into(), f.clone());
            }
            _ => return Err("\"fault\" must be \"timeout\", \"network\" or \"denied\"".into()),
        },
        (None, s) => {
            let code = s.map_or(Some(200), Value::as_u64);
            match code {
                Some(c @ 100..=599) => {
                    rule.insert("status".into(), c.into());
                }
                _ => return Err("\"status\" must be an HTTP status such as 200 or 500".into()),
            }
        }
    }
    if let Some(b) = o.get("body") {
        rule.insert("body".into(), b.clone());
    }
    Ok(rule.into())
}

/// `Save` → `"Save"`, `#save_btn` → `save btn`; the second of two → `"Save" (number 2)`.
fn target_words(s: &TestStep) -> String {
    let t = s.target.as_deref().unwrap_or_default();
    let out = match t.strip_prefix('#') {
        Some(name) => name_words(name),
        None => format!("\"{t}\""),
    };
    match s.nth.filter(|n| *n > 1) {
        Some(n) => say!("{1} (number {2})", out, n.to_string()),
        None => out,
    }
}

fn value_text(v: &Value) -> String {
    match v {
        Value::Null => say!("empty"),
        Value::Bool(true) => say!("yes"),
        Value::Bool(false) => say!("no"),
        Value::String(s) => format!("\"{s}\""),
        other => other.to_string(),
    }
}

fn time_words(ms: u32) -> String {
    let (n, one, many) = match ms {
        m if m % 60_000 == 0 && m > 0 => (m / 60_000, text!("1 minute"), text!("{1} minutes")),
        m if m % 1_000 == 0 && m > 0 => (m / 1_000, text!("1 second"), text!("{1} seconds")),
        m => (m, text!("1 millisecond"), text!("{1} milliseconds")),
    };
    say::fill(if n == 1 { one } else { many }, &[&n.to_string()])
}

fn step_words(s: &TestStep) -> String {
    let target = target_words(s);
    let name = s.target.as_deref().unwrap_or_default();
    let text = s.text.as_deref().unwrap_or_default();
    // `Pick the row with "A12"`, or `… in "Orders"` where the step says where.
    let in_place = |anywhere: &str, there: &str| {
        if s.target.is_some() {
            say::fill(there, &[text, &target])
        } else {
            say::fill(anywhere, &[text])
        }
    };
    match s.kind {
        TestStepKind::Press => say!("Press {1}", target),
        TestStepKind::Type if text.is_empty() => say!("Empty {1}", target),
        TestStepKind::Type => say!("Type \"{1}\" into {2}", text, target),
        TestStepKind::Enter => say!("Press Enter in {1}", target),
        TestStepKind::Choose => say!("Choose \"{1}\" in {2}", text, target),
        TestStepKind::TurnOn => say!("Switch {1} on", target),
        TestStepKind::TurnOff => say!("Switch {1} off", target),
        TestStepKind::OpenTab => say!("Open the tab {1}", target),
        TestStepKind::PickRow => in_place(
            text!("Pick the row with \"{1}\""),
            text!("Pick the row with \"{1}\" in {2}"),
        ),
        TestStepKind::PickFile => in_place(
            text!("Pick the file \"{1}\""),
            text!("Pick the file \"{1}\" in {2}"),
        ),
        TestStepKind::OpenFile => in_place(
            text!("Open the file \"{1}\""),
            text!("Open the file \"{1}\" in {2}"),
        ),
        TestStepKind::DropFiles => {
            let names: Vec<String> = s
                .data
                .iter()
                .filter_map(Value::as_array)
                .flatten()
                .map(value_text)
                .collect();
            say!("Drop {1} on the screen", names.join(", "))
        }
        TestStepKind::Scan => say!("Scan \"{1}\"", text),
        TestStepKind::Key => say!("Press the {1} key", text),
        // The code itself does not belong in a document.
        TestStepKind::Unlock => say!("Type the code into the popup"),
        TestStepKind::Wait => say!("Wait {1}", time_words(s.ms.unwrap_or_default())),
        TestStepKind::Scenario => say!("From now on, servers answer as in \"{1}\"", name),
        TestStepKind::Answer => {
            let get = |k: &str| s.data.as_ref().and_then(|d| d.get(k));
            match (
                get("fault").and_then(Value::as_str),
                get("status").and_then(Value::as_u64),
            ) {
                (Some("timeout"), _) => say!("Next time, {1} does not answer in time", name),
                (Some("denied"), _) => say!("Next time, this PC may not ask {1}", name),
                (Some(_), _) => say!("Next time, {1} cannot be reached", name),
                (_, Some(code)) if !(200..300).contains(&code) => {
                    say!(
                        "Next time, {1} answers with the problem {2}",
                        name,
                        code.to_string()
                    )
                }
                _ => say!("Next time, {1} answers as given", name),
            }
        }
        TestStepKind::NextFile if s.text.is_none() => say!("Cancel the next file dialog"),
        TestStepKind::NextFile => say!("Pick \"{1}\" in the next file dialog", text),
        TestStepKind::NextSave if text == "saved" => say!("Save in the next Save As dialog"),
        TestStepKind::NextSave => say!("Cancel the next Save As dialog"),
        TestStepKind::Message => say!("The server sends a live message"),
        TestStepKind::NewFile => say!("The file \"{1}\" appears in the folder", text),
        TestStepKind::FolderAway => say!("The folder \"{1}\" cannot be reached any more", name),
        TestStepKind::FolderBack => say!("The folder \"{1}\" can be reached again", name),
        TestStepKind::Screen => say!("The screen is {1}", name),
        TestStepKind::See => say!("The screen shows \"{1}\"", text),
        TestStepKind::NotSee => say!("The screen does not show \"{1}\"", text),
        TestStepKind::Value => {
            let subject = subject_words(name);
            let mut c = subject.chars();
            let subject: String = c
                .next()
                .into_iter()
                .flat_map(char::to_uppercase)
                .chain(c)
                .collect();
            say!(
                "{1} is {2}",
                subject,
                value_text(s.data.as_ref().unwrap_or(&Value::Null))
            )
        }
        TestStepKind::CanPress => say!("{1} can be pressed", target),
        TestStepKind::CannotPress => say!("{1} cannot be pressed", target),
        TestStepKind::Sent => {
            let mut out = match s.times {
                None => say!("{1} was sent", name),
                Some(1) => say!("{1} was sent 1 time", name),
                Some(n) => say!("{1} was sent {2} times", name, n.to_string()),
            };
            let with: Vec<String> = s
                .data
                .iter()
                .filter_map(Value::as_object)
                .flatten()
                .map(|(k, v)| {
                    let field = k.rsplit('.').next().unwrap_or(k);
                    format!("{} {}", name_words(field), value_text(v))
                })
                .collect();
            if !with.is_empty() {
                out = say!("{1} with {2}", out, with.join(", "));
            }
            out
        }
        TestStepKind::NotSent => say!("{1} was not sent", name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(step: &str) -> Result<TestStep, String> {
        read_step(&serde_json::from_str(step).unwrap())
    }

    fn words(step: &str) -> String {
        one(step).unwrap().words
    }

    #[test]
    fn steps_read_as_sentences() {
        for (step, want) in [
            (r#"{"press":"Save"}"#, "Press \"Save\""),
            (
                r##"{"press":"#save_btn","nth":2}"##,
                "Press save btn (number 2)",
            ),
            (
                r#"{"type":"WO-1","into":"Order"}"#,
                "Type \"WO-1\" into \"Order\"",
            ),
            (r#"{"type":"","into":"Order"}"#, "Empty \"Order\""),
            (
                r#"{"type":5,"into":"Quantity"}"#,
                "Type \"5\" into \"Quantity\"",
            ),
            (
                r#"{"choose":"Done","in":"Status"}"#,
                "Choose \"Done\" in \"Status\"",
            ),
            (r#"{"pick_row":"WO-1"}"#, "Pick the row with \"WO-1\""),
            (r#"{"wait":"5s"}"#, "Wait 5 seconds"),
            (r#"{"wait":"1m"}"#, "Wait 1 minute"),
            (
                r#"{"answer":"Erp.save","status":500}"#,
                "Next time, Erp.save answers with the problem 500",
            ),
            (
                r#"{"answer":"Erp.save","fault":"network"}"#,
                "Next time, Erp.save cannot be reached",
            ),
            (r#"{"next_file":null}"#, "Cancel the next file dialog"),
            (r#"{"unlock":"4711"}"#, "Type the code into the popup"),
            (r#"{"screen":"Orders"}"#, "The screen is Orders"),
            (
                r#"{"value":"global.order_id","is":"WO-1"}"#,
                "The order id is \"WO-1\"",
            ),
            (r#"{"value":"local.count","is":null}"#, "The count is empty"),
            (
                r#"{"sent":"Erp.save","with":{"body.partNo":"A1"},"times":1}"#,
                "Erp.save was sent 1 time with part no \"A1\"",
            ),
        ] {
            assert_eq!(words(step), want);
        }
    }

    #[test]
    fn mistakes_say_what_to_do() {
        for (step, want) in [
            (
                r#"{"click":"Save"}"#,
                "does not say what to do (found \"click\")",
            ),
            (r#"{"type":"x"}"#, "\"type\" also needs \"into\""),
            (r#"{"press":"Save","see":"Saved"}"#, "are two steps"),
            (
                r#"{"press":"Save","into":"x"}"#,
                "\"press\" does not take \"into\"",
            ),
            (r#"{"wait":"soon"}"#, "a time such as"),
            (r#"{"wait":"999999999h"}"#, "a time such as"),
            (r#"{"value":"order_id","is":1}"#, "must name a field"),
            (r#"{"value":"local.x"}"#, "also needs \"is\""),
            (r#"{"answer":"E.s","status":9}"#, "HTTP status"),
            (
                r#"{"answer":"E.s","status":200,"fault":"network"}"#,
                "not both",
            ),
            (r#"{"press":"Save","nth":0}"#, "1 or more"),
            (r#""press""#, "must be an object"),
        ] {
            let err = one(step).unwrap_err();
            assert!(err.contains(want), "{step}: {err}");
        }
    }

    #[test]
    fn a_file_keeps_its_good_tests() {
        let r = read_tests(
            r#"{"tests":[
                {"name":"A","scenario":"normal","steps":[{"press":"Save"},{"see":"Saved"}]},
                {"name":"B","steps":[{"press":"Save"},{"clik":"x"}]},
                {"name":"A","steps":[]},
                {"steps":[]}
            ]}"#,
        );
        assert_eq!(r.tests.len(), 1);
        assert_eq!(r.tests[0].scenario.as_deref(), Some("normal"));
        assert!(!r.tests[0].steps[0].check && r.tests[0].steps[1].check);
        assert_eq!(r.errors.len(), 3, "{:?}", r.errors);
        assert!(r.errors[0].starts_with("\"B\", step 2: "));
        assert_eq!(r.errors[1], "Two tests are called \"A\"");
        assert_eq!(r.errors[2], "Test 4: needs a \"name\"");
        assert_eq!(read_tests(""), AppTests::default());
        assert!(read_tests("[]").errors[0].contains("list of tests"));
        assert!(read_tests("{").errors[0].contains("not valid JSON"));
    }
}
