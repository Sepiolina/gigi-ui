import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { AlertQueue } from "./alerts.js";
import { ALERT_HOLD_MS, alertBehavior, FakeKeySource, GembarqRuntime, runBehaviorConformance, VirtualClock, type RuntimeValue } from "./index.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** `examples/packing_alerts.gembarq`. */
function exampleIr(): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", "alerts.snap"), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

async function boot(config: Record<string, RuntimeValue> = { leader_code: "LEAD-7" }) {
  const host = new FakeHost();
  const clock = new VirtualClock(0);
  const keys = new FakeKeySource();
  const rt = new GembarqRuntime({ ir: exampleIr(), host, clock, keySource: keys, config });
  rt.start();
  await flush();
  const id = (name: string): number => {
    const find = (ws: readonly { id: number; name?: string | null; children: readonly unknown[] }[]): number | null => {
      for (const w of ws) {
        const n = w.name === name ? w.id : find(w.children as never);
        if (n !== null) return n;
      }
      return null;
    };
    return find(rt.getCurrentStationDef()!.layout as never)!;
  };
  return {
    rt,
    clock,
    keys,
    press: async (name: string) => {
      rt.emitWidgetEvent(id(name), "click", []);
      await flush();
    },
    scan: async (code: string) => {
      rt.emitBehaviorEvent("station", "scanner", "scan", [code]);
      await flush();
    },
    logs: () => rt.logger.entries.map((e) => JSON.stringify(e)),
  };
}

describe("alerts in the runtime (A-54)", () => {
  it("ask waits for a button and answers with its text", async () => {
    const t = await boot();
    await t.press("pack_right");
    await t.press("clear");
    expect(t.rt.alert).toMatchObject({ kind: "ask", title: "Clear the box?", message: "1 packed parts go back to zero.", tone: "warn", buttons: ["Clear the box", "Keep packing"] });
    expect(t.rt.isBusy).toBe(true);
    t.rt.pressAlert(t.rt.alert!.id, 1);
    await flush();
    expect(t.rt.alert).toBeNull();
    expect(t.rt.getLocal("packed")).toBe(1);

    await t.press("clear");
    t.rt.pressAlert(t.rt.alert!.id, 0);
    await flush();
    expect(t.rt.getLocal("packed")).toBe(0);
    expect(t.rt.isBusy).toBe(false);
  });

  it("show closes with one press and the event goes on", async () => {
    const t = await boot();
    await t.press("help");
    expect(t.rt.alert).toMatchObject({ kind: "show", tone: "info", buttons: ["OK"] });
    t.rt.pressAlert(t.rt.alert!.id, 0);
    await flush();
    expect(t.rt.alert).toBeNull();
    expect(t.rt.isBusy).toBe(false);
  });

  it("hold needs the whole time in one go", async () => {
    const t = await boot();
    await t.press("pack_wrong");
    const id = t.rt.alert!.id;
    t.rt.pressAlert(id, 0);
    await flush();
    expect(t.rt.alert).not.toBeNull();

    t.rt.holdAlert(id, true);
    expect(t.rt.alert!.holding).toBe(true);
    t.clock.advanceBy(ALERT_HOLD_MS - 1);
    t.rt.holdAlert(id, false);
    expect(t.rt.alert).toMatchObject({ holding: false, note: "let_go" });
    t.clock.advanceBy(ALERT_HOLD_MS * 2);
    expect(t.rt.alert).not.toBeNull();

    t.rt.holdAlert(id, true);
    t.clock.advanceBy(ALERT_HOLD_MS);
    await flush();
    expect(t.rt.alert).toBeNull();
    expect(t.clock.activeTimerCount).toBe(0);
  });

  it("takes no presses, scans or hotkeys behind an open alert", async () => {
    const t = await boot();
    await t.scan("B-1");
    expect(t.rt.alert).toMatchObject({ kind: "hold", tone: "danger", message: "B-1 does not belong in this box. Put it in the red bin." });
    await t.press("pack_right");
    await t.scan("A-100");
    expect(t.rt.getLocal("packed")).toBe(0);
    expect(t.rt.alert).toMatchObject({ note: "ignored_scan", nudges: 1 });
    // The key goes to the popup: nothing prevents its default.
    expect(t.keys.dispatchKeyDown({ code: "F2" })).toBe(false);
    expect(t.rt.getLocal("last")).toBe("B-1 is the wrong part");
  });

  it("unlock opens with a scanned or typed code only, and never logs it", async () => {
    const t = await boot();
    for (let i = 0; i < 3; i++) {
      await t.scan("B-1");
      t.rt.holdAlert(t.rt.alert!.id, true);
      t.clock.advanceBy(ALERT_HOLD_MS);
      await flush();
    }
    expect(t.rt.alert).toMatchObject({ kind: "unlock", buttons: [] });
    await t.scan("SECRET-WRONG");
    expect(t.rt.alert).toMatchObject({ note: "wrong_code", nudges: 1 });
    expect(t.rt.tryAlertCode(t.rt.alert!.id, "  ")).toBe(false);
    expect(t.rt.alert!.nudges).toBe(1);
    const own = t.logs().length;
    await t.scan("LEAD-7");
    expect(t.rt.alert).toBeNull();
    expect(t.rt.getLocal("wrong")).toBe(0);
    expect(t.logs().join("\n")).not.toContain("SECRET-WRONG");
    // The app itself writes who released it; the runtime's lines do not.
    expect(t.logs().slice(own).filter((l) => l.includes("LEAD-7"))).toHaveLength(1);
  });

  it("does not lock the screen for good when no code is set up", async () => {
    const t = await boot({ leader_code: " " });
    for (let i = 0; i < 3; i++) {
      await t.scan("B-1");
      t.rt.holdAlert(t.rt.alert!.id, true);
      t.clock.advanceBy(ALERT_HOLD_MS);
      await flush();
    }
    expect(t.rt.alert).toMatchObject({ kind: "hold", title: "Line leader needed", buttons: ["OK"] });
    expect(t.logs().join("\n")).toContain("no code that opens it");
  });

  it("goes away with the app", async () => {
    const t = await boot();
    await t.press("pack_wrong");
    t.rt.holdAlert(t.rt.alert!.id, true);
    t.rt.dispose();
    await flush();
    expect(t.rt.alert).toBeNull();
    expect(t.clock.activeTimerCount).toBe(0);
  });

  it("nothing is left open after its scope closes", async () => {
    await runBehaviorConformance(alertBehavior, { stimulateAfterAbort: (h) => void h.instance.callAction?.("show", ["a", "b"]) });
  });
});

describe("AlertQueue", () => {
  it("shows one at a time, a hard alert in front of the others", async () => {
    const clock = new VirtualClock(0);
    const q = new AlertQueue(clock);
    const on = new AbortController().signal;
    const gone = new AbortController();
    const first = q.open("ask", ["First", "", ["Yes", "No"]], on);
    void q.open("show", ["Second", ""], gone.signal);
    expect(q.current?.title).toBe("First");
    const hard = q.open("hold", ["Hard", "", "Done"], on);
    expect(q.current?.title).toBe("Hard");
    expect(q.waiting).toBe(2);
    // Only the one on the screen can be answered.
    q.press(1, 0);
    expect(q.waiting).toBe(2);
    q.holdStart(q.current!.id);
    clock.advanceBy(ALERT_HOLD_MS);
    expect(await hard).toBeNull();
    gone.abort();
    expect(q.waiting).toBe(0);
    q.press(q.current!.id, 0);
    expect(await first).toBe("Yes");
    expect(q.current).toBeNull();
  });
});
