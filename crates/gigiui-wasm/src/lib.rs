//! WebAssembly facade over `gigiui-syntax`, `gigiui-sema`, `gigiui-ir`, and `gigiui-edit`
//! for GIGI Studio's Web Worker.
//!
//! `wasm-bindgen` exports are added in PR-06 (compiler) and PR-13 (edit engine).

/// Returns `(ir_version, edit_lang_version)` exposed by the Studio engine facade.
#[must_use]
pub fn studio_engine_versions() -> (u32, u32) {
    let (ir_version, _) = gigiui_ir::ir_pipeline_versions();
    let edit_lang = gigiui_edit::edit_engine_lang_version();
    (ir_version, edit_lang)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_studio_engine_versions() {
        assert_eq!(studio_engine_versions(), (1, 1));
    }
}
