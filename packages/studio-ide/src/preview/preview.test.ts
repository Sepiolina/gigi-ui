import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp, IrPlace } from "@gembarq/ir-types";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewClient, servePreview, type FrameWindow, type PostTarget } from "./frame.js";
import { PreviewSession, previewConfig, type PreviewStatus, type TraceRow } from "./session.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function ir(name: string): IrApp {
  const raw = fs.readFileSync(path.join(root, "tests/fixtures/ir", `${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

function mocks(name: string): MockScenarioFile {
  return JSON.parse(fs.readFileSync(path.join(root, "examples", `${name}.mocks.json`), "utf8")) as MockScenarioFile;
}

function kinds(s: PreviewSession): string[] {
  return s.trace().map((r) => `${r.kind} ${r.detail}`);
}

function setLocal(s: PreviewSession, name: string, value: string): void {
  const st = s.runtime.getCurrentStationDef()!;
  const f = st.locals.find((l) => l.name === name)!;
  s.runtime.writeTwoWayBind({ scope: "local", slot: f.slot, fields: [] } as IrPlace, value);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PreviewSession (RFC-001 §8.5)", () => {
  it("fills required config with placeholders and decodes given values", () => {
    const app = ir("mes_station_rest");
    expect(previewConfig(app).values).toEqual({ mes_base_url: "mock://mes_base_url" });
    expect(previewConfig(app, { refresh_every: 250 }).values["refresh_every"]).toBe(250);
    expect(previewConfig(app, { mes_base_url: 3 }).errors).toHaveLength(1);
  });

  it("MES station: a second scan while submitting is dropped; F12 during submit aborts and ignores the response", async () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    s.start();
    expect(s.status().station).toBe("Login");
    expect(s.status().scanTargets).toEqual(["station:badge_scanner"]);
    expect(s.status().hotkeys).toEqual(["F12"]);

    // Badge scan → sign in.
    expect(s.run({ kind: "scan", code: "OP-17" })).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.runtime.getLocal("badge")).toBe("OP-17");
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(500);
    expect(s.status().station).toBe("ShopFloor");
    expect(s.status().hotkeys).toEqual(["F5", "F12", "Escape"]);

    // Double scan: the second one is dropped by `drop_if_busy`.
    s.run({ kind: "scan", code: "SN-1" });
    s.run({ kind: "scan", code: "SN-2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds(s).filter((k) => k.startsWith("policy:dropped"))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.runtime.getLocal("message")).toBe("PASS — Good unit");
    expect(s.status().audio).toEqual(["warn", "pass"]); // drop feedback, then the verdict

    // F12 while a slow submit is in flight: station exit aborts the run; the response is ignored.
    expect(s.run({ kind: "latency", ms: 3000 })).toBeNull();
    s.run({ kind: "scan", code: "SN-3" });
    await vi.advanceTimersByTimeAsync(100);
    expect(s.status().busy).toBe(true);
    expect(s.run({ kind: "hotkey", key: "F12" })).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.status().station).toBe("Login");
    const tail = kinds(s);
    const exit = tail.findIndex((k) => k.startsWith("station:exit ShopFloor"));
    expect(exit).toBeGreaterThan(0);
    expect(tail.slice(exit).some((k) => k.startsWith("scope:abort ShopFloor"))).toBe(true);
    expect(tail.slice(exit).some((k) => k.startsWith("host:result_ignored"))).toBe(true);
    expect(tail.slice(exit).some((k) => k === "mock:aborted Mes.scan")).toBe(true);
    s.dispose();
  });

  it("forces a fault and switches scenarios live", async () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    s.start();
    expect(s.run({ kind: "force", endpoint: "Mes.login", rule: { status: 401, body: "no" } })).toBeNull();
    setLocal(s, "badge", "X-1");
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(50);
    expect(s.runtime.getLocal("error")).toBe("Unknown badge");
    expect(kinds(s)).toContain("mock:response Mes.login → 401 (forced)");
    expect(s.run({ kind: "scenario", name: "mes_down" })).toBeNull();
    expect(s.status().scenario).toBe("mes_down");
    expect(s.run({ kind: "scenario", name: "nope" })).toMatch(/Unknown scenario/);
    expect(s.run({ kind: "drop", names: ["x.csv"] })).toMatch(/FileDropZone/);
    expect(s.run({ kind: "sse", event: "closed" })).toMatch(/No SSE stream/);
    s.dispose();
  });

  it("Batch processor: file pick → upload → scripted log stream → results; drop; mocked Save As", async () => {
    const s = new PreviewSession({ ir: ir("tool_batch_processor"), mocks: mocks("tool_batch_processor") });
    s.start();
    setLocal(s, "operator", "OP-9");
    s.runtime.emitWidgetEvent("go", "click");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.status().station).toBe("Processor");
    expect(s.status().dropZones).toEqual(["drop"]);
    expect(s.status().files).toEqual(["batch_ok.csv"]);

    s.run({ kind: "add_file", name: "batch_2.csv", text: "name,value\n" });
    s.run({ kind: "next_pick", names: ["batch_ok.csv", "batch_2.csv"] });
    s.runtime.emitWidgetEvent("browse", "click");
    await vi.advanceTimersByTimeAsync(0);
    expect((s.runtime.getLocal("files") as unknown[]).length).toBe(2);

    s.runtime.emitWidgetEvent("run", "click");
    await vi.advanceTimersByTimeAsync(200);
    expect(s.status().streams).toEqual(["Tools.log"]);
    expect(s.run({ kind: "sse", event: "message", data: { ts: "2026-12-18T08:00:09Z", level: "Debug", text: "injected" } })).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect((s.runtime.getLocal("log") as unknown[]).length).toBe(5);
    expect((s.runtime.getLocal("results") as unknown[]).length).toBe(3);
    expect(s.runtime.getLocal("status")).toBe("Done: 3 results, 1 failed");
    expect(s.status().streams).toEqual([]);

    s.run({ kind: "drop", names: ["batch_ok.csv"] });
    await vi.advanceTimersByTimeAsync(0);
    expect((s.runtime.getLocal("files") as unknown[]).length).toBe(1);

    s.runtime.emitWidgetEvent("save", "click");
    await vi.advanceTimersByTimeAsync(500);
    expect(kinds(s)).toContain("mock:dialog save as → report-JOB-101.xlsx");
    expect(s.runtime.toasts.at(-1)?.text).toBe("Saved report-JOB-101.xlsx");
    s.run({ kind: "next_save", outcome: "cancelled" });
    s.runtime.emitWidgetEvent("save", "click");
    await vi.advanceTimersByTimeAsync(500);
    expect(kinds(s)).toContain("mock:dialog save as → cancelled");
    s.dispose();
  });
});

describe("edits and single events (A-41)", () => {
  it("applies an edit on the same screen with the values kept; trace rows keep counting", async () => {
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    s.start();
    s.run({ kind: "scan", code: "OP-17" });
    await vi.advanceTimersByTimeAsync(0);
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(500);
    expect(s.status().station).toBe("ShopFloor");
    s.run({ kind: "latency", ms: 40 });
    s.run({ kind: "scenario", name: s.status().scenarios.at(-1)! });
    const scenario = s.status().scenario;
    const operator = s.runtime.getGlobal("operator_id");
    const before = s.trace().length;
    const old = s.runtime;

    s.apply({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    expect(s.runtime).not.toBe(old);
    expect(s.status()).toMatchObject({ station: "ShopFloor", scenario, latencyMs: 40 });
    expect(s.runtime.getGlobal("operator_id")).toEqual(operator);
    const after = s.trace().slice(before);
    expect(after[0]!.seq).toBe(before);
    expect(after.map((r) => r.kind)).toContain("app:resume");
    expect(after.some((r) => r.kind === "trigger" && r.detail === "app.start")).toBe(false);
    expect(s.log().map((r) => r.msg)).toContain("Edits applied");
    s.dispose();
  });

  it("does not lose a call that waits while the servers are edited (A-73)", async () => {
    const at = (ms: number) => ({ scenarios: { a: { "Mes.login": [{ status: 200, latency_ms: ms, body: { operatorId: "OP-17", displayName: "S" } }] } } });
    const s = new PreviewSession({ ir: ir("mes_station_rest"), mocks: at(1000) });
    s.start();
    s.run({ kind: "scan", code: "OP-17" });
    await vi.advanceTimersByTimeAsync(0);
    s.runtime.emitWidgetEvent("sign_in", "click");
    await vi.advanceTimersByTimeAsync(300);
    const running = s.runtime;
    s.apply({ ir: ir("mes_station_rest"), mocks: at(10) });
    expect(s.runtime).toBe(running);
    await vi.advanceTimersByTimeAsync(700);
    expect(s.status().station).toBe("ShopFloor");
    // Nothing waits any more: the next edit starts the screen's timers again.
    await vi.advanceTimersByTimeAsync(1000);
    s.apply({ ir: ir("mes_station_rest"), mocks: at(20) });
    expect(s.runtime).not.toBe(running);
    s.dispose();
  });

  it("keeps what is switched over an edit, and starts with it (A-74)", async () => {
    const app = { ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") };
    const s = new PreviewSession({ ...app, switches: { "Mes.login": { status: 401 } } });
    s.start();
    const signIn = async (): Promise<void> => {
      s.run({ kind: "scan", code: "OP-17" });
      s.runtime.emitWidgetEvent("sign_in", "click");
      await vi.advanceTimersByTimeAsync(2000);
    };
    await signIn();
    expect(s.calls().at(-1)).toMatchObject({ name: "Mes.login", status: 401, switched: true });
    s.apply(app);
    await signIn();
    expect(s.status().station).toBe("Login");
    s.run({ kind: "switches", rules: {} });
    await signIn();
    expect(s.status().station).toBe("ShopFloor");
    s.dispose();
  });

  it("runs one event by sheet index, with typed values and its conditions", async () => {
    const app = ir("mes_station_rest");
    const s = new PreviewSession({ ir: app, mocks: mocks("mes_station_rest") });
    s.start();
    const scan = app.stations.find((st) => st.name === "Login")!.handlers.findIndex((h) => h.trigger.kind === "station_behavior");
    expect(s.run({ kind: "run_event", scope: "Login", index: scan, binders: ["OP-9"] })).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.runtime.getLocal("badge")).toBe("OP-9");
    expect(kinds(s)).toContain("trigger run badge_scanner.scan");

    // The app's F12 event: a different key does not meet its condition.
    expect(s.run({ kind: "run_event", scope: null, index: 0, binders: ["F1"] })).toBe(
      "It did not run: its conditions are not met.",
    );
    expect(s.run({ kind: "run_event", scope: "ShopFloor", index: 0, binders: [] })).toBe(
      "The preview shows Login. Open ShopFloor there first, then run this event.",
    );
    expect(s.run({ kind: "run_event", scope: "Login", index: 42, binders: [] })).toBe(
      "This event is not in the running app. Apply your edits first.",
    );
    s.dispose();
  });
});

describe("preview frame channel", () => {
  /** Two fake windows wired back to back, like Studio and its iframe. */
  function pair() {
    type L = (ev: MessageEvent) => void;
    const make = () => {
      const ls = new Set<L>();
      const w: FrameWindow & PostTarget & { ls: Set<L> } = {
        ls,
        addEventListener: (_t, fn) => ls.add(fn),
        removeEventListener: (_t, fn) => ls.delete(fn),
        postMessage: () => {},
      };
      return w;
    };
    const studio = make();
    const frame = make();
    // A message posted *to* a window is delivered to its listeners with the sender as source.
    studio.postMessage = (data) =>
      queueMicrotask(() => studio.ls.forEach((l) => l({ data, source: frame } as unknown as MessageEvent)));
    frame.postMessage = (data) =>
      queueMicrotask(() => frame.ls.forEach((l) => l({ data, source: studio } as unknown as MessageEvent)));
    return { studio, frame };
  }

  it("queues the load until the frame is ready, streams trace and status, answers commands", async () => {
    vi.useRealTimers();
    const { studio, frame } = pair();
    const rows: TraceRow[] = [];
    let status: PreviewStatus | null = null;
    const client = new PreviewClient(studio, () => frame, {
      onTrace: (r) => rows.push(...r),
      onStatus: (s) => (status = s),
    });
    client.load({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    let mounted = 0;
    const stop = servePreview({
      self: frame,
      parent: studio,
      mount: () => {
        mounted++;
        return () => mounted--;
      },
    });
    await vi.waitFor(() => expect(status).not.toBeNull());
    expect(mounted).toBe(1);
    expect(status!.station).toBe("Login");
    expect(rows.some((r) => r.kind === "station:enter")).toBe(true);
    expect(await client.run({ kind: "hotkey", key: "F5" })).toBe("Nothing listens for F5 here.");
    expect(await client.run({ kind: "scan", code: "OP-1" })).toBeNull();
    // An edit: the frame swaps the app in place and renders it again.
    const before = status!;
    client.apply({ ir: ir("mes_station_rest"), mocks: mocks("mes_station_rest") });
    await vi.waitFor(() => expect(rows.some((r) => r.kind === "app:resume")).toBe(true));
    expect(mounted).toBe(1);
    expect(status!.station).toBe(before.station);
    client.stop();
    await vi.waitFor(() => expect(mounted).toBe(0));
    expect(await client.run({ kind: "scan", code: "x" })).toBe("The preview is not running.");
    stop();
    client.dispose();
  });
});
