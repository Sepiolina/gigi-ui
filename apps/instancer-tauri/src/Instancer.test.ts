import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FakeHost,
  type BootError,
  type BootInfo,
  type OsDropEvent,
  type PackageInfo,
  type PkgUpdate,
  type WindowFrame,
  type WindowState,
} from "@gembarq/host-bridge";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import Instancer from "./Instancer.svelte";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function goldenIr(file: string): unknown {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", file), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1));
}

const pkg: PackageInfo = {
  name: "mes_station_rest",
  version: "1.0.0",
  sequence: 1,
  digest: "blake3:00",
  sourceKind: "local_file",
  origin: "/pkgs/app.gembarq.pkg",
};

/** `FakeHost` plus the Instancer-only calls of `TauriHost`. */
class InstancerFakeHost extends FakeHost {
  inflightRequests = 0;
  boots: Array<{ ok: true; info: BootInfo } | { ok: false; error: BootError }> = [];
  bootCalls = 0;
  applied = 0;
  onUpdate: ((u: PkgUpdate) => void) | null = null;
  onDrop: ((d: OsDropEvent) => void) | null = null;

  async boot() {
    const next = this.boots[Math.min(this.bootCalls, this.boots.length - 1)]!;
    this.bootCalls += 1;
    return next;
  }
  async pkgStatus(onUpdate: (u: PkgUpdate) => void) {
    this.onUpdate = onUpdate;
    return pkg;
  }
  async pkgApply() {
    this.applied += 1;
  }
  async onOsDrop(handler: (d: OsDropEvent) => void) {
    this.onDrop = handler;
  }
}

function info(trust: "dev_unsigned" | "dev_signed", cacheReason?: string): BootInfo {
  return {
    ir: goldenIr("mes_station_rest.snap"),
    trust: { level: trust, keyIds: [] },
    configView: { mes_base_url: "http://mes.local:8080", refresh_every: "5s" },
    assetsBase: "gembarq-asset://localhost/00/",
    package: cacheReason ? { ...pkg, cacheReason } : pkg,
    instancerId: "LINE01-ST07",
    kiosk: false,
    zoom: 125,
    transport: "direct",
  };
}

/** A pretend desktop window; `set` changes its state. */
function fakeFrame(edge: "system" | "page" = "page") {
  const calls: string[] = [];
  let tell: (s: WindowState) => void = () => undefined;
  const frame: WindowFrame = {
    edge,
    minimize: () => void calls.push("minimize"),
    toggleMaximize: () => void calls.push("toggleMaximize"),
    setFullscreen: (on) => void calls.push(`setFullscreen ${on}`),
    close: () => void calls.push("close"),
    startDrag: () => void calls.push("startDrag"),
    watch: (cb) => {
      tell = cb;
      cb({ maximized: false, fullscreen: false, focused: true });
      return () => undefined;
    },
  };
  return { frame, calls, set: (s: WindowState) => tell(s) };
}

describe("Instancer window frame (A-55)", () => {
  it("draws a title bar with the app's name, version and PC, outside the app's reach", async () => {
    const host = new InstancerFakeHost();
    host.boots = [{ ok: true, info: { ...info("dev_signed"), logFolder: "D:\\Gembarq\\logs" } }];
    const { frame, calls, set } = fakeFrame();
    const { container } = render(Instancer, { props: { host, frame } });
    await screen.findByText("Operator sign-in");
    const bar = container.querySelector<HTMLElement>(".title-bar")!;
    expect(bar.textContent).toContain("MES Station (REST)");
    expect(bar.textContent).toContain("LINE01-ST07");
    expect(bar.querySelector<HTMLElement>(".pc")!.title).toBe("This PC\nLog files: D:\\Gembarq\\logs");
    expect(container.querySelector(".gembarq-root")!.contains(bar)).toBe(false);
    expect(container.querySelector(".view .gembarq-root")).not.toBeNull();
    // This PC asks for 125 percent (A-58).
    expect(container.querySelector<HTMLElement>(".gembarq-root")!.style.getPropertyValue("--gembarq-scale")).toBe("1.25");
    await fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const name = bar.querySelector(".app-name")!;
    const max = screen.getByRole("button", { name: "Maximize" });
    for (const on of [name, max]) {
      await fireEvent.mouseDown(on, { button: 0, detail: 1, screenX: 50, screenY: 10 });
      await fireEvent.mouseMove(on, { buttons: 1, screenX: 51, screenY: 10 });
      await fireEvent.mouseMove(on, { buttons: 1, screenX: 70, screenY: 10 });
      await fireEvent.mouseUp(on, { button: 0 });
    }
    await fireEvent.mouseDown(name, { button: 0, detail: 2 });
    expect(calls).toEqual(["minimize", "close", "startDrag", "toggleMaximize"]);
    set({ maximized: true, fullscreen: false, focused: true });
    expect(await screen.findByRole("button", { name: "Restore" })).toBeTruthy();
  });

  it("has no title bar in kiosk mode, even before the window reports full screen", async () => {
    const host = new InstancerFakeHost();
    host.boots = [{ ok: true, info: { ...info("dev_signed"), kiosk: true } }];
    const { container } = render(Instancer, { props: { host, frame: fakeFrame().frame } });
    await screen.findByText("Operator sign-in");
    expect(container.querySelector(".title-bar")).toBeNull();
  });

  it("fills the screen without borders, and the top edge or F11 brings the window back (A-80)", async () => {
    const host = new InstancerFakeHost();
    host.boots = [{ ok: true, info: info("dev_signed") }];
    const { frame, calls, set } = fakeFrame();
    const { container } = render(Instancer, { props: { host, frame } });
    await screen.findByText("Operator sign-in");
    await fireEvent.keyDown(window, { key: "F11" });
    expect(calls).toEqual(["setFullscreen true"]);
    set({ maximized: false, fullscreen: true, focused: true });
    await waitFor(() => expect(container.querySelector(".title-bar")).toBeNull());
    await fireEvent.pointerMove(window, { clientY: 300 });
    expect(container.querySelector(".title-bar")).toBeNull();
    await fireEvent.pointerMove(window, { clientY: 0 });
    await fireEvent.click(screen.getByRole("button", { name: "Leave full screen" }));
    expect(calls).toEqual(["setFullscreen true", "setFullscreen false"]);
    await fireEvent.pointerMove(window, { clientY: 200 });
    expect(container.querySelector(".title-bar")).toBeNull();
  });

  it("can still be closed when the app does not start", async () => {
    const host = new InstancerFakeHost();
    host.boots = [{ ok: false, error: { stage: "config", message: "no instancer.toml" } }];
    const { frame, calls } = fakeFrame();
    render(Instancer, { props: { host, frame } });
    await screen.findByTestId("boot-error");
    expect(screen.getByText("Gembarq Instancer")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(calls).toEqual(["close"]);
  });
});

describe("Instancer shell", () => {
  it("shows the boot error screen and retries", async () => {
    const host = new InstancerFakeHost();
    host.boots = [
      {
        ok: false,
        error: {
          stage: "requirements",
          message: "unsupported behaviors: SerialPort@1",
          instancerId: "LINE01-ST07",
          configPath: "/etc/gembarq/instancer.toml",
          logFolder: "/var/log/gembarq",
          logProblem: "[log] folder `/mnt/share` cannot be written: not found",
        },
      },
      { ok: true, info: info("dev_signed") },
    ];
    render(Instancer, { props: { host } });
    const err = await screen.findByTestId("boot-error");
    expect(err.textContent).toContain("This app cannot run on this PC");
    expect(err.textContent).toContain("SerialPort@1");
    expect(err.textContent).toContain("/etc/gembarq/instancer.toml");
    // Whoever is called for help finds the log (A-75).
    expect(err.textContent).toContain("/var/log/gembarq");
    expect(err.textContent).toContain("`/mnt/share` cannot be written");

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByTestId("boot-error")).toBeNull());
    expect(screen.queryByTestId("trust-pill")).toBeNull();
    expect(host.logEntries.some((e) => e.op === "scope_open" && e.scopeId === "app")).toBe(true);
  });

  it("rejects config values of the wrong type", async () => {
    const host = new InstancerFakeHost();
    const bad = info("dev_signed");
    host.boots = [{ ok: true, info: { ...bad, configView: { ...bad.configView, refresh_every: "soon" } } }];
    render(Instancer, { props: { host } });
    const err = await screen.findByTestId("boot-error");
    expect(err.textContent).toContain("refresh_every");
  });

  it("runs an unsigned package with the trust pill and applies updates when idle", async () => {
    const host = new InstancerFakeHost();
    host.boots = [{ ok: true, info: info("dev_unsigned", "share offline") }];
    render(Instancer, { props: { host, reloadIdleMs: 0 } });
    expect(await screen.findByTestId("trust-pill")).toBeTruthy();
    expect((await screen.findByTestId("instancer-bar")).textContent).toContain("last cached package");
    await waitFor(() => expect(host.onUpdate).not.toBeNull());
    expect(host.onDrop).not.toBeNull();

    host.onUpdate!({ kind: "update_available", version: "1.1.0", sequence: 2 });
    await waitFor(() => expect(screen.getByTestId("instancer-bar").textContent).toContain("1.1.0"));
    await waitFor(() => expect(host.applied).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(host.bootCalls).toBe(2));
    expect(host.logEntries.some((e) => e.op === "scope_close" && e.scopeId === "app")).toBe(true);
  });

  it("starts in the language of the PC, and an update keeps the one an operator picked (A-68)", async () => {
    const host = new InstancerFakeHost();
    const thai: BootInfo = { ...info("dev_signed", "share offline"), ir: goldenIr("count_boxes.snap"), configView: {}, language: "th-TH" };
    host.boots = [{ ok: true, info: thai }];
    render(Instancer, { props: { host, reloadIdleMs: 0, frame: fakeFrame().frame } });
    expect(await screen.findByRole("button", { name: "นับกล่องที่ดี" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ปิด" })).toBeTruthy();
    expect(screen.getByTestId("instancer-bar").textContent).toContain("แพ็กเกจล่าสุด");

    await fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(await screen.findByRole("button", { name: "Count a good box" })).toBeTruthy();
    expect(screen.getByTestId("instancer-bar").textContent).toContain("last cached package");
    await waitFor(() => expect(host.onUpdate).not.toBeNull());
    host.onUpdate!({ kind: "update_available", version: "1.1.0", sequence: 2 });
    await waitFor(() => expect(host.bootCalls).toBe(2), { timeout: 3000 });
    expect(await screen.findByRole("button", { name: "Count a good box" })).toBeTruthy();
  });
});
