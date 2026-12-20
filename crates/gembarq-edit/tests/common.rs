//! Shared helpers for edit-engine tests.
#![allow(dead_code, missing_docs)]

use gembarq_edit::{CommandResult, EditCommand, Engine, NodeRef, OffsetEncoding};

pub const URI: &str = "file:///base.gembarq";

pub fn base() -> String {
    let p = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/edit/base.gembarq"
    );
    std::fs::read_to_string(p).unwrap().replace("\r\n", "\n")
}

pub fn example(name: &str) -> String {
    let p = format!(
        "{}/../../examples/{name}.gembarq",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read_to_string(p).unwrap().replace("\r\n", "\n")
}

pub fn engine_with(src: &str) -> Engine {
    let mut e = Engine::new(OffsetEncoding::Utf8);
    e.open(URI, src);
    e
}

pub fn r(path: &str, version: u64) -> NodeRef {
    NodeRef {
        path: path.into(),
        version,
    }
}

/// Renders each edit as the old and new versions of the lines it touches.
pub fn edits_diff(old: &str, edits: &[gembarq_edit::TextEdit]) -> String {
    let mut sorted = edits.to_vec();
    sorted.sort_by_key(|e| (e.from, e.to));
    let mut out = String::new();
    let mut delta: i64 = 0;
    let new = gembarq_edit::apply_edits(old, edits).unwrap();
    for e in &sorted {
        let (f, t) = (e.from as usize, e.to as usize);
        let ls = old[..f].rfind('\n').map_or(0, |i| i + 1);
        let le = old[t..].find('\n').map_or(old.len(), |i| t + i);
        let nf = (f as i64 + delta) as usize;
        let nt = nf + e.insert.len();
        let nls = new[..nf].rfind('\n').map_or(0, |i| i + 1);
        let nle = new[nt..].find('\n').map_or(new.len(), |i| nt + i);
        let line = old[..ls].matches('\n').count() + 1;
        out.push_str(&format!("@@ line {line}\n"));
        if !(f == t && e.insert.ends_with('\n') && f == ls) {
            for l in old[ls..le].split('\n') {
                out.push_str(&format!("-{l}\n"));
            }
        }
        let new_seg = if f == t && e.insert.ends_with('\n') && f == ls {
            &new[nls..nf + e.insert.len() - 1]
        } else {
            &new[nls..nle]
        };
        if !(f != t && e.insert.is_empty() && new[nls..nle].is_empty() && f == ls) {
            for l in new_seg.split('\n') {
                out.push_str(&format!("+{l}\n"));
            }
        }
        delta += e.insert.len() as i64 - (t - f) as i64;
    }
    out
}

/// Applies a command at the current version and returns (diff, select path) or the rejection.
pub fn run(e: &mut Engine, cmd: EditCommand) -> String {
    let v = e.version(URI).unwrap();
    let before = e.text(URI).unwrap().to_string();
    match e.apply_command(URI, v, &cmd) {
        CommandResult::Applied(a) => {
            let after = e.text(URI).unwrap().to_string();
            // Edits must reproduce the new text, and their inverse the old one.
            let replay = gembarq_edit::apply_edits(&before, &a.edits).unwrap();
            assert_eq!(replay, after, "edits do not reproduce the new text");
            let inv = gembarq_edit::invert_edits(&before, &a.edits).unwrap();
            assert_eq!(gembarq_edit::apply_edits(&after, &inv).unwrap(), before);
            assert!(a.snapshot.parse_ok);
            let sel = a.select.map_or("-".to_string(), |s| s.path);
            format!("{}select: {sel}\n", edits_diff(&before, &a.edits))
        }
        CommandResult::Rejected(r) => format!("rejected {:?}: {}\n", r.reason, r.message),
    }
}
