//! The languages of an app for Studio (A-68): which texts it shows, their translations, and
//! writing them back.

use gembarq_behaviors::DescriptorRegistry;
use gembarq_sema::hir::{HirApp, TextPart};
use gembarq_sema::texts::{needs_translation, shown_texts};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Translations into one language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct LanguageView {
    /// Language code (`th`, `pt-BR`).
    pub code: String,
    /// Translated texts in file order.
    pub texts: Vec<TranslationView>,
}

/// One translated text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TranslationView {
    /// The text, as in [`TextView::key`].
    pub key: String,
    /// The text to read, as in [`TextView::text`].
    pub text: String,
    /// The translation as people type it: `{1}` is a value, other braces are themselves.
    pub translation: String,
}

/// A text operators can read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TextView {
    /// What its translations are found by.
    pub key: String,
    /// The text to read, with `{1}`, `{2}` for its values.
    pub text: String,
    /// The first screen that shows it; none for messages of the whole app.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station: Option<String>,
    /// A language is complete only with this text. Codes, and texts that are kept in a value
    /// first, may do without.
    pub needed: bool,
}

/// The texts of an app, each once.
pub(crate) fn texts(hir: &HirApp) -> Vec<TextView> {
    shown_texts(hir, DescriptorRegistry::builtin())
        .into_iter()
        .map(|t| TextView {
            text: readable(&t.key),
            station: t.station.map(|s| hir.stations[s].name.clone()),
            needed: needs_translation(&t),
            key: t.key,
        })
        .collect()
}

/// The translations of an app.
pub(crate) fn languages(hir: &HirApp) -> Vec<LanguageView> {
    hir.languages
        .iter()
        .map(|l| LanguageView {
            code: l.code.clone(),
            texts: l
                .texts
                .iter()
                .map(|t| TranslationView {
                    key: t.key.clone(),
                    text: readable(&t.key),
                    translation: t
                        .parts
                        .iter()
                        .map(|p| match p {
                            TextPart::Lit(s) => s.clone(),
                            TextPart::Value(n) => format!("{{{n}}}"),
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect()
}

/// A key as people read it: without escapes and doubled braces.
fn readable(key: &str) -> String {
    let mut out = String::new();
    let mut chars = key.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => {}
                Some('u') => {
                    let code: String = chars.by_ref().take_while(|c| *c != '}').collect();
                    let code = code.trim_start_matches('{');
                    out.extend(u32::from_str_radix(code, 16).ok().and_then(char::from_u32));
                }
                Some(other) => out.push(other),
                None => {}
            },
            '{' | '}' if chars.peek() == Some(&c) => {
                chars.next();
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out
}

/// What people type, as the source between the quotes. `{1}` stays a value.
pub(crate) fn text_src(typed: &str) -> String {
    let mut out = String::new();
    let mut rest = typed;
    while let Some(c) = rest.chars().next() {
        if c == '{'
            && let Some(end) = rest.find('}')
            && end > 1
            && rest[1..end].chars().all(|d| d.is_ascii_digit())
        {
            out.push_str(&rest[..=end]);
            rest = &rest[end + 1..];
            continue;
        }
        match c {
            '{' => out.push_str("{{"),
            '}' => out.push_str("}}"),
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => {}
            _ => out.push(c),
        }
        rest = &rest[c.len_utf8()..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_text_survives_the_way_to_the_file_and_back() {
        for typed in ["บันทึก {1}", "a \"b\" \\ {x} }{", "two\nlines", "{2} of {1}"] {
            assert_eq!(readable(&text_src(typed)), typed);
        }
        assert_eq!(text_src("{x} {1}"), "{{x}} {1}");
    }
}
