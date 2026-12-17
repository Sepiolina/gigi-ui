//! Structured compiler diagnostics (codes, severities, spans, secondary labels, notes, fix-its)
//! and deterministic snapshot rendering (RFC-001 §6.3, §6.6).

use std::fmt::{self, Write as _};

use gigiui_syntax::TextRange;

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
        }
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

/// Semantic diagnostic produced by `gigiui-sema`.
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
            notes: Vec::new(),
            fixits: Vec::new(),
        }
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
    let line_starts = compute_line_starts(src);
    let mut out = String::new();
    for (idx, d) in diags.iter().enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        let sev = match d.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
        };
        let (line, col) = offset_to_line_col(&line_starts, d.range.start().into());
        let _ = writeln!(out, "{sev}[{}]: {}", d.code, d.message);
        let _ = writeln!(out, "  --> {line}:{col}");
        if let Some(snippet) = line_text(src, &line_starts, line) {
            let _ = writeln!(out, "   | {snippet}");
        }
        for label in &d.labels {
            let (ll, lc) = offset_to_line_col(&line_starts, label.range.start().into());
            let _ = writeln!(out, "  label ({ll}:{lc}): {}", label.message);
        }
        for note in &d.notes {
            let _ = writeln!(out, "  note: {note}");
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
