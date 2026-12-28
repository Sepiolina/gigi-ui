//! The Instancer's window: how it opens on this PC, and that it fits the screen it is on
//! (RFC-001 §10.10, A-56, A-79, A-80). The rules are in [`gembarq_host::screen`] and
//! [`WindowConfig::shape`]; this reads the screens and moves the window.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use gembarq_host::config::{WindowConfig, WindowShape};
use gembarq_host::screen::{Rect, Screen, settle as settle_on};
use tauri::{
    AppHandle, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, Window,
};

/// How long the window must stand still before it is fitted, so that nothing happens while somebody
/// drags it from one screen to the other.
const STILL: Duration = Duration::from_millis(350);

/// The window while the program runs.
#[derive(Default)]
pub struct WindowState {
    /// What the PC and the last app asked for.
    shape: Mutex<Option<WindowShape>>,
    /// The size the window should have, and the screen the window was fitted to last.
    fit: Mutex<Option<((f64, f64), Screen)>>,
    /// Goes up with each move, so that only the last one of a row is acted on.
    moves: AtomicU64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A screen as the rules see it.
fn screen(m: &Monitor) -> Screen {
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

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<Window<R>> {
    let page = app.get_webview_window("main")?;
    let page: &tauri::Webview<R> = page.as_ref();
    Some(page.window())
}

/// Every screen of this PC, the main one first.
fn screens<R: Runtime>(w: &Window<R>) -> Vec<Screen> {
    let first = w.primary_monitor().ok().flatten().map(|m| screen(&m));
    let all = w.available_monitors().unwrap_or_default();
    let rest = all.iter().map(screen).filter(|s| Some(*s) != first);
    first.into_iter().chain(rest).collect()
}

/// The window has no frame of the system, so its page is all of it.
fn put<R: Runtime>(w: &Window<R>, to: Rect) {
    let at = PhysicalPosition::new(to.x, to.y);
    // The place first: on another screen Windows changes the size by itself.
    let _ = w.set_position(at);
    let _ = w.set_size(PhysicalSize::new(to.width, to.height));
    let _ = w.set_position(at);
}

/// Opens the window as `[window]` in `instancer.toml` asks for, in the middle of the main screen and
/// never larger than it. A kiosk fills the screen from the start.
pub fn open<R: Runtime>(w: &Window<R>, c: WindowConfig, kiosk: bool) {
    let size = (f64::from(c.width), f64::from(c.height));
    let all = screens(w);
    let here = w.current_monitor().ok().flatten().map(|m| screen(&m));
    if let Some(s) = here.or_else(|| all.first().copied()) {
        // A size asked for below the standard smallest one is meant.
        let (rw, rh) = s.room();
        let least = LogicalSize::new(size.0.min(800.0).min(rw), size.1.min(600.0).min(rh));
        let _ = w.set_min_size(Some(least));
        put(w, s.middle(size));
        if let Some(state) = w.try_state::<WindowState>() {
            *lock(&state.fit) = Some((size, s));
        }
    }
    let shape = if kiosk {
        WindowShape::Fullscreen
    } else {
        c.shape(None)
    };
    take(w, shape);
}

/// The app is known now, and may ask for the whole screen in its header (A-80). Each wish counts
/// once: somebody who left it with F11 is not sent back when the app starts again.
pub fn app_is<R: Runtime>(app: &AppHandle<R>, c: WindowConfig, kiosk: bool, wish: Option<&str>) {
    if !kiosk && let Some(w) = main_window(app) {
        take(&w, c.shape(wish));
    }
}

fn take<R: Runtime>(w: &Window<R>, shape: WindowShape) {
    if let Some(state) = w.try_state::<WindowState>()
        && lock(&state.shape).replace(shape) == Some(shape)
    {
        return;
    }
    let full = shape == WindowShape::Fullscreen;
    if w.is_fullscreen().unwrap_or(false) != full {
        let _ = w.set_fullscreen(full);
    }
    match shape {
        WindowShape::Maximized => {
            let _ = w.maximize();
        }
        WindowShape::Window if w.is_maximized().unwrap_or(false) => {
            let _ = w.unmaximize();
        }
        _ => {}
    }
}

/// The window was moved, or its screen has another density now.
pub fn follow<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<WindowState>();
    let this = state.moves.fetch_add(1, Ordering::Relaxed) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STILL).await;
        if app.state::<WindowState>().moves.load(Ordering::Relaxed) == this
            && let Some(w) = main_window(&app)
        {
            settle(&w);
        }
    });
}

/// The window stands still: fits it if it is on another screen than before.
fn settle<R: Runtime>(w: &Window<R>) {
    if w.is_minimized().unwrap_or(false)
        || w.is_maximized().unwrap_or(false)
        || w.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let state = w.state::<WindowState>();
    let Some((size, before)) = *lock(&state.fit) else {
        return;
    };
    let (Ok(at), Ok(now)) = (w.outer_position(), w.outer_size()) else {
        return;
    };
    let place = Rect {
        x: at.x,
        y: at.y,
        width: now.width,
        height: now.height,
    };
    let Some(fit) = settle_on(&screens(w), Some(before), place, size) else {
        return;
    };
    *lock(&state.fit) = Some((fit.wanted, fit.on));
    if fit.place != place {
        put(w, fit.place);
    }
}
