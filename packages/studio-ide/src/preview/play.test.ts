import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewClient, servePreview } from "./frame.js";
import { PausableClock } from "./pause.js";
import { openBrowserPlayWindow, playChannel, playId, playUrl } from "./play-window.js";
import { PreviewSession } from "./session.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
function ir(name: string): IrApp {
  const raw = readFileSync(path.join(root, "tests/fixtures/ir", `${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}
const mocks = (name: string): MockScenarioFile => JSON.parse(readFileSync(path.join(root, "examples", `${name}.mocks.json`), "utf8")) as MockScenarioFile;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the clock of a paused app (A-71)", () => {
  it("gives every timer the rest of its time and keeps now", async () => {
    const clock = new PausableClock();
    const seen: string[] = [];
    clock.setTimeout(() => seen.push("once"), 300);
    clock.setInterval(() => seen.push("tick"), 200);
    await vi.advanceTimersByTimeAsync(250);
    expect(seen).toEqual(["tick"]);
    clock.pause();
    const at = clock.now();
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen).toEqual(["tick"]);
    expect(clock.now()).toBe(at);
    // Started while it stands still.
    clock.setTimeout(() => seen.push("late"), 10);
    clock.resume();
    await vi.advanceTimersByTimeAsync(49);
    expect(seen).toEqual(["tick", "late"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(["tick", "late", "once"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.at(-1)).toBe("tick");
  });

  it("stops a timer that is no longer wanted, also while paused", async () => {
    const clock = new PausableClock();
    const fn = vi.fn();
    const stop = new AbortController();
    clock.setTimeout(fn, 10, stop.signal);
    const t = clock.setInterval(fn, 10);
    clock.pause();
    stop.abort();
    t.cancel();
    clock.resume();
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("a session that is played (A-71, A-72)", () => {
  it("opens the screen it is asked for", () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest"), startAt: "ShopFloor" });
    s.start();
    expect(s.status().station).toBe("ShopFloor");
    s.dispose();
    // A screen that was renamed meanwhile: the app starts as usual.
    const gone = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest"), startAt: "Gone" });
    gone.start();
    expect(gone.status().station).toBe("Login");
    gone.dispose();
  });

  it("holds an answer that is on its way, and refuses the simulator, while paused", async () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest"), network: "office" });
    s.start();
    expect(s.status().network).toBe("office");
    s.run({ kind: "scan", code: "OP-17" });
    await vi.advanceTimersByTimeAsync(0);
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(20);
    expect(s.run({ kind: "pause", on: true })).toBeNull();
    expect(s.status().paused).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.status().station).toBe("Login");
    expect(s.run({ kind: "scan", code: "X" })).toBe("The app is paused. Let it go on first.");
    s.run({ kind: "pause", on: false });
    await vi.advanceTimersByTimeAsync(500);
    expect(s.status().station).toBe("ShopFloor");
    s.dispose();
  });

  it("takes another network while it runs", async () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    s.start();
    expect(s.status().network).toBe("instant");
    expect(s.run({ kind: "network", name: "offline" })).toBeNull();
    s.run({ kind: "scan", code: "OP-17" });
    await vi.advanceTimersByTimeAsync(0);
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.status().station).toBe("Login");
    s.dispose();
  });
});

describe("the window (A-71)", () => {
  it("names its channel in the address, with letters and digits only", () => {
    expect(playUrl("preview.html", "a1")).toBe("preview.html?play=a1");
    expect(playUrl("preview.html?x=1", "a1")).toBe("preview.html?x=1&play=a1");
    expect(playId("?play=a1")).toBe("a1");
    expect(playId("?play=a%26b")).toBeNull();
    expect(playId("")).toBeNull();
  });

  it("talks to Studio over the channel like the iframe does", async () => {
    vi.useRealTimers();
    const studio = playChannel("t1");
    const page = playChannel("t1");
    const started = vi.fn<(errors: readonly string[]) => void>();
    const sizes: unknown[] = [];
    const client = new PreviewClient(studio.self, () => studio.target, { onStarted: started, onSize: (x) => sizes.push(x) });
    // Studio speaks first: the page is not there yet.
    client.load({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    const stop = servePreview({ self: page.self, parent: page.target, mount: () => () => {}, size: { now: () => ({ width: 800, height: 600 }), onChange: () => () => {} } });
    await vi.waitFor(() => expect(started).toHaveBeenCalledWith([]));
    await vi.waitFor(() => expect(sizes).toContainEqual({ width: 800, height: 600 }));
    expect(await client.run({ kind: "pause", on: true })).toBeNull();
    client.stop();
    client.dispose();
    stop();
    studio.close();
    page.close();
  });

  it("opens in the browser at the size asked for, and says when it was closed", async () => {
    const win = { closed: false, close: vi.fn(), focus: vi.fn(), resizeTo: vi.fn(), innerWidth: 1024, innerHeight: 768, outerWidth: 1030, outerHeight: 800, screenX: 5, screenY: 6 };
    const open = vi.fn((..._: unknown[]) => win as unknown as Window);
    vi.stubGlobal("open", open);
    const onClosed = vi.fn();
    const req = { id: "a1", url: "preview.html?play=a1", title: "Line", width: 1024, height: 768, onTop: false, onClosed };
    const w = await openBrowserPlayWindow(req);
    expect(open.mock.calls[0]).toEqual(["preview.html?play=a1", expect.any(String), expect.stringMatching(/popup.*width=1024.*height=768/)]);
    w!.focus();
    expect(win.focus).toHaveBeenCalled();
    win.closed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onClosed).toHaveBeenCalledTimes(1);
    // Closed by Studio: nobody needs to be told.
    win.closed = false;
    const again = await openBrowserPlayWindow(req);
    again!.close();
    win.closed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(onClosed).toHaveBeenCalledTimes(1);
    vi.stubGlobal("open", () => null);
    expect(await openBrowserPlayWindow(req)).toBeNull();
  });
});
