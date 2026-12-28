//! Structured compiler diagnostics (codes, severities, spans, secondary labels, notes, fix-its)
//! and deterministic snapshot rendering (RFC-001 §6.3, §6.6).

use std::fmt::{self, Write as _};

use gembarq_syntax::{SyntaxError, TextRange};

/// Diagnostic severity level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Severity {
    /// Hard compile-time error that blocks IR generation.
    Error,
    /// Non-blocking warning/lint.
    Warning,
}

/// Stable diagnostic code (`E1001`, `E1101`, `E1201`, …).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum DiagnosticCode {
    // ---- Name resolution & declarations (E10xx) ----
    /// Unresolved identifier, type, station, field, widget, or behavior.
    E1001,
    /// Duplicate declaration in the same scope.
    E1002,
    /// Behavior kind is not allowed in the declared scope.
    E1003,
    /// `writable_by` is only valid on `global` fields, not `local` fields.
    E1004,
    /// Implicit `row` binding used outside a row-providing widget (`DataTable`, `LogView`).
    E1005,

    // ---- Station isolation rules R1–R6 (E11xx) ----
    /// R1: `local` referenced in app scope.
    E1101,
    /// R2: Name belongs to another station's private namespace.
    E1102,
    /// R3: Explicit cross-station reference (`OtherStation.x`).
    E1103,
    /// R5a: Global initializer references non-constant / non-config expression.
    E1104,
    /// R5b: Local initializer references itself or a later-declared local field.
    E1105,
    /// R6: App-scope handler subscribes to a station-scoped behavior, widget, or station lifecycle.
    E1106,

    // ---- Global write guards R7 (E12xx) ----
    /// R7a: `set`/`reset` write to a `global` field from a disallowed station or `@app`.
    E1201,
    /// R7b: Two-way widget/behavior `bind:` to a restricted `global` field.
    E1202,

    // ---- Type checking & state constraints (E20xx / W20xx) ----
    /// A value has the wrong type for where it is used.
    E2001,
    /// A value has no such field, method, property, action or variant (A-36).
    E2002,
    /// A call has the wrong number or kind of arguments (A-36).
    E2003,
    /// An operator or indexing does not work on these types (A-36).
    E2004,
    /// `await` is missing, or used on something that is not async (A-36).
    E2005,
    /// An `Int` literal is outside the 53-bit safe range (A-36).
    E2006,
    /// `Result<T, E>` cannot be stored in `global` or `local` state.
    E2011,
    /// `File` values cannot be stored in `global` state (D-26).
    E2012,
    /// Impure built-in function (e.g. `now()`) used outside an action.
    E2013,
    /// Endpoint path placeholder / `path` parameter mismatch.
    E2020,
    /// Endpoint parameter kind inference ambiguity or conflict.
    E2021,
    /// Invalid endpoint body mode (`multipart`/`json`/`GET` with body).
    E2022,
    /// API `json_case` must be `"snake"`, `"camel"`, `"pascal"` or `"kebab"`.
    E2023,
    /// API `base_url` must be a string literal or `config.*`.
    E2024,
    /// API `auth` must be `none`, `profile("name")`, or `bearer(expr)`.
    E2025,
    /// Prefer `auth = profile("name")` over in-DSL `bearer(expr)` (D-17).
    W2026,
    /// `SSE` endpoints can only be used via `HttpStream.source`, never `await`ed directly.
    E2027,
    /// Invalid endpoint response type (e.g. nested `Result`).
    E2028,
    /// A parameter's server name (`as "…"`) cannot be used there, or the header belongs to the
    /// Instancer (A-64).
    E2029,
    /// Read-only `Json` escape-hatch type used (D-22).
    W2030,
    /// `InputFlow.steps` must be a non-empty list of named widgets of the same station (A-31).
    E2040,
    /// Widget kind cannot be an `InputFlow` step, or a `Button` step is not the last one (A-31).
    E2041,
    /// Widget listed twice in one flow, or in two flows of the same station (A-31).
    E2042,
    /// Invalid or non-portable input `pattern` (A-31).
    E2043,
    /// Auto-advancing `TextInput` step has no `pattern` or `max_length` (A-31).
    E2044,
    /// Auto-advancing step's pattern can match values of different lengths (A-31).
    W2045,
    /// `RecordStore` is set up wrong: `file` is not a plain name, `rows` is not a state list of
    /// records, or two stores share a file with different fields (A-44).
    E2050,
    /// An alert's buttons or codes are wrong: `alert.ask` needs one to three different button
    /// texts written in place, `alert.unlock` at least one code, and a `match` on the answer can
    /// only name buttons the alert has (A-54).
    E2051,
    /// A `Folder` or `CsvReader` is set up wrong: the folder is not a plain name, or `rows` is not
    /// a state list of records that cells can fill (A-60).
    E2053,
    /// `theme = "…"` names a look that does not exist; the app runs with the standard one (A-55).
    W2052,
    /// A setting has a value it does not take: an unknown word, or a number that is too small or
    /// too large.
    W2054,
    /// A widget or behavior lacks a setting it needs, or nothing starts a timer.
    W2055,
    /// A text pattern that reads like a file-name wildcard (A-62).
    W2056,
    /// A record, map or file is sent in an address or a header, which only take plain values (A-64).
    W2057,
    /// A `language` block is written wrong: a language or a text that is there twice, a code that
    /// is no language, or a value the text does not have (A-68).
    E2058,
    /// A translation is missing or leaves out a value (A-68).
    W2059,
    /// A translation of a text with values that the app does not show (A-68).
    W2060,
    /// `ok_when` of a request does not name a text of the answer (A-82).
    E2061,

    // ---- Match exhaustiveness & reachability (E30xx / W30xx) ----
    /// Non-exhaustive `match` expression or statement.
    E3001,
    /// Unreachable `match` arm.
    W3002,

    // ---- Lifecycle & concurrency checks (E40xx / W40xx) ----
    /// `station.exit` handlers must be synchronous (no `await` or `wait`, D-05).
    E4001,
    /// `goto` is forbidden inside `station.exit`.
    E4002,
    /// `goto` target must be a declared station.
    E4003,
    /// Unreachable statement after `goto` or `stop`.
    W4004,
    /// `cancel_previous` handler contains a non-idempotent request/action (D-08).
    W4005,
    /// Discarded `Result` value (unhandled `await` statement).
    W4006,
    /// `await` used outside an action (widget prop, guard, initializer, condition, setting).
    E4007,
    /// Trigger binder count/type does not match descriptor.
    E4008,
    /// `queue` policy used on a `Timer.tick` trigger (backlog risk).
    W4009,
    /// Duplicate event label in the same scope.
    E4010,
    /// Multiple wedge-enabled `KeyInput` behaviors can be active simultaneously.
    W4011,

    // ---- Strict checks (W50xx, A-36): warnings; `--strict` makes them errors ----
    /// A `local` or `global` field is never read.
    W5001,
    /// A `set` is overwritten by the next statement before anything reads it.
    W5002,
    /// An event handler has an empty body.
    W5003,
    /// A `let`, `for` or trigger name hides another name in the same handler.
    W5004,
    /// A condition is always true or always false.
    W5005,
    /// A line works something out and does nothing with it.
    W5006,
}

impl DiagnosticCode {
    /// Returns the canonical string code (e.g. `"E1101"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::E1001 => "E1001",
            Self::E1002 => "E1002",
            Self::E1003 => "E1003",
            Self::E1004 => "E1004",
            Self::E1005 => "E1005",
            Self::E1101 => "E1101",
            Self::E1102 => "E1102",
            Self::E1103 => "E1103",
            Self::E1104 => "E1104",
            Self::E1105 => "E1105",
            Self::E1106 => "E1106",
            Self::E1201 => "E1201",
            Self::E1202 => "E1202",
            Self::E2001 => "E2001",
            Self::E2002 => "E2002",
            Self::E2003 => "E2003",
            Self::E2004 => "E2004",
            Self::E2005 => "E2005",
            Self::E2006 => "E2006",
            Self::E2011 => "E2011",
            Self::E2012 => "E2012",
            Self::E2013 => "E2013",
            Self::E2020 => "E2020",
            Self::E2021 => "E2021",
            Self::E2022 => "E2022",
            Self::E2023 => "E2023",
            Self::E2024 => "E2024",
            Self::E2025 => "E2025",
            Self::W2026 => "W2026",
            Self::E2027 => "E2027",
            Self::E2028 => "E2028",
            Self::E2029 => "E2029",
            Self::W2030 => "W2030",
            Self::E2040 => "E2040",
            Self::E2041 => "E2041",
            Self::E2042 => "E2042",
            Self::E2043 => "E2043",
            Self::E2044 => "E2044",
            Self::W2045 => "W2045",
            Self::E2050 => "E2050",
            Self::E2051 => "E2051",
            Self::E2053 => "E2053",
            Self::W2052 => "W2052",
            Self::W2054 => "W2054",
            Self::W2055 => "W2055",
            Self::W2056 => "W2056",
            Self::W2057 => "W2057",
            Self::E2058 => "E2058",
            Self::W2059 => "W2059",
            Self::W2060 => "W2060",
            Self::E2061 => "E2061",
            Self::E3001 => "E3001",
            Self::W3002 => "W3002",
            Self::E4001 => "E4001",
            Self::E4002 => "E4002",
            Self::E4003 => "E4003",
            Self::W4004 => "W4004",
            Self::W4005 => "W4005",
            Self::W4006 => "W4006",
            Self::E4007 => "E4007",
            Self::E4008 => "E4008",
            Self::W4009 => "W4009",
            Self::E4010 => "E4010",
            Self::W4011 => "W4011",
            Self::W5001 => "W5001",
            Self::W5002 => "W5002",
            Self::W5003 => "W5003",
            Self::W5004 => "W5004",
            Self::W5005 => "W5005",
            Self::W5006 => "W5006",
        }
    }
}

impl DiagnosticCode {
    /// Every code, in numeric order within each group (A-36).
    pub const ALL: &'static [Self] = &[
        Self::E1001,
        Self::E1002,
        Self::E1003,
        Self::E1004,
        Self::E1005,
        Self::E1101,
        Self::E1102,
        Self::E1103,
        Self::E1104,
        Self::E1105,
        Self::E1106,
        Self::E1201,
        Self::E1202,
        Self::E2001,
        Self::E2002,
        Self::E2003,
        Self::E2004,
        Self::E2005,
        Self::E2006,
        Self::E2011,
        Self::E2012,
        Self::E2013,
        Self::E2020,
        Self::E2021,
        Self::E2022,
        Self::E2023,
        Self::E2024,
        Self::E2025,
        Self::W2026,
        Self::E2027,
        Self::E2028,
        Self::E2029,
        Self::W2030,
        Self::E2040,
        Self::E2041,
        Self::E2042,
        Self::E2043,
        Self::E2044,
        Self::W2045,
        Self::E2050,
        Self::E2051,
        Self::E2053,
        Self::W2052,
        Self::W2054,
        Self::W2055,
        Self::W2056,
        Self::W2057,
        Self::E2058,
        Self::W2059,
        Self::W2060,
        Self::E2061,
        Self::E3001,
        Self::W3002,
        Self::E4001,
        Self::E4002,
        Self::E4003,
        Self::W4004,
        Self::W4005,
        Self::W4006,
        Self::E4007,
        Self::E4008,
        Self::W4009,
        Self::E4010,
        Self::W4011,
        Self::W5001,
        Self::W5002,
        Self::W5003,
        Self::W5004,
        Self::W5005,
        Self::W5006,
    ];

    /// The code for a string like `"E2001"` (case-insensitive).
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|c| c.as_str().eq_ignore_ascii_case(s.trim()))
    }
}

impl fmt::Display for DiagnosticCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Secondary span label attached to a [`Diagnostic`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Label {
    /// Byte span in the source file.
    pub range: TextRange,
    /// Explanation for this span.
    pub message: String,
}

/// Machine-applicable quick-fix suggestion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FixIt {
    /// Human-readable title shown in Studio quick fixes.
    pub title: String,
    /// Byte span to replace.
    pub range: TextRange,
    /// Replacement text.
    pub replacement: String,
}

/// Semantic diagnostic produced by `gembarq-sema`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnostic {
    /// Stable diagnostic code.
    pub code: DiagnosticCode,
    /// Error or warning.
    pub severity: Severity,
    /// Primary diagnostic message.
    pub message: String,
    /// Primary byte span in the source text.
    pub range: TextRange,
    /// Optional secondary labels pointing to related declarations.
    pub labels: Vec<Label>,
    /// What to do about it, in plain words (A-36).
    pub help: Option<String>,
    /// Optional trailing notes/hints.
    pub notes: Vec<String>,
    /// Optional machine-applicable fix-its.
    pub fixits: Vec<FixIt>,
}

impl Diagnostic {
    /// Creates a new error diagnostic.
    #[must_use]
    pub fn error(code: DiagnosticCode, range: TextRange, message: impl Into<String>) -> Self {
        Self {
            code,
            severity: Severity::Error,
            message: message.into(),
            range,
            labels: Vec::new(),
            help: None,
            notes: Vec::new(),
            fixits: Vec::new(),
        }
    }

    /// Creates a new warning diagnostic.
    #[must_use]
    pub fn warning(code: DiagnosticCode, range: TextRange, message: impl Into<String>) -> Self {
        Self {
            code,
            severity: Severity::Warning,
            message: message.into(),
            range,
            labels: Vec::new(),
            help: None,
            notes: Vec::new(),
            fixits: Vec::new(),
        }
    }

    /// Attaches a machine-applicable quick-fix suggestion to this diagnostic.
    #[must_use]
    pub fn with_fixit(
        mut self,
        title: impl Into<String>,
        range: TextRange,
        replacement: impl Into<String>,
    ) -> Self {
        self.fixits.push(FixIt {
            title: title.into(),
            range,
            replacement: replacement.into(),
        });
        self
    }

    /// Attaches a secondary label to this diagnostic.
    #[must_use]
    pub fn with_label(mut self, range: TextRange, message: impl Into<String>) -> Self {
        self.labels.push(Label {
            range,
            message: message.into(),
        });
        self
    }

    /// Sets the plain-language help line (what to do about it).
    #[must_use]
    pub fn with_help(mut self, help: impl Into<String>) -> Self {
        self.help = Some(help.into());
        self
    }

    /// Attaches an explanatory note to this diagnostic.
    #[must_use]
    pub fn with_note(mut self, note: impl Into<String>) -> Self {
        self.notes.push(note.into());
        self
    }
}

/// Renders diagnostics into a deterministic, human-readable string (suitable for CLI & golden snapshots).
#[must_use]
pub fn render_diagnostics(src: &str, diags: &[Diagnostic]) -> String {
    if diags.is_empty() {
        return "no diagnostics\n".to_string();
    }
    let items: Vec<Item<'_>> = diags.iter().map(Item::from_diag).collect();
    render_items(None, src, &items)
}

/// Renders a file's syntax errors (cascades collapsed, with help lines) and diagnostics as one
/// report with `path:line:col` locations and a summary line (A-36).
#[must_use]
pub fn render_report(
    path: &str,
    src: &str,
    syntax: &[SyntaxError],
    diags: &[Diagnostic],
) -> String {
    let mut items: Vec<Item<'_>> = gembarq_syntax::primary_errors(src, syntax)
        .into_iter()
        .map(|e| Item {
            severity: "error",
            code: None,
            message: &e.message,
            range: e.range,
            help: gembarq_syntax::syntax_help(&e.message),
            notes: &[],
            labels: &[],
        })
        .collect();
    items.extend(diags.iter().map(Item::from_diag));
    if items.is_empty() {
        return String::new();
    }
    let mut out = render_items(Some(path), src, &items);
    let errors = items.iter().filter(|i| i.severity == "error").count();
    let warnings = items.len() - errors;
    let plural = |n: usize, w: &str| format!("{n} {w}{}", if n == 1 { "" } else { "s" });
    let _ = writeln!(
        out,
        "\n{path}: {}, {}",
        plural(errors, "error"),
        plural(warnings, "warning")
    );
    out
}

/// Drops errors that start where an earlier error already starts: they are follow-on reports of
/// the same mistake (A-36). Warnings are kept.
#[must_use]
pub fn dedupe(diags: Vec<Diagnostic>) -> Vec<Diagnostic> {
    let mut out: Vec<Diagnostic> = Vec::with_capacity(diags.len());
    for d in diags {
        let repeat = d.severity == Severity::Error
            && out
                .iter()
                .any(|k| k.severity == Severity::Error && k.range.start() == d.range.start());
        if !repeat {
            out.push(d);
        }
    }
    out
}

struct Item<'a> {
    severity: &'static str,
    code: Option<&'static str>,
    message: &'a str,
    range: TextRange,
    help: Option<&'a str>,
    notes: &'a [String],
    labels: &'a [Label],
}

impl<'a> Item<'a> {
    fn from_diag(d: &'a Diagnostic) -> Self {
        Self {
            severity: match d.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            },
            code: Some(d.code.as_str()),
            message: &d.message,
            range: d.range,
            help: d.help.as_deref(),
            notes: &d.notes,
            labels: &d.labels,
        }
    }
}

fn render_items(path: Option<&str>, src: &str, items: &[Item<'_>]) -> String {
    let line_starts = compute_line_starts(src);
    let last_line = items
        .iter()
        .map(|i| offset_to_line_col(&line_starts, i.range.start().into()).0)
        .max()
        .unwrap_or(1);
    let w = last_line.to_string().len();
    let pad = " ".repeat(w);
    let mut out = String::new();
    for (idx, d) in items.iter().enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        match d.code {
            Some(code) => {
                let _ = writeln!(out, "{}[{code}]: {}", d.severity, d.message);
            }
            None => {
                let _ = writeln!(out, "{}: {}", d.severity, d.message);
            }
        }
        let (line, col) = offset_to_line_col(&line_starts, d.range.start().into());
        match path {
            Some(p) => {
                let _ = writeln!(out, "{pad}--> {p}:{line}:{col}");
            }
            None => {
                let _ = writeln!(out, "{pad}--> {line}:{col}");
            }
        }
        if let Some(snippet) = line_text(src, &line_starts, line) {
            let _ = writeln!(out, "{pad} |");
            let _ = writeln!(out, "{line:>w$} | {snippet}");
            let start = col - 1;
            let len: usize = d.range.len().into();
            let width = len.min(snippet.len().saturating_sub(start)).max(1);
            let lead: String = snippet
                .chars()
                .take(snippet[..start.min(snippet.len())].chars().count())
                .map(|c| if c == '\t' { '\t' } else { ' ' })
                .collect();
            let carets = snippet
                .get(start..start + width)
                .map_or(1, |t| t.chars().count().max(1));
            let _ = writeln!(out, "{pad} | {lead}{}", "^".repeat(carets));
        }
        if let Some(help) = d.help {
            let _ = writeln!(out, "{pad} = help: {help}");
        }
        for note in d.notes {
            let _ = writeln!(out, "{pad} = note: {note}");
        }
        for label in d.labels {
            let (ll, lc) = offset_to_line_col(&line_starts, label.range.start().into());
            let _ = writeln!(out, "{pad} = see {ll}:{lc}: {}", label.message);
        }
    }
    out
}

fn compute_line_starts(src: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (i, b) in src.bytes().enumerate() {
        if b == b'\n' {
            starts.push(i + 1);
        }
    }
    starts
}

fn offset_to_line_col(line_starts: &[usize], offset: u32) -> (usize, usize) {
    let off = offset as usize;
    let line_idx = match line_starts.binary_search(&off) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };
    let col = off.saturating_sub(line_starts[line_idx]) + 1;
    (line_idx + 1, col)
}

fn line_text<'a>(src: &'a str, line_starts: &[usize], line_1based: usize) -> Option<&'a str> {
    let start = *line_starts.get(line_1based.checked_sub(1)?)?;
    let end = line_starts.get(line_1based).copied().unwrap_or(src.len());
    Some(src[start..end].trim_end_matches(['\r', '\n']))
}

/// The closest known name to a misspelled one, if it is close enough to be a likely typo
/// (case-insensitive match, or an edit distance of at most a third of the name, minimum 1) (A-36).
#[must_use]
pub fn did_you_mean<'a>(
    name: &str,
    candidates: impl IntoIterator<Item = &'a str>,
) -> Option<&'a str> {
    let lower = name.to_lowercase();
    let limit = (name.chars().count() / 3).max(1);
    let mut best: Option<(usize, &'a str)> = None;
    for c in candidates {
        if c == name || c.is_empty() {
            continue;
        }
        let d = if c.to_lowercase() == lower {
            0
        } else {
            edit_distance(&lower, &c.to_lowercase())
        };
        if d <= limit && best.is_none_or(|(bd, bc)| d < bd || (d == bd && c < bc)) {
            best = Some((d, c));
        }
    }
    best.map(|(_, c)| c)
}

fn edit_distance(a: &str, b: &str) -> usize {
    // Optimal string alignment: insertions, deletions, substitutions and adjacent swaps
    // ("bagde" → "badge") each count as one edit.
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut d = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in d.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in d[0].iter_mut().enumerate() {
        *cell = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut v = (d[i - 1][j] + 1)
                .min(d[i][j - 1] + 1)
                .min(d[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                v = v.min(d[i - 2][j - 2] + 1);
            }
            d[i][j] = v;
        }
    }
    d[a.len()][b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggests_close_names_only() {
        let names = ["badge", "line", "error", "ShopFloor"];
        assert_eq!(did_you_mean("bagde", names), Some("badge"));
        assert_eq!(did_you_mean("shopfloor", names), Some("ShopFloor"));
        assert_eq!(did_you_mean("lin", names), Some("line"));
        assert_eq!(did_you_mean("operator", names), None);
        assert_eq!(did_you_mean("x", names), None);
    }
}
