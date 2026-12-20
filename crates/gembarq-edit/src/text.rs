//! Text edits, edit application/inversion and offset encodings (UTF-8 bytes or UTF-16 units).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A single replacement of `from..to` with `insert`, in the engine's [`OffsetEncoding`].
///
/// The shape matches CodeMirror 6's `ChangeSpec`, so Studio can dispatch edits unchanged.
/// A list of edits always refers to the text *before* any of them is applied; ranges never
/// overlap.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TextEdit {
    /// Start offset (inclusive).
    pub from: u32,
    /// End offset (exclusive).
    pub to: u32,
    /// Replacement text.
    pub insert: String,
}

impl TextEdit {
    /// Creates a replacement edit.
    #[must_use]
    pub fn new(from: u32, to: u32, insert: impl Into<String>) -> Self {
        Self {
            from,
            to,
            insert: insert.into(),
        }
    }

    /// Creates a pure insertion at `at`.
    #[must_use]
    pub fn insert(at: u32, insert: impl Into<String>) -> Self {
        Self::new(at, at, insert)
    }

    /// Creates a pure deletion of `from..to`.
    #[must_use]
    pub fn delete(from: u32, to: u32) -> Self {
        Self::new(from, to, "")
    }
}

/// How offsets in [`TextEdit`]s, spans and semantic tokens are counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum OffsetEncoding {
    /// UTF-8 byte offsets (Rust, `gembarq-c`).
    #[default]
    Utf8,
    /// UTF-16 code units (JavaScript strings, CodeMirror) — used by `gembarq-wasm`.
    Utf16,
}

/// Error raised when a list of edits is malformed for the current text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditRangeError(pub String);

impl std::fmt::Display for EditRangeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Sorts edits for application and checks that they lie inside `len` and do not overlap.
///
/// Two insertions at the same offset keep their input order. An insertion at the start of a
/// deletion is applied before the deletion's text, so it survives.
pub fn normalize_edits(len: usize, edits: &[TextEdit]) -> Result<Vec<TextEdit>, EditRangeError> {
    let mut sorted: Vec<(usize, &TextEdit)> = edits.iter().enumerate().collect();
    // Stable order: by `from`, then pure insertions before replacements, then input order.
    sorted.sort_by_key(|(i, e)| (e.from, e.to != e.from, *i));
    let mut out: Vec<TextEdit> = Vec::with_capacity(sorted.len());
    let mut last_end = 0u32;
    for (_, e) in sorted {
        if e.from > e.to {
            return Err(EditRangeError(format!(
                "edit range {}..{} is reversed",
                e.from, e.to
            )));
        }
        if e.to as usize > len {
            return Err(EditRangeError(format!(
                "edit range {}..{} is outside the document (length {len})",
                e.from, e.to
            )));
        }
        if e.from < last_end {
            return Err(EditRangeError(format!(
                "edit range {}..{} overlaps a previous edit",
                e.from, e.to
            )));
        }
        last_end = e.to;
        out.push(e.clone());
    }
    Ok(out)
}

/// Applies UTF-8 byte-offset edits to `text`.
pub fn apply_edits(text: &str, edits: &[TextEdit]) -> Result<String, EditRangeError> {
    let sorted = normalize_edits(text.len(), edits)?;
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    for e in &sorted {
        let (from, to) = (e.from as usize, e.to as usize);
        if !text.is_char_boundary(from) || !text.is_char_boundary(to) {
            return Err(EditRangeError(format!(
                "edit range {from}..{to} splits a character"
            )));
        }
        out.push_str(&text[cursor..from]);
        out.push_str(&e.insert);
        cursor = to;
    }
    out.push_str(&text[cursor..]);
    Ok(out)
}

/// Returns the edits that turn the result of `apply_edits(text, edits)` back into `text`
/// (UTF-8 byte offsets). This is what a text-level undo replays.
pub fn invert_edits(text: &str, edits: &[TextEdit]) -> Result<Vec<TextEdit>, EditRangeError> {
    let sorted = normalize_edits(text.len(), edits)?;
    let mut delta: i64 = 0;
    let mut out = Vec::with_capacity(sorted.len());
    for e in &sorted {
        let new_from = (i64::from(e.from) + delta) as u32;
        let new_to = new_from + e.insert.len() as u32;
        out.push(TextEdit::new(
            new_from,
            new_to,
            &text[e.from as usize..e.to as usize],
        ));
        delta += e.insert.len() as i64 - i64::from(e.to - e.from);
    }
    Ok(out)
}

/// Collapses a set of edits into one edit covering the changed region of `old` → `new`
/// (common prefix and suffix removed). Used to report minimal whole-file diffs.
#[must_use]
pub fn diff_minimal(old: &str, new: &str) -> Option<TextEdit> {
    if old == new {
        return None;
    }
    let mut prefix = old
        .bytes()
        .zip(new.bytes())
        .take_while(|(a, b)| a == b)
        .count();
    while !old.is_char_boundary(prefix) || !new.is_char_boundary(prefix) {
        prefix -= 1;
    }
    let max_suffix = old.len().min(new.len()) - prefix;
    let mut suffix = old
        .bytes()
        .rev()
        .zip(new.bytes().rev())
        .take(max_suffix)
        .take_while(|(a, b)| a == b)
        .count();
    while !old.is_char_boundary(old.len() - suffix) || !new.is_char_boundary(new.len() - suffix) {
        suffix -= 1;
    }
    Some(TextEdit::new(
        prefix as u32,
        (old.len() - suffix) as u32,
        &new[prefix..new.len() - suffix],
    ))
}

/// Converts between UTF-8 byte offsets and the engine's public [`OffsetEncoding`] for one text.
#[derive(Debug, Clone)]
pub struct OffsetMap {
    encoding: OffsetEncoding,
    len_utf8: u32,
    len_public: u32,
    /// For every non-ASCII char: (utf8 offset after it, public offset after it).
    marks: Vec<(u32, u32)>,
    /// For every non-ASCII char: (utf8 start, public start), for boundary checks.
    starts: Vec<(u32, u32)>,
}

impl OffsetMap {
    /// Builds the map for `text`.
    #[must_use]
    pub fn new(text: &str, encoding: OffsetEncoding) -> Self {
        let mut marks = Vec::new();
        let mut starts = Vec::new();
        let mut public = 0u32;
        if encoding == OffsetEncoding::Utf16 {
            for (i, c) in text.char_indices() {
                let start = i as u32;
                let u = c.len_utf16() as u32;
                if c.len_utf8() > 1 {
                    starts.push((start, public));
                    marks.push((start + c.len_utf8() as u32, public + u));
                }
                public += u;
            }
        } else {
            public = text.len() as u32;
        }
        Self {
            encoding,
            len_utf8: text.len() as u32,
            len_public: public,
            marks,
            starts,
        }
    }

    /// Length of the text in public units.
    #[must_use]
    pub fn public_len(&self) -> u32 {
        self.len_public
    }

    /// Converts a UTF-8 byte offset (on a char boundary) to a public offset.
    #[must_use]
    pub fn to_public(&self, utf8: u32) -> u32 {
        if self.encoding == OffsetEncoding::Utf8 {
            return utf8;
        }
        let idx = self
            .marks
            .partition_point(|&(u8_after, _)| u8_after <= utf8);
        match idx.checked_sub(1) {
            Some(i) => {
                let (b, p) = self.marks[i];
                p + (utf8 - b)
            }
            None => utf8,
        }
    }

    /// Converts a public offset to a UTF-8 byte offset, or `None` if it is out of range or
    /// falls inside a character (or a surrogate pair).
    #[must_use]
    pub fn to_utf8(&self, public: u32) -> Option<u32> {
        if public > self.len_public {
            return None;
        }
        if self.encoding == OffsetEncoding::Utf8 {
            return Some(public);
        }
        // Inside a multi-unit character?
        let s = self.starts.partition_point(|&(_, p)| p < public);
        if let Some(i) = s.checked_sub(1) {
            let (_, p_start) = self.starts[i];
            let (_, p_after) = self.marks[i];
            if public > p_start && public < p_after {
                return None;
            }
        }
        let idx = self
            .marks
            .partition_point(|&(_, p_after)| p_after <= public);
        let out = match idx.checked_sub(1) {
            Some(i) => {
                let (b, p) = self.marks[i];
                b + (public - p)
            }
            None => public,
        };
        (out <= self.len_utf8).then_some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apply_and_invert_roundtrip() {
        let text = "hello ไทย world";
        let edits = vec![
            TextEdit::new(0, 5, "bye"),
            TextEdit::insert(6, "<"),
            TextEdit::new(16, 21, "!"),
        ];
        let out = apply_edits(text, &edits).unwrap();
        assert_eq!(out, "bye <ไทย !");
        let inv = invert_edits(text, &edits).unwrap();
        assert_eq!(apply_edits(&out, &inv).unwrap(), text);
    }

    #[test]
    fn rejects_overlap_and_bounds() {
        assert!(apply_edits("abc", &[TextEdit::new(0, 2, ""), TextEdit::new(1, 3, "")]).is_err());
        assert!(apply_edits("abc", &[TextEdit::new(0, 9, "")]).is_err());
    }

    #[test]
    fn utf16_offsets() {
        let text = "aไb😀c";
        let m = OffsetMap::new(text, OffsetEncoding::Utf16);
        assert_eq!(m.public_len(), 6);
        assert_eq!(m.to_public(1), 1);
        assert_eq!(m.to_public(4), 2);
        assert_eq!(m.to_public(5), 3);
        assert_eq!(m.to_public(9), 5);
        assert_eq!(m.to_utf8(2), Some(4));
        assert_eq!(m.to_utf8(4), None, "inside surrogate pair");
        assert_eq!(m.to_utf8(5), Some(9));
        assert_eq!(m.to_utf8(6), Some(10));
        assert_eq!(m.to_utf8(7), None);
    }

    #[test]
    fn minimal_diff() {
        let e = diff_minimal("abcdef", "abXef").unwrap();
        assert_eq!(e, TextEdit::new(2, 4, "X"));
        assert!(diff_minimal("a", "a").is_none());
    }
}
