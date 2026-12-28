//! Windows on real screens (RFC-001 §8.1, A-79): a window never opens larger than the screen it is
//! on, fits again when it is carried to a screen with another size or density, and comes back when
//! its screen is gone.
//!
//! Numbers only, so that every combination of screens is tested without one. The Tauri shells read
//! the screens, ask here, and move their window. "Pixels" are those of the screen itself; "points"
//! are pixels divided by the screen's density, which is what sizes in an app and in Studio mean.

use serde::{Deserialize, Serialize};

/// A place on the desktop, in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    /// Left edge. Screens left of the first one have negative places.
    pub x: i32,
    /// Top edge.
    pub y: i32,
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
}

impl Rect {
    fn right(self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }

    /// Width and height of what `self` and `other` share.
    fn shared(self, other: Rect) -> (i64, i64) {
        let w = self.right().min(other.right()) - i64::from(self.x.max(other.x));
        let h = self.bottom().min(other.bottom()) - i64::from(self.y.max(other.y));
        (w.max(0), h.max(0))
    }
}

/// A screen: the room beside its taskbar, and how dense it is (1.0 = 96 dots per inch).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    /// The room for windows, in pixels.
    pub area: Rect,
    /// Pixels in one point.
    pub scale: f64,
}

/// How much of a window's title bar must show, in points, for somebody to get hold of it.
const GRIP: (f64, f64) = (120.0, 24.0);

/// Whole pixels from points.
fn pixels(points: f64, scale: f64) -> u32 {
    (points * scale).round().clamp(1.0, 65_535.0) as u32
}

impl Screen {
    /// The room for windows in points.
    #[must_use]
    pub fn room(&self) -> (f64, f64) {
        (
            f64::from(self.area.width) / self.scale,
            f64::from(self.area.height) / self.scale,
        )
    }

    /// Whether a window that asks for `size` points would take nearly all of this screen, so that it
    /// may as well take all of it.
    #[must_use]
    pub fn is_tight_for(&self, size: (f64, f64)) -> bool {
        let (w, h) = self.room();
        size.0 > w * 0.92 || size.1 > h * 0.92
    }

    /// Where a new window of `size` points goes: in the middle, never larger than the screen.
    #[must_use]
    pub fn middle(&self, size: (f64, f64)) -> Rect {
        let (width, height) = self.size_for(size);
        Rect {
            x: self.area.x + ((self.area.width - width) / 2) as i32,
            y: self.area.y + ((self.area.height - height) / 2) as i32,
            width,
            height,
        }
    }

    /// `window` made to fit: no larger than the screen, and all of it on the screen.
    #[must_use]
    pub fn keep(&self, window: Rect) -> Rect {
        let width = window.width.min(self.area.width);
        let height = window.height.min(self.area.height);
        let within = |at: i32, size: u32, from: i32, room: u32| {
            at.clamp(from, from.saturating_add((room - size) as i32))
        };
        Rect {
            x: within(window.x, width, self.area.x, self.area.width),
            y: within(window.y, height, self.area.y, self.area.height),
            width,
            height,
        }
    }

    /// Where a window goes that was just carried here. `wanted` is the size, in points, that its
    /// user last gave it: a window that had to shrink on a small screen grows again on a large one.
    /// It stays where it was put as long as it fits.
    #[must_use]
    pub fn arrive(&self, window: Rect, wanted: (f64, f64)) -> Rect {
        let (width, height) = self.size_for(wanted);
        if (width, height) == (window.width, window.height) {
            window
        } else {
            self.keep(Rect {
                width,
                height,
                ..window
            })
        }
    }

    /// Pixels for a window of `size` points, no more than the screen has.
    fn size_for(&self, size: (f64, f64)) -> (u32, u32) {
        (
            pixels(size.0, self.scale).min(self.area.width),
            pixels(size.1, self.scale).min(self.area.height),
        )
    }

    /// How much smaller than its real size something of `size` points must be drawn to fit, with
    /// `frame` pixels of title bar and edges around it. 1.0 when it fits.
    #[must_use]
    pub fn shrink_for(&self, size: (f64, f64), frame: (u32, u32)) -> f64 {
        let fit = |room: u32, frame: u32, points: f64| {
            f64::from(room.saturating_sub(frame).max(1)) / (points * self.scale)
        };
        fit(self.area.width, frame.0, size.0)
            .min(fit(self.area.height, frame.1, size.1))
            .min(1.0)
    }
}

/// The screen that shows most of `window`. `None` when no screen shows enough of its title bar to
/// move it, as after the screen it was on is unplugged.
#[must_use]
pub fn screen_of(screens: &[Screen], window: Rect) -> Option<Screen> {
    let bar = |s: &Screen| Rect {
        height: window.height.min(pixels(GRIP.1, s.scale)),
        ..window
    };
    let area = |(w, h): (i64, i64)| w * h;
    screens
        .iter()
        .filter(|s| {
            let (w, h) = s.area.shared(bar(s));
            w >= i64::from(window.width.min(pixels(GRIP.0, s.scale)))
                && h >= i64::from(window.height.min(pixels(GRIP.1 / 2.0, s.scale)))
        })
        .max_by_key(|s| area(s.area.shared(window)))
        .copied()
}

/// What to do with a window that stands still again.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Settled {
    /// Where it belongs; the place it has when nothing is wrong with that.
    pub place: Rect,
    /// The screen it is on.
    pub on: Screen,
    /// The size its user gave it, in points.
    pub wanted: (f64, f64),
}

/// Fits a window that was moved, resized or left without its screen. `before` is the screen it was
/// on and `wanted` the size its user gave it, both from the last time. On the same screen nothing is
/// done: people may put a window half off it. `None` without a screen.
#[must_use]
pub fn settle(
    screens: &[Screen],
    before: Option<Screen>,
    window: Rect,
    wanted: (f64, f64),
) -> Option<Settled> {
    let settled = |place, on, wanted| Some(Settled { place, on, wanted });
    match screen_of(screens, window) {
        Some(on) if before == Some(on) => {
            // A window that had to shrink still wants the size it had.
            let given = on.size_for(wanted) == (window.width, window.height);
            let now = (
                f64::from(window.width) / on.scale,
                f64::from(window.height) / on.scale,
            );
            settled(window, on, if given { wanted } else { now })
        }
        Some(on) => {
            let place = on.arrive(window, wanted);
            let gone = before.is_some_and(|b| !screens.contains(&b));
            settled(if gone { on.keep(place) } else { place }, on, wanted)
        }
        None => {
            let on = *screens.first()?;
            settled(on.keep(on.arrive(window, wanted)), on, wanted)
        }
    }
}

/// How large to draw a page that needs at least `least` points, in a window of `size` points:
/// `wanted` (1.0 is the normal size) or as much smaller as it takes.
#[must_use]
pub fn zoom_for(size: (f64, f64), least: (f64, f64), wanted: f64) -> f64 {
    let fit = (size.0 / least.0).min(size.1 / least.1);
    // Steps of a hundredth, so that a window that is being resized does not flicker.
    let zoom = (wanted.min(fit) * 100.0).floor() / 100.0;
    zoom.clamp(0.5, 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    /// A 2560 × 1440 notebook at 200 %, and right of it a 1920 × 1080 screen at 100 %.
    const NOTEBOOK: Screen = Screen {
        area: rect(0, 0, 2560, 1344),
        scale: 2.0,
    };
    const EXTRA: Screen = Screen {
        area: rect(2560, 0, 1920, 1032),
        scale: 1.0,
    };
    const STUDIO: (f64, f64) = (1440.0, 900.0);

    fn on(s: &Screen, w: Rect) -> bool {
        w.x >= s.area.x
            && w.y >= s.area.y
            && w.right() <= s.area.right()
            && w.bottom() <= s.area.bottom()
    }

    #[test]
    fn a_new_window_is_never_larger_than_the_screen() {
        // The room of the notebook is 1280 × 672 points, less than Studio asks for.
        assert_eq!(NOTEBOOK.middle(STUDIO), rect(0, 0, 2560, 1344));
        assert!(NOTEBOOK.is_tight_for(STUDIO));
        assert_eq!(EXTRA.middle(STUDIO), rect(2560 + 240, 66, 1440, 900));
        assert!(!EXTRA.is_tight_for(STUDIO));
    }

    #[test]
    fn a_window_fits_each_screen_it_is_carried_to() {
        // Windows keeps the size in points, so on the notebook it is suddenly 2880 × 1800 pixels.
        let there = NOTEBOOK.arrive(rect(-300, 40, 2880, 1800), STUDIO);
        assert!(on(&NOTEBOOK, there));
        assert_eq!((there.width, there.height), (2560, 1344));
        // Back on the extra screen it has the size again that its user gave it.
        let back = EXTRA.arrive(rect(2700, 100, 1280, 672), STUDIO);
        assert!(on(&EXTRA, back));
        assert_eq!((back.width, back.height), (1440, 900));
    }

    #[test]
    fn a_window_that_fits_stays_where_it_was_put() {
        // Also half off the screen: that is how people make room.
        let w = rect(2560 + 1500, 300, 800, 600);
        assert_eq!(EXTRA.arrive(w, (800.0, 600.0)), w);
    }

    #[test]
    fn a_window_comes_back_when_its_screen_is_gone() {
        let w = rect(2700, 100, 1440, 900);
        assert_eq!(screen_of(&[NOTEBOOK, EXTRA], w), Some(EXTRA));
        assert_eq!(screen_of(&[NOTEBOOK], w), None);
        assert!(on(&NOTEBOOK, NOTEBOOK.keep(w)));
        // A title bar above the screen cannot be taken hold of.
        assert_eq!(screen_of(&[NOTEBOOK], rect(10, -200, 900, 900)), None);
        // A window over two screens belongs to the one that shows more of it.
        let over = rect(2300, 10, 1000, 700);
        assert_eq!(screen_of(&[NOTEBOOK, EXTRA], over), Some(EXTRA));
    }

    #[test]
    fn a_window_that_stands_still_is_fitted_once() {
        let both = [NOTEBOOK, EXTRA];
        let put = |before, window, wanted| settle(&both, before, window, wanted).expect("a screen");
        // Made larger on the extra screen: that is the size its user wants.
        let large = rect(2600, 20, 1600, 950);
        let s = put(Some(EXTRA), large, STUDIO);
        assert_eq!((s.place, s.wanted), (large, (1600.0, 950.0)));
        // Carried to the notebook it shrinks, and standing still there changes nothing.
        let s = put(Some(EXTRA), rect(100, 60, 3200, 1900), s.wanted);
        assert_eq!((s.place.width, s.place.height), (2560, 1344));
        let again = put(Some(s.on), s.place, s.wanted);
        assert_eq!(again, s);
        // Back on the extra screen it is as large as before.
        let s = put(Some(s.on), rect(2700, 60, 1280, 672), s.wanted);
        assert_eq!((s.place.width, s.place.height), (1600, 950));
        assert!(on(&EXTRA, s.place));
        // Unplugged: the system may leave it nearly off the other screen.
        let s = settle(&[NOTEBOOK], Some(EXTRA), rect(2300, 40, 1600, 900), STUDIO);
        assert!(on(&NOTEBOOK, s.expect("a screen").place));
        assert_eq!(settle(&[], None, large, STUDIO), None);
    }

    #[test]
    fn an_app_for_a_larger_screen_is_drawn_smaller() {
        // A 1920 × 1080 app with a title bar of 64 pixels on the notebook.
        let zoom = NOTEBOOK.shrink_for((1920.0, 1080.0), (4, 64));
        assert!((zoom - 1280.0 / 2160.0).abs() < 1e-9);
        assert!((EXTRA.shrink_for((1366.0, 768.0), (2, 32)) - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn a_page_is_drawn_smaller_only_when_it_has_too_little_room() {
        let least = (1024.0, 640.0);
        let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} is not {b}");
        near(zoom_for((1440.0, 900.0), least, 1.0), 1.0);
        // Half of a 1080p screen.
        near(zoom_for((960.0, 1032.0), least, 1.0), 0.93);
        // The author wants larger letters, and gets as much as fits.
        near(zoom_for((1920.0, 1032.0), least, 1.25), 1.25);
        near(zoom_for((1280.0, 672.0), least, 1.25), 1.05);
        near(zoom_for((300.0, 200.0), least, 1.0), 0.5);
    }

    #[test]
    fn every_pair_of_screens_keeps_the_whole_window_in_reach() {
        let sizes = [
            (1280, 720),
            (1366, 768),
            (1920, 1080),
            (2560, 1440),
            (3840, 2160),
        ];
        for (w, h) in sizes {
            for scale in [1.0, 1.25, 1.5, 1.75, 2.0, 2.5] {
                for (x, y) in [(0, 0), (-3840, -500), (2560, 300)] {
                    let s = Screen {
                        area: rect(x, y, w, h - 48),
                        scale,
                    };
                    let opened = s.middle(STUDIO);
                    assert!(on(&s, opened), "{s:?}: {opened:?}");
                    let there = rect(x + 700, y - 20, 2880, 1800);
                    let carried = s.arrive(there, STUDIO);
                    assert!(carried == there || on(&s, carried), "{s:?}: {carried:?}");
                    assert!(carried.width <= s.area.width && carried.height <= s.area.height);
                    assert_eq!(screen_of(&[s], carried), Some(s));
                }
            }
        }
    }
}
