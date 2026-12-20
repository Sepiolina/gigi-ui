//! Versioned IR representation, RFC 8785 JCS canonicalization, JSON Schema export,
//! and HIR → IR lowering for `gembarq` (RFC-001 §7.1, D-25).

pub mod jcs;
pub mod lower;
pub mod schema;

use gembarq_behaviors::DescriptorRegistry;
use gembarq_sema::{Diagnostic, SemaResult};
use gembarq_syntax::SyntaxError;
use schemars::schema_for;
use serde_json::Value;

pub use crate::jcs::{JcsError, blake3_digest, to_jcs, to_jcs_value};
pub use crate::lower::LowerError;
pub use crate::schema::*;

/// Current IR schema version emitted by `gembarq-c`.
pub const IR_VERSION: u32 = 1;

/// Returns `(ir_version, lang_version)` for the active compiler pipeline.
#[must_use]
pub fn ir_pipeline_versions() -> (u32, u32) {
    let (lang_version, _) = gembarq_sema::sema_capabilities();
    (IR_VERSION, lang_version)
}

/// Complete result of compiling a `.gembarq` source string all the way to IR.
#[derive(Debug, Clone)]
pub struct CompileResult {
    /// Syntax parse errors (non-empty disables IR generation).
    pub syntax_errors: Vec<SyntaxError>,
    /// Semantic diagnostics (errors and warnings).
    pub diagnostics: Vec<Diagnostic>,
    /// Compiled IR if parsing and semantic analysis had zero errors.
    pub ir: Option<IrApp>,
    /// Canonical JCS JSON string of `ir` (when `ir` is `Some`).
    pub canonical_json: Option<String>,
    /// Canonical `blake3:<hex>` digest of `canonical_json` (when `ir` is `Some`).
    pub digest: Option<String>,
}

impl CompileResult {
    /// Returns `true` if compilation produced a valid IR with zero errors.
    #[must_use]
    pub fn is_ok(&self) -> bool {
        self.ir.is_some()
    }
}

/// Parses, type-checks, and lowers a `.gembarq` source string into canonical IR + digest.
#[must_use]
pub fn compile(source: &str, source_file: &str) -> CompileResult {
    compile_with_registry(source, source_file, DescriptorRegistry::builtin())
}

/// Compiles against a custom [`DescriptorRegistry`].
#[must_use]
pub fn compile_with_registry(
    source: &str,
    source_file: &str,
    registry: &'static DescriptorRegistry,
) -> CompileResult {
    let parsed = gembarq_syntax::parse(source);
    let syntax_errors = parsed.errors().to_vec();
    if !syntax_errors.is_empty() {
        return CompileResult {
            syntax_errors,
            diagnostics: Vec::new(),
            ir: None,
            canonical_json: None,
            digest: None,
        };
    }

    let sema = gembarq_sema::analyze_with_registry(&parsed, registry);
    let diagnostics = sema.diagnostics.clone();
    if !sema.is_ok() {
        return CompileResult {
            syntax_errors,
            diagnostics,
            ir: None,
            canonical_json: None,
            digest: None,
        };
    }

    match lower(&sema, source_file, registry) {
        Ok(ir) => {
            let canonical_json = to_canonical_json(&ir).expect("IR must be valid JCS JSON");
            let digest = blake3_digest(canonical_json.as_bytes());
            CompileResult {
                syntax_errors,
                diagnostics,
                ir: Some(ir),
                canonical_json: Some(canonical_json),
                digest: Some(digest),
            }
        }
        Err(_) => CompileResult {
            syntax_errors,
            diagnostics,
            ir: None,
            canonical_json: None,
            digest: None,
        },
    }
}

/// Lowers an already-analyzed [`SemaResult`] into an [`IrApp`].
pub fn lower(
    sema: &SemaResult,
    source_file: &str,
    registry: &'static DescriptorRegistry,
) -> Result<IrApp, LowerError> {
    lower::lower(sema, source_file, registry)
}

/// Serializes an [`IrApp`] to deterministic RFC 8785 canonical JSON (JCS).
pub fn to_canonical_json(ir: &IrApp) -> Result<String, JcsError> {
    to_jcs(ir)
}

/// Computes the deterministic `blake3:<hex>` digest of an [`IrApp`]'s canonical JCS bytes.
pub fn ir_digest(ir: &IrApp) -> Result<String, JcsError> {
    let json = to_canonical_json(ir)?;
    Ok(blake3_digest(json.as_bytes()))
}

/// Generates the Draft-07 JSON Schema for [`IrApp`] (`ir_version: 1`).
#[must_use]
pub fn ir_json_schema() -> Value {
    let root = schema_for!(IrApp);
    serde_json::to_value(&root).expect("schemars RootSchema serializes to JSON")
}

/// Returns a deterministic pretty-printed JSON Schema string (2-space indent, trailing LF).
#[must_use]
pub fn ir_json_schema_pretty() -> String {
    let mut s =
        serde_json::to_string_pretty(&ir_json_schema()).expect("JSON schema serializes cleanly");
    s.push('\n');
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_ir_and_lang_versions() {
        assert_eq!(ir_pipeline_versions(), (1, 1));
    }

    #[test]
    fn compiles_minimal_app_deterministically() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n";
        let res = compile(src, "demo.gembarq");
        assert!(res.is_ok(), "unexpected errors: {:?}", res.diagnostics);
        let ir = res.ir.as_ref().unwrap();
        assert_eq!(ir.ir_version, 1);
        assert_eq!(ir.app.name, "Demo");
        assert_eq!(ir.app.start_station, 0);
        assert_eq!(ir.source_map.file, "demo.gembarq");
        assert!(res.digest.as_ref().unwrap().starts_with("blake3:"));
        // Windows backslash path normalizes to identical digest.
        let res_win = compile(src, "examples\\demo.gembarq");
        let res_unix = compile(src, "examples/demo.gembarq");
        assert_eq!(res_win.digest, res_unix.digest);
    }

    #[test]
    fn tags_arithmetic_with_checked_numeric_kind() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\n\
                   global {\n  f: Float = 10.0 / 4.0\n  m: Float = 7 / 2.0\n  i: Int = 7 / 2\n  b: Bool = 1 < 2\n}\n\
                   station Main {}\n";
        let res = compile(src, "demo.gembarq");
        assert!(res.is_ok(), "unexpected errors: {:?}", res.diagnostics);
        let ir = res.ir.as_ref().unwrap();
        let numeric = |name: &str| {
            let global = ir.globals.iter().find(|g| g.name == name).unwrap();
            match &global.init {
                IrExpr::BinOp { numeric, .. } => *numeric,
                other => panic!("expected bin_op for {name}, got {other:?}"),
            }
        };
        assert_eq!(numeric("f"), Some(IrNumericKind::Float));
        assert_eq!(numeric("m"), Some(IrNumericKind::Float));
        assert_eq!(numeric("i"), Some(IrNumericKind::Int));
        assert_eq!(numeric("b"), None);
    }

    #[test]
    fn exports_valid_json_schema() {
        let schema = ir_json_schema();
        assert_eq!(schema["title"], "IrApp");
        assert!(schema["properties"]["ir_version"].is_object());
        assert!(schema["definitions"]["IrExpr"].is_object());
    }
}
