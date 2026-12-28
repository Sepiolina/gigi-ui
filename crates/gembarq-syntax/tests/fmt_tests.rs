//! Formatter verification:
//! - Both reference apps are already `fmt`-clean.
//! - Idempotence: `fmt(fmt(x)) == fmt(x)`.
//! - Semantic/AST equivalence: same non-trivia token skeleton (ignoring redundant `;` and trailing `,`).
//! - Comment preservation: exact same ordered comment list before and after formatting.
//! - Subtree formatting via `format_node` at non-zero indentation.

use std::fs;
use std::path::PathBuf;

use gembarq_syntax::{SyntaxKind, SyntaxNode, format_node, format_source, parse};
use proptest::prelude::*;
use rowan::NodeOrToken;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

fn extract_comments(root: &SyntaxNode) -> Vec<(SyntaxKind, String)> {
    root.descendants_with_tokens()
        .filter_map(|el| el.into_token())
        .filter(|t| {
            matches!(
                t.kind(),
                SyntaxKind::DOC_COMMENT | SyntaxKind::LINE_COMMENT | SyntaxKind::BLOCK_COMMENT
            )
        })
        .map(|t| (t.kind(), t.text().trim_end().to_string()))
        .collect()
}

/// Extracts the normalized non-trivia token sequence (excluding optional `;` terminators and
/// trailing `,` before closing delimiters) to verify semantic equivalence across formatting.
fn semantic_tokens(root: &SyntaxNode) -> Vec<(SyntaxKind, String)> {
    let raw: Vec<(SyntaxKind, String)> = root
        .descendants_with_tokens()
        .filter_map(|el| el.into_token())
        .filter(|t| !t.kind().is_trivia() && t.kind() != SyntaxKind::SEMI)
        .map(|t| (t.kind(), t.text().to_string()))
        .collect();

    let mut out = Vec::with_capacity(raw.len());
    for i in 0..raw.len() {
        let is_trailing_comma = raw[i].0 == SyntaxKind::COMMA
            && raw.get(i + 1).is_some_and(|(next_k, _)| {
                matches!(
                    next_k,
                    SyntaxKind::R_BRACE
                        | SyntaxKind::R_PAREN
                        | SyntaxKind::R_BRACKET
                        | SyntaxKind::GT
                )
            });
        if !is_trailing_comma {
            out.push(raw[i].clone());
        }
    }
    out
}

fn assert_fmt_properties(label: &str, src: &str) -> String {
    let orig = parse(src);
    assert!(
        orig.is_ok(),
        "{label}: input failed to parse: {:?}",
        orig.errors()
    );

    let once = format_source(src).expect("format once");
    assert!(
        !once.contains('\r'),
        "{label}: formatted output must use LF only"
    );

    // 1. Reparse succeeds with 0 errors
    let reparsed = parse(&once);
    assert!(
        reparsed.is_ok(),
        "{label}: formatted output failed to reparse:\n{once}\nerrors: {:?}",
        reparsed.errors()
    );

    // 2. Idempotence: fmt(fmt(x)) == fmt(x)
    let twice = format_source(&once).expect("format twice");
    assert_eq!(once, twice, "{label}: formatter is not idempotent");

    // 3. Comment preservation
    assert_eq!(
        extract_comments(&orig.syntax()),
        extract_comments(&reparsed.syntax()),
        "{label}: comments were altered or reordered by formatter"
    );

    // 4. Semantic token equivalence
    assert_eq!(
        semantic_tokens(&orig.syntax()),
        semantic_tokens(&reparsed.syntax()),
        "{label}: formatter changed semantic token stream"
    );

    once
}

#[test]
fn reference_apps_are_fmt_clean() {
    for rel in [
        "examples/mes_station_rest.gembarq",
        "examples/tool_batch_processor.gembarq",
    ] {
        let raw = fs::read_to_string(repo_root().join(rel)).expect("read example");
        let lf = raw.replace("\r\n", "\n");
        let formatted = assert_fmt_properties(rel, &lf);
        assert_eq!(
            formatted, lf,
            "{rel} is not fmt-clean (diff between canonical formatter and example)"
        );

        // Formatting CRLF input yields identical LF canonical output
        let crlf = lf.replace('\n', "\r\n");
        let from_crlf = format_source(&crlf).expect("format crlf");
        assert_eq!(
            from_crlf, lf,
            "{rel} CRLF did not normalize to identical LF"
        );
    }
}

#[test]
fn all_valid_parse_fixtures_preserve_fmt_invariants() {
    let dir = repo_root().join("tests/fixtures/parse");
    for name in [
        "01_minimal",
        "02_types_and_apis",
        "03_expressions_and_patterns",
        "04_events_and_newline_rule",
    ] {
        let raw = fs::read_to_string(dir.join(format!("{name}.gembarq"))).expect("read fixture");
        let lf = raw.replace("\r\n", "\n");
        assert_fmt_properties(name, &lf);
    }
}

#[test]
fn messy_fixture_formats_to_golden_snapshot() {
    let dir = repo_root().join("tests/fixtures/fmt");
    let raw = fs::read_to_string(dir.join("01_messy.gembarq")).expect("read messy fixture");
    let lf = raw.replace("\r\n", "\n");
    let formatted = assert_fmt_properties("01_messy", &lf);

    let mut settings = insta::Settings::clone_current();
    settings.set_snapshot_path(dir);
    settings.set_prepend_module_to_snapshot(false);
    settings.bind(|| {
        insta::assert_snapshot!("01_messy", formatted);
    });
}

#[test]
fn one_long_record_shares_the_line_of_its_call() {
    let field = |n: u8| format!("a_field_with_a_long_name_{n}: local.some_other_long_name_{n}");
    let src = format!(
        "app \"A\" version \"0.1.0\" start M\n\nstation M {{\n  events {{\n    on ok.click {{\n      await store.add({{ {}, {} }})\n    }}\n  }}\n}}\n",
        field(1),
        field(2)
    );
    let formatted = assert_fmt_properties("record", &src);
    assert!(formatted.contains("      await store.add({\n        a_field_with"));
    assert!(formatted.contains("_2,\n      })\n"), "{formatted}");
}

#[test]
fn long_lists_of_short_values_fill_their_lines() {
    let days = (1..=31)
        .map(|d| format!("\"{d}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let app = |list: &str| {
        format!(
            "app \"A\" version \"0.1.0\" start M\n\nstation M {{\n  local {{\n    days: List<String> = [{list}]\n  }}\n}}\n"
        )
    };
    let formatted = assert_fmt_properties("days", &app(&days));
    let lines: Vec<&str> = formatted.lines().skip(4).take(4).collect();
    assert_eq!(lines[0], "    days: List<String> = [");
    assert!(lines[1].starts_with("      \"1\", \"2\", ") && lines[1].ends_with("\","));
    assert!(lines[1..].iter().all(|l| l.chars().count() <= 100));
    assert_eq!(lines[3], "    ]");

    // One value on each line stays for long texts, notes between them, and a short list whose
    // author put a comma at its end.
    let long = (1..=9)
        .map(|n| format!("\"Station number {n}\""))
        .collect::<Vec<_>>()
        .join(", ");
    for list in [
        long,
        format!("{days}, // the longest month\n"),
        "\"a\", \"b\",".to_owned(),
    ] {
        let formatted = assert_fmt_properties("one for each line", &app(&list));
        let values = formatted.matches("\",").count();
        assert!(formatted.lines().count() > values + 5, "{formatted}");
    }
}

#[test]
fn format_source_refuses_invalid_syntax() {
    let raw =
        fs::read_to_string(repo_root().join("tests/fixtures/parse/05_error_recovery.gembarq"))
            .expect("read broken fixture");
    assert!(format_source(&raw).is_err());
}

#[test]
fn format_node_formats_subtree_at_given_indent() {
    let src = "app \"Sub\" version \"0.1.0\" start Main\nstation Main {\n  layout {\n    Button#ok(text:\"Save\",variant:Variant.Primary)\n  }\n}\n";
    let parsed = parse(src);
    assert!(parsed.is_ok());
    let widget = parsed
        .syntax()
        .descendants()
        .find(|n| n.kind() == SyntaxKind::WIDGET)
        .expect("widget node");

    let formatted = format_node(&widget, 2);
    assert_eq!(
        formatted,
        "Button#ok(text: \"Save\", variant: Variant.Primary)"
    );

    // Ensure no leading indent is added to first line, while inner lines respect base_indent=2 (4 spaces)
    let long_src = "app \"Sub\" version \"0.1.0\" start Main\nstation Main {\n  layout {\n    StatusBanner#b(span:12,size:Size.Giant,text:\"Hello\",tone:match local.p{A=>Tone.Info,B=>Tone.Danger,})\n  }\n}\n";
    let parsed_long = parse(long_src);
    let long_widget = parsed_long
        .syntax()
        .descendants()
        .find(|n| n.kind() == SyntaxKind::WIDGET)
        .expect("long widget");
    let formatted_long = format_node(&long_widget, 2);
    assert!(formatted_long.starts_with("StatusBanner#b(\n      span: 12,"));
    assert!(formatted_long.ends_with("\n    )"));

    // Sanity check no stray tokens lost
    let reparsed_count = parsed
        .syntax()
        .descendants_with_tokens()
        .filter(|el| matches!(el, NodeOrToken::Token(_)))
        .count();
    assert!(reparsed_count > 0);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn formatter_is_idempotent_and_preserves_comments_under_whitespace_noise(
        sp1 in "[ \t]{1,5}",
        sp2 in "[ \t]{0,4}",
        nl1 in "\n{1,4}",
        nl2 in "(\r\n|\n){1,3}",
        use_semi in any::<bool>(),
        comment_text in "[a-zA-Z0-9 _-]{1,20}",
    ) {
        let semi = if use_semi { ";" } else { "" };
        let src = format!(
            "/// doc {comment_text}\napp{sp1}\"P\"{sp1}version{sp1}\"1\"{sp1}start{sp1}M{nl1}station{sp1}M{sp1}{{{nl2}// cmt {comment_text}\nlocal{sp1}{{{nl1}x:{sp2}Int{sp2}={sp2}1{sp2}+{sp2}2{semi} // eol {comment_text}\n}}{nl1}}}\n"
        );
        let once = assert_fmt_properties("proptest", &src);
        let twice = format_source(&once).expect("reformat");
        prop_assert_eq!(once, twice);
    }
}

/// A-68: one text per line, comments stay, and an empty block stays on one line.
#[test]
fn languages_are_formatted_one_text_per_line() {
    let src = "app \"A\" version \"0.1.0\" start Main\nlanguage   th{ \"Save\"=\"บันทึก\";\"Go\"   = \"ไป\" // later\n\n // ask\n\"No\"=\"\"}\nlanguage pt_BR {\n}\nstation Main {}\n";
    let out = assert_fmt_properties("languages", src);
    assert!(
        out.contains("language th {\n  \"Save\" = \"บันทึก\"\n  \"Go\" = \"ไป\" // later\n\n  // ask\n  \"No\" = \"\"\n}\n"),
        "{out}"
    );
    assert!(out.contains("language pt_BR {}\n"), "{out}");
}
