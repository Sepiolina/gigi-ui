//! `gigiui-c` CLI binary (`parse`, `check`, `fmt`, `build`, `pack`, `sign`, `verify`, `keygen`, `inspect`).
//!
//! Subcommands are implemented incrementally across PR-02 through PR-10 (RFC-001 §4.1, §13).

use std::fs;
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

fn usage() -> &'static str {
    "Usage:\n  gigiui-c parse [--dump-cst] <file.gigiui>\n  gigiui-c --version"
}

fn cmd_parse(args: &[String]) -> ExitCode {
    let mut dump_cst = false;
    let mut file_path: Option<&str> = None;

    for arg in args {
        match arg.as_str() {
            "--dump-cst" => dump_cst = true,
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gigiui-c parse: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => {
                if file_path.is_some() {
                    eprintln!("gigiui-c parse: expected a single input file");
                    return ExitCode::from(2);
                }
                file_path = Some(path);
            }
        }
    }

    let Some(path) = file_path else {
        eprintln!("gigiui-c parse: missing input file\n{}", usage());
        return ExitCode::from(2);
    };

    let src = match fs::read_to_string(path) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("gigiui-c parse: failed to read `{path}`: {err}");
            return ExitCode::from(1);
        }
    };

    let parsed = gigiui_syntax::parse(&src);
    if dump_cst {
        print!("{}", parsed.dump_cst());
    }

    if parsed.is_ok() {
        ExitCode::SUCCESS
    } else {
        if !dump_cst {
            for err in parsed.errors() {
                let start: u32 = err.range.start().into();
                let end: u32 = err.range.end().into();
                eprintln!("{path}:{start}..{end}: error: {}", err.message);
            }
        }
        ExitCode::from(1)
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None | Some("--version" | "-V") => {
            println!("{}", banner());
            ExitCode::SUCCESS
        }
        Some("--help" | "-h") => {
            println!("{}\n\n{}", banner(), usage());
            ExitCode::SUCCESS
        }
        Some("parse") => cmd_parse(&args[1..]),
        Some(cmd) => {
            eprintln!("gigiui-c: subcommand `{cmd}` is not yet implemented");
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
