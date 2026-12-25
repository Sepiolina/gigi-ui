//! WebAssembly facade over `gembarq-syntax`, `gembarq-sema`, `gembarq-ir`, `gembarq-behaviors`,
//! and `gembarq-edit` for Gembarq Studio's Web Worker (RFC-001 §8.3, §13.3).
//!
//! - **PR-06:** Compiler exports (`parse_json`, `format_json`, `check_json`, `build_json`,
//!   `ir_schema_json`, `descriptors_json`, `versions_json`).
//! - **PR-13:** [`Engine`] — the stateful edit engine (`open`, `apply_text`, `apply_command`,
//!   `format`, `build`, …) with UTF-16 offsets for JavaScript and CodeMirror (RFC-001 §8.3).

use gembarq_behaviors::DescriptorRegistry;
use gembarq_ir::IrApp;
use gembarq_sema::{Diagnostic, FixIt, Label, Severity};
use gembarq_syntax::{SyntaxError, TextRange};
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// Returns `(ir_version, edit_lang_version)` exposed by the Studio engine facade.
#[must_use]
pub fn studio_engine_versions() -> (u32, u32) {
    let (ir_version, _) = gembarq_ir::ir_pipeline_versions();
    let edit_lang = gembarq_edit::edit_engine_lang_version();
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
    let (ir_version, lang_version) = gembarq_ir::ir_pipeline_versions();
    let (_, behavior_count) = gembarq_sema::sema_capabilities();
    let payload = VersionsPayload {
        lang_version,
        ir_version,
        behavior_count,
        edit_lang_version: gembarq_edit::edit_engine_lang_version(),
    };
    serde_json::to_string(&payload).expect("versions serialize")
}

/// Parses `.gembarq` source text and returns `{ ok, syntax_errors, cst_dump }` as JSON.
#[wasm_bindgen]
#[must_use]
pub fn parse_json(source: &str) -> String {
    let parsed = gembarq_syntax::parse(source);
    let payload = ParsePayload {
        ok: parsed.is_ok(),
        syntax_errors: map_syntax_errors(parsed.errors()),
        cst_dump: parsed.dump_cst(),
    };
    serde_json::to_string(&payload).expect("parse payload serializes")
}

/// Formats `.gembarq` source text using the canonical CST formatter and returns JSON.
#[wasm_bindgen]
#[must_use]
pub fn format_json(source: &str) -> String {
    let payload = match gembarq_syntax::format_source(source) {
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
    let parsed = gembarq_syntax::parse(source);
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

    let sema = gembarq_sema::analyze(&parsed);
    let payload = CheckPayload {
        ok: sema.is_ok(),
        error_count: sema.error_count(),
        warning_count: sema.warning_count(),
        syntax_errors: Vec::new(),
        diagnostics: map_diagnostics(&sema.diagnostics),
    };
    serde_json::to_string(&payload).expect("check payload serializes")
}

/// Compiles `.gembarq` source text into canonical IR JSON + BLAKE3 digest and returns JSON.
#[wasm_bindgen]
#[must_use]
pub fn build_json(source: &str, source_file: &str) -> String {
    let res = gembarq_ir::compile(source, source_file);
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
    gembarq_ir::ir_json_schema_pretty()
}

/// Returns the built-in v1 behavior & widget descriptor catalog as JSON.
#[wasm_bindgen]
#[must_use]
pub fn descriptors_json() -> String {
    let catalog = DescriptorRegistry::builtin().to_catalog();
    serde_json::to_string(&catalog).expect("descriptor catalog serializes")
}

/// Stateful edit engine for Gembarq Studio's worker (RFC-001 §8.3).
///
/// All offsets (edits, spans, semantic tokens) are **UTF-16 code units**, matching JavaScript
/// strings and CodeMirror. Methods take and return JSON strings whose shapes are the generated
/// `@gembarq/ir-types/edit` types.
#[wasm_bindgen]
pub struct Engine {
    inner: gembarq_edit::Engine,
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

fn rejected_json(reason: gembarq_edit::RejectReason, message: impl Into<String>) -> String {
    serde_json::to_string(&gembarq_edit::Rejected::new(reason, message))
        .expect("rejection serializes")
}

#[wasm_bindgen]
impl Engine {
    /// Creates an engine with UTF-16 offsets.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self {
            inner: gembarq_edit::Engine::new(gembarq_edit::OffsetEncoding::Utf16),
        }
    }

    /// Opens (or re-opens) a document; returns a `Snapshot`.
    pub fn open(&mut self, uri: &str, text: &str) -> String {
        serde_json::to_string(&self.inner.open(uri, text)).expect("snapshot serializes")
    }

    /// Closes a document.
    pub fn close(&mut self, uri: &str) -> bool {
        self.inner.close(uri)
    }

    /// Current text, or `undefined` if the document is not open.
    #[must_use]
    pub fn text(&self, uri: &str) -> Option<String> {
        self.inner.text(uri).map(ToString::to_string)
    }

    /// Current `Snapshot`, or `undefined`.
    #[must_use]
    pub fn snapshot(&self, uri: &str) -> Option<String> {
        self.inner
            .snapshot(uri)
            .map(|s| serde_json::to_string(&s).expect("snapshot serializes"))
    }

    /// Applies `TextEdit[]` JSON from the text view; returns a `TextResult`.
    pub fn apply_text(&mut self, uri: &str, base_version: f64, edits_json: &str) -> String {
        let edits: Vec<gembarq_edit::TextEdit> = match serde_json::from_str(edits_json) {
            Ok(e) => e,
            Err(err) => {
                return rejected_json(
                    gembarq_edit::RejectReason::InvalidTarget,
                    format!("bad edits: {err}"),
                );
            }
        };
        let res = self.inner.apply_text(uri, base_version as u64, &edits);
        serde_json::to_string(&res).expect("text result serializes")
    }

    /// Applies an `EditCommand` JSON; returns a `CommandResult`.
    pub fn apply_command(&mut self, uri: &str, base_version: f64, command_json: &str) -> String {
        let cmd: gembarq_edit::EditCommand = match serde_json::from_str(command_json) {
            Ok(c) => c,
            Err(err) => {
                return rejected_json(
                    gembarq_edit::RejectReason::InvalidTarget,
                    format!("bad command: {err}"),
                );
            }
        };
        let res = self.inner.apply_command(uri, base_version as u64, &cmd);
        serde_json::to_string(&res).expect("command result serializes")
    }

    /// Formatting edits (`TextEdit[]`) for the whole document or a `Span` JSON (`""` = whole);
    /// returns `{ ok: true, edits }` or a rejection.
    pub fn format(&self, uri: &str, range_json: &str) -> String {
        let range = if range_json.trim().is_empty() {
            None
        } else {
            match serde_json::from_str::<gembarq_edit::Span>(range_json) {
                Ok(r) => Some(r),
                Err(err) => {
                    return rejected_json(
                        gembarq_edit::RejectReason::InvalidTarget,
                        format!("bad range: {err}"),
                    );
                }
            }
        };
        match self.inner.format(uri, range) {
            Ok(edits) => serde_json::json!({ "ok": true, "edits": edits }).to_string(),
            Err(r) => serde_json::to_string(&r).expect("rejection serializes"),
        }
    }

    /// Builds the current text into IR (same payload as `build_json`).
    #[must_use]
    pub fn build(&self, uri: &str, source_file: &str) -> Option<String> {
        self.inner.text(uri).map(|t| build_json(t, source_file))
    }

    /// Span JSON of a `NodeRef` JSON, or `undefined` if it no longer resolves.
    #[must_use]
    pub fn resolve(&self, uri: &str, node_json: &str) -> Option<String> {
        let node: gembarq_edit::NodeRef = serde_json::from_str(node_json).ok()?;
        self.inner
            .resolve(uri, &node)
            .map(|s| serde_json::to_string(&s).expect("span serializes"))
    }

    /// `NodeRef` JSON of the innermost addressable node at an offset, or `undefined`.
    #[must_use]
    pub fn node_at(&self, uri: &str, at: u32) -> Option<String> {
        self.inner
            .node_at(uri, at)
            .map(|n| serde_json::to_string(&n).expect("node ref serializes"))
    }

    /// `SymbolInfo` JSON at an offset, or `undefined`.
    #[must_use]
    pub fn symbol_at(&self, uri: &str, at: u32) -> Option<String> {
        self.inner
            .symbol_at(uri, at)
            .map(|s| serde_json::to_string(&s).expect("symbol info serializes"))
    }

    /// `FlowModel` JSON of the current text (A-35), or `undefined`.
    #[must_use]
    pub fn flow(&self, uri: &str) -> Option<String> {
        self.inner
            .flow(uri)
            .map(|m| serde_json::to_string(&m).expect("flow model serializes"))
    }

    /// `DiagramRef[]` JSON: the diagrams the current text has, or `undefined`.
    #[must_use]
    pub fn diagram_index(&self, uri: &str) -> Option<String> {
        self.inner
            .diagram_index(uri)
            .map(|r| serde_json::to_string(&r).expect("diagram refs serialize"))
    }

    /// `Diagram` JSON for an id, with the groups named in `collapsed_json` (a JSON string
    /// array) folded, or `undefined` when the id is unknown. `style` is `modern` (default) or
    /// `official` (A-37).
    #[must_use]
    pub fn diagram(
        &self,
        uri: &str,
        id: &str,
        collapsed_json: &str,
        style: Option<String>,
    ) -> Option<String> {
        self.folded(uri, id, collapsed_json, style.as_deref())
            .map(|d| serde_json::to_string(&d).expect("diagram serializes"))
    }

    /// Mermaid flowchart text for a diagram (same folding as `diagram`), or `undefined`.
    #[must_use]
    pub fn diagram_mermaid(
        &self,
        uri: &str,
        id: &str,
        collapsed_json: &str,
        style: Option<String>,
    ) -> Option<String> {
        self.folded(uri, id, collapsed_json, style.as_deref())
            .map(|d| gembarq_edit::diagram::mermaid(&d))
    }

    /// `DocFile[]` JSON: the Markdown pages `gembarq-c doc` would write for this document.
    /// `mocks` and `tests` are the texts of the files next to it, or empty for none.
    #[must_use]
    pub fn docs(
        &self,
        uri: &str,
        file: &str,
        mocks: &str,
        tests: &str,
        style: Option<String>,
    ) -> Option<String> {
        fn given(t: &str) -> Option<&str> {
            (!t.trim().is_empty()).then_some(t)
        }
        let near = gembarq_edit::docs::DocsNear {
            mocks: given(mocks),
            tests: given(tests),
        };
        self.inner
            .docs(uri, file, near, style_of(style.as_deref()))
            .map(|d| serde_json::to_string(&d).expect("doc files serialize"))
    }

    /// `AppTests` JSON: the tests in the text of `<app>.tests.json`, with each step in words, and
    /// what is wrong with the file (A-66).
    #[must_use]
    pub fn read_tests(&self, text: &str) -> String {
        serde_json::to_string(&self.inner.read_tests(text)).expect("tests serialize")
    }

    /// The `gembarq-c explain` page (Markdown) for a diagnostic code, or `undefined` (A-36).
    #[must_use]
    pub fn explain(&self, code: &str) -> Option<String> {
        gembarq_sema::DiagnosticCode::parse(code)
            .and_then(gembarq_sema::explain::explain)
            .map(str::to_string)
    }

    /// Words events, diagrams and test steps with these translations from now on (A-69): a JSON
    /// object of English texts and their translations, `{}` for English. Send a document's text
    /// again (`apply_text` without edits) for a snapshot with the new words.
    pub fn set_texts(&mut self, texts_json: &str) {
        self.inner
            .set_texts(serde_json::from_str(texts_json).unwrap_or_default());
    }

    /// Semantic token legend (`TokenLegend` JSON).
    #[must_use]
    pub fn legend() -> String {
        serde_json::to_string(&gembarq_edit::Engine::legend()).expect("legend serializes")
    }
}

impl Engine {
    fn folded(
        &self,
        uri: &str,
        id: &str,
        collapsed_json: &str,
        style: Option<&str>,
    ) -> Option<gembarq_edit::Diagram> {
        let d = self.inner.diagram_in(uri, id, style_of(style))?;
        let collapsed: std::collections::BTreeSet<String> =
            serde_json::from_str(collapsed_json).unwrap_or_default();
        Some(if collapsed.is_empty() {
            d
        } else {
            gembarq_edit::diagram::collapse(&d, &collapsed)
        })
    }
}

fn style_of(s: Option<&str>) -> gembarq_edit::diagram::DiagramStyle {
    s.and_then(gembarq_edit::diagram::DiagramStyle::parse)
        .unwrap_or_default()
}

/// JSON Schema of the edit contract (`EditCommand`, `Snapshot`, results, …).
#[wasm_bindgen]
#[must_use]
pub fn edit_schema_json() -> String {
    gembarq_edit::edit_json_schema_pretty()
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
        assert_eq!(
            v["behavior_count"],
            gembarq_behaviors::BUILTIN_BEHAVIORS.len()
        );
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

        let b: serde_json::Value = serde_json::from_str(&build_json(src, "demo.gembarq")).unwrap();
        assert_eq!(b["ok"], true);
        assert_eq!(b["ir"]["ir_version"], 1);
        assert!(b["digest"].as_str().unwrap().starts_with("blake3:"));

        let schema: serde_json::Value = serde_json::from_str(&ir_schema_json()).unwrap();
        assert_eq!(schema["title"], "IrApp");

        let desc: serde_json::Value = serde_json::from_str(&descriptors_json()).unwrap();
        assert!(desc["behaviors"]["Timer"].is_object());
        assert!(desc["widgets"]["DataTable"].is_object());
    }

    #[test]
    fn engine_roundtrip_uses_utf16_offsets() {
        let mut e = Engine::new();
        let src = "app \"ไทย\" version \"0.1.0\" start Main\nstation Main {\n  layout {}\n}\n";
        let snap: serde_json::Value = serde_json::from_str(&e.open("a", src)).unwrap();
        assert_eq!(snap["version"], 0);
        assert_eq!(snap["parseOk"], true);
        let cmd = r#"{"kind":"insert_widget","parent":{"path":"station:Main","version":0},"index":0,"widget":{"kind":"Button","id":"go_btn","props":[{"name":"text","exprSrc":"\"Go\""}]}}"#;
        let res: serde_json::Value = serde_json::from_str(&e.apply_command("a", 0.0, cmd)).unwrap();
        assert_eq!(res["ok"], true, "{res}");
        assert_eq!(res["select"]["path"], "station:Main/layout/#go_btn");
        let edit = &res["edits"][0];
        // `ไทย` is 9 UTF-8 bytes but 3 UTF-16 units: offsets are UTF-16.
        let utf16_from = src.encode_utf16().count() - "{}\n}\n".encode_utf16().count() + 1;
        assert_eq!(edit["from"].as_u64().unwrap() as usize, utf16_from);
        let stale: serde_json::Value =
            serde_json::from_str(&e.apply_command("a", 0.0, cmd)).unwrap();
        assert_eq!(stale["ok"], false);
        assert_eq!(stale["reason"], "stale_version");
        let bad: serde_json::Value =
            serde_json::from_str(&e.apply_command("a", 1.0, "{}")).unwrap();
        assert_eq!(bad["reason"], "invalid_target");
        let built: serde_json::Value =
            serde_json::from_str(&e.build("a", "a.gembarq").unwrap()).unwrap();
        assert_eq!(built["ok"], true);
        assert!(edit_schema_json().contains("EditCommand"));
    }

    #[test]
    fn engine_serves_diagrams() {
        let mut e = Engine::new();
        let src = "app \"D\" version \"0.1.0\" start Main\nstation Main {\n  events {\n    on go.click { goto Main }\n  }\n  view {\n    Button #go \"Go\"\n  }\n}\n";
        e.open("d", src);
        let refs: serde_json::Value = serde_json::from_str(&e.diagram_index("d").unwrap()).unwrap();
        assert_eq!(refs[0]["id"], "map");
        let map: serde_json::Value =
            serde_json::from_str(&e.diagram("d", "map", "[]", None).unwrap()).unwrap();
        assert_eq!(map["kind"], "map");
        assert!(
            e.diagram_mermaid("d", "map", "[]", None)
                .unwrap()
                .starts_with("flowchart LR")
        );
        assert!(e.diagram("d", "nope", "[]", None).is_none());
        let flow: serde_json::Value = serde_json::from_str(&e.flow("d").unwrap()).unwrap();
        assert_eq!(flow["start"], "Main");
        let docs: serde_json::Value =
            serde_json::from_str(&e.docs("d", "app.gembarq", "", "", None).unwrap()).unwrap();
        assert_eq!(docs[0]["name"], "README.md");
        assert!(docs[0]["text"].as_str().unwrap().contains("app.gembarq"));
        // A-37: the official style marks the diagram and draws the event as a yes/no flowchart.
        let ev = refs
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"].as_str().unwrap().starts_with("event:"))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let official: serde_json::Value =
            serde_json::from_str(&e.diagram("d", &ev, "[]", Some("official".into())).unwrap())
                .unwrap();
        assert_eq!(official["style"], "official");
        assert!(
            e.diagram_mermaid("d", &ev, "[]", Some("official".into()))
                .unwrap()
                .contains("\"theme\": \"neutral\"")
        );
    }
}
