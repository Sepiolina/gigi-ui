//! The window an app plays in (RFC-001 §8.5, A-71): the page of the running app at the size of a
//! client PC's screen, with the system's own title bar. It gets no permission at all (the
//! capability names the `main` window only) and talks to Studio through a broadcast channel.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

/// Start of the window's label. Each run has a label of its own: a window that is closing keeps its
/// label for a moment, and Play must work then too.
const PREFIX: &str = "play-";

/// Smallest side the window can have.
const SMALLEST: f64 = 200.0;

/// What `play_open` asks for. `width` and `height` are the room for the app, without the frame.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayRequest {
    /// Name of the channel to Studio.
    pub id: String,
    /// What the title bar says until the app has started.
    pub title: String,
    /// Width in logical pixels.
    pub width: f64,
    /// Height in logical pixels.
    pub height: f64,
    /// Stays in front of Studio.
    pub on_top: bool,
}

/// Where the last window stood, for the next one of that size.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Place {
    asked: (f64, f64),
    at: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
}

/// The window's place while Studio runs, and who hears that a window is gone.
#[derive(Default)]
pub struct PlayState {
    place: Mutex<Option<Place>>,
    on_closed: Mutex<HashMap<String, Channel<()>>>,
}

impl PlayState {
    fn remember(&self, place: Place) {
        *self.place.lock().unwrap_or_else(PoisonError::into_inner) = Some(place);
    }

    fn last(&self, asked: (f64, f64)) -> Option<Place> {
        (*self.place.lock().unwrap_or_else(PoisonError::into_inner)).filter(|p| p.asked == asked)
    }

    fn channels(&self) -> MutexGuard<'_, HashMap<String, Channel<()>>> {
        self.on_closed
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// The page for a channel. Only letters and digits get into the address.
fn page(id: &str) -> Result<WebviewUrl, String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("The window to play in needs a name of letters and digits.".into());
    }
    Ok(WebviewUrl::App(format!("preview.html?play={id}").into()))
}

/// The window of a run, if it is open.
fn find<R: Runtime>(app: &AppHandle<R>, id: &str) -> Option<WebviewWindow<R>> {
    app.get_webview_window(&format!("{PREFIX}{id}"))
}

/// Closes every window an app plays in.
fn close_all<R: Runtime>(app: &AppHandle<R>) {
    for (label, w) in app.webview_windows() {
        if label.starts_with(PREFIX) {
            let _ = w.destroy();
        }
    }
}

fn remember<R: Runtime>(window: &WebviewWindow<R>, asked: (f64, f64)) {
    // A minimized window reports a place off the screen on Windows.
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    if let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) {
        window
            .state::<PlayState>()
            .remember(Place { asked, at, size });
    }
}

/// Opens the window, in place of an earlier one. `on_closed` hears when it is gone.
///
/// # Errors
/// If the window cannot be made.
pub fn open<R: Runtime>(
    app: &AppHandle<R>,
    req: &PlayRequest,
    on_closed: Channel<()>,
) -> Result<(), String> {
    let url = page(&req.id)?;
    close_all(app);
    let asked = (req.width.max(SMALLEST), req.height.max(SMALLEST));
    let last = app.state::<PlayState>().last(asked);
    let window = WebviewWindowBuilder::new(app, format!("{PREFIX}{}", req.id), url)
        .title(&req.title)
        .inner_size(asked.0, asked.1)
        .min_inner_size(SMALLEST, SMALLEST)
        .always_on_top(req.on_top)
        // The app's own drop zones take files, as on a client PC in Preview.
        .disable_drag_drop_handler()
        .center()
        // The page writes the app's name and the size of the window into its title.
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(&title);
        })
        .build()
        .map_err(|e| e.to_string())?;
    if let Some(p) = last {
        let _ = window.set_size(p.size);
        let _ = window.set_position(p.at);
    }
    app.state::<PlayState>()
        .channels()
        .insert(req.id.clone(), on_closed);
    // The handler must own neither its window nor the channel: Tauri drops the handler while it
    // removes the window, and both ask Tauri for a window when they are dropped.
    let (app, id) = (app.clone(), req.id.clone());
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { .. } => {
            if let Some(w) = find(&app, &id) {
                remember(&w, asked);
            }
        }
        WindowEvent::Destroyed => {
            let heard = app.state::<PlayState>().channels().remove(&id);
            tauri::async_runtime::spawn_blocking(move || heard.map(|c| c.send(())));
        }
        _ => {}
    });
    log::info!("an app plays in its own window");
    Ok(())
}

/// Opens the window an app plays in.
#[tauri::command]
pub async fn play_open<R: Runtime>(
    app: AppHandle<R>,
    req: PlayRequest,
    on_closed: Channel<()>,
) -> Result<(), String> {
    open(&app, &req, on_closed)
}

/// Brings the window to the front.
#[tauri::command]
pub async fn play_focus<R: Runtime>(app: AppHandle<R>, id: String) {
    if let Some(w) = find(&app, &id) {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Gives the app another amount of room.
#[tauri::command]
pub async fn play_resize<R: Runtime>(app: AppHandle<R>, id: String, width: f64, height: f64) {
    if let Some(w) = find(&app, &id) {
        let _ = w.unmaximize();
        let _ = w.set_size(LogicalSize::new(width.max(SMALLEST), height.max(SMALLEST)));
    }
}

/// Closes the window. The size it was opened with tells the next one where to stand.
#[tauri::command]
pub async fn play_close<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let Some(w) = find(&app, &id) else {
        return Ok(());
    };
    remember(&w, (width.max(SMALLEST), height.max(SMALLEST)));
    w.destroy().map_err(|e| e.to_string())
}

/// The window goes with Studio: nobody would answer the app any more.
pub fn close_with_studio<R: Runtime>(app: &AppHandle<R>, label: &str, event: &WindowEvent) {
    if label == "main" && matches!(event, WindowEvent::Destroyed) {
        close_all(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_plain_name_gets_into_the_address() {
        assert!(
            matches!(page("a1B2"), Ok(WebviewUrl::App(p)) if p.to_str() == Some("preview.html?play=a1B2"))
        );
        for bad in ["", "a&b", "../x", "a b", "a#"] {
            assert!(page(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_last_place_counts_for_the_same_size_only() {
        let s = PlayState::default();
        let place = Place {
            asked: (800.0, 600.0),
            at: PhysicalPosition::new(5, 6),
            size: PhysicalSize::new(900, 650),
        };
        s.remember(place);
        assert_eq!(s.last((800.0, 600.0)), Some(place));
        assert_eq!(s.last((1024.0, 768.0)), None);
    }
}
