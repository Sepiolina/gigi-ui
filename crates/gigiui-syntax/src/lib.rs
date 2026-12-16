//! Lexer, lossless CST, resilient parser, typed AST views, and formatter for `.gigiui`.
//!
//! Implemented in PR-02 (lexer + lossless CST parser) and PR-03 (typed AST + formatter).

/// Supported `.gigiui` language schema version.
pub const LANG_VERSION: u32 = 1;

/// Returns the crate identifier and language version (PR-01 scaffold smoke helper).
#[must_use]
pub fn crate_info() -> (&'static str, u32) {
    ("gigiui-syntax", LANG_VERSION)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_language_version() {
        assert_eq!(crate_info(), ("gigiui-syntax", 1));
    }
}
