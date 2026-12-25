//! The language the engine's words are in (A-69).
//!
//! Studio shows triggers, conditions, diagrams and test steps as the engine words them. The
//! English text is the name of its translation, with `{1}`, `{2}` for the values in it, and
//! Studio hands over its catalog ([`crate::Engine::set_texts`]); this crate knows no other
//! language. Whatever a file or a terminal gets (generated docs, `gembarq-c`, `gembarq-test`) is
//! written without a catalog, so it stays the same everywhere.
//!
//! Texts are written as `say!("When {1} changes", place)`. One that is picked first and filled in
//! later is marked with `text!("{1} is empty")`. A test in Studio reads both from these sources
//! and checks that every catalog has them.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// English texts and their translations.
pub type Texts = HashMap<String, String>;

thread_local! {
    static TEXTS: RefCell<Rc<Texts>> = RefCell::new(Rc::default());
}

/// Runs `f` with every text in the language of `texts`.
pub(crate) fn speaking<T>(texts: &Rc<Texts>, f: impl FnOnce() -> T) -> T {
    /// Goes back to the language before, also after a panic.
    struct Back(Rc<Texts>);
    impl Drop for Back {
        fn drop(&mut self) {
            TEXTS.with(|t| t.replace(self.0.clone()));
        }
    }
    let _back = Back(TEXTS.with(|t| t.replace(texts.clone())));
    f()
}

/// Whether the texts are the English ones.
pub(crate) fn in_english() -> bool {
    TEXTS.with(|t| t.borrow().is_empty())
}

/// The translation of `text`, with its `{1}`, `{2}` still in it.
pub(crate) fn phrase(text: &str) -> String {
    TEXTS.with(|t| {
        t.borrow()
            .get(text)
            .map_or(text, String::as_str)
            .to_string()
    })
}

/// A letter of a script that is written without spaces: Thai, Lao, Burmese, Khmer, kana and Han.
fn is_unspaced(c: char) -> bool {
    matches!(c, '\u{0e01}'..='\u{0eff}' | '\u{1000}'..='\u{109f}' | '\u{1780}'..='\u{17ff}' | '\u{3040}'..='\u{30ff}' | '\u{4e00}'..='\u{9fff}')
}

/// The translation of `text` with its values filled in.
pub(crate) fn fill(text: &str, values: &[&str]) -> String {
    fill_slots(text, |slot| {
        let n: usize = slot.parse().ok()?;
        values.get(n.checked_sub(1)?).map(ToString::to_string)
    })
}

/// The translation of `text` with what `value` gives for each `{…}` in it; one that it does not
/// know stays as it is.
pub(crate) fn fill_slots(text: &str, value: impl Fn(&str) -> Option<String>) -> String {
    let text = phrase(text);
    let mut out = String::with_capacity(text.len() + 32);
    let mut rest = text.as_str();
    while let Some((words, tail)) = rest.split_once('{') {
        out.push_str(words);
        let filled = tail
            .split_once('}')
            .and_then(|(slot, after)| Some((value(slot)?, after)));
        if let Some((value, after)) = filled {
            // A translation has a space in front of a value such as `sign in`. It goes between two
            // letters of a script without spaces (`i18n/index.ts` in Studio does the same).
            let unspaced = |o: &str| o.ends_with(is_unspaced);
            if value.starts_with(is_unspaced) && out.strip_suffix(' ').is_some_and(unspaced) {
                out.pop();
            }
            out.push_str(&value);
            rest = after;
        } else {
            out.push('{');
            rest = tail;
        }
    }
    out.push_str(rest);
    out
}

/// A text for the author with its values: `say!("When {1} changes", place)`.
macro_rules! say {
    ($text:literal $(, $value:expr)* $(,)?) => {
        $crate::say::fill($text, &[$(AsRef::<str>::as_ref(&$value)),*])
    };
}

/// Marks a text that is translated and filled in later, with [`fill`].
macro_rules! text {
    ($text:literal) => {
        $text
    };
}

pub(crate) use {say, text};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_without_a_translation_stays_english() {
        assert_eq!(say!("When {1} changes", "the lot"), "When the lot changes");
        assert!(in_english());
    }

    #[test]
    fn a_translation_may_put_its_values_in_another_order() {
        let texts = Rc::new(Texts::from([(
            "the {1} {2}".to_string(),
            "{2} {1} {9} {".to_string(),
        )]));
        let said = speaking(&texts, || say!("the {1} {2}", "sign in", "button"));
        assert_eq!(said, "button sign in {9} {");
        assert!(in_english(), "the language before is back");
    }

    #[test]
    fn scripts_without_spaces_keep_none_in_front_of_a_value() {
        let texts = Rc::new(Texts::from([(
            "When {1} is pressed".to_string(),
            "เมื่อกด {1} แล้ว".to_string(),
        )]));
        let when = |what: &str| speaking(&texts, || say!("When {1} is pressed", what));
        assert_eq!(when("ปุ่ม sign in"), "เมื่อกดปุ่ม sign in แล้ว");
        assert_eq!(when("sign in"), "เมื่อกด sign in แล้ว");
    }

    #[test]
    fn a_value_with_braces_is_not_filled_in_again() {
        assert_eq!(say!("Show message {1}", "\"{1}\""), "Show message \"{1}\"");
    }
}
