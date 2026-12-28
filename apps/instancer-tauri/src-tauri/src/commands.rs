//! `plugin:gembarq-host|…` commands (RFC-001 §10.3). Each one forwards its wire arguments to
//! `gembarq-host`; the only Tauri-specific parts are `Channel`s and the native dialogs.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use gembarq_host::folders::{FolderListSpec, FolderPage, FolderSaveSpec, FolderSaved, FolderState};
use gembarq_host::http::result_to_wire;
use gembarq_host::instancer::{
    DocumentInfo, DocumentSource, DropEvent, Instancer, PackageInfo, PkgUpdate, SaveOutcome,
};
use gembarq_host::logging::{AppEntry, LogLevel};
use gembarq_host::outbox::OutboxEvent;
use gembarq_host::records::{RecordsLoadSpec, RecordsPage};
use gembarq_host::scope::FileHandle;
use gembarq_host::{BootError, BootInfo, InstancerHost, SseEvent, SseOptions, SseSpec};
use gembarq_host::{HttpRequestSpec, WatchEvent, WatchSpec};
use serde::Deserialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_dialog::DialogExt;

/// Shared host state managed by the plugin.
pub type Host<'a> = State<'a, Arc<InstancerHost>>;

/// The webview's OS drop channel (set by `drop_subscribe`).
#[derive(Default)]
pub struct DropChannel(pub Mutex<Option<Channel<DropEvent>>>);

fn instancer(host: &InstancerHost) -> Result<Arc<Instancer>, String> {
    host.current()
        .ok_or_else(|| "Gembarq Instancer has not started".to_string())
}

/// Base URL of package assets served by the `gembarq-asset` scheme. Windows (WebView2) maps custom
/// schemes to `http://<scheme>.localhost`.
#[must_use]
pub fn assets_base(digest: &str) -> String {
    let hex = digest.trim_start_matches("blake3:");
    if cfg!(windows) {
        format!("http://gembarq-asset.localhost/{hex}/")
    } else {
        format!("gembarq-asset://localhost/{hex}/")
    }
}

/// Writes in the log that a folder went away or is back (A-76).
fn tell_outbox(event: &OutboxEvent) {
    match event {
        OutboxEvent::Away { folder, problem } => log::warn!(
            "files for the folder \"{folder}\" wait on this PC until it can be used: {problem}"
        ),
        OutboxEvent::Sent { folder } => {
            log::info!("the files that waited for the folder \"{folder}\" are sent");
        }
        OutboxEvent::Dropped { folder } => {
            log::warn!("the oldest files for the folder \"{folder}\" were given up");
        }
    }
}

/// Boots on first call (§10.2) and returns `BootInfo`, or a `BootError` for the error screen.
#[tauri::command]
pub async fn boot<R: Runtime>(app: AppHandle<R>, host: Host<'_>) -> Result<BootInfo, BootError> {
    let logs = host.log_place();
    let log_folder = logs.folder.map(|f| f.display().to_string());
    match host.boot().await {
        Ok(st) => {
            let mut info = st.info().clone();
            info.assets_base = assets_base(&info.package.digest);
            info.log_folder = log_folder;
            log::info!(
                "booted {} {} (sequence {}, trust {}) from {}",
                info.package.name,
                info.package.version,
                info.package.sequence,
                info.trust.level,
                info.package.origin
            );
            if let Some(reason) = &info.package.cache_reason {
                log::warn!("package source failed, running last-known-good cache: {reason}");
            }
            st.folders.outbox().listen(|e| tell_outbox(&e));
            let wish = info.ir["app"]["window"].as_str();
            crate::window::app_is(&app, st.config.window, info.kiosk, wish);
            Ok(info)
        }
        Err(e) => {
            log::error!("{e}");
            Err(BootError {
                log_folder,
                log_problem: logs.problem,
                ..e
            })
        }
    }
}

/// Opens a runtime scope under `parent`.
#[tauri::command]
pub fn scope_open(host: Host<'_>, scope_id: String, parent: Option<String>) -> Result<(), String> {
    instancer(&host)?
        .scope_open(&scope_id, parent.as_deref())
        .map_err(|e| e.to_string())
}

/// Closes a scope and everything it owns.
#[tauri::command]
pub fn scope_close(host: Host<'_>, scope_id: String) -> Result<(), String> {
    instancer(&host)?.scope_close(&scope_id);
    Ok(())
}

/// Runs the HttpClient pipeline (§10.4); returns the `HttpResponse` wire union.
#[tauri::command]
pub async fn http_request(host: Host<'_>, spec: HttpRequestSpec) -> Result<Value, String> {
    let st = instancer(&host)?;
    Ok(result_to_wire(&st.http.request(spec).await))
}

/// Cancels an in-flight request.
#[tauri::command]
pub fn http_cancel(host: Host<'_>, req_id: u64) -> Result<(), String> {
    instancer(&host)?.http.cancel(req_id);
    Ok(())
}

/// Opens an SSE stream; events (and validation errors) arrive on `on_event`. Async so the
/// stream task is spawned on Tauri's Tokio runtime.
#[tauri::command]
pub async fn sse_open(
    host: Host<'_>,
    spec: SseSpec,
    on_event: Channel<SseEvent>,
) -> Result<(), String> {
    let st = instancer(&host)?;
    let ch = on_event.clone();
    let sink = Arc::new(move |ev: SseEvent| {
        let _ = ch.send(ev);
    });
    if let Err(error) = st.http.sse_open(spec, sink, SseOptions::default()) {
        let _ = on_event.send(SseEvent::Error { error });
        let _ = on_event.send(SseEvent::Closed);
    }
    Ok(())
}

/// Closes an SSE stream.
#[tauri::command]
pub fn sse_close(host: Host<'_>, stream_id: u64) -> Result<(), String> {
    instancer(&host)?.http.sse_close(stream_id);
    Ok(())
}

/// `{ name, extensions }` filter.
#[derive(Debug, Clone, Deserialize)]
pub struct FileFilter {
    name: String,
    extensions: Vec<String>,
}

/// `DialogOpenSpec`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogOpenSpec {
    scope_id: String,
    #[serde(default)]
    filters: Vec<FileFilter>,
    #[serde(default)]
    multiple: bool,
}

/// `DialogSaveAsSpec`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogSaveAsSpec {
    scope_id: String,
    file_id: String,
    suggested_name: String,
    #[serde(default)]
    filters: Vec<FileFilter>,
}

fn with_filters<R: Runtime>(
    mut b: tauri_plugin_dialog::FileDialogBuilder<R>,
    filters: &[FileFilter],
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    for f in filters {
        let exts: Vec<&str> = f
            .extensions
            .iter()
            .map(|e| e.trim_start_matches('.'))
            .collect();
        b = b.add_filter(&f.name, &exts);
    }
    b
}

fn into_path(p: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
    p.into_path().ok()
}

/// Native Open dialog, run from Rust (the dialog plugin is not exposed to the webview, §10.5).
#[tauri::command]
pub async fn dialog_open<R: Runtime>(
    app: AppHandle<R>,
    host: Host<'_>,
    spec: DialogOpenSpec,
) -> Result<Option<Vec<FileHandle>>, String> {
    let st = instancer(&host)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let b = with_filters(app.dialog().file(), &spec.filters);
    if spec.multiple {
        b.pick_files(move |p| {
            let _ = tx.send(p.map(|v| v.into_iter().filter_map(into_path).collect::<Vec<_>>()));
        });
    } else {
        b.pick_file(move |p| {
            let _ = tx.send(p.and_then(into_path).map(|p| vec![p]));
        });
    }
    let Some(paths) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    st.register_paths(&spec.scope_id, &paths)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Native Save dialog; copies the handle's file to the chosen path.
#[tauri::command]
pub async fn dialog_save_as<R: Runtime>(
    app: AppHandle<R>,
    host: Host<'_>,
    spec: DialogSaveAsSpec,
) -> Result<SaveOutcome, String> {
    let st = instancer(&host)?;
    st.save_as_source(&spec.scope_id, &spec.file_id)
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    with_filters(app.dialog().file(), &spec.filters)
        .set_file_name(&spec.suggested_name)
        .save_file(move |p| {
            let _ = tx.send(p.and_then(into_path));
        });
    match rx.await.ok().flatten() {
        Some(dest) => st
            .save_copy(&spec.file_id, &dest)
            .await
            .map_err(|e| e.to_string()),
        None => Ok(SaveOutcome::Cancelled),
    }
}

/// Reads a handle as text, capped at `max_bytes`. `old_page` names the code page for text that is
/// not Unicode.
#[tauri::command]
pub async fn file_read_text(
    host: Host<'_>,
    file_id: String,
    max_bytes: u64,
    old_page: Option<String>,
) -> Result<String, String> {
    let st = instancer(&host)?;
    st.scopes
        .read_text(&file_id, max_bytes, old_page.as_deref())
        .await
        .map_err(|e| e.to_string())
}

/// Opens a package asset or a file handle for reading in pieces (A-56).
#[tauri::command]
pub async fn document_open(host: Host<'_>, source: DocumentSource) -> Result<DocumentInfo, String> {
    instancer(&host)?
        .document_open(&source)
        .await
        .map_err(|e| e.to_string())
}

/// One piece of an opened document, as raw bytes (an `ArrayBuffer` in the page).
#[tauri::command]
pub async fn document_read(
    host: Host<'_>,
    id: String,
    offset: u64,
    length: u64,
) -> Result<tauri::ipc::Response, String> {
    instancer(&host)?
        .document_read(&id, offset, length)
        .await
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

/// Starts a folder watcher on an allowlisted `[watch]` key; events arrive on `on_event`.
#[tauri::command]
pub async fn watch_start(
    host: Host<'_>,
    spec: WatchSpec,
    on_event: Channel<WatchEvent>,
) -> Result<(), String> {
    let st = instancer(&host)?;
    let ch = on_event.clone();
    let sink = Arc::new(move |ev: WatchEvent| {
        let _ = ch.send(ev);
    });
    if let Err(e) = st.watch.start(spec, sink) {
        let _ = on_event.send(WatchEvent::Error { message: e.0 });
    }
    Ok(())
}

/// Stops a folder watcher.
#[tauri::command]
pub fn watch_stop(host: Host<'_>, watch_id: u64) -> Result<(), String> {
    instancer(&host)?.watch.stop(watch_id);
    Ok(())
}

/// Plays an audio cue (built-in or package override).
#[tauri::command]
pub fn audio_play(host: Host<'_>, cue: String) -> Result<(), String> {
    instancer(&host)?
        .audio
        .play(&cue)
        .map_err(|e| e.to_string())
}

/// App log line (`log` action); written by `tauri-plugin-log` to the rotating instancer log.
#[tauri::command]
pub fn log(level: String, fields: serde_json::Map<String, Value>) {
    // A-38: the entry's category picks the logger target, secret-looking fields are redacted,
    // and the message is rendered in the file format chosen in `[log] format`.
    let entry = AppEntry::new(&level, fields);
    let level = match entry.level {
        LogLevel::Error => log::Level::Error,
        LogLevel::Warn => log::Level::Warn,
        LogLevel::Debug => log::Level::Debug,
        LogLevel::Trace => log::Level::Trace,
        LogLevel::Info | LogLevel::Off => log::Level::Info,
    };
    let text = entry.render(crate::log_format());
    log::log!(target: entry.target(), level, "{text}");
}

/// Package summary plus a channel for update notices (D-21).
#[tauri::command]
pub async fn pkg_status(
    host: Host<'_>,
    on_update: Channel<PkgUpdate>,
) -> Result<PackageInfo, String> {
    let st = instancer(&host)?;
    st.watch_updates(Arc::new(move |u: PkgUpdate| {
        log::info!("package update: {u:?}");
        let _ = on_update.send(u);
    }));
    Ok(st.info().package.clone())
}

/// Applies a pending update: the webview calls this at a safe point, then `boot` again.
#[tauri::command]
pub async fn pkg_apply(host: Host<'_>) -> Result<(), String> {
    log::info!("reloading package");
    host.reload().await;
    Ok(())
}

/// Newest rows of a `RecordStore` file (A-44).
#[tauri::command]
pub async fn records_load(host: Host<'_>, spec: RecordsLoadSpec) -> Result<RecordsPage, String> {
    let st = instancer(&host)?;
    if !st.scopes.is_open(&spec.scope_id) {
        return Err(format!("scope `{}` is not open", spec.scope_id));
    }
    tokio::task::spawn_blocking(move || st.records.load(&spec.file, spec.limit))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Appends one row to a `RecordStore` file and returns the new row count (A-44).
#[tauri::command]
pub async fn records_append(host: Host<'_>, file: String, row: Value) -> Result<u64, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.records.append(&file, &row))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Every row of a `RecordStore` file, oldest first (A-44).
#[tauri::command]
pub async fn records_read_all(host: Host<'_>, file: String) -> Result<Vec<Value>, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.records.read_all(&file))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// `fileCreateText` arguments.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFileSpec {
    scope_id: String,
    name: String,
    text: String,
}

/// The newest files of a folder from `[folders]`, or of the one the operator chose (A-60).
#[tauri::command]
pub async fn folder_list(host: Host<'_>, spec: FolderListSpec) -> Result<FolderPage, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.folders.list(&spec))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Lets the operator point at another folder in the native dialog. `false` when they closed it
/// without choosing.
#[tauri::command]
pub async fn folder_choose<R: Runtime>(
    app: AppHandle<R>,
    host: Host<'_>,
    folder: String,
) -> Result<bool, String> {
    let st = instancer(&host)?;
    if !st.folders.can_choose(&folder) {
        return Err("this PC does not allow another folder here".into());
    }
    let mut dialog = app.dialog().file();
    if let Some(dir) = st.folders.start_dir(&folder) {
        dialog = dialog.set_directory(dir);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |p| {
        let _ = tx.send(p.and_then(into_path));
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(false);
    };
    st.folders
        .set_chosen(&folder, path)
        .map(|()| true)
        .map_err(|e| e.to_string())
}

/// Goes back to the folder from `instancer.toml`.
#[tauri::command]
pub fn folder_default(host: Host<'_>, folder: String) -> Result<(), String> {
    instancer(&host)?.folders.use_default(&folder);
    Ok(())
}

/// Copies a file into a folder or adds a line to a file in it, and returns the name it got. Never
/// replaces a file. With `keep` it waits on this PC while the folder is away (A-76).
#[tauri::command]
pub async fn folder_save(host: Host<'_>, spec: FolderSaveSpec) -> Result<FolderSaved, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.folders.save(&spec))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Makes a folder inside a folder and returns its name (A-76).
#[tauri::command]
pub async fn folder_make(host: Host<'_>, folder: String, name: String) -> Result<String, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.folders.make(&folder, &name))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Whether a folder can be reached now, and how many files wait for it (A-76).
#[tauri::command]
pub async fn folder_check(host: Host<'_>, folder: String) -> Result<FolderState, String> {
    let st = instancer(&host)?;
    tokio::task::spawn_blocking(move || st.folders.check(&folder))
        .await
        .map_err(|e| e.to_string())
}

/// Keeps `text` as a file of the scope for a later `dialog_save_as` (record exports, A-44).
#[tauri::command]
pub fn file_create_text(host: Host<'_>, spec: TextFileSpec) -> Result<FileHandle, String> {
    instancer(&host)?
        .create_text_file(&spec.scope_id, &spec.name, &spec.text)
        .map_err(|e| e.to_string())
}

/// Registers the channel that receives OS file drops.
#[tauri::command]
pub fn drop_subscribe(drops: State<'_, DropChannel>, on_drop: Channel<DropEvent>) {
    *drops
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(on_drop);
}
