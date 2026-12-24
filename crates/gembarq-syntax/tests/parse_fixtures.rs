//! Golden CST snapshot tests over `tests/fixtures/parse/*.gembarq`.

use std::fs;
use std::path::PathBuf;

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .join("tests")
        .join("fixtures")
        .join("parse")
}

fn run_fixture(name: &str, expect_ok: bool) {
    let path = fixtures_dir().join(format!("{name}.gembarq"));
    let raw = fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    // Normalize to LF so byte offsets in golden CST snapshots are identical on Linux & Windows.
    let src = raw.replace("\r\n", "\n");

    let parsed = gembarq_syntax::parse(&src);
    assert_eq!(
        parsed.text(),
        src,
        "fixture `{name}` failed lossless CST round-trip"
    );
    if expect_ok {
        assert!(
            parsed.is_ok(),
            "fixture `{name}` expected 0 errors, got:\n{:#?}",
            parsed.errors()
        );
    } else {
        assert!(
            !parsed.is_ok(),
            "fixture `{name}` expected parse errors, got 0"
        );
    }

    let mut settings = insta::Settings::clone_current();
    settings.set_snapshot_path(fixtures_dir());
    settings.set_prepend_module_to_snapshot(false);
    settings.bind(|| {
        insta::assert_snapshot!(name, parsed.dump_cst());
    });
}

#[test]
fn fixture_01_minimal() {
    run_fixture("01_minimal", true);
}

#[test]
fn fixture_02_types_and_apis() {
    run_fixture("02_types_and_apis", true);
}

#[test]
fn fixture_03_expressions_and_patterns() {
    run_fixture("03_expressions_and_patterns", true);
}

#[test]
fn fixture_04_events_and_newline_rule() {
    run_fixture("04_events_and_newline_rule", true);
}

#[test]
fn fixture_05_error_recovery() {
    run_fixture("05_error_recovery", false);
}

#[test]
fn fixture_06_languages() {
    run_fixture("06_languages", false);
}
