import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { GembarqRuntime, VirtualClock, sameShape, type RuntimeResume } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", snapFile), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

const config = { mes_base_url: "mock://mes" };

async function boot(ir: IrApp, resume?: RuntimeResume) {
  const rt = new GembarqRuntime({ ir, host: new FakeHost(), clock: new VirtualClock(0), config, ...(resume ? { resume } : {}) });
  rt.start();
  await rt.settle();
  return rt;
}

describe("sameShape (A-41)", () => {
  it("keeps values of the same type and drops changed ones", () => {
    expect(sameShape("a", "b")).toBe(true);
    expect(sameShape("a", 1)).toBe(false);
    expect(sameShape(null, 1)).toBe(true);
    expect(sameShape([1], [])).toBe(true);
    expect(sameShape([1], ["x"])).toBe(false);
    expect(sameShape({ a: 1, b: "x" }, { a: 2, b: "y" })).toBe(true);
    expect(sameShape({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    const key = (variant: string) => ({ $kind: "builtin_enum", enumName: "Key", variant }) as never;
    const tone = { $kind: "builtin_enum", enumName: "Tone", variant: "Info" } as never;
    expect(sameShape(key("F1"), key("F2"))).toBe(true);
    expect(sameShape(key("F1"), tone)).toBe(false);
  });
});

describe("resume after an edit (A-41)", () => {
  it("keeps the screen and values, and does not fire start events again", async () => {
    const ir = loadGoldenIr("mes_station_rest.snap");
    const first = await boot(ir);
    const login = ir.stations.findIndex((s) => s.name === "Login");
    expect(first.currentStationId).toBe(login);
    const badge = ir.stations[login]!.locals.find((l) => l.name === "badge")!;
    first.writeTwoWayBind({ scope: "local", slot: badge.slot, fields: [] }, "B-1234");
    const snap = first.snapshotState();
    expect(snap).toMatchObject({ station: "Login", locals: { badge: "B-1234", line: "L01" } });
    first.dispose();

    const next = await boot(ir, { ...snap, globals: { ...snap.globals, scans_today: "not a number" } });
    expect(next.currentStationName).toBe("Login");
    expect(next.getLocal("badge")).toBe("B-1234");
    // A value whose type changed falls back to the field's start value.
    expect(next.getGlobal("scans_today")).toBe(0);
    expect(next.trace.byKind("app:resume").map((e) => e.detail)).toEqual(["Login"]);
    const triggers = next.trace.byKind("trigger").map((e) => e.detail);
    expect(triggers).not.toContain("app.start");
    expect(triggers.some((t) => t.endsWith(".enter"))).toBe(false);
  });

  it("opens the start screen when the kept one was removed", async () => {
    const ir = loadGoldenIr("mes_station_rest.snap");
    const next = await boot(ir, { station: "Gone", globals: {}, locals: { badge: "x" } });
    expect(next.currentStationName).toBe("Login");
    expect(next.getLocal("badge")).toBe("");
  });
});

describe("runHandler (A-41)", () => {
  it("runs one handler with its guard and binders", async () => {
    const ir = loadGoldenIr("mes_station_rest.snap");
    const rt = await boot(ir);
    const login = ir.stations.find((s) => s.name === "Login")!;
    const scan = login.handlers.find((h) => h.trigger.kind === "station_behavior")!;
    expect(rt.runHandler("station", scan.id, ["B-77"])).toBe("started");
    await rt.settle();
    expect(rt.getLocal("badge")).toBe("B-77");
    // The change it made is heard after it, as with a real scan.
    expect(rt.trace.byKind("trigger").map((e) => e.detail)).toEqual(["app.start", "station(Login).enter", "run badge_scanner.scan", "change local.badge"]);

    // The F12 handler lives in the app scope; its guard needs the key.
    const f12 = ir.app_scope.handlers[0]!;
    expect(rt.runHandler("app", f12.id, [{ $kind: "builtin_enum", enumName: "Key", variant: "F1" } as never])).toBe(
      "conditions",
    );
    expect(rt.runHandler("station", 99)).toBe("not_here");
  });
});
