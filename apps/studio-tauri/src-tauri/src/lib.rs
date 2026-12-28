//! Gembarq Studio desktop shell (RFC-001 §8.1, D-01): a thin Tauri v2 window around
//! `@gembarq/studio-ide`. The internal `gembarq-studio` plugin gives the webview file access through
//! native dialogs, conflict-checked saves and an external-change watcher ([`files`]). The
//! compiler and edit engine run in the webview's worker (`gembarq-wasm`), so the same app also
//! runs in a plain browser in dev mode.

pub mod assets;
pub mod commands;
pub mod files;
pub mod helper;
pub mod play;
pub mod publish;
pub mod signing;
pub mod testserver;
pub mod update;
pub mod window;

use std::path::PathBuf;

use tauri::plugin::TauriPlugin;
use tauri::{Manager as _, Runtime};

use crate::commands::StudioState;
use crate::testserver::TestServers;
use crate::update::{Installed, Source, UpdateState};

/// Name of the internal plugin; commands are `plugin:gembarq-studio|<name>`.
pub const PLUGIN_NAME: &str = "gembarq-studio";

/// The `gembarq-studio` plugin; `initial` is a file to open at start.
#[must_use]
pub fn plugin<R: Runtime>(initial: Option<PathBuf>) -> TauriPlugin<R> {
    tauri::plugin::Builder::new(PLUGIN_NAME)
        .invoke_handler(tauri::generate_handler![
            commands::initial_file,
            commands::open_dialog,
            commands::open_path,
            commands::save,
            commands::save_as,
            commands::watch,
            commands::unwatch,
            commands::read_companion,
            commands::write_companion,
            commands::list_assets,
            commands::read_asset,
            commands::add_asset,
            commands::signing_keys,
            commands::pick_folder,
            commands::publish,
            commands::create_project,
            commands::key_folder,
            commands::create_signing_key,
            commands::key_trust,
            commands::save_trust_file,
            commands::export_file,
            commands::write_docs,
            commands::helper_chat,
            commands::test_servers,
            commands::set_test_server,
            commands::remove_test_server,
            commands::live_request,
            commands::live_cancel,
            commands::update_check,
            commands::update_fetch,
            commands::update_stop,
            commands::update_install,
            commands::update_page,
            play::play_open,
            play::play_focus,
            play::play_resize,
            play::play_close,
            play::play_fullscreen,
            window::studio_size,
        ])
        .setup(move |app, _api| {
            app.manage(StudioState::new(initial));
            app.manage(TestServers::new(TestServers::default_file()));
            app.manage(play::PlayState::default());
            app.manage(window::WindowState::new(window_file(app)));
            app.manage(updates(app));
            Ok(())
        })
        .build()
}

/// Where Studio keeps the place and size of its window (A-79), in this user's own folder.
fn window_file<R: Runtime>(app: &tauri::AppHandle<R>) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("com.gembarq.studio"))
        .join("window.json")
}

/// Updates from Gembarq's releases on GitHub (A-77).
fn updates<R: Runtime>(app: &tauri::AppHandle<R>) -> UpdateState {
    // Installers wait in this user's own folder, never in one that others can write to.
    let dir = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("com.gembarq.studio"))
        .join("updates");
    update::clean(&dir);
    // A build for development can be pointed at a pretend GitHub; a release never looks.
    let source = match std::env::var("GEMBARQ_PRETEND_GITHUB") {
        Ok(base) if cfg!(debug_assertions) => Source::pretend(&base),
        _ => Source::github(),
    };
    // Tauri knows an AppImage's own file only on Linux; elsewhere there are none.
    #[cfg(target_os = "linux")]
    let appimage = app.env().appimage;
    #[cfg(not(target_os = "linux"))]
    let appimage = None;
    let installed = Installed::now(appimage);
    UpdateState::new(source, update::this_version(), installed, dir)
}

/// The first command-line argument that is not a flag (`gembarq-studio app.gembarq`).
#[must_use]
pub fn initial_path(args: impl IntoIterator<Item = String>) -> Option<PathBuf> {
    args.into_iter()
        .skip(1)
        .find(|a| !a.starts_with('-'))
        .map(PathBuf::from)
}

/// Builds and runs Studio.
pub fn run() {
    let initial = initial_path(std::env::args());
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("studio".into()),
                    }),
                ])
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(plugin(initial))
        .setup(|app| {
            window::open(app.handle());
            Ok(())
        })
        .on_window_event(|w, e| {
            window::follow(w.app_handle(), w.label(), e);
            play::follow(w.app_handle(), w.label(), e);
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|_, _| {}),
        Err(e) => {
            eprintln!("Gembarq Studio could not start: {e}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests;
