//! `gembarq-c` CLI binary (`parse`, `fmt`, `check`, `build`, `doc`, `pack`, `sign`, `verify`, `keygen`, `inspect`).
//!
//! Subcommands are implemented incrementally across PR-02 through PR-10 (RFC-001 §4.1, §13).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

mod corpus_cmd;
mod doc_cmd;
mod json_report;
mod pkg_cmds;

fn banner() -> String {
    let (ir_version, lang_version) = gembarq_ir::ir_pipeline_versions();
    let (_, behavior_count) = gembarq_sema::sema_capabilities();
    let (syntax_crate, _) = gembarq_syntax::crate_info();
    format!(
        "gembarq-c {} (lang={}, ir={}, behaviors={}, syntax={}, envelope={})",
        env!("CARGO_PKG_VERSION"),
        lang_version,
        ir_version,
        behavior_count,
        syntax_crate,
        gembarq_pkg::ENVELOPE_CONTEXT,
    )
}

pub(crate) fn usage() -> &'static str {
    concat!(
        "Usage:\n",
        "  gembarq-c parse [--dump-cst] <file.gembarq>\n",
        "  gembarq-c fmt [--check] [--stdout] <file-or-dir...>\n",
        "  gembarq-c check [--deny-warnings] [--strict] [--format text|json] <file-or-dir...>\n",
        "  gembarq-c build [--out <path>] [--pretty] [--digest] [--deny-warnings] [--strict] <file.gembarq>\n",
        "  gembarq-c explain <code>          (for example: gembarq-c explain E2001)\n",
        "  gembarq-c doc [--out <dir>] [--mocks <file>] [--style modern|official] [--check] <file.gembarq>\n",
        "                (also writes how-to-use.md for operators, and tests.md from <app>.tests.json)\n",
        "  gembarq-c corpus [--out <file.jsonl>] [--eval-every <n>] <file-or-dir...>\n",
        "  gembarq-c schema [--out <path>] [--descriptors-out <path>] [--edit-out <path>]\n",
        "  gembarq-c keygen [--namespace dev] [--name <name>] [--out-dir <dir>] [--force]\n",
        "  gembarq-c pack --sequence <n> [--name <name>] [--out <pkg>] [--key <file>]... [--assets <dir>]\n",
        "                [--no-source] [--created-at <rfc3339>] [--expires-at <rfc3339>] [--deny-warnings] <file.gembarq>\n",
        "                (files in `assets` next to the app are packed with it; --assets names another folder)\n",
        "  gembarq-c sign --key <file> [--key <file>]... [--out <pkg>] <pkg>\n",
        "  gembarq-c verify (--trusted-keys <toml> | --dev-unsigned) [--sequence-store <file> [--record]]\n",
        "                  [--allow-downgrade] [--max-payload <bytes>] [--now <rfc3339>] <pkg>\n",
        "  gembarq-c inspect [--json] <pkg>\n",
        "  gembarq-c --version"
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
                eprintln!("gembarq-c parse: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => {
                if file_path.is_some() {
                    eprintln!("gembarq-c parse: expected a single input file");
                    return ExitCode::from(2);
                }
                file_path = Some(path);
            }
        }
    }

    let Some(path) = file_path else {
        eprintln!("gembarq-c parse: missing input file\n{}", usage());
        return ExitCode::from(2);
    };

    let src = match fs::read_to_string(path) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("gembarq-c parse: failed to read `{path}`: {err}");
            return ExitCode::from(1);
        }
    };

    let parsed = gembarq_syntax::parse(&src);
    if dump_cst {
        print!("{}", parsed.dump_cst());
    }

    if parsed.is_ok() {
        ExitCode::SUCCESS
    } else {
        if !dump_cst {
            report(path, &src, parsed.errors(), &[]);
        }
        ExitCode::from(1)
    }
}

pub(crate) fn collect_gembarq_files(path: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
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
                collect_gembarq_files(&p, out)?;
            } else if p.extension().and_then(|s| s.to_str()) == Some("gembarq") {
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
                eprintln!("gembarq-c fmt: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => inputs.push(path),
        }
    }

    if inputs.is_empty() {
        eprintln!("gembarq-c fmt: missing input path(s)\n{}", usage());
        return ExitCode::from(2);
    }

    let mut files = Vec::new();
    for raw in inputs {
        if let Err(err) = collect_gembarq_files(Path::new(raw), &mut files) {
            eprintln!("gembarq-c fmt: {err}");
            return ExitCode::from(1);
        }
    }

    if stdout && files.len() != 1 {
        eprintln!("gembarq-c fmt: --stdout requires a single file");
        return ExitCode::from(2);
    }

    let mut had_error = false;
    let mut needs_formatting = false;

    for file in files {
        let src = match fs::read_to_string(&file) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("gembarq-c fmt: failed to read `{}`: {err}", file.display());
                had_error = true;
                continue;
            }
        };

        let formatted = match gembarq_syntax::format_source(&src) {
            Ok(f) => f,
            Err(errors) => {
                report(&file.display().to_string(), &src, &errors, &[]);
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
            eprintln!("gembarq-c fmt: failed to write `{}`: {err}", file.display());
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
    let mut json = false;
    let mut strict = false;
    let mut inputs: Vec<&str> = Vec::new();

    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--deny-warnings" => deny_warnings = true,
            "--strict" => strict = true,
            "--format" => match it.next().map(String::as_str) {
                Some("json") => json = true,
                Some("text") => json = false,
                other => {
                    eprintln!("gembarq-c check: --format takes `text` or `json`, got {other:?}");
                    return ExitCode::from(2);
                }
            },
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gembarq-c check: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => inputs.push(path),
        }
    }

    if inputs.is_empty() {
        eprintln!("gembarq-c check: missing input path(s)\n{}", usage());
        return ExitCode::from(2);
    }

    let mut files = Vec::new();
    for raw in inputs {
        if let Err(err) = collect_gembarq_files(Path::new(raw), &mut files) {
            eprintln!("gembarq-c check: {err}");
            return ExitCode::from(1);
        }
    }

    let mut failed = false;
    let mut json_out: Vec<serde_json::Value> = Vec::new();
    for file in files {
        let src = match fs::read_to_string(&file) {
            Ok(s) => s,
            Err(err) => {
                eprintln!(
                    "gembarq-c check: failed to read `{}`: {err}",
                    file.display()
                );
                failed = true;
                continue;
            }
        };

        let parsed = gembarq_syntax::parse(&src);
        let name = file.display().to_string();
        if !parsed.is_ok() {
            if json {
                json_out.extend(json_report::problems(&name, &src, parsed.errors(), &[]));
            } else {
                report(&name, &src, parsed.errors(), &[]);
            }
            failed = true;
            continue;
        }

        let mut sema = gembarq_sema::analyze(&parsed);
        if strict {
            gembarq_sema::lint::apply_strict(&mut sema.diagnostics);
        }
        if json {
            json_out.extend(json_report::problems(&name, &src, &[], &sema.diagnostics));
        } else {
            report(&name, &src, &[], &sema.diagnostics);
        }
        if !sema.is_ok() || (deny_warnings && sema.warning_count() > 0) {
            failed = true;
        }
    }

    if json {
        println!(
            "{}",
            serde_json::to_string_pretty(&json_out).expect("problems serialize")
        );
    }
    if failed {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn cmd_build(args: &[String]) -> ExitCode {
    let mut out_path: Option<String> = None;
    let mut pretty = false;
    let mut digest_only = false;
    let mut deny_warnings = false;
    let mut strict = false;
    let mut file_path: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--out" | "-o" => {
                let Some(val) = args.get(i + 1) else {
                    eprintln!("gembarq-c build: --out requires a file path");
                    return ExitCode::from(2);
                };
                out_path = Some(val.clone());
                i += 2;
            }
            "--pretty" => {
                pretty = true;
                i += 1;
            }
            "--digest" => {
                digest_only = true;
                i += 1;
            }
            "--deny-warnings" => {
                deny_warnings = true;
                i += 1;
            }
            "--strict" => {
                strict = true;
                i += 1;
            }
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gembarq-c build: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path => {
                if file_path.is_some() {
                    eprintln!("gembarq-c build: expected a single input file");
                    return ExitCode::from(2);
                }
                file_path = Some(path.to_string());
                i += 1;
            }
        }
    }

    let Some(path) = file_path else {
        eprintln!("gembarq-c build: missing input file\n{}", usage());
        return ExitCode::from(2);
    };

    let src = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("gembarq-c build: failed to read `{path}`: {err}");
            return ExitCode::from(1);
        }
    };

    let mut res = gembarq_ir::compile(&src, &path);
    if strict {
        gembarq_sema::lint::apply_strict(&mut res.diagnostics);
    }
    if !res.syntax_errors.is_empty() {
        report(&path, &src, &res.syntax_errors, &[]);
        return ExitCode::from(1);
    }
    report(&path, &src, &[], &res.diagnostics);

    let has_warnings = res
        .diagnostics
        .iter()
        .any(|d| d.severity == gembarq_sema::Severity::Warning);
    if !res.is_ok() || (deny_warnings && has_warnings) {
        return ExitCode::from(1);
    }

    let output = if digest_only {
        format!("{}\n", res.digest.as_deref().unwrap_or_default())
    } else if pretty {
        let ir = res.ir.as_ref().expect("compiled IR");
        format!("{}\n", serde_json::to_string_pretty(ir).expect("pretty IR"))
    } else {
        res.canonical_json.unwrap_or_default()
    };

    if let Some(out) = out_path {
        if let Some(parent) = Path::new(&out).parent()
            && !parent.as_os_str().is_empty()
            && let Err(err) = fs::create_dir_all(parent)
        {
            eprintln!("gembarq-c build: failed to create parent directory for `{out}`: {err}");
            return ExitCode::from(1);
        }
        if let Err(err) = fs::write(&out, &output) {
            eprintln!("gembarq-c build: failed to write `{out}`: {err}");
            return ExitCode::from(1);
        }
    } else {
        print!("{output}");
    }

    ExitCode::SUCCESS
}

fn cmd_schema(args: &[String]) -> ExitCode {
    let mut out_path: Option<String> = None;
    let mut descriptors_out: Option<String> = None;
    let mut edit_out: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--out" | "-o" => {
                let Some(val) = args.get(i + 1) else {
                    eprintln!("gembarq-c schema: --out requires a file path");
                    return ExitCode::from(2);
                };
                out_path = Some(val.clone());
                i += 2;
            }
            "--descriptors-out" => {
                let Some(val) = args.get(i + 1) else {
                    eprintln!("gembarq-c schema: --descriptors-out requires a file path");
                    return ExitCode::from(2);
                };
                descriptors_out = Some(val.clone());
                i += 2;
            }
            "--edit-out" => {
                let Some(val) = args.get(i + 1) else {
                    eprintln!("gembarq-c schema: --edit-out requires a file path");
                    return ExitCode::from(2);
                };
                edit_out = Some(val.clone());
                i += 2;
            }
            "--help" | "-h" => {
                println!("{}", usage());
                return ExitCode::SUCCESS;
            }
            other => {
                eprintln!("gembarq-c schema: unknown argument `{other}`");
                return ExitCode::from(2);
            }
        }
    }

    let schema_json = gembarq_ir::ir_json_schema_pretty();
    if let Some(out) = out_path {
        if let Some(parent) = Path::new(&out).parent()
            && !parent.as_os_str().is_empty()
            && let Err(err) = fs::create_dir_all(parent)
        {
            eprintln!("gembarq-c schema: failed to create parent directory: {err}");
            return ExitCode::from(1);
        }
        if let Err(err) = fs::write(&out, &schema_json) {
            eprintln!("gembarq-c schema: failed to write `{out}`: {err}");
            return ExitCode::from(1);
        }
    } else if descriptors_out.is_none() && edit_out.is_none() {
        print!("{schema_json}");
    }

    if let Some(edit_path) = edit_out {
        let edit_json = gembarq_edit::edit_json_schema_pretty();
        if let Some(parent) = Path::new(&edit_path).parent()
            && !parent.as_os_str().is_empty()
            && let Err(err) = fs::create_dir_all(parent)
        {
            eprintln!("gembarq-c schema: failed to create parent directory: {err}");
            return ExitCode::from(1);
        }
        if let Err(err) = fs::write(&edit_path, &edit_json) {
            eprintln!("gembarq-c schema: failed to write `{edit_path}`: {err}");
            return ExitCode::from(1);
        }
    }

    if let Some(desc_path) = descriptors_out {
        let catalog = gembarq_behaviors::DescriptorRegistry::builtin().to_catalog();
        let mut desc_json =
            serde_json::to_string_pretty(&catalog).expect("descriptor catalog serializes");
        desc_json.push('\n');
        if let Some(parent) = Path::new(&desc_path).parent()
            && !parent.as_os_str().is_empty()
            && let Err(err) = fs::create_dir_all(parent)
        {
            eprintln!("gembarq-c schema: failed to create parent directory: {err}");
            return ExitCode::from(1);
        }
        if let Err(err) = fs::write(&desc_path, &desc_json) {
            eprintln!("gembarq-c schema: failed to write `{desc_path}`: {err}");
            return ExitCode::from(1);
        }
    }

    ExitCode::SUCCESS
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
        Some("build") => cmd_build(&args[1..]),
        Some("schema") => cmd_schema(&args[1..]),
        Some("doc") => doc_cmd::cmd_doc(&args[1..]),
        Some("explain") => cmd_explain(&args[1..]),
        Some("corpus") => corpus_cmd::cmd_corpus(&args[1..]),
        Some("keygen") => pkg_cmds::cmd_keygen(&args[1..]),
        Some("pack") => pkg_cmds::cmd_pack(&args[1..]),
        Some("sign") => pkg_cmds::cmd_sign(&args[1..]),
        Some("verify") => pkg_cmds::cmd_verify(&args[1..]),
        Some("inspect") => pkg_cmds::cmd_inspect(&args[1..]),
        Some(cmd) => {
            eprintln!("gembarq-c: subcommand `{cmd}` is not yet implemented");
            ExitCode::from(2)
        }
    }
}

/// Prints a file's syntax errors and diagnostics as one readable report on stderr (A-36):
/// `path:line:col`, the code line with the spot underlined, a help line, and a summary.
pub(crate) fn report(
    path: &str,
    src: &str,
    syntax: &[gembarq_syntax::SyntaxError],
    diags: &[gembarq_sema::Diagnostic],
) {
    let text = gembarq_sema::render_report(path, src, syntax, diags);
    if !text.is_empty() {
        eprint!("{text}");
    }
}

/// `gembarq-c explain <code>` (A-36): what a diagnostic means, an example and the fix.
fn cmd_explain(args: &[String]) -> ExitCode {
    let Some(raw) = args.first() else {
        eprintln!("gembarq-c explain: give a code, for example `gembarq-c explain E2001`");
        return ExitCode::from(2);
    };
    let Some(code) = gembarq_sema::DiagnosticCode::parse(raw) else {
        eprintln!("gembarq-c explain: unknown code `{raw}`. Codes look like E2001 or W5001.");
        return ExitCode::from(2);
    };
    match gembarq_sema::explain::explain(code) {
        Some(page) => {
            print!("{page}");
            ExitCode::SUCCESS
        }
        None => {
            eprintln!("gembarq-c explain: no page for {code} yet");
            ExitCode::from(1)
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
        assert!(text.contains("envelope=gembarq-pkg-v1"));
    }
}
