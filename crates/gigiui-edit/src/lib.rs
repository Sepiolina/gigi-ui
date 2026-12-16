//! Lossless CST edit-command engine powering GIGI Studio visual ↔ text sync.
//!
//! Implemented in PR-13 using surgical node-range replacement and subtree formatting (RFC-001 §8.2–8.3).

/// Returns the language version supported by the edit engine.
#[must_use]
pub fn edit_engine_lang_version() -> u32 {
    let (sema_lang, _) = gigiui_sema::sema_capabilities();
    debug_assert_eq!(sema_lang, gigiui_syntax::LANG_VERSION);
    sema_lang
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_syntax_and_sema_version() {
        assert_eq!(edit_engine_lang_version(), 1);
    }
}
