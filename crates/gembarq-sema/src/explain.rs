//! `gembarq-c explain <code>` pages (A-36): what each diagnostic means, an example that
//! triggers it and the fixed version. The pages live in `crates/gembarq-sema/explain/*.md`;
//! a test compiles every example, so the pages stay true. They also seed the helper's training
//! data (broken code → fixed code).

use crate::diag::DiagnosticCode;

const PAGES: &[(&str, &str)] = &[
    ("E1001", include_str!("../explain/E1001.md")),
    ("E1002", include_str!("../explain/E1002.md")),
    ("E1003", include_str!("../explain/E1003.md")),
    ("E1004", include_str!("../explain/E1004.md")),
    ("E1005", include_str!("../explain/E1005.md")),
    ("E1101", include_str!("../explain/E1101.md")),
    ("E1102", include_str!("../explain/E1102.md")),
    ("E1103", include_str!("../explain/E1103.md")),
    ("E1104", include_str!("../explain/E1104.md")),
    ("E1105", include_str!("../explain/E1105.md")),
    ("E1106", include_str!("../explain/E1106.md")),
    ("E1201", include_str!("../explain/E1201.md")),
    ("E1202", include_str!("../explain/E1202.md")),
    ("E2001", include_str!("../explain/E2001.md")),
    ("E2002", include_str!("../explain/E2002.md")),
    ("E2003", include_str!("../explain/E2003.md")),
    ("E2004", include_str!("../explain/E2004.md")),
    ("E2005", include_str!("../explain/E2005.md")),
    ("E2006", include_str!("../explain/E2006.md")),
    ("E2011", include_str!("../explain/E2011.md")),
    ("E2012", include_str!("../explain/E2012.md")),
    ("E2013", include_str!("../explain/E2013.md")),
    ("E2020", include_str!("../explain/E2020.md")),
    ("E2021", include_str!("../explain/E2021.md")),
    ("E2022", include_str!("../explain/E2022.md")),
    ("E2023", include_str!("../explain/E2023.md")),
    ("E2024", include_str!("../explain/E2024.md")),
    ("E2025", include_str!("../explain/E2025.md")),
    ("W2026", include_str!("../explain/W2026.md")),
    ("E2027", include_str!("../explain/E2027.md")),
    ("E2028", include_str!("../explain/E2028.md")),
    ("E2029", include_str!("../explain/E2029.md")),
    ("W2030", include_str!("../explain/W2030.md")),
    ("E2040", include_str!("../explain/E2040.md")),
    ("E2041", include_str!("../explain/E2041.md")),
    ("E2042", include_str!("../explain/E2042.md")),
    ("E2043", include_str!("../explain/E2043.md")),
    ("E2044", include_str!("../explain/E2044.md")),
    ("W2045", include_str!("../explain/W2045.md")),
    ("E2050", include_str!("../explain/E2050.md")),
    ("E2051", include_str!("../explain/E2051.md")),
    ("E2053", include_str!("../explain/E2053.md")),
    ("W2052", include_str!("../explain/W2052.md")),
    ("W2054", include_str!("../explain/W2054.md")),
    ("W2055", include_str!("../explain/W2055.md")),
    ("W2056", include_str!("../explain/W2056.md")),
    ("W2057", include_str!("../explain/W2057.md")),
    ("E2058", include_str!("../explain/E2058.md")),
    ("W2059", include_str!("../explain/W2059.md")),
    ("W2060", include_str!("../explain/W2060.md")),
    ("E2061", include_str!("../explain/E2061.md")),
    ("E3001", include_str!("../explain/E3001.md")),
    ("W3002", include_str!("../explain/W3002.md")),
    ("E4001", include_str!("../explain/E4001.md")),
    ("E4002", include_str!("../explain/E4002.md")),
    ("E4003", include_str!("../explain/E4003.md")),
    ("W4004", include_str!("../explain/W4004.md")),
    ("W4005", include_str!("../explain/W4005.md")),
    ("W4006", include_str!("../explain/W4006.md")),
    ("E4007", include_str!("../explain/E4007.md")),
    ("E4008", include_str!("../explain/E4008.md")),
    ("W4009", include_str!("../explain/W4009.md")),
    ("E4010", include_str!("../explain/E4010.md")),
    ("W4011", include_str!("../explain/W4011.md")),
    ("W5001", include_str!("../explain/W5001.md")),
    ("W5002", include_str!("../explain/W5002.md")),
    ("W5003", include_str!("../explain/W5003.md")),
    ("W5004", include_str!("../explain/W5004.md")),
    ("W5005", include_str!("../explain/W5005.md")),
    ("W5006", include_str!("../explain/W5006.md")),
];

/// The Markdown page for a code, if there is one.
#[must_use]
pub fn explain(code: DiagnosticCode) -> Option<&'static str> {
    PAGES
        .iter()
        .find(|(c, _)| *c == code.as_str())
        .map(|(_, p)| *p)
}

/// The page's title line without the code (`"Wrong type"`).
#[must_use]
pub fn title(code: DiagnosticCode) -> Option<&'static str> {
    let page = explain(code)?;
    let first = page.lines().next()?;
    first.split_once(": ").map(|(_, t)| t.trim())
}

/// The page's example (code that triggers the diagnostic) and fix (the corrected code).
#[must_use]
pub fn examples(code: DiagnosticCode) -> Option<(&'static str, &'static str)> {
    let page = explain(code)?;
    let mut blocks = page
        .split("```gembarq\n")
        .skip(1)
        .map(|b| b.split("```").next().unwrap_or(""));
    Some((blocks.next()?, blocks.next()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_code_has_a_page() {
        for &c in DiagnosticCode::ALL {
            assert!(explain(c).is_some(), "no page for {c}");
            assert!(title(c).is_some(), "no title for {c}");
            assert!(examples(c).is_some(), "no examples for {c}");
        }
        assert_eq!(PAGES.len(), DiagnosticCode::ALL.len());
        assert_eq!(DiagnosticCode::parse("e2001"), Some(DiagnosticCode::E2001));
    }

    #[test]
    fn examples_show_the_problem_and_the_fix() {
        let mut failures = Vec::new();
        for &c in DiagnosticCode::ALL {
            let (wrong, right) = examples(c).unwrap();
            let p = gembarq_syntax::parse(wrong);
            if !p.is_ok() {
                failures.push(format!("{c} example does not parse: {:?}", p.errors()));
                continue;
            }
            let got = crate::analyze(&p);
            if !got.diagnostics.iter().any(|d| d.code == c) {
                failures.push(format!(
                    "{c} example does not report {c}:\n{}",
                    crate::render_diagnostics(wrong, &got.diagnostics)
                ));
            }
            let p = gembarq_syntax::parse(right);
            if !p.is_ok() {
                failures.push(format!("{c} fix does not parse: {:?}", p.errors()));
                continue;
            }
            let got = crate::analyze(&p);
            if got
                .diagnostics
                .iter()
                .any(|d| d.code == c || d.severity == crate::Severity::Error)
            {
                failures.push(format!(
                    "{c} fix still has problems:\n{}",
                    crate::render_diagnostics(right, &got.diagnostics)
                ));
            }
            if gembarq_syntax::format_source(right).ok().as_deref() != Some(right) {
                failures.push(format!("{c} fix is not formatted"));
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n\n"));
    }
}
