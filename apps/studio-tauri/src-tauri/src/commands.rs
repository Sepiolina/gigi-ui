//! `plugin:gembarq-studio|…` commands. Each one forwards to [`crate::files`]; the only
//! Tauri-specific parts are the native dialogs and the change `Channel`.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager as _, Runtime, State};
use tauri_plugin_dialog::DialogExt;

use crate::assets::{self, AssetFile};
use crate::files::{
    self, ExternalChange, FileWatch, KnownHash, OpenedFile, ProjectFile, SaveOutcome,
};
use crate::testserver::{TestServer, TestServerInput, TestServers};
use crate::update::{Offer, Then, UpdateError, UpdateState};
use crate::{publish, signing};

/// Studio state managed by the plugin.
#[derive(Debug, Default)]
pub struct StudioState {
    /// File passed on the command line, handed out once by `initial_file`.
    pub initial: Mutex<Option<PathBuf>>,
    /// Watched path and its watcher.
    pub watch: Mutex<Option<(PathBuf, FileWatch)>>,
    /// Hash of the watched file as Studio last read or wrote it.
    pub known: KnownHash,
    /// Poll interval for the watcher's fallback.
    pub poll: Duration,
}

impl StudioState {
    /// State that opens `initial` at start.
    #[must_use]
    pub fn new(initial: Option<PathBuf>) -> Self {
        Self {
            initial: Mutex::new(initial),
            poll: Duration::from_millis(1000),
            ..Self::default()
        }
    }

    fn is_watched(&self, path: &Path) -> bool {
        self.watch
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .is_some_and(|(p, _)| p == path)
    }
}

const FILTER_NAME: &str = "Gembarq source";
const FILTER_EXT: &[&str] = &["gembarq"];

/// The file named on the command line, once.
#[tauri::command]
pub fn initial_file(state: State<'_, StudioState>) -> Result<Option<OpenedFile>, String> {
    let path = state
        .initial
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    path.map(|p| files::read(&p)).transpose()
}

/// Shows the native Open dialog.
#[tauri::command]
pub async fn open_dialog<R: Runtime>(app: AppHandle<R>) -> Result<Option<OpenedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter(FILTER_NAME, FILTER_EXT)
        .blocking_pick_file();
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    files::read(&path).map(Some)
}

/// Opens a file by path (recent files, drag and drop).
#[tauri::command]
pub fn open_path(path: PathBuf) -> Result<OpenedFile, String> {
    files::read(&path)
}

/// Saves `text`, refusing if the disk no longer has `expected_hash`.
#[tauri::command]
pub fn save(
    state: State<'_, StudioState>,
    path: PathBuf,
    text: String,
    expected_hash: Option<String>,
) -> Result<SaveOutcome, String> {
    let watched = state.is_watched(&path);
    let previous = state.known.get();
    // Record our own version first so the watcher ignores this write.
    if watched {
        state.known.set(files::hash(text.as_bytes()));
    }
    let outcome = files::save(&path, &text, expected_hash.as_deref());
    if watched && !matches!(outcome, Ok(SaveOutcome::Saved { .. })) {
        state.known.restore(previous);
    }
    if let Ok(SaveOutcome::Saved { .. }) = &outcome {
        log::info!("saved {}", path.display());
    }
    outcome
}

/// Shows the native Save As dialog and writes the file.
#[tauri::command]
pub async fn save_as<R: Runtime>(
    app: AppHandle<R>,
    text: String,
    suggested_name: String,
) -> Result<Option<OpenedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter(FILTER_NAME, FILTER_EXT)
        .set_file_name(&suggested_name)
        .blocking_save_file();
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    files::save(&path, &text, None)?;
    files::read(&path).map(Some)
}

/// Watches `path` for external edits; replaces any earlier watch.
#[tauri::command]
pub fn watch(
    state: State<'_, StudioState>,
    path: PathBuf,
    on_change: Channel<ExternalChange>,
) -> Result<(), String> {
    let current = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    state.known.set(files::hash(&current));
    let w = FileWatch::start(
        path.clone(),
        state.known.clone(),
        state.poll,
        move |change| {
            log::info!("open file changed on disk");
            let _ = on_change.send(change);
        },
    );
    *state.watch.lock().unwrap_or_else(PoisonError::into_inner) = Some((path, w));
    Ok(())
}

/// Stops watching.
#[tauri::command]
pub fn unwatch(state: State<'_, StudioState>) {
    state
        .watch
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
}

/// Reads `<app>.mocks.json` or `<app>.tests.json` next to the source (`null` if missing).
#[tauri::command]
pub fn read_companion(source_path: PathBuf, file_name: String) -> Result<Option<String>, String> {
    publish::read_companion(&source_path, &file_name)
}

/// Writes `<app>.mocks.json` or `<app>.tests.json` next to the source.
#[tauri::command]
pub fn write_companion(
    source_path: PathBuf,
    file_name: String,
    text: String,
) -> Result<SaveOutcome, String> {
    publish::write_companion(&source_path, &file_name, &text)?;
    Ok(SaveOutcome::Saved {
        ok: true,
        hash: files::hash(text.as_bytes()),
    })
}

/// Files in the `assets` folder next to the source (A-56).
#[tauri::command]
pub fn list_assets(source_path: PathBuf) -> Result<Vec<AssetFile>, String> {
    assets::list(&source_path)
}

/// Bytes of one file in the `assets` folder; empty when it is not there (A-56).
#[tauri::command]
pub async fn read_asset(
    source_path: PathBuf,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    assets::read(&source_path, &path).map(|b| tauri::ipc::Response::new(b.unwrap_or_default()))
}

/// Adds a file to the `assets` folder (A-56). The body is the file itself; the headers say where
/// it goes, percent-encoded.
#[tauri::command]
pub async fn add_asset(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let header = |name: &str| {
        let v = request.headers().get(name).and_then(|v| v.to_str().ok());
        v.and_then(gembarq_host::percent_decode)
            .ok_or_else(|| format!("missing {name}"))
    };
    let (source, path) = (header("x-source")?, header("x-path")?);
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        // Where the webview cannot send raw bytes, Tauri sends an array of numbers.
        tauri::ipc::InvokeBody::Json(v) => {
            serde_json::from_value(v.clone()).map_err(|e| e.to_string())?
        }
    };
    assets::add(Path::new(&source), &path, &bytes)?;
    log::info!("added {path} to the assets folder");
    Ok(())
}

/// Dev keys in the user's key folder (`gembarq-c keygen`).
#[tauri::command]
pub fn signing_keys() -> Vec<publish::SigningKey> {
    gembarq_pkg::keys::default_key_dir()
        .map(|d| publish::signing_keys(&d))
        .unwrap_or_default()
}

/// The user's dev key folder (`%APPDATA%\\gembarq\\keys`, `~/.config/gembarq/keys`), A-34.
#[tauri::command]
pub fn key_folder() -> Option<String> {
    gembarq_pkg::keys::default_key_dir().map(|d| d.display().to_string())
}

fn key_dir() -> Result<PathBuf, String> {
    gembarq_pkg::keys::default_key_dir()
        .ok_or_else(|| "Cannot find your user profile folder.".to_string())
}

/// Creates a dev signing key in the key folder (A-34).
#[tauri::command]
pub fn create_signing_key(name: String) -> Result<signing::KeyTrust, String> {
    let made = signing::create_signing_key(&key_dir()?, &name)?;
    log::info!("created signing key {} ({})", made.name, made.key_id);
    Ok(made)
}

/// A key's id and public half (A-34).
#[tauri::command]
pub fn key_trust(name: String) -> Result<signing::KeyTrust, String> {
    signing::key_trust(&key_dir()?, &name)
}

/// Asks for a folder (a station's config folder or a USB stick) and adds key `name` to the
/// `trusted_keys.toml` there (A-34). `None` if cancelled.
#[tauri::command]
pub async fn save_trust_file<R: Runtime>(
    app: AppHandle<R>,
    name: String,
) -> Result<Option<signing::TrustFileWrite>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Choose the folder for trusted_keys.toml")
        .blocking_pick_folder();
    let Some(fp) = picked else { return Ok(None) };
    let dest = fp.into_path().map_err(|e| e.to_string())?;
    signing::add_to_trust_file(&key_dir()?, &name, &dest).map(Some)
}

/// Save dialog for an exported diagram or page (A-35); writes `data` and returns the path,
/// or `None` if cancelled.
#[tauri::command]
pub async fn export_file<R: Runtime>(
    app: AppHandle<R>,
    suggested_name: String,
    data: Vec<u8>,
) -> Result<Option<String>, String> {
    let ext = Path::new(&suggested_name)
        .extension()
        .map(|e| e.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut dialog = app.dialog().file().set_file_name(&suggested_name);
    if !ext.is_empty() {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(fp) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    files::atomic_write(&path, &data)?;
    Ok(Some(path.display().to_string()))
}

/// Writes generated docs into `docs/` next to the source (A-35); returns the folder.
#[tauri::command]
pub fn write_docs(source_path: PathBuf, files: Vec<files::ProjectFile>) -> Result<String, String> {
    files::write_docs(&source_path, &files).map(|d| d.display().to_string())
}

/// Sends one chat request to a model server on this computer (A-36 helper); returns the
/// response body. Other computers are refused.
#[tauri::command]
pub async fn helper_chat(url: String, body: String) -> Result<String, String> {
    crate::helper::chat(&url, body).await
}

/// The app's test servers, without their keys (A-52).
#[tauri::command]
pub fn test_servers(
    state: State<'_, TestServers>,
    source_path: PathBuf,
) -> Result<Vec<TestServer>, String> {
    state.list(&source_path)
}

/// Saves a test server for one connection of the app (A-52).
#[tauri::command]
pub fn set_test_server(
    state: State<'_, TestServers>,
    source_path: PathBuf,
    server: TestServerInput,
) -> Result<TestServer, String> {
    state.set(&source_path, server)
}

/// Forgets a test server and its key (A-52).
#[tauri::command]
pub fn remove_test_server(
    state: State<'_, TestServers>,
    source_path: PathBuf,
    api: String,
) -> Result<(), String> {
    state.remove(&source_path, &api)
}

/// Sends one request to the connection's test server; resolves to an `HttpResponse` (A-52).
#[tauri::command]
pub async fn live_request(
    state: State<'_, TestServers>,
    source_path: PathBuf,
    spec: gembarq_host::HttpRequestSpec,
    allow_changes: bool,
) -> Result<serde_json::Value, String> {
    Ok(state.request(&source_path, spec, allow_changes).await)
}

/// Stops a request on its way to a test server (A-52).
#[tauri::command]
pub fn live_cancel(state: State<'_, TestServers>, req_id: u64) {
    state.cancel(req_id);
}

/// The newer Studio on GitHub, if there is one (A-77).
#[tauri::command]
pub async fn update_check(state: State<'_, UpdateState>) -> Result<Option<Offer>, UpdateError> {
    state.check().await
}

/// Fetches and checks its installer; `on_progress` gets the bytes so far (A-77).
#[tauri::command]
pub async fn update_fetch(
    state: State<'_, UpdateState>,
    on_progress: Channel<u64>,
) -> Result<(), UpdateError> {
    let mut told = 0;
    let done = state
        .fetch(|bytes| {
            // A message for each piece of a few kilobytes would keep the page busy.
            if bytes - told >= 256 * 1024 {
                told = bytes;
                let _ = on_progress.send(bytes);
            }
        })
        .await;
    if let Err(e) = &done {
        log::warn!("the update was not fetched: {e:?}");
    }
    done
}

/// Stops fetching the installer (A-77).
#[tauri::command]
pub fn update_stop(state: State<'_, UpdateState>) {
    state.stop();
}

/// Installs the update and starts Studio again. The page has asked about unsaved changes (A-77).
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Result<(), UpdateError> {
    let worker = app.clone();
    let then =
        tauri::async_runtime::spawn_blocking(move || worker.state::<UpdateState>().install())
            .await
            .map_err(|e| UpdateError::Install {
                detail: e.to_string(),
            })?;
    match then {
        Ok(Then::Close) => app.exit(0),
        Ok(Then::Restart) => app.request_restart(),
        Err(e) => {
            log::warn!("the update was not installed: {e:?}");
            return Err(e);
        }
    }
    Ok(())
}

/// Shows the release in the author's browser (A-77).
#[tauri::command]
pub fn update_page(state: State<'_, UpdateState>) -> Result<(), UpdateError> {
    let page = state.page().ok_or(UpdateError::Nothing)?;
    open::that_detached(page).map_err(|e| UpdateError::Install {
        detail: e.to_string(),
    })
}

/// Native folder picker for Publish.
#[tauri::command]
pub async fn pick_folder<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// Asks for a parent folder and creates a new project folder in it (A-33). `None` if cancelled.
#[tauri::command]
pub async fn create_project<R: Runtime>(
    app: AppHandle<R>,
    folder: String,
    files: Vec<ProjectFile>,
    main: String,
) -> Result<Option<OpenedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Choose where to create the project folder")
        .blocking_pick_folder();
    let Some(fp) = picked else { return Ok(None) };
    let parent = fp.into_path().map_err(|e| e.to_string())?;
    let opened = files::create_project(&parent, &folder, &files, &main)?;
    log::info!("created project {}", parent.join(&folder).display());
    Ok(Some(opened))
}

/// Build + pack + sign → folder or LAN share (RFC-001 §8.5).
#[tauri::command]
pub async fn publish(req: publish::PublishRequest) -> publish::PublishOutcome {
    let now = gembarq_pkg::time::format_rfc3339(gembarq_pkg::time::now_unix());
    let key_dir = gembarq_pkg::keys::default_key_dir();
    publish::publish(&req, key_dir.as_deref(), &now)
}
