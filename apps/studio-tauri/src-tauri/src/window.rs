//! Studio's own window on real screens (RFC-001 §8.1, A-79). It opens where it was, or as large as
//! the screen has room for; carried to a screen with another size or density it fits that one; and
//! with little room Studio is drawn smaller instead of being cut off. The rules are in
//! [`gembarq_host::screen`]; this reads the screens and moves the window.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use gembarq_host::screen::{Rect, Screen, screen_of, settle as settle_on, zoom_for};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, State, WebviewWindow,
    WindowEvent,
};

/// The size Studio opens with where there is room for it, in points.
const USUAL: (f64, f64) = (1440.0, 900.0);

/// The least room Studio's page needs, in points. In a smaller window it is drawn smaller.
pub const LEAST: (f64, f64) = (1024.0, 640.0);

/// How long a window must stand still before it is fitted, so that nothing happens while somebody
/// drags it from one screen to the other.
pub const STILL: Duration = Duration::from_millis(350);

/// Smallest and largest size of Studio's own letters and buttons, in percent.
const ZOOM: (u32, u32) = (70, 175);

/// What Studio keeps about its window between runs.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    /// Where it stood and how large it was, in pixels, when it did not fill the screen.
    place: Option<Rect>,
    /// The size its user gave it, in points.
    size: (f64, f64),
    maximized: bool,
    /// How large Studio is drawn, in percent.
    zoom: u32,
}

impl Default for Kept {
    fn default() -> Self {
        Self {
            place: None,
            size: USUAL,
            maximized: false,
            zoom: 100,
        }
    }
}

impl Kept {
    /// What was kept, or the usual window when there is nothing that can be read.
    fn load(file: &Path) -> Self {
        let kept: Self = std::fs::read(file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let sane = |v: f64| v.is_finite() && (200.0..=20_000.0).contains(&v);
        Self {
            size: if sane(kept.size.0) && sane(kept.size.1) {
                kept.size
            } else {
                USUAL
            },
            zoom: kept.zoom.clamp(ZOOM.0, ZOOM.1),
            ..kept
        }
    }

    fn save(&self, file: &Path) {
        let write = || -> std::io::Result<()> {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::write(file, serde_json::to_vec(self)?)
        };
        // Only a convenience: Studio opens in its usual place without it.
        if let Err(e) = write() {
            log::warn!("the place of Studio's window was not kept: {e}");
        }
    }

    /// Where the window opens on these screens (the first is the main one), and whether it fills
    /// its screen.
    fn opening(&self, screens: &[Screen]) -> Option<(Rect, bool)> {
        if let Some(place) = self.place
            && let Some(screen) = screen_of(screens, place)
        {
            return Some((screen.keep(screen.arrive(place, self.size)), self.maximized));
        }
        let screen = screens.first()?;
        let full = self.maximized || screen.is_tight_for(self.size);
        Some((screen.middle(self.size), full))
    }
}

/// The window's place and size while Studio runs.
pub struct WindowState {
    file: PathBuf,
    kept: Mutex<Kept>,
    /// The screen the window was fitted to last.
    on: Mutex<Option<Screen>>,
    /// Goes up with each move, so that only the last one of a row is acted on.
    moves: AtomicU64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl WindowState {
    /// Reads what an earlier run kept in `file`.
    #[must_use]
    pub fn new(file: PathBuf) -> Self {
        Self {
            kept: Mutex::new(Kept::load(&file)),
            file,
            on: Mutex::new(None),
            moves: AtomicU64::new(0),
        }
    }

    fn change(&self, f: impl FnOnce(&mut Kept)) {
        let mut kept = lock(&self.kept);
        let before = *kept;
        f(&mut kept);
        if *kept != before {
            kept.save(&self.file);
        }
    }
}

/// A screen as the rules see it.
#[must_use]
pub fn screen(m: &Monitor) -> Screen {
    let area = m.work_area();
    Screen {
        area: Rect {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        },
        scale: if m.scale_factor() > 0.0 {
            m.scale_factor()
        } else {
            1.0
        },
    }
}

/// Every screen of this computer, the main one first.
#[must_use]
pub fn screens<R: Runtime>(w: &WebviewWindow<R>) -> Vec<Screen> {
    let first = w.primary_monitor().ok().flatten().map(|m| screen(&m));
    let all = w.available_monitors().unwrap_or_default();
    let rest = all.iter().map(screen).filter(|s| Some(*s) != first);
    first.into_iter().chain(rest).collect()
}

/// Where a window stands, with its frame.
#[must_use]
pub fn place_of<R: Runtime>(w: &WebviewWindow<R>) -> Option<Rect> {
    let (at, size) = (w.outer_position().ok()?, w.outer_size().ok()?);
    Some(Rect {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
    })
}

/// Pixels that the window's frame takes around its page.
#[must_use]
pub fn frame_of<R: Runtime>(w: &WebviewWindow<R>) -> (u32, u32) {
    match (w.outer_size(), w.inner_size()) {
        (Ok(o), Ok(i)) => (
            o.width.saturating_sub(i.width),
            o.height.saturating_sub(i.height),
        ),
        _ => (0, 0),
    }
}

/// Puts a window, with its frame, in `to`.
pub fn put<R: Runtime>(w: &WebviewWindow<R>, to: Rect) {
    let frame = frame_of(w);
    let size = PhysicalSize::new(
        to.width.saturating_sub(frame.0),
        to.height.saturating_sub(frame.1),
    );
    let at = PhysicalPosition::new(to.x, to.y);
    // The place first: on another screen Windows changes the size by itself.
    let _ = w.set_position(at);
    let _ = w.set_size(size);
    let _ = w.set_position(at);
}

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.get_webview_window("main")
}

/// Draws the page as large as the author wants, or as much smaller as the window needs.
fn draw<R: Runtime>(w: &WebviewWindow<R>) -> f64 {
    let state = w.state::<WindowState>();
    let wanted = f64::from(lock(&state.kept).zoom) / 100.0;
    let scale = w.scale_factor().unwrap_or(1.0).max(0.1);
    let Ok(size) = w.inner_size() else {
        return wanted;
    };
    // Windows reports no size for a minimized window.
    if size.width == 0 || size.height == 0 {
        return wanted;
    }
    let points = (
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
    );
    let zoom = zoom_for(points, LEAST, wanted);
    let _ = w.set_zoom(zoom);
    zoom
}

/// Opens the window where it was, or in the middle of the main screen and never larger than it.
pub fn open<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = main_window(app) else { return };
    let screens = screens(&w);
    for s in &screens {
        let (w, h) = s.room();
        log::info!(
            "a screen with room for {w:.0} x {h:.0} at {} %, from {}, {}",
            (s.scale * 100.0).round(),
            s.area.x,
            s.area.y
        );
    }
    let state = app.state::<WindowState>();
    let opening = lock(&state.kept).opening(&screens);
    if let Some((place, full)) = opening {
        put(&w, place);
        *lock(&state.on) = screen_of(&screens, place);
        if full {
            let _ = w.maximize();
        }
    }
    draw(&w);
}

/// Follows the window: called for every event of every window.
pub fn follow<R: Runtime>(app: &AppHandle<R>, label: &str, event: &WindowEvent) {
    if label != "main" {
        return;
    }
    match event {
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
            if let Some(w) = main_window(app) {
                draw(&w);
            }
        }
        WindowEvent::Moved(_) => {}
        _ => return,
    }
    let state = app.state::<WindowState>();
    let this = state.moves.fetch_add(1, Ordering::Relaxed) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STILL).await;
        if app.state::<WindowState>().moves.load(Ordering::Relaxed) == this {
            settle(&app);
        }
    });
}

/// The window stands still: fits it to its screen if that is another one than before, and keeps its
/// place for the next run.
fn settle<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = main_window(app) else { return };
    // A minimized window reports a place off the screen on Windows.
    if w.is_minimized().unwrap_or(false) || w.is_fullscreen().unwrap_or(false) {
        return;
    }
    let state = app.state::<WindowState>();
    let maximized = w.is_maximized().unwrap_or(false);
    let Some(place) = place_of(&w) else { return };
    let screens = screens(&w);
    if maximized {
        // The system fits a window that fills its screen.
        *lock(&state.on) = screen_of(&screens, place);
        state.change(|k| k.maximized = true);
        return;
    }
    let (before, wanted) = (*lock(&state.on), lock(&state.kept).size);
    let Some(fit) = settle_on(&screens, before, place, wanted) else {
        return;
    };
    let to = fit.place;
    *lock(&state.on) = Some(fit.on);
    if to != place {
        log::info!(
            "Studio's window fits its screen: {} x {} at {}, {}",
            to.width,
            to.height,
            to.x,
            to.y
        );
        put(&w, to);
        draw(&w);
    }
    state.change(|k| {
        k.place = Some(to);
        k.size = fit.wanted;
        k.maximized = false;
    });
}

/// How large Studio is drawn, in percent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct DrawnSize {
    /// What the author chose.
    wanted: u32,
    /// What fits in the window now.
    drawn: u32,
}

/// Studio's size: sets it to `percent` if one is given, and tells what it is now.
#[tauri::command]
pub async fn studio_size<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, WindowState>,
    percent: Option<u32>,
) -> Result<DrawnSize, String> {
    if let Some(p) = percent {
        state.change(|k| k.zoom = p.clamp(ZOOM.0, ZOOM.1));
    }
    let wanted = lock(&state.kept).zoom;
    let drawn = main_window(&app).map_or(f64::from(wanted) / 100.0, |w| draw(&w));
    Ok(DrawnSize {
        wanted,
        drawn: (drawn * 100.0).round() as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn screen_at(x: i32, width: u32, height: u32, scale: f64) -> Screen {
        Screen {
            area: Rect {
                x,
                y: 0,
                width,
                height,
            },
            scale,
        }
    }

    const NOTEBOOK: Screen = screen_at(0, 2560, 1344, 2.0);
    const EXTRA: Screen = screen_at(2560, 1920, 1032, 1.0);

    #[test]
    fn studio_opens_as_large_as_the_screen_has_room_for() {
        let new = Kept::default();
        // The room is less than Studio's usual size, so it fills the screen.
        assert_eq!(
            new.opening(&[NOTEBOOK]),
            Some((NOTEBOOK.middle(USUAL), true))
        );
        assert_eq!(new.opening(&[EXTRA]), Some((EXTRA.middle(USUAL), false)));
        assert_eq!(new.opening(&[]), None);
    }

    #[test]
    fn studio_opens_where_it_was_unless_that_screen_is_gone() {
        let place = Rect {
            x: 2700,
            y: 60,
            width: 1200,
            height: 800,
        };
        let kept = Kept {
            place: Some(place),
            size: (1200.0, 800.0),
            ..Kept::default()
        };
        assert_eq!(kept.opening(&[NOTEBOOK, EXTRA]), Some((place, false)));
        let (there, full) = kept.opening(&[NOTEBOOK]).expect("a place");
        assert!(full, "1200 x 800 points is more than the notebook has");
        assert!(there.width <= 2560 && there.height <= 1344 && there.x >= 0);
    }

    #[test]
    fn what_is_kept_survives_a_restart_and_a_broken_file() {
        let dir = tempfile::tempdir().expect("temp dir");
        let file = dir.path().join("deep/window.json");
        assert_eq!(Kept::load(&file), Kept::default());
        let state = WindowState::new(file.clone());
        state.change(|k| {
            k.zoom = 125;
            k.maximized = true;
        });
        assert_eq!(Kept::load(&file).zoom, 125);
        assert!(Kept::load(&file).maximized);
        std::fs::write(&file, "{\"size\":[0,9e99],\"zoom\":9000}").expect("write");
        assert_eq!(
            Kept::load(&file),
            Kept {
                zoom: ZOOM.1,
                ..Kept::default()
            }
        );
        std::fs::write(&file, "not json").expect("write");
        assert_eq!(Kept::load(&file), Kept::default());
    }
}
