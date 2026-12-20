//! Property-based tests verifying lossless round-trip (`print(parse(x)) == x`) and
//! panic-free resilient recovery on arbitrary strings, token soups, and mutated reference apps.

use std::fs;
use std::path::PathBuf;

use proptest::prelude::*;

fn load_example(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .join("examples")
        .join(name);
    fs::read_to_string(path).expect("read example")
}

const TOKEN_PIECES: &[&str] = &[
    "app",
    "version",
    "start",
    "station",
    "local",
    "global",
    "config",
    "api",
    "behaviors",
    "events",
    "layout",
    "enum",
    "type",
    "on",
    "as",
    "when",
    "else",
    "is",
    "set",
    "reset",
    "let",
    "goto",
    "wait",
    "stop",
    "for",
    "in",
    "match",
    "if",
    "then",
    "and",
    "or",
    "not",
    "await",
    "true",
    "false",
    "none",
    "change",
    "writable_by",
    "drop_if_busy",
    "cancel_previous",
    "queue",
    "GET",
    "POST",
    "multipart",
    "@app",
    "foo",
    "_",
    "123",
    "3.14",
    "5s",
    "1m30s",
    "0xFF",
    "\"",
    "\\n",
    "\\u{41}",
    "\\q",
    "{{",
    "}}",
    "{",
    "}",
    "(",
    ")",
    "[",
    "]",
    ",",
    ":",
    ";",
    ".",
    "..",
    "..=",
    "#",
    "@",
    "?",
    "??",
    "=",
    "==",
    "!=",
    "!",
    "<",
    "<=",
    ">",
    ">=",
    "+",
    "+=",
    "-",
    "-=",
    "*",
    "/",
    "%",
    "->",
    "=>",
    "|",
    "// comment",
    "/// doc",
    "/* block */",
    "/*",
    " ",
    "\t",
    "\n",
    "\r\n",
    "ไทย",
];

fn token_soup_strategy() -> impl Strategy<Value = String> {
    prop::collection::vec(prop::sample::select(TOKEN_PIECES), 0..80)
        .prop_map(|parts| parts.concat())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn arbitrary_unicode_roundtrips_without_panic(input in ".*") {
        let parsed = gembarq_syntax::parse(&input);
        prop_assert_eq!(parsed.text(), input);
    }

    #[test]
    fn token_soup_roundtrips_without_panic(input in token_soup_strategy()) {
        let parsed = gembarq_syntax::parse(&input);
        prop_assert_eq!(parsed.text(), input);
    }

    #[test]
    fn mutated_reference_apps_roundtrip_without_panic(
        app_idx in 0usize..2,
        ops in prop::collection::vec((0usize..10_000, 0usize..64, prop::sample::select(TOKEN_PIECES)), 1..8),
    ) {
        let base = if app_idx == 0 {
            load_example("mes_station_rest.gembarq")
        } else {
            load_example("tool_batch_processor.gembarq")
        };

        let mut mutated = base;
        for (raw_pos, del_chars, insert) in ops {
            let char_boundaries: Vec<usize> = mutated
                .char_indices()
                .map(|(i, _)| i)
                .chain(std::iter::once(mutated.len()))
                .collect();
            let start_idx = raw_pos % char_boundaries.len();
            let end_idx = (start_idx + (del_chars % 16)).min(char_boundaries.len() - 1);
            let start_byte = char_boundaries[start_idx];
            let end_byte = char_boundaries[end_idx];
            mutated.replace_range(start_byte..end_byte, insert);
        }

        let parsed = gembarq_syntax::parse(&mutated);
        prop_assert_eq!(parsed.text(), mutated);
    }
}

#[test]
fn deep_nesting_does_not_stack_overflow() {
    for (open, close, count) in [
        ("(", ")", 400),
        ("[", "]", 400),
        ("{", "}", 400),
        ("\"{", "}\"", 250),
    ] {
        let mut s = String::from(
            "app \"Deep\" version \"0.1.0\" start Main\nstation Main { local { x: Int = ",
        );
        for _ in 0..count {
            s.push_str(open);
        }
        s.push('1');
        for _ in 0..count {
            s.push_str(close);
        }
        s.push_str(" } }\n");
        let parsed = gembarq_syntax::parse(&s);
        assert_eq!(parsed.text(), s);
    }
}
