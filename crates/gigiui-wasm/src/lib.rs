//! WebAssembly facade over `gigiui-syntax`, `gigiui-sema`, `gigiui-ir`, `gigiui-behaviors`,
//! and `gigiui-edit` for GIGI Studio's Web Worker (RFC-001 §8.3, §13.3).
//!
//! - **PR-06:** Compiler exports (`parse_json`, `format_json`, `check_json`, `build_json`,
//!   `ir_schema_json`, `descriptors_json`, `versions_json`).
//! - **PR-13:** Incremental `Engine` / `EditCommand` exports.

use gigiui_behaviors::DescriptorRegistry;
use gigiui_ir::IrApp;
use gigiui_sema::{Diagnostic, FixIt, Label, Severity};
use gigiui_syntax::{SyntaxError, TextRange};
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// Returns `(ir_version, edit_lang_version)` exposed by the Studio engine facade.
#[must_use]
pub fn studio_engine_versions() -> (u32, u32) {
    let (ir_version, _) = gigiui_ir::ir_pipeline_versions();
    let edit_lang = gigiui_edit::edit_engine_lang_version();
    (ir_version, edit_lang)
}

#[derive(Debug, Serialize)]
struct VersionsPayload {
    lang_version: u32,
    ir_version: u32,
    behavior_count: usize,
    edit_lang_version: u32,
}

#[derive(Debug, Serialize)]
struct SyntaxErrorDto {
    start: u32,
    end: u32,
    message: String,
}

#[derive(Debug, Serialize)]
struct LabelDto {
    start: u32,
    end: u32,
    message: String,
}

#[derive(Debug, Serialize)]
struct FixItDto {
    title: String,
    start: u32,
    end: u32,
    replacement: String,
}

#[derive(Debug, Serialize)]
struct DiagnosticDto {
    code: &'static str,
    severity: &'static str,
    start: u32,
    end: u32,
    message: String,
    labels: Vec<LabelDto>,
    fixits: Vec<FixItDto>,
}

#[derive(Debug, Serialize)]
struct ParsePayload {
    ok: bool,
    syntax_errors: Vec<SyntaxErrorDto>,
    cst_dump: String,
}

#[derive(Debug, Serialize)]
struct FormatPayload {
    ok: bool,
    formatted: Option<String>,
    syntax_errors: Vec<SyntaxErrorDto>,
}

#[derive(Debug, Serialize)]
struct CheckPayload {
    ok: bool,
    error_count: usize,
    warning_count: usize,
    syntax_errors: Vec<SyntaxErrorDto>,
    diagnostics: Vec<DiagnosticDto>,
}

#[derive(Debug, Serialize)]
struct BuildPayload {
    ok: bool,
    syntax_errors: Vec<SyntaxErrorDto>,
    diagnostics: Vec<DiagnosticDto>,
    ir: Option<IrApp>,
    canonical_json: Option<String>,
    digest: Option<String>,
}

fn range_u32(r: TextRange) -> (u32, u32) {
    (u32::from(r.start()), u32::from(r.end()))
}

fn map_syntax_errors(errors: &[SyntaxError]) -> Vec<SyntaxErrorDto> {
    errors
        .iter()
        .map(|e| {
            let (start, end) = range_u32(e.range);
            SyntaxErrorDto {
                start,
                end,
                message: e.message.clone(),
            }
        })
        .collect()
}

fn map_label(l: &Label) -> LabelDto {
    let (start, end) = range_u32(l.range);
    LabelDto {
        start,
        end,
        message: l.message.clone(),
    }
}

fn map_fixit(f: &FixIt) -> FixItDto {
    let (start, end) = range_u32(f.range);
    FixItDto {
        title: f.title.clone(),
        start,
        end,
        replacement: f.replacement.clone(),
    }
}

fn map_diagnostics(diags: &[Diagnostic]) -> Vec<DiagnosticDto> {
    diags
        .iter()
        .map(|d| {
            let (start, end) = range_u32(d.range);
            DiagnosticDto {
                code: d.code.as_str(),
                severity: match d.severity {
                    Severity::Error => "error",
                    Severity::Warning => "warning",
                },
                start,
                end,
                message: d.message.clone(),
                labels: d.labels.iter().map(map_label).collect(),
                fixits: d.fixits.iter().map(map_fixit).collect(),
            }
        })
        .collect()
}

/// Returns JSON version metadata for the compiled WASM toolchain.
#[wasm_bindgen]
#[must_use]
pub fn versions_json() -> String {
    let (ir_version, lang_version) = gigiui_ir::ir_pipeline_versions();
    let (_, behavior_count) = gigiui_sema::sema_capabilities();
    let payload = VersionsPayload {
        lang_version,
        ir_version,
        behavior_count,
        edit_lang_version: gigiui_edit::edit_engine_lang_version(),
    };
    serde_json::to_string(&payload).expect("versions serialize")
}

/// Parses `.gigiui` source text and returns `{ ok, syntax_errors, cst_dump }` as JSON.
#[wasm_bindgen]
#[must_use]
pub fn parse_json(source: &str) -> String {
    let parsed = gigiui_syntax::parse(source);
    let payload = ParsePayload {
        ok: parsed.is_ok(),
        syntax_errors: map_syntax_errors(parsed.errors()),
        cst_dump: parsed.dump_cst(),
    };
    serde_json::to_string(&payload).expect("parse payload serializes")
}

/// Formats `.gigiui` source text using the canonical CST formatter and returns JSON.
#[wasm_bindgen]
#[must_use]
pub fn format_json(source: &str) -> String {
    let payload = match gigiui_syntax::format_source(source) {
        Ok(formatted) => FormatPayload {
            ok: true,
            formatted: Some(formatted),
            syntax_errors: Vec::new(),
        },
        Err(errors) => FormatPayload {
            ok: false,
            formatted: None,
            syntax_errors: map_syntax_errors(&errors),
        },
    };
    serde_json::to_string(&payload).expect("format payload serializes")
}

/// Runs full parse + semantic + type/exhaustiveness/API/lifecycle checking and returns JSON.
#[wasm_bindgen]
#[must_use]
pub fn check_json(source: &str) -> String {
    let parsed = gigiui_syntax::parse(source);
    if !parsed.is_ok() {
        let payload = CheckPayload {
            ok: false,
            error_count: parsed.errors().len(),
            warning_count: 0,
            syntax_errors: map_syntax_errors(parsed.errors()),
            diagnostics: Vec::new(),
        };
        return serde_json::to_string(&payload).expect("check payload serializes");
    }

    let sema = gigiui_sema::analyze(&parsed);
    let payload = CheckPayload {
        ok: sema.is_ok(),
        error_count: sema.error_count(),
        warning_count: sema.warning_count(),
        syntax_errors: Vec::new(),
        diagnostics: map_diagnostics(&sema.diagnostics),
    };
    serde_json::to_string(&payload).expect("check payload serializes")
}

/// Compiles `.gigiui` source text into canonical IR JSON + BLAKE3 digest and returns JSON.
#[wasm_bindgen]
#[must_use]
pub fn build_json(source: &str, source_file: &str) -> String {
    let res = gigiui_ir::compile(source, source_file);
    let payload = BuildPayload {
        ok: res.is_ok(),
        syntax_errors: map_syntax_errors(&res.syntax_errors),
        diagnostics: map_diagnostics(&res.diagnostics),
        ir: res.ir,
        canonical_json: res.canonical_json,
        digest: res.digest,
    };
    serde_json::to_string(&payload).expect("build payload serializes")
}

/// Returns the Draft-07 JSON Schema for `IrApp` (`ir_version: 1`) as JSON.
#[wasm_bindgen]
#[must_use]
pub fn ir_schema_json() -> String {
    gigiui_ir::ir_json_schema_pretty()
}

/// Returns the built-in v1 behavior & widget descriptor catalog as JSON.
#[wasm_bindgen]
#[must_use]
pub fn descriptors_json() -> String {
    let catalog = DescriptorRegistry::builtin().to_catalog();
    serde_json::to_string(&catalog).expect("descriptor catalog serializes")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_studio_engine_versions() {
        assert_eq!(studio_engine_versions(), (1, 1));
        let v: serde_json::Value = serde_json::from_str(&versions_json()).unwrap();
        assert_eq!(v["ir_version"], 1);
        assert_eq!(v["lang_version"], 1);
        assert_eq!(v["behavior_count"], 8);
    }

    #[test]
    fn parse_format_check_build_roundtrip() {
        let src = "app \"Demo\" version \"0.1.0\" start Main\nstation Main {}\n";
        let p: serde_json::Value = serde_json::from_str(&parse_json(src)).unwrap();
        assert_eq!(p["ok"], true);

        let f: serde_json::Value = serde_json::from_str(&format_json(src)).unwrap();
        assert_eq!(f["ok"], true);
        assert!(f["formatted"].as_str().unwrap().contains("station Main"));

        let c: serde_json::Value = serde_json::from_str(&check_json(src)).unwrap();
        assert_eq!(c["ok"], true);
        assert_eq!(c["error_count"], 0);

        let b: serde_json::Value = serde_json::from_str(&build_json(src, "demo.gigiui")).unwrap();
        assert_eq!(b["ok"], true);
        assert_eq!(b["ir"]["ir_version"], 1);
        assert!(b["digest"].as_str().unwrap().starts_with("blake3:"));

        let schema: serde_json::Value = serde_json::from_str(&ir_schema_json()).unwrap();
        assert_eq!(schema["title"], "IrApp");

        let desc: serde_json::Value = serde_json::from_str(&descriptors_json()).unwrap();
        assert!(desc["behaviors"]["Timer"].is_object());
        assert!(desc["widgets"]["DataTable"].is_object());
    }
}
