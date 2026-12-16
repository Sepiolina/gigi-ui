//! `gigiui-c` CLI binary (`check`, `fmt`, `build`, `pack`, `sign`, `verify`, `keygen`, `inspect`).
//!
//! Subcommands are implemented incrementally across PR-02 through PR-10 (RFC-001 §4.1, §13).

use std::process::ExitCode;

fn banner() -> String {
    let (ir_version, lang_version) = gigiui_ir::ir_pipeline_versions();
    let (_, behavior_count) = gigiui_sema::sema_capabilities();
    let (syntax_crate, _) = gigiui_syntax::crate_info();
    format!(
        "gigiui-c {} (lang={}, ir={}, behaviors={}, syntax={}, envelope={})",
        env!("CARGO_PKG_VERSION"),
        lang_version,
        ir_version,
        behavior_count,
        syntax_crate,
        gigiui_pkg::ENVELOPE_CONTEXT,
    )
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None | Some("--version" | "-V" | "--help" | "-h") => {
            println!("{}", banner());
            ExitCode::SUCCESS
        }
        Some(cmd) => {
            eprintln!("gigiui-c: subcommand `{cmd}` is not yet implemented (PR-01 scaffold)");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn banner_contains_versions_and_context() {
        let text = banner();
        assert!(text.contains("lang=1"));
        assert!(text.contains("ir=1"));
        assert!(text.contains("envelope=ceci-artifact-v1"));
    }
}
