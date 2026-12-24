//! `gembarq-c doc` (A-35): writes Markdown + Mermaid docs for an app, or checks they are current.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use gembarq_edit::diagram::DiagramStyle;
use gembarq_edit::docs::{DocFile, DocsNear, GENERATED_MARK, docs};

/// What writing `pages` into `dir` would change.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct DocPlan {
    /// Pages that are new or differ.
    pub write: Vec<String>,
    /// Generated pages no longer produced.
    pub remove: Vec<String>,
}

pub(crate) fn plan(dir: &Path, pages: &[DocFile]) -> DocPlan {
    let mut p = DocPlan::default();
    for page in pages {
        if fs::read_to_string(dir.join(&page.name)).ok().as_deref() != Some(page.text.as_str()) {
            p.write.push(page.name.clone());
        }
    }
    if let Ok(rd) = fs::read_dir(dir) {
        let mut stale: Vec<String> = rd
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".md") && !pages.iter().any(|p| &p.name == n))
            .filter(|n| {
                fs::read_to_string(dir.join(n)).is_ok_and(|t| t.starts_with(GENERATED_MARK))
            })
            .collect();
        stale.sort();
        p.remove = stale;
    }
    p
}

pub(crate) fn cmd_doc(args: &[String]) -> ExitCode {
    let mut out: Option<PathBuf> = None;
    let mut mocks: Option<PathBuf> = None;
    let mut check = false;
    let mut style = DiagramStyle::Modern;
    let mut input: Option<&str> = None;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--check" => check = true,
            "--style" => match it.next().and_then(|s| DiagramStyle::parse(s)) {
                Some(s) => style = s,
                None => {
                    eprintln!("gembarq-c doc: --style takes `modern` or `official`");
                    return ExitCode::from(2);
                }
            },
            "--out" | "--mocks" => {
                let Some(v) = it.next() else {
                    eprintln!("gembarq-c doc: {arg} needs a value");
                    return ExitCode::from(2);
                };
                if arg == "--out" {
                    out = Some(v.into())
                } else {
                    mocks = Some(v.into())
                }
            }
            "--help" | "-h" => {
                println!("{}", crate::usage());
                return ExitCode::SUCCESS;
            }
            other if other.starts_with('-') => {
                eprintln!("gembarq-c doc: unknown option `{other}`");
                return ExitCode::from(2);
            }
            path if input.is_none() => input = Some(path),
            _ => {
                eprintln!("gembarq-c doc: one source file at a time");
                return ExitCode::from(2);
            }
        }
    }
    let Some(input) = input else {
        eprintln!("gembarq-c doc: missing input file\n{}", crate::usage());
        return ExitCode::from(2);
    };
    let src_path = Path::new(input);
    let src = match fs::read_to_string(src_path) {
        Ok(s) => s.replace("\r\n", "\n"),
        Err(err) => {
            eprintln!("gembarq-c doc: failed to read `{input}`: {err}");
            return ExitCode::from(1);
        }
    };
    if let Err(errors) = gembarq_syntax::format_source(&src) {
        crate::report(input, &src, &errors, &[]);
        eprintln!("gembarq-c doc: fix the syntax errors first");
        return ExitCode::from(1);
    }
    let dir = src_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let file = src_path
        .file_name()
        .map_or_else(|| input.to_string(), |n| n.to_string_lossy().into_owned());
    // `<app>.mocks.json` and `<app>.tests.json` next to the app are used by themselves.
    let next_to = |ending: &str| {
        let stem = src_path.file_stem()?.to_string_lossy().into_owned();
        let p = dir.join(format!("{stem}.{ending}"));
        p.exists().then_some(p)
    };
    let read = |p: Option<PathBuf>| match p {
        Some(p) => fs::read_to_string(&p).map(Some).map_err(|err| {
            eprintln!("gembarq-c doc: failed to read `{}`: {err}", p.display());
        }),
        None => Ok(None),
    };
    let (Ok(mocks_text), Ok(tests_text)) = (
        read(mocks.or_else(|| next_to("mocks.json"))),
        read(next_to("tests.json")),
    ) else {
        return ExitCode::from(1);
    };
    let out = out.unwrap_or_else(|| dir.join("docs"));
    let near = DocsNear {
        mocks: mocks_text.as_deref(),
        tests: tests_text.as_deref(),
    };
    let pages = docs(&src, &file, near, style);
    let p = plan(&out, &pages);

    if check {
        if p.write.is_empty() && p.remove.is_empty() {
            println!(
                "docs in {} are up to date ({} pages)",
                out.display(),
                pages.len()
            );
            return ExitCode::SUCCESS;
        }
        for n in &p.write {
            eprintln!("out of date: {}", out.join(n).display());
        }
        for n in &p.remove {
            eprintln!("no longer generated: {}", out.join(n).display());
        }
        eprintln!("run `gembarq-c doc {input}` and commit the result");
        return ExitCode::from(1);
    }

    if let Err(err) = fs::create_dir_all(&out) {
        eprintln!("gembarq-c doc: failed to create `{}`: {err}", out.display());
        return ExitCode::from(1);
    }
    for page in pages.iter().filter(|pg| p.write.contains(&pg.name)) {
        if let Err(err) = fs::write(out.join(&page.name), &page.text) {
            eprintln!("gembarq-c doc: failed to write `{}`: {err}", page.name);
            return ExitCode::from(1);
        }
    }
    for n in &p.remove {
        if let Err(err) = fs::remove_file(out.join(n)) {
            eprintln!("gembarq-c doc: failed to remove `{n}`: {err}");
            return ExitCode::from(1);
        }
    }
    println!(
        "{} pages in {} ({} written, {} removed){}",
        pages.len(),
        out.display(),
        p.write.len(),
        p.remove.len(),
        if mocks_text.is_some() {
            ""
        } else {
            "; no mocks file, so mock coverage is not shown"
        }
    );
    ExitCode::SUCCESS
}
