//! Versioned IR representation, JSON Schema export, and HIR → IR lowering.
//!
//! Implemented in PR-06 (RFC-001 §7.1).

/// Current IR schema version emitted by `gigiui-c`.
pub const IR_VERSION: u32 = 1;

/// Returns `(ir_version, lang_version)` for the active compiler pipeline.
#[must_use]
pub fn ir_pipeline_versions() -> (u32, u32) {
    let (lang_version, _) = gigiui_sema::sema_capabilities();
    (IR_VERSION, lang_version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_ir_and_lang_versions() {
        assert_eq!(ir_pipeline_versions(), (1, 1));
    }
}
