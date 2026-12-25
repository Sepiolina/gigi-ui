//! Lossless CST edit-command engine powering Gembarq Studio visual ↔ text sync (RFC-001 §8.2–8.3).
//!
//! The text is the single source of truth (sync strategy D, D-02). Each [`EditCommand`] from a
//! visual pane becomes a minimal list of [`TextEdit`]s on the lossless CST: only the affected
//! node's range is rewritten, and the canonical formatter runs only on the new or changed
//! subtree, at the surrounding indentation. Comments and hand formatting elsewhere stay
//! byte-identical, and every result is re-parsed before it is accepted.
//!
//! - [`Engine`]: open documents, versioned [`Snapshot`]s, `apply_text`, `apply_command`,
//!   `format`.
//! - [`path`]: semantic `NodeRef` paths (`station:S/layout/#banner`).
//! - [`symbols`]: scope-aware symbol index for rename and semantic tokens.
//! - [`text`]: edits, inversion (undo), UTF-8/UTF-16 offset maps.

pub mod api;
pub mod app_tests;
mod commands;
mod cst;
pub mod diagram;
pub mod docs;
mod engine;
pub mod flow;
mod format;
mod how_to_use;
pub mod languages;
mod ops;
pub mod path;
mod say;
mod snippet;
pub mod symbols;
pub mod text;
pub mod view;
pub mod words;

pub use crate::api::{
    ApiSpec, Applied, BehaviorSpec, CommandResult, DiagnosticView, EditCommand, EndpointSpec,
    EventSpec, NodeRef, ParamSpec, PolicyKind, PolicySpec, PropSpec, RejectReason, Rejected, Scope,
    ScopeKeyword, SettingSpec, Snapshot, Span, StateFieldSpec, SymbolInfo, SymbolRef, TextApplied,
    TextResult, TokenLegend, TranslationSpec, WidgetSpec, edit_json_schema_pretty,
};
pub use crate::app_tests::{AppTest, AppTests, TestStep, TestStepKind, read_tests};
pub use crate::diagram::{Diagram, DiagramRef};
pub use crate::engine::Engine;
pub use crate::flow::{FlowModel, flow_model};
pub use crate::say::Texts;
pub use crate::text::{OffsetEncoding, TextEdit, apply_edits, invert_edits};
pub use crate::view::ViewModel;

/// Returns the language version supported by the edit engine.
#[must_use]
pub fn edit_engine_lang_version() -> u32 {
    let (sema_lang, _) = gembarq_sema::sema_capabilities();
    debug_assert_eq!(sema_lang, gembarq_syntax::LANG_VERSION);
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
