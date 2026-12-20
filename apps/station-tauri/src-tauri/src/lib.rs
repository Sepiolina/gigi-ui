//! Gembarq Station: a thin Tauri v2 shell over `gembarq-host` (RFC-001 §10.1).
//!
//! The internal `gembarq-host` plugin owns the [`StationHost`], maps each IPC command onto it
//! ([`commands`]), serves package assets on the `gembarq-asset` scheme and forwards OS file drops to
//! the webview. The webview never gets `fs`, `shell`, `http` or `dialog` permissions.

pub mod commands;

use std::sync::Arc;

use gembarq_host::config::StationConfig;
use gembarq_host::station::BootOptions;
use gembarq_host::{AudioSink, NullSink, StationHost};
use tauri::http::{Response, StatusCode, header};
use tauri::plugin::TauriPlugin;
use tauri::{DragDropEvent, Manager, RunEvent, Runtime, WindowEvent};

use crate::commands::DropChannel;

/// Name of the internal plugin; commands are `plugin:gembarq-host|<name>`.
pub const PLUGIN_NAME: &str = "gembarq-host";

/// The `gembarq-host` plugin around `host`.
#[must_use]
pub fn plugin<R: Runtime>(host: Arc<StationHost>) -> TauriPlugin<R> {
    let kiosk_path = host.options().config_path.clone();
    tauri::plugin::Builder::new(PLUGIN_NAME)
        .invoke_handler(tauri::generate_handler![
            commands::boot,
            commands::scope_open,
            commands::scope_close,
            commands::http_request,
            commands::http_cancel,
            commands::sse_open,
            commands::sse_close,
            commands::dialog_open,
            commands::dialog_save_as,
            commands::file_read_text,
            commands::watch_start,
            commands::watch_stop,
            commands::audio_play,
            commands::log,
            commands::pkg_status,
            commands::pkg_apply,
            commands::drop_subscribe,
        ])
        .setup(move |app, _api| {
            app.manage(host);
            app.manage(DropChannel::default());
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("gembarq-asset", |ctx, request, responder| {
            let host = ctx.app_handle().state::<Arc<StationHost>>();
            let asset = host.current().and_then(|st| {
                st.asset(request.uri().path())
                    .map(|(bytes, mime)| (bytes.to_vec(), mime))
            });
            let response = match asset {
                Some((body, mime)) => Response::builder()
                    .header(header::CONTENT_TYPE, mime)
                    .header(header::CACHE_CONTROL, "no-cache")
                    .body(body),
                None => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new()),
            };
            responder.respond(response.unwrap_or_else(|_| Response::new(Vec::new())));
        })
        .on_window_ready(move |window| {
            // Kiosk mode (§10.10): fullscreen without decorations.
            if StationConfig::load(&kiosk_path).is_ok_and(|c| c.kiosk) {
                let _ = window.set_decorations(false);
                let _ = window.set_fullscreen(true);
            }
        })
        .on_event(|app, event| match event {
            RunEvent::WindowEvent {
                event: WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }),
                ..
            } => {
                let host = app.state::<Arc<StationHost>>();
                let Some(drop) = host
                    .current()
                    .and_then(|st| st.os_drop(position.x, position.y, paths))
                else {
                    return;
                };
                let channel = app.state::<DropChannel>();
                let guard = channel
                    .0
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if let Some(ch) = guard.as_ref() {
                    let _ = ch.send(drop);
                }
            }
            RunEvent::Exit => app.state::<Arc<StationHost>>().shutdown(),
            _ => {}
        })
        .build()
}

/// The real audio device, or a silent sink (and the reason) when the machine has none.
fn audio_sink() -> (Arc<dyn AudioSink>, Option<String>) {
    match gembarq_host::audio::RodioSink::open() {
        Ok(sink) => (Arc::new(sink), None),
        Err(e) => (Arc::new(NullSink::default()), Some(e)),
    }
}

/// Builds and runs the Station.
pub fn run() {
    let (audio, audio_error) = audio_sink();
    let host = Arc::new(StationHost::new(BootOptions::from_env(audio)));
    let app = tauri::Builder::default()
        .setup(move |_| {
            if let Some(e) = audio_error {
                log::warn!("no audio output ({e}); audio cues are muted");
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("station".into()),
                    }),
                ])
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(10))
                .max_file_size(10 * 1024 * 1024)
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(plugin(host))
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|_, _| {}),
        Err(e) => fatal(&e.to_string()),
    }
}

/// The web view could not start (most often: WebView2 missing on Windows, D-12).
fn fatal(message: &str) -> ! {
    let hint = if cfg!(windows) {
        "Gembarq Station needs the Microsoft Edge WebView2 Runtime (Evergreen). Ask IT to install it on this PC."
    } else {
        "Gembarq Station needs WebKitGTK 4.1 (libwebkit2gtk-4.1-0)."
    };
    eprintln!("Gembarq Station could not start: {message}\n{hint}");
    #[cfg(windows)]
    {
        let _ = rfd::MessageDialog::new()
            .set_level(rfd::MessageLevel::Error)
            .set_title("Gembarq Station could not start")
            .set_description(format!("{hint}\n\n{message}"))
            .show();
    }
    std::process::exit(1)
}

#[cfg(test)]
mod tests;
