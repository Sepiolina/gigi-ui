//! Semantic analysis, HIR, station isolation, `writable_by`, bidirectional type checking,
//! match exhaustiveness, API validation, and lifecycle/concurrency lints for `.gembarq`.
//!
//! - **PR-04:** HIR arenas & IDs, scope/name resolution, station isolation rules R1–R6
//!   (`E1101`–`E1106`), and `writable_by` write guards R7 (`E1201`–`E1202`).
//! - **PR-05:** Bidirectional type checker (`E2001`–`W2030`), Maranget match exhaustiveness
//!   (`E3001` + `FixIt`, `W3002`), API declaration validation (`E2020`–`E2029`, `W2026`, `W2057`), and
//!   lifecycle/concurrency checks (`E4001`–`W4011`).

pub mod arena;
pub mod builtins;
pub mod diag;
mod exhaustiveness;
pub mod explain;
pub mod hir;
pub mod input_flow;
pub mod lint;
mod lower;
mod patterns;
mod settings;
pub mod texts;
mod typeck;
pub mod types;

use gembarq_behaviors::DescriptorRegistry;
use gembarq_syntax::Parse;

pub use crate::diag::{
    Diagnostic, DiagnosticCode, FixIt, Label, Severity, dedupe, render_diagnostics, render_report,
};
pub use crate::hir::HirApp;
pub use crate::settings::parse_duration_ms;
pub use crate::typeck::TypeTable;
pub use crate::types::{BuiltinEnumKind, MAX_SAFE_INT, MIN_SAFE_INT, Ty};

/// Result of running semantic analysis and type checking on a parsed `.gembarq` file.
#[derive(Debug, Clone)]
pub struct SemaResult {
    /// Arena-allocated, name-resolved HIR.
    pub hir: HirApp,
    /// Resolved semantic types for slots, endpoints, and expressions.
    pub types: TypeTable,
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

    /// Returns the number of [`Severity::Error`] diagnostics.
    #[must_use]
    pub fn error_count(&self) -> usize {
        self.diagnostics
            .iter()
            .filter(|d| d.severity == Severity::Error)
            .count()
    }

    /// Returns the number of [`Severity::Warning`] diagnostics.
    #[must_use]
    pub fn warning_count(&self) -> usize {
        self.diagnostics
            .iter()
            .filter(|d| d.severity == Severity::Warning)
            .count()
    }
}

/// Lowers a parsed `.gembarq` CST to HIR, resolves all scopes/names, verifies station
/// isolation & `writable_by` write guards, and runs type/exhaustiveness/API/lifecycle checking.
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
    let mut diagnostics = lowerer.diagnostics;
    let types = typeck::check(&lowerer.hir, registry, &mut diagnostics);
    patterns::check(&lowerer.hir, registry, &mut diagnostics);
    settings::check(&lowerer.hir, registry, &types, &mut diagnostics);
    texts::check(&lowerer.hir, registry, &mut diagnostics);
    lint::check(&lowerer.hir, &mut diagnostics);
    // Source order, then one error per spot (A-36).
    diagnostics.sort_by_key(|d| d.range.start());
    let diagnostics = diag::dedupe(diagnostics);
    SemaResult {
        hir: lowerer.hir,
        types,
        diagnostics,
    }
}

/// Returns the supported language version and number of built-in behaviors known to sema.
#[must_use]
pub fn sema_capabilities() -> (u32, usize) {
    (
        gembarq_syntax::LANG_VERSION,
        gembarq_behaviors::BUILTIN_BEHAVIORS.len(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wires_syntax_and_behaviors() {
        assert_eq!(
            sema_capabilities(),
            (1, gembarq_behaviors::BUILTIN_BEHAVIORS.len())
        );
    }

    #[test]
    fn minimal_app_analyzes_cleanly() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n";
        let parsed = gembarq_syntax::parse(src);
        assert!(parsed.is_ok());
        let res = analyze(&parsed);
        assert!(res.is_ok(), "unexpected diags: {:?}", res.diagnostics);
        assert!(res.hir.start_station.is_some());
    }
}
