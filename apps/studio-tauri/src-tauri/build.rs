//! Generates the Tauri context and the ACL for the internal `gembarq-studio` plugin.

use tauri_build::{Attributes, DefaultPermissionRule, InlinedPlugin};

/// Every `plugin:gembarq-studio|…` command; `gembarq-studio:default` allows all of them.
const COMMANDS: &[&str] = &[
    "initial_file",
    "open_dialog",
    "open_path",
    "save",
    "save_as",
    "watch",
    "unwatch",
    "read_companion",
    "write_companion",
    "list_assets",
    "read_asset",
    "add_asset",
    "signing_keys",
    "pick_folder",
    "publish",
    "create_project",
    "key_folder",
    "create_signing_key",
    "key_trust",
    "save_trust_file",
    "export_file",
    "write_docs",
    "helper_chat",
    "test_servers",
    "set_test_server",
    "remove_test_server",
    "live_request",
    "live_cancel",
    "update_check",
    "update_fetch",
    "update_stop",
    "update_install",
    "update_page",
    "play_open",
    "play_focus",
    "play_resize",
    "play_close",
    "play_fullscreen",
    "studio_size",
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
            "<!doctype html><title>Gembarq Studio</title><p>Frontend not built. Run `pnpm --filter @gembarq/studio-app build`.</p>\n",
        )
        .expect("write ../dist/index.html");
    }
    println!("cargo:rerun-if-changed=../dist");

    tauri_build::try_build(
        Attributes::new().plugin(
            "gembarq-studio",
            InlinedPlugin::new()
                .commands(COMMANDS)
                .default_permission(DefaultPermissionRule::AllowAllCommands),
        ),
    )
    .expect("tauri-build");
}
