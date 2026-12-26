//! Gembarq Instancer: a thin Tauri v2 shell over `gembarq-host` (RFC-001 §10.1).
//!
//! The internal `gembarq-host` plugin owns the [`InstancerHost`], maps each IPC command onto it
//! ([`commands`]), serves package assets on the `gembarq-asset` scheme and forwards OS file drops to
//! the webview. The webview never gets `fs`, `shell`, `http` or `dialog` permissions.

pub mod commands;

use std::path::Path;
use std::sync::{Arc, OnceLock};

use gembarq_host::config::{InstancerConfig, WindowConfig};
use gembarq_host::instancer::BootOptions;
use gembarq_host::logging::{
    CATEGORIES, LOG_FILE, LogConfig, LogFormat, LogLevel, LogPlace, format_line, target_of,
    utc_timestamp,
};
use gembarq_host::{AudioSink, InstancerHost, LogSender, NullSink, OutboxEvent};
use tauri::http::{Response, StatusCode, header};
use tauri::plugin::TauriPlugin;
use tauri::{DragDropEvent, Manager, RunEvent, Runtime, WindowEvent};

use crate::commands::DropChannel;

/// Name of the internal plugin; commands are `plugin:gembarq-host|<name>`.
pub const PLUGIN_NAME: &str = "gembarq-host";

/// The `gembarq-host` plugin around `host`.
#[must_use]
pub fn plugin<R: Runtime>(host: Arc<InstancerHost>) -> TauriPlugin<R> {
    let config_path = host.options().config_path.clone();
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
            commands::document_open,
            commands::document_read,
            commands::watch_start,
            commands::watch_stop,
            commands::audio_play,
            commands::log,
            commands::pkg_status,
            commands::pkg_apply,
            commands::drop_subscribe,
            commands::records_load,
            commands::folder_list,
            commands::folder_choose,
            commands::folder_default,
            commands::folder_save,
            commands::folder_make,
            commands::folder_check,
            commands::records_append,
            commands::records_read_all,
            commands::file_create_text,
        ])
        .setup(move |app, _api| {
            app.manage(host);
            app.manage(DropChannel::default());
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("gembarq-asset", |ctx, request, responder| {
            let host = ctx.app_handle().state::<Arc<InstancerHost>>();
            let asset = host.current().and_then(|st| {
                st.asset(&gembarq_host::percent_decode(request.uri().path())?)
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
            // Kiosk mode (§10.10): fullscreen. The page draws no title bar then (A-55), and the
            // window never has the system's (`decorations: false` in tauri.conf.json).
            // Without a readable config the window keeps its standard size and shows the problem.
            let Ok(config) = InstancerConfig::load(&config_path) else {
                return;
            };
            if config.kiosk {
                let _ = window.set_fullscreen(true);
            } else {
                size_window(&window, config.window);
            }
        })
        .on_event(|app, event| match event {
            RunEvent::WindowEvent {
                event: WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }),
                ..
            } => {
                let host = app.state::<Arc<InstancerHost>>();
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
            RunEvent::Exit => app.state::<Arc<InstancerHost>>().shutdown(),
            _ => {}
        })
        .build()
}

/// Opens the window with the size `[window]` in `instancer.toml` asks for (A-56), in the middle of
/// the screen and never larger than it.
fn size_window<R: Runtime>(window: &tauri::Window<R>, c: WindowConfig) {
    let screen = window.current_monitor().ok().flatten().map(|m| {
        let area = m.work_area();
        let at = area.position.to_logical::<f64>(m.scale_factor());
        let size = area.size.to_logical::<f64>(m.scale_factor());
        (at, (size.width, size.height))
    });
    let (w, h) = c.fitted(screen.map(|(_, size)| size));
    // A size asked for below the standard smallest one is meant.
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(w.min(800.0), h.min(600.0))));
    let _ = window.set_size(tauri::LogicalSize::new(w, h));
    // Not `center()`: that can still measure the window as it was before.
    if let Some((at, (sw, sh))) = screen {
        let (x, y) = (at.x + (sw - w) / 2.0, at.y + (sh - h) / 2.0);
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    }
    if c.maximized {
        let _ = window.maximize();
    }
}

static LOG_FORMAT: OnceLock<LogFormat> = OnceLock::new();

/// The line format chosen in `[log] format` (text until the config is read).
pub(crate) fn log_format() -> LogFormat {
    LOG_FORMAT.get().copied().unwrap_or_default()
}

fn level_filter(l: LogLevel) -> log::LevelFilter {
    match l {
        LogLevel::Off => log::LevelFilter::Off,
        LogLevel::Error => log::LevelFilter::Error,
        LogLevel::Warn => log::LevelFilter::Warn,
        LogLevel::Info => log::LevelFilter::Info,
        LogLevel::Debug => log::LevelFilter::Debug,
        LogLevel::Trace => log::LevelFilter::Trace,
    }
}

/// The log plugin as `[log]` describes it (A-38): rotating files in `folder` (none when no folder
/// can be written), stdout, a level per category, and text or JSON lines.
fn log_plugin<R: Runtime>(
    c: &LogConfig,
    folder: Option<&Path>,
    outbox_dir: &Path,
) -> TauriPlugin<R> {
    use tauri_plugin_log::{Builder, RotationStrategy, Target, TargetKind};
    let file = folder.map(|path| {
        Target::new(TargetKind::Folder {
            path: path.to_path_buf(),
            file_name: Some(LOG_FILE.into()),
        })
    });
    let send = c.send.as_ref().map(|s| {
        let to = s.root.display().to_string();
        let room = c.max_file_mb * (c.keep_files as u64 + 1) * 1024 * 1024;
        let sender = LogSender::new(s, outbox_dir.join("log"), room, move |e| {
            let to = to.clone();
            // The logger may be writing the very line that led here, so it is told from outside.
            std::thread::spawn(move || tell_log_sender(&e, &to));
        });
        let sender: Box<dyn std::io::Write + Send> = Box::new(sender);
        Target::new(TargetKind::Dispatch(
            tauri_plugin_log::fern::Dispatch::new().chain(sender),
        ))
    });
    let format = c.format;
    let mut b = Builder::new()
        .clear_targets()
        .targets(
            std::iter::once(Target::new(TargetKind::Stdout))
                .chain(file)
                .chain(send),
        )
        .rotation_strategy(RotationStrategy::KeepSome(c.keep_files))
        .max_file_size(u128::from(c.max_file_mb) * 1024 * 1024)
        .level(level_filter(c.level_for("host")))
        .format(move |out, message, record| {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let level = match record.level() {
                log::Level::Error => LogLevel::Error,
                log::Level::Warn => LogLevel::Warn,
                log::Level::Info => LogLevel::Info,
                log::Level::Debug => LogLevel::Debug,
                log::Level::Trace => LogLevel::Trace,
            };
            out.finish(format_args!(
                "{}",
                format_line(
                    format,
                    &utc_timestamp(now),
                    level,
                    record.target(),
                    &message.to_string()
                )
            ));
        });
    for category in CATEGORIES {
        if category != "host" {
            b = b.level_for(target_of(category), level_filter(c.level_for(category)));
        }
    }
    b.build()
}

/// Writes in the log whether its lines get to the folder of `[log.send]` (A-76).
fn tell_log_sender(event: &OutboxEvent, to: &str) {
    match event {
        OutboxEvent::Away { problem, .. } => {
            log::warn!("log lines for `{to}` wait on this PC until it can be used: {problem}");
        }
        OutboxEvent::Sent { .. } => log::info!("the log lines that waited are in `{to}` now"),
        OutboxEvent::Dropped { .. } => log::warn!(
            "`{to}` has been away for long: the oldest log lines for it are given up, and only this PC's log files may still have them"
        ),
    }
}

/// Starts logging in the folder that `instancer.toml` names, or in the usual one when that cannot be
/// written (A-75). An app runs without its log rather than not at all.
pub(crate) fn start_logging<R: Runtime>(
    app: &tauri::AppHandle<R>,
    c: &LogConfig,
    outbox_dir: &Path,
) -> LogPlace {
    let usual = app.path().app_log_dir().ok();
    let mut place = LogPlace::choose(c.folder.as_deref(), usual.as_deref());
    if let Err(e) = app.plugin(log_plugin(c, place.folder.as_deref(), outbox_dir)) {
        place = LogPlace {
            folder: None,
            problem: Some(e.to_string()),
        };
        eprintln!("Gembarq Instancer runs without a log: {e}");
    }
    if let Some(problem) = &place.problem {
        log::warn!("{problem}");
    }
    place
}

/// The real audio device, or a silent sink (and the reason) when the machine has none.
fn audio_sink() -> (Arc<dyn AudioSink>, Option<String>) {
    match gembarq_host::audio::RodioSink::open() {
        Ok(sink) => (Arc::new(sink), None),
        Err(e) => (Arc::new(NullSink::default()), Some(e)),
    }
}

/// Builds and runs the Instancer.
pub fn run() {
    let (audio, audio_error) = audio_sink();
    let options = BootOptions::from_env(audio);
    // Logging starts before boot, so a broken instancer.toml is logged too (with the defaults).
    let (log_config, outbox_dir, log_error) = match InstancerConfig::load(&options.config_path) {
        Ok(c) => (c.log, c.outbox_dir, None),
        Err(e) => (
            LogConfig::default(),
            InstancerConfig::default_outbox_dir(),
            Some(e.to_string()),
        ),
    };
    let _ = LOG_FORMAT.set(log_config.format);
    let host = Arc::new(InstancerHost::new(options));
    let app = tauri::Builder::default()
        .setup(move |app| {
            app.state::<Arc<InstancerHost>>()
                .set_log_place(start_logging(app.handle(), &log_config, &outbox_dir));
            if let Some(e) = audio_error {
                log::warn!("no audio output ({e}); audio cues are muted");
            }
            if let Some(e) = log_error {
                log::warn!("logging uses the defaults: {e}");
            }
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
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
        "Gembarq Instancer needs the Microsoft Edge WebView2 Runtime (Evergreen). Ask IT to install it on this PC."
    } else {
        "Gembarq Instancer needs WebKitGTK 4.1 (libwebkit2gtk-4.1-0)."
    };
    eprintln!("Gembarq Instancer could not start: {message}\n{hint}");
    #[cfg(windows)]
    {
        let _ = rfd::MessageDialog::new()
            .set_level(rfd::MessageLevel::Error)
            .set_title("Gembarq Instancer could not start")
            .set_description(format!("{hint}\n\n{message}"))
            .show();
    }
    std::process::exit(1)
}

#[cfg(test)]
mod tests;
