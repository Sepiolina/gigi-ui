//! Verifies both RFC-001 reference applications parse with zero errors and round-trip losslessly.

use std::fs;
use std::path::PathBuf;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn check_example(rel_path: &str) {
    let full = repo_root().join(rel_path);
    let src = fs::read_to_string(&full).unwrap_or_else(|e| panic!("read {}: {e}", full.display()));

    // Normalize line endings if checked out with CRLF, then test both LF and CRLF inputs.
    let lf = src.replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");

    let parsed_lf = gembarq_syntax::parse(&lf);
    assert!(
        parsed_lf.is_ok(),
        "{rel_path} (LF) had parse errors:\n{:#?}",
        parsed_lf.errors()
    );
    assert_eq!(
        parsed_lf.text(),
        lf,
        "{rel_path} (LF) failed lossless round-trip"
    );

    let parsed_crlf = gembarq_syntax::parse(&crlf);
    assert!(
        parsed_crlf.is_ok(),
        "{rel_path} (CRLF) had parse errors:\n{:#?}",
        parsed_crlf.errors()
    );
    assert_eq!(
        parsed_crlf.text(),
        crlf,
        "{rel_path} (CRLF) failed lossless round-trip"
    );
}

#[test]
fn parses_mes_station_rest_reference_app() {
    check_example("examples/mes_station_rest.gembarq");
}

#[test]
fn parses_tool_batch_processor_reference_app() {
    check_example("examples/tool_batch_processor.gembarq");
}
