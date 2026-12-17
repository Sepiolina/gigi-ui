//! Semantic analysis, HIR, station isolation, `writable_by`, and type checking for `.gigiui`.
//!
//! - **PR-04:** HIR arenas & IDs, scope/name resolution, station isolation rules R1–R6
//!   (`E1101`–`E1106`), and `writable_by` write guards R7 (`E1201`–`E1202`).
//! - **PR-05:** Bidirectional type checker, exhaustiveness, API & lifecycle checks.

pub mod arena;
pub mod builtins;
pub mod diag;
pub mod hir;
mod lower;

use gigiui_behaviors::DescriptorRegistry;
use gigiui_syntax::Parse;

pub use crate::diag::{Diagnostic, DiagnosticCode, FixIt, Label, Severity, render_diagnostics};
pub use crate::hir::HirApp;

/// Result of running semantic analysis on a parsed `.gigiui` file.
#[derive(Debug, Clone)]
pub struct SemaResult {
    /// Arena-allocated, name-resolved HIR.
    pub hir: HirApp,
    /// All semantic diagnostics (errors and warnings).
    pub diagnostics: Vec<Diagnostic>,
}

impl SemaResult {
    /// Returns `true` if there are zero [`Severity::Error`] diagnostics.
    #[must_use]
    pub fn is_ok(&self) -> bool {
        !self
            .diagnostics
            .iter()
            .any(|d| d.severity == Severity::Error)
    }
}

/// Lowers a parsed `.gigiui` CST to HIR, resolves all scopes/names, and verifies station
/// isolation & `writable_by` write guards (RFC-001 §6.2–6.3).
#[must_use]
pub fn analyze(parsed: &Parse) -> SemaResult {
    analyze_with_registry(parsed, DescriptorRegistry::builtin())
}

/// Runs semantic analysis against a custom [`DescriptorRegistry`] (useful for testing plugins).
#[must_use]
pub fn analyze_with_registry(parsed: &Parse, registry: &'static DescriptorRegistry) -> SemaResult {
    let file = parsed.tree();
    let mut lowerer = lower::Lowerer::new(registry);
    lowerer.lower_file(&file);
    SemaResult {
        hir: lowerer.hir,
        diagnostics: lowerer.diagnostics,
    }
}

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

    #[test]
    fn minimal_app_analyzes_cleanly() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n";
        let parsed = gigiui_syntax::parse(src);
        assert!(parsed.is_ok());
        let res = analyze(&parsed);
        assert!(res.is_ok(), "unexpected diags: {:?}", res.diagnostics);
        assert!(res.hir.start_station.is_some());
    }
}
