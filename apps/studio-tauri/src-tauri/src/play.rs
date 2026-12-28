//! The window an app plays in (RFC-001 §8.5, A-71): the page of the running app at the size of a
//! client PC's screen, with the system's own title bar. It gets no permission at all (the
//! capability names the `main` window only) and talks to Studio through a broadcast channel.
//!
//! An app for a larger screen than the author's is drawn smaller (A-79): it still has the room of
//! the client PC, and all of it can be seen. An app that fills the screen of its PC does so here
//! too, without a title bar (A-80).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use gembarq_host::screen::{Rect, Screen, screen_of};
use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::{
    AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use crate::window::{STILL, frame_of, place_of, put, screens};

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
    /// Fills the screen, without a title bar (A-80).
    #[serde(default)]
    pub fullscreen: bool,
}

/// Where the last window stood, for the next one of that size.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Place {
    asked: (f64, f64),
    at: Rect,
    zoom: f64,
}

/// How the app in the open window is drawn.
#[derive(Debug, Clone, PartialEq)]
struct Shown {
    /// 1.0 is the real size; less when the author's screen is too small for that.
    zoom: f64,
    /// The screen it was fitted to.
    on: Option<Screen>,
    /// What the page wants in the title bar.
    title: String,
}

/// The window's place while Studio runs, and who hears that a window is gone.
#[derive(Default)]
pub struct PlayState {
    place: Mutex<Option<Place>>,
    shown: Mutex<Option<Shown>>,
    on_closed: Mutex<HashMap<String, Channel<()>>>,
    /// Goes up with each move, so that only the last one of a row is acted on.
    moves: AtomicU64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl PlayState {
    fn remember(&self, place: Place) {
        *lock(&self.place) = Some(place);
    }

    fn last(&self, asked: (f64, f64)) -> Option<Place> {
        (*lock(&self.place)).filter(|p| p.asked == asked)
    }

    fn channels(&self) -> MutexGuard<'_, HashMap<String, Channel<()>>> {
        lock(&self.on_closed)
    }

    fn zoom(&self) -> f64 {
        lock(&self.shown).as_ref().map_or(1.0, |s| s.zoom)
    }
}

/// The title bar: what the page says, and how much smaller the app is drawn than on its PC.
fn title_text(title: &str, zoom: f64) -> String {
    if zoom > 0.995 {
        title.to_owned()
    } else {
        format!("{title} ({} %)", (zoom * 100.0).round())
    }
}

/// Where the window goes for an app that needs `size` points on `screen`, and how large the app is
/// drawn there. `frame` is the title bar and the edges in pixels, `at` where it stands now.
fn fitted(
    screen: &Screen,
    size: (f64, f64),
    frame: (u32, u32),
    at: Option<(i32, i32)>,
) -> (Rect, f64) {
    let zoom = screen.shrink_for(size, frame);
    let points = |v: f64, frame: u32| v * zoom + f64::from(frame) / screen.scale;
    let middle = screen.middle((points(size.0, frame.0), points(size.1, frame.1)));
    let to = at.map_or(middle, |(x, y)| screen.keep(Rect { x, y, ..middle }));
    (to, zoom)
}

/// Gives the app `size` points of room on `screen`.
fn fit<R: Runtime>(
    w: &WebviewWindow<R>,
    screen: &Screen,
    size: (f64, f64),
    at: Option<(i32, i32)>,
) {
    let (to, zoom) = fitted(screen, size, frame_of(w), at);
    draw(w, zoom, Some(*screen));
    put(w, to);
}

/// Draws the app at `zoom` and says so in the title bar.
fn draw<R: Runtime>(w: &WebviewWindow<R>, zoom: f64, on: Option<Screen>) {
    let state = w.state::<PlayState>();
    let title = {
        let mut shown = lock(&state.shown);
        let title = shown.take().map_or_else(String::new, |s| s.title);
        *shown = Some(Shown {
            zoom,
            on,
            title: title.clone(),
        });
        title
    };
    let _ = w.set_zoom(zoom);
    if !title.is_empty() {
        let _ = w.set_title(&title_text(&title, zoom));
    }
}

/// The room the app has now, in points of the client PC.
fn room<R: Runtime>(w: &WebviewWindow<R>, zoom: f64) -> Option<(f64, f64)> {
    let (size, scale) = (w.inner_size().ok()?, w.scale_factor().ok()?);
    let points = |v: u32| (f64::from(v) / scale / zoom).round();
    (size.width > 0 && size.height > 0).then(|| (points(size.width), points(size.height)))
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
    // A minimized window reports a place off the screen on Windows, and one that fills the screen
    // has none of its own.
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    if let Some(at) = place_of(window) {
        let state = window.state::<PlayState>();
        let zoom = state.zoom();
        state.remember(Place { asked, at, zoom });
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
    *lock(&app.state::<PlayState>().shown) = Some(Shown {
        zoom: 1.0,
        on: None,
        title: req.title.clone(),
    });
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
            let state = w.state::<PlayState>();
            let zoom = state.zoom();
            let _ = w.set_title(&title_text(&title, zoom));
            if let Some(s) = lock(&state.shown).as_mut() {
                s.title = title;
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    let screens = screens(&window);
    // Where the last one stood, else on the screen that Studio is on.
    if let Some((p, s)) = last.and_then(|p| Some((p, screen_of(&screens, p.at)?))) {
        draw(&window, p.zoom, Some(s));
        put(&window, s.keep(p.at));
    } else if let Some(s) = app
        .get_webview_window("main")
        .and_then(|m| screen_of(&screens, place_of(&m)?))
        .or_else(|| screens.first().copied())
    {
        fit(&window, &s, asked, None);
    }
    if req.fullscreen {
        fill(&window, true);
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

/// Lets the app fill the screen without a title bar, or gives it its window back (A-80).
fn fill<R: Runtime>(w: &WebviewWindow<R>, on: bool) {
    // On the whole screen the app has the size of that screen, as the Instancer shows it there.
    let zoom = if on {
        1.0
    } else {
        w.state::<PlayState>().zoom()
    };
    let _ = w.set_fullscreen(on);
    let _ = w.set_zoom(zoom);
}

/// Gives the app another amount of room.
#[tauri::command]
pub async fn play_resize<R: Runtime>(app: AppHandle<R>, id: String, width: f64, height: f64) {
    let Some(w) = find(&app, &id) else { return };
    if w.is_fullscreen().unwrap_or(false) {
        fill(&w, false);
    }
    let _ = w.unmaximize();
    let size = (width.max(SMALLEST), height.max(SMALLEST));
    let place = place_of(&w);
    let all = screens(&w);
    let on = place.and_then(|p| screen_of(&all, p));
    if let Some(s) = on.or_else(|| all.first().copied()) {
        fit(&w, &s, size, place.map(|p| (p.x, p.y)));
    }
}

/// Fills the screen with the app, or gives it its window back.
#[tauri::command]
pub async fn play_fullscreen<R: Runtime>(app: AppHandle<R>, id: String, on: Option<bool>) {
    if let Some(w) = find(&app, &id) {
        let on = on.unwrap_or_else(|| !w.is_fullscreen().unwrap_or(false));
        fill(&w, on);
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

/// The window goes with Studio, as nobody would answer the app any more, and it is fitted again when
/// it was carried to another screen (A-79).
pub fn follow<R: Runtime>(app: &AppHandle<R>, label: &str, event: &WindowEvent) {
    if label == "main" {
        if matches!(event, WindowEvent::Destroyed) {
            close_all(app);
        }
        return;
    }
    if !label.starts_with(PREFIX)
        || !matches!(
            event,
            WindowEvent::Moved(_) | WindowEvent::ScaleFactorChanged { .. }
        )
    {
        return;
    }
    let this = app
        .state::<PlayState>()
        .moves
        .fetch_add(1, Ordering::Relaxed)
        + 1;
    let (app, label) = (app.clone(), label.to_owned());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STILL).await;
        if app.state::<PlayState>().moves.load(Ordering::Relaxed) == this
            && let Some(w) = app.get_webview_window(&label)
        {
            settle(&w);
        }
    });
}

/// The window stands still on another screen than before: the app keeps the room it has, and is
/// drawn as large as this screen allows.
fn settle<R: Runtime>(w: &WebviewWindow<R>) {
    if w.is_minimized().unwrap_or(false)
        || w.is_maximized().unwrap_or(false)
        || w.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let state = w.state::<PlayState>();
    let (zoom, before) = match lock(&state.shown).as_ref() {
        Some(s) => (s.zoom, s.on),
        None => return,
    };
    let Some(place) = place_of(w) else { return };
    let all = screens(w);
    let Some(here) = screen_of(&all, place).or_else(|| all.first().copied()) else {
        return;
    };
    if before != Some(here)
        && let Some(size) = room(w, zoom)
    {
        fit(w, &here, size, Some((place.x, place.y)));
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
            at: Rect {
                x: 5,
                y: 6,
                width: 900,
                height: 650,
            },
            zoom: 1.0,
        };
        s.remember(place);
        assert_eq!(s.last((800.0, 600.0)), Some(place));
        assert_eq!(s.last((1024.0, 768.0)), None);
    }

    #[test]
    fn an_app_for_a_larger_screen_is_drawn_smaller_and_says_so() {
        // A 2560 × 1440 notebook at 200 %: 1280 × 672 points of room.
        let notebook = Screen {
            area: Rect {
                x: 0,
                y: 0,
                width: 2560,
                height: 1344,
            },
            scale: 2.0,
        };
        let (to, zoom) = fitted(&notebook, (1920.0, 1080.0), (0, 64), Some((900, 700)));
        assert!((zoom - 1280.0 / 2160.0).abs() < 1e-9);
        // All of it is on the screen, and it has the shape of the client PC's.
        assert_eq!((to.height, to.y), (1344, 0));
        assert!(to.x >= 0 && to.x as u32 + to.width <= 2560);
        assert_eq!(to.width, (1920.0_f64 * zoom * 2.0).round() as u32);
        assert_eq!(
            title_text("Rework — 1920 × 1080", zoom),
            "Rework — 1920 × 1080 (59 %)"
        );
        // One that fits keeps its real size.
        let (small, real) = fitted(&notebook, (1024.0, 600.0), (0, 64), Some((10, 20)));
        assert!((real - 1.0).abs() < f64::EPSILON);
        assert_eq!(
            small,
            Rect {
                x: 10,
                y: 20,
                width: 2048,
                height: 1264
            }
        );
        assert_eq!(title_text("Rework", real), "Rework");
    }
}
