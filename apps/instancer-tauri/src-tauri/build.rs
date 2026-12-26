//! Generates the Tauri context and the ACL for the internal `gembarq-host` plugin (RFC-001 §10.10).

use tauri_build::{Attributes, DefaultPermissionRule, InlinedPlugin};

/// Every `plugin:gembarq-host|…` command. `gembarq-host:default` allows all of them; the main window's
/// capability grants only that (no `fs`, `shell`, `http` or `dialog` permissions).
const COMMANDS: &[&str] = &[
    "boot",
    "scope_open",
    "scope_close",
    "http_request",
    "http_cancel",
    "sse_open",
    "sse_close",
    "dialog_open",
    "dialog_save_as",
    "file_read_text",
    "document_open",
    "document_read",
    "watch_start",
    "watch_stop",
    "audio_play",
    "log",
    "pkg_status",
    "pkg_apply",
    "drop_subscribe",
    "records_load",
    "folder_list",
    "folder_choose",
    "folder_default",
    "folder_save",
    "folder_make",
    "folder_check",
    "records_append",
    "records_read_all",
    "file_create_text",
];

fn main() {
    // `generate_context!` embeds `../dist`. Plain `cargo build/test/clippy` runs (CI `rust` job)
    // do not build the frontend first, so give them a placeholder page; `pnpm tauri build` runs
    // `vite build` before compiling and overwrites it.
    let dist = std::path::Path::new("../dist");
    if !dist.join("index.html").exists() {
        std::fs::create_dir_all(dist).expect("create ../dist");
        std::fs::write(
            dist.join("index.html"),
            "<!doctype html><title>Gembarq Instancer</title><p>Frontend not built. Run `pnpm --filter @gembarq/instancer-app build`.</p>\n",
        )
        .expect("write ../dist/index.html");
    }
    println!("cargo:rerun-if-changed=../dist");

    tauri_build::try_build(
        Attributes::new().plugin(
            "gembarq-host",
            InlinedPlugin::new()
                .commands(COMMANDS)
                .default_permission(DefaultPermissionRule::AllowAllCommands),
        ),
    )
    .expect("tauri-build");
}
