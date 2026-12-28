import { describe, expect, it, vi } from "vitest";
import { TauriWindowFrame, type TauriWindowLike, type WindowState } from "./window-frame.js";

function fakeWindow() {
  const state = { maximized: false, fullscreen: false, focused: true };
  let resized: () => void = () => undefined;
  const off = vi.fn();
  const win: TauriWindowLike = {
    minimize: vi.fn(async () => undefined),
    toggleMaximize: vi.fn(async () => void (state.maximized = !state.maximized)),
    setFullscreen: vi.fn(async (on: boolean) => void (state.fullscreen = on)),
    close: vi.fn(async () => Promise.reject(new Error("gone"))),
    startDragging: vi.fn(async () => undefined),
    isMaximized: async () => state.maximized,
    isFullscreen: async () => state.fullscreen,
    isFocused: async () => state.focused,
    onResized: async (h) => {
      resized = h;
      return off;
    },
    onFocusChanged: async () => off,
  };
  return { win, state, off, resize: () => resized() };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("TauriWindowFrame (A-55)", () => {
  it("reports the state at the start and after a change, until it is stopped", async () => {
    const { win, state, off, resize } = fakeWindow();
    const seen: WindowState[] = [];
    const stop = new TauriWindowFrame(win, "X11; Linux").watch((s) => seen.push(s));
    await settle();
    expect(seen).toEqual([{ maximized: false, fullscreen: false, focused: true }]);
    state.fullscreen = true;
    resize();
    await settle();
    expect(seen.at(-1)?.fullscreen).toBe(true);
    stop();
    expect(off).toHaveBeenCalledTimes(2);
    resize();
    await settle();
    expect(seen).toHaveLength(2);
  });

  it("passes the buttons on and survives a window that is gone", async () => {
    const { win } = fakeWindow();
    const frame = new TauriWindowFrame(win, "Windows NT 10.0; Win64");
    expect(frame.edge).toBe("system");
    frame.minimize();
    frame.toggleMaximize();
    frame.startDrag();
    frame.setFullscreen(true);
    frame.close();
    await settle();
    for (const f of [win.minimize, win.toggleMaximize, win.startDragging, win.close]) expect(f).toHaveBeenCalledTimes(1);
    expect(win.setFullscreen).toHaveBeenCalledWith(true);
  });
});
