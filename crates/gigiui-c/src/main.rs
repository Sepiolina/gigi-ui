//! `gigiui-c` CLI binary (`parse`, `fmt`, `check`, `build`, `pack`, `sign`, `verify`, `keygen`, `inspect`).
//!
//! Subcommands are implemented incrementally across PR-02 through PR-10 (RFC-001 §4.1, §13).

use std::fs;
use std::path::{Path, PathBuf};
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
    concat!(
        "Usage:\n",
        "  gigiui-c parse [--dump-cst] <file.gigiui>\n",
        "  gigiui-c fmt [--check] [--stdout] <file-or-dir...>\n",
        "  gigiui-c check [--deny-warnings] <file-or-dir...>\n",
        "  gigiui-c --version"
    )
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

fn collect_gigiui_files(path: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    if path.is_file() {
        out.push(path.to_path_buf());
        return Ok(());
    }
    if path.is_dir() {
        let mut entries: Vec<_> = fs::read_dir(path)?.collect::<Result<Vec<_>, _>>()?;
        entries.sort_by_key(|e| e.path());
        for entry in entries {
            let p = entry.path();
            if p.is_dir() {
                collect_gigiui_files(&p, out)?;
            } else if p.extension().and_then(|s| s.to_str()) == Some("gigiui") {
                out.push(p);
            }
        }
        return Ok(());
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::NotFound,
        format!("path not found: {}", path.display()),
    ))
}

fn cmd_fmt(args: &[String]) -> ExitCode {
    let mut check = false;
    let mut stdout = false;
    let mut inputs: Vec<&str> = Vec::new();

    for arg in args {
        match arg.as_str() {
            "--check" => check = true,
            "--stdout" => stdout = true,
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gigiui-c fmt: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => inputs.push(path),
        }
    }

    if inputs.is_empty() {
        eprintln!("gigiui-c fmt: missing input path(s)\n{}", usage());
        return ExitCode::from(2);
    }

    let mut files = Vec::new();
    for raw in inputs {
        if let Err(err) = collect_gigiui_files(Path::new(raw), &mut files) {
            eprintln!("gigiui-c fmt: {err}");
            return ExitCode::from(1);
        }
    }

    if stdout && files.len() != 1 {
        eprintln!("gigiui-c fmt: --stdout requires a single file");
        return ExitCode::from(2);
    }

    let mut had_error = false;
    let mut needs_formatting = false;

    for file in files {
        let src = match fs::read_to_string(&file) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("gigiui-c fmt: failed to read `{}`: {err}", file.display());
                had_error = true;
                continue;
            }
        };

        let formatted = match gigiui_syntax::format_source(&src) {
            Ok(f) => f,
            Err(errors) => {
                for err in errors {
                    let start: u32 = err.range.start().into();
                    let end: u32 = err.range.end().into();
                    eprintln!("{}:{start}..{end}: error: {}", file.display(), err.message);
                }
                had_error = true;
                continue;
            }
        };

        if stdout {
            print!("{formatted}");
            continue;
        }

        // Compare normalized LF so Windows checkouts with CRLF are detected cleanly.
        if check {
            if src != formatted {
                eprintln!("needs formatting: {}", file.display());
                needs_formatting = true;
            }
        } else if src != formatted
            && let Err(err) = fs::write(&file, &formatted)
        {
            eprintln!("gigiui-c fmt: failed to write `{}`: {err}", file.display());
            had_error = true;
        }
    }

    if had_error || needs_formatting {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn cmd_check(args: &[String]) -> ExitCode {
    let mut deny_warnings = false;
    let mut inputs: Vec<&str> = Vec::new();

    for arg in args {
        match arg.as_str() {
            "--deny-warnings" => deny_warnings = true,
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gigiui-c check: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => inputs.push(path),
        }
    }

    if inputs.is_empty() {
        eprintln!("gigiui-c check: missing input path(s)\n{}", usage());
        return ExitCode::from(2);
    }

    let mut files = Vec::new();
    for raw in inputs {
        if let Err(err) = collect_gigiui_files(Path::new(raw), &mut files) {
            eprintln!("gigiui-c check: {err}");
            return ExitCode::from(1);
        }
    }

    let mut failed = false;
    for file in files {
        let src = match fs::read_to_string(&file) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("gigiui-c check: failed to read `{}`: {err}", file.display());
                failed = true;
                continue;
            }
        };

        let parsed = gigiui_syntax::parse(&src);
        if !parsed.is_ok() {
            for err in parsed.errors() {
                let start: u32 = err.range.start().into();
                let end: u32 = err.range.end().into();
                eprintln!("{}:{start}..{end}: error: {}", file.display(), err.message);
            }
            failed = true;
            continue;
        }

        let sema = gigiui_sema::analyze(&parsed);
        if !sema.diagnostics.is_empty() {
            eprintln!(
                "=== {} ===\n{}",
                file.display(),
                gigiui_sema::render_diagnostics(&src, &sema.diagnostics)
            );
        }
        if !sema.is_ok() || (deny_warnings && sema.warning_count() > 0) {
            failed = true;
        }
    }

    if failed {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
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
        Some("fmt") => cmd_fmt(&args[1..]),
        Some("check") => cmd_check(&args[1..]),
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
