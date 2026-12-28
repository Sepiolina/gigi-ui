//! Readable syntax errors (A-36): one error per mistake, and a plain help line for each kind.
//!
//! The parser recovers after an error and often reports follow-on errors at the same spot
//! ("expected newline or ';'", "expected state field declaration", …). They only repeat the first
//! one, so [`primary_errors`] drops `expected …` / `unexpected token …` errors on the line of an
//! earlier error or the next line, and a stray `}` after an earlier error. Lexer errors (bad escapes, stray characters) are
//! independent and are all kept. Once the first error is fixed, a re-check shows anything left.

use crate::SyntaxError;

/// The errors worth showing, in source order, with cascades collapsed.
#[must_use]
pub fn primary_errors<'a>(src: &str, errors: &'a [SyntaxError]) -> Vec<&'a SyntaxError> {
    let mut sorted: Vec<&SyntaxError> = errors.iter().collect();
    sorted.sort_by_key(|e| (e.range.start(), e.range.end()));
    let line_of = |offset: usize| {
        src.as_bytes()[..offset.min(src.len())]
            .iter()
            .filter(|&&b| b == b'\n')
            .count()
    };
    let mut kept: Vec<&SyntaxError> = Vec::new();
    for e in sorted {
        if kept
            .iter()
            .any(|k| k.range == e.range && k.message == e.message)
        {
            continue;
        }
        let line = line_of(usize::from(e.range.start()));
        let follow_on =
            e.message.starts_with("expected") || e.message.starts_with("unexpected token");
        // After an error the parser resyncs: `expected …` errors on that line or the next one,
        // and a stray `}` left over from the broken block, are that recovery, not new mistakes.
        let stray_brace =
            src.get(usize::from(e.range.start())..usize::from(e.range.end())) == Some("}");
        if follow_on
            && kept.iter().any(|k| {
                let at = line_of(usize::from(k.range.start()));
                (at..=at + 1).contains(&line) || stray_brace
            })
        {
            continue;
        }
        kept.push(e);
    }
    kept
}

/// A plain-language hint for a syntax error message, if there is one.
#[must_use]
pub fn syntax_help(message: &str) -> Option<&'static str> {
    let m = message;
    Some(if m.contains(", found the keyword '") {
        "Keywords such as `start`, `title`, `type` or `station` cannot be names. Choose another name, for example `start_btn`, and rename it where it is declared too."
    } else if m == "expected newline or ';'" {
        "Put each statement or field on its own line. If this continues the line before, look for a missing operator or a stray character."
    } else if m == "comparison operators cannot be chained" {
        "Join two comparisons with `and`, for example `1 < x and x < 3`."
    } else if m == "unterminated string literal" {
        "Close the text with `\"` on the same line."
    } else if m.starts_with("unknown escape sequence") {
        "Inside text, `\\` starts an escape: use `\\n`, `\\t`, `\\r`, `\\\"`, `\\\\` or `\\u{41}`. For a plain backslash write `\\\\`."
    } else if m == "expected 'app' header at start of file" {
        "Start the file with a line like `app \"Line 7\" version \"0.1.0\" start Login`."
    } else if m == "duplicate 'app' header" {
        "A file has exactly one `app` line. Remove this one."
    } else if m == "expected top-level declaration" {
        "At the top level you can write `type`, `enum`, `config`, `global`, `api`, `behaviors`, `events` or `station`."
    } else if m == "expected state field declaration" {
        "Write each field as `name: Type = starting value`, one per line."
    } else if m == "expected statement" {
        "A statement starts with `set`, `reset`, `let`, `goto`, `wait`, `stop`, `when`, `match`, `for`, or is an action call like `audio.play(Cue.Pass)`."
    } else if m == "expected expression" || m == "expected expression inside string interpolation" {
        "Write a value here: a literal (`3`, `\"text\"`, `true`, `none`), a field (`local.count`) or a call."
    } else if m == "expected type" {
        "Use a type: `Int`, `Float`, `Bool`, `String`, `Duration`, `Timestamp`, a declared `type` or `enum`, `List<T>`, `Map<String, T>`, or `T?` when it can be empty."
    } else if m == "expected '=', '+=' or '-='" {
        "`set` needs a value, for example `set local.count = 0` or `set local.count += 1`."
    } else if m == "expected 'on' event handler" {
        "Events look like `on sign_in.click { … }` or `on station.enter { … }`."
    } else if m == "expected widget" || m == "expected child widget" {
        "A widget starts with its kind, for example `Button#save(text: \"Save\")` or `Grid(cols: 12) { … }`."
    } else if m == "expected '}' to close string interpolation" {
        "`{` inside text starts a value, for example `\"Hello {local.name}\"`. Close it with `}`, or write `{{` for a plain brace."
    } else if m == "expected 'app' after '@'" || m == "expected station name or '@app'" {
        "`writable_by` lists station names or `@app`, for example `writable_by [Login, @app]`."
    } else if m.starts_with("expected ',' or") {
        "Separate items with commas, and close the list with the bracket it was opened with."
    } else if m == "maximum nesting depth exceeded" {
        "Split this deeply nested code into smaller pieces."
    } else if m == "unterminated block comment" {
        "Close the comment with `*/`."
    } else if m.starts_with("unexpected token") {
        "Look just before this point for a missing or extra bracket, comma or quote."
    } else {
        return None;
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_on_errors_on_a_line_are_dropped() {
        let src = "app \"X\" version \"0.1.0\" start Main\nstation Main {\n  local {\n    a: Bool = 1 < 2 < 3\n    b: String = \"x \\q }\"\n  }\n}\n";
        let parsed = crate::parse(src);
        let all: Vec<_> = parsed.errors().iter().map(|e| e.message.as_str()).collect();
        let kept: Vec<_> = primary_errors(src, parsed.errors())
            .iter()
            .map(|e| e.message.as_str())
            .collect();
        assert!(all.len() > kept.len(), "{all:?}");
        assert_eq!(kept[0], "comparison operators cannot be chained");
        // Both lexer errors on the string line stay.
        assert!(kept.iter().any(|m| m.starts_with("unknown escape")));
        assert!(kept.iter().any(|m| m.starts_with("unescaped '}'")));
        assert!(syntax_help(kept[0]).unwrap().contains("and"));
    }

    #[test]
    fn a_keyword_as_the_name_of_a_value_is_named_once() {
        let kept = |event: &str| {
            let src = format!(
                "app \"X\" version \"0.1.0\" start Main\nstation Main {{\n  events {{\n    on station.enter {{\n      {event}\n    }}\n  }}\n}}\n"
            );
            let parsed = crate::parse(&src);
            primary_errors(&src, parsed.errors())
                .iter()
                .map(|e| e.message.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            kept("match local.x {\n Some(station) => stop\n None => stop\n }"),
            ["expected pattern, found the keyword 'station'"]
        );
        // The text around it is closed, so nothing is said about that.
        assert_eq!(
            kept("toast.info(\"This is {station}, {\"{type}\"} and {1 2}.\")")[0],
            "expected expression, found the keyword 'station'"
        );
        assert!(
            !kept("toast.info(\"This is {station}.\")\ntoast.info(\"{1 2} x\")")
                .iter()
                .any(|m| m.contains("unterminated"))
        );
        assert_eq!(kept("set local.x = \n else"), ["expected expression"]);
    }

    #[test]
    fn keywords_used_as_names_are_named() {
        let src = "app \"X\" version \"0.1.0\" start Main\nstation Main {\n  layout {\n    Button#start(text: \"Go\")\n  }\n  events {\n    on start.click {\n      goto Main\n    }\n  }\n}\n";
        let parsed = crate::parse(src);
        let kept = primary_errors(src, parsed.errors());
        assert_eq!(kept.len(), 1, "{kept:?}");
        assert!(kept[0].message.ends_with("found the keyword 'start'"));
        assert!(
            syntax_help(&kept[0].message)
                .unwrap()
                .contains("cannot be names")
        );
    }
}
