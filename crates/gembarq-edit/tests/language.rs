//! The language of the engine's words (A-69): what an author sees on screen changes, what ends
//! up in a file does not.

mod common;

use common::{URI, base, engine_with, r, run};
use gembarq_edit::docs::DocsNear;
use gembarq_edit::{EditCommand, Engine, Texts};

fn thai() -> Texts {
    [
        ("When {name} is pressed", "เมื่อกด {name}"),
        ("the {1} {2}", "{2} {1}"),
        ("button", "ปุ่ม"),
        ("Press {1}", "กด {1}"),
    ]
    .into_iter()
    .map(|(en, th)| (en.to_string(), th.to_string()))
    .collect()
}

fn first_trigger(e: &Engine) -> String {
    let view = &e.snapshot(URI).unwrap().view;
    view.stations[0].events[0].trigger_words.clone()
}

/// Touches the text, so that the engine words it again.
fn touch(e: &mut Engine) {
    let v = e.version(URI).unwrap();
    let node = r("station:Main/layout/#run", v);
    let text = "Starts a run".to_string();
    run(e, EditCommand::SetDoc { node, text });
}

#[test]
fn an_open_document_gets_its_new_words_with_the_next_change() {
    let mut e = engine_with(&base());
    assert_eq!(first_trigger(&e), "When the run button is pressed");
    e.set_texts(thai());
    assert_eq!(first_trigger(&e), "When the run button is pressed");
    e.apply_text(URI, e.version(URI).unwrap(), &[]);
    assert_eq!(first_trigger(&e), "เมื่อกดปุ่ม run");

    e.set_texts(Texts::new());
    touch(&mut e);
    assert_eq!(first_trigger(&e), "When the run button is pressed");
}

#[test]
fn steps_of_tests_are_worded_too() {
    let tests = r#"{ "tests": [{ "name": "Run", "steps": [{ "press": "Run" }] }] }"#;
    let mut e = Engine::default();
    let words = |e: &Engine| e.read_tests(tests).tests[0].steps[0].words.clone();
    assert_eq!(words(&e), "Press \"Run\"");
    e.set_texts(thai());
    assert_eq!(words(&e), "กด \"Run\"");
}

#[test]
fn what_goes_into_files_stays_english() {
    let near = || DocsNear {
        mocks: None,
        tests: None,
    };
    let mut e = engine_with(&base());
    let docs = |e: &Engine| {
        e.docs(URI, "base.gembarq", near(), Default::default())
            .unwrap()
    };
    let english = docs(&e);
    e.set_texts(thai());
    e.apply_text(URI, e.version(URI).unwrap(), &[]);
    assert_eq!(docs(&e), english);
}
