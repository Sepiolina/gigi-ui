//! Semantic analysis, HIR, station isolation, `writable_by`, and type checking for `.gigiui`.
//!
//! Implemented in PR-04 (HIR, name resolution, isolation) and PR-05 (type checker, exhaustiveness).

/// Returns the supported language version and number of built-in behaviors known to sema.
#[must_use]
pub fn sema_capabilities() -> (u32, usize) {
    (
        gigiui_syntax::LANG_VERSION,
        gigiui_behaviors::BUILTIN_BEHAVIORS.len(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wires_syntax_and_behaviors() {
        assert_eq!(sema_capabilities(), (1, 8));
    }
}
