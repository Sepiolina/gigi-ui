//! Lists the built-in behaviors from `descriptors/behaviors/*.json`, so adding a behavior
//! is adding one file: the list, the count and the embedded descriptors all follow from it.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::{env, fs};

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"))
        .join("descriptors")
        .join("behaviors");
    println!("cargo:rerun-if-changed={}", dir.display());

    let mut kinds: Vec<String> = fs::read_dir(&dir)
        .expect("read descriptors/behaviors")
        .filter_map(|e| {
            let path = e.expect("descriptor entry").path();
            (path.extension().is_some_and(|x| x == "json"))
                .then(|| path.file_stem().unwrap().to_string_lossy().into_owned())
        })
        .collect();
    kinds.sort();

    let mut out =
        String::from("/// Built-in v1 behavior kinds: one per file in `descriptors/behaviors/`.\n");
    out.push_str("pub const BUILTIN_BEHAVIORS: &[&str] = &[\n");
    for k in &kinds {
        writeln!(out, "    {k:?},").unwrap();
    }
    out.push_str("];\n\nconst RAW_BEHAVIORS: &[&str] = &[\n");
    for k in &kinds {
        let file = dir.join(format!("{k}.json"));
        println!("cargo:rerun-if-changed={}", file.display());
        writeln!(out, "    include_str!({:?}),", file.display().to_string()).unwrap();
    }
    out.push_str("];\n");

    let dest = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("behaviors.rs");
    fs::write(dest, out).expect("write behaviors.rs");
}
