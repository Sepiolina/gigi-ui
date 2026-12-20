import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp, IrPlace, IrWidget } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  AUTO_ADVANCE_SETTLE_MS,
  GembarqRuntime,
  InputFlowController,
  VirtualClock,
  type RuntimeValue,
  type WidgetAccess,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", snapFile), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

function findWidget(ws: readonly IrWidget[], name: string): IrWidget | null {
  for (const w of ws) {
    if (w.name === name) return w;
    const found = findWidget(w.children, name);
    if (found) return found;
  }
  return null;
}

/** Boots `pass_input_flow` (flows `sign_in` = badge → line → pin → go, `scan` = serial → qty). */
async function boot() {
  const ir = loadGoldenIr("input_flow.snap");
  const clock = new VirtualClock(0);
  const rt = new GembarqRuntime({ ir, host: new FakeHost(), clock });
  rt.start();
  await rt.settle();
  const layout = ir.stations[0]!.layout;
  const w = (name: string) => {
    const found = findWidget(layout, name);
    if (!found) throw new Error(`no widget ${name}`);
    return found;
  };
  const id = (name: string) => w(name).id;
  const state = (name: string) => rt.inputFlowStep(id(name))?.state ?? null;
  const type = (name: string, value: RuntimeValue) => {
    rt.writeTwoWayBind(w(name).binds["bind"] as IrPlace, value);
    rt.inputFlowInput(id(name));
  };
  const value = (name: string) => rt.readPlaceValue(w(name).binds["bind"] as IrPlace);
  const behaviorExpr = (flow: string, prop: string) => {
    const b = ir.stations[0]!.behaviors.find((x) => x.name === flow)!;
    return rt.evalPureExpr({ op: "behavior_expr", scope: "station", behavior: b.id, prop });
  };
  return { rt, clock, id, state, type, value, behaviorExpr };
}

describe("trace labels (A-32)", () => {
  it("names locals and widgets instead of slot numbers", async () => {
    const { rt, clock, id, type } = await boot();
    type("badge", "1234");
    rt.emitWidgetEvent(id("badge"), "changed", ["1234"]);
    clock.advanceBy(1);
    await rt.settle();
    const details = rt.trace.byKind("trigger").map((e) => e.detail);
    expect(details).toContain("badge.changed");
    expect(details).toContain("change local.badge");
    expect(details.some((d) => /widget#|local\.\d/.test(d))).toBe(false);
  });
});

describe("InputFlow in the runtime (A-31)", () => {
  it("opens with only the first step of each flow unlocked and leaves free fields alone", async () => {
    const { rt, id, state } = await boot();
    expect(state("badge")).toBe("active");
    expect(state("line")).toBe("locked");
    expect(state("pin")).toBe("locked");
    expect(state("go")).toBe("locked");
    expect(state("serial")).toBe("active"); // the second flow keeps its own active step
    expect(state("qty")).toBe("locked");
    expect(rt.inputFlowStep(id("note"))).toBeNull(); // not in any flow: free field

    // Initial focus goes to the first flow's first step, once.
    expect(rt.takeFocusRequest(id("serial"))).toBe(false);
    expect(rt.takeFocusRequest(id("badge"))).toBe(true);
    expect(rt.takeFocusRequest(id("badge"))).toBe(false);
  });

  it("Enter refuses an incomplete value and confirms a complete one", async () => {
    const { rt, id, state, type, behaviorExpr } = await boot();
    type("badge", "123");
    expect(rt.inputFlowConfirm(id("badge"))).toBe("invalid");
    expect(state("badge")).toBe("active");

    type("badge", "12345678");
    expect(rt.inputFlowConfirm(id("badge"))).toBe("advanced");
    expect(state("badge")).toBe("done");
    expect(state("line")).toBe("active");
    expect(behaviorExpr("sign_in", "step")).toBe(2);
    expect(rt.takeFocusRequest(id("line"))).toBe(true);
  });

  it("auto-advance waits for typing to settle, so a scanner burst is never split", async () => {
    const { clock, state, type } = await boot();
    type("badge", "1234567");
    type("badge", "12345678"); // complete...
    clock.advanceBy(AUTO_ADVANCE_SETTLE_MS - 10);
    type("badge", "123456789"); // ...but the burst continues and overshoots
    clock.advanceBy(AUTO_ADVANCE_SETTLE_MS * 2);
    expect(state("badge")).toBe("active");

    type("badge", "87654321");
    clock.advanceBy(AUTO_ADVANCE_SETTLE_MS - 1);
    expect(state("badge")).toBe("active");
    clock.advanceBy(1);
    expect(state("badge")).toBe("done");
    expect(state("line")).toBe("active");
  });

  it("Backspace in an empty field goes back one step; an unchanged value keeps later fields", async () => {
    const { rt, id, state, type, value } = await boot();
    type("badge", "12345678");
    rt.inputFlowConfirm(id("badge"));
    type("line", "L02");
    rt.inputFlowConfirm(id("line"));
    expect(state("pin")).toBe("active");

    expect(rt.inputFlowBackspace(id("pin"))).toBe(true); // pin is empty
    expect(state("line")).toBe("active");
    expect(state("pin")).toBe("locked");
    expect(rt.takeFocusRequest(id("line"))).toBe(true);

    expect(rt.inputFlowBackspace(id("line"))).toBe(true);
    expect(state("badge")).toBe("active");
    // Back at the badge without changing it: Enter steps on and Line keeps "L02".
    expect(rt.inputFlowConfirm(id("badge"))).toBe("advanced");
    expect(value("line")).toBe("L02");
    expect(state("line")).toBe("active");
  });

  it("a Button as the last step completes the flow; restart() keeps keep_value fields", async () => {
    const { rt, id, state, type, value, clock, behaviorExpr } = await boot();
    type("badge", "12345678");
    clock.advanceBy(AUTO_ADVANCE_SETTLE_MS);
    type("line", "L02");
    rt.inputFlowConfirm(id("line"));
    type("pin", "4321");
    clock.advanceBy(AUTO_ADVANCE_SETTLE_MS);
    expect(state("go")).toBe("active");

    // The fixture's `on sign_in.completed` handler calls `sign_in.restart()`.
    expect(rt.inputFlowConfirm(id("go"))).toBe("completed");
    await rt.settle();
    expect(state("badge")).toBe("active");
    expect(value("badge")).toBe("");
    expect(value("pin")).toBe("");
    expect(value("line")).toBe("L02"); // keep_value: true
    expect(behaviorExpr("sign_in", "done")).toBe(false);
  });

  it("finished steps cannot be reopened unless reopen_done is set", async () => {
    const { rt, id, state, type } = await boot();
    type("badge", "12345678");
    rt.inputFlowConfirm(id("badge"));
    expect(rt.inputFlowReopen(id("badge"))).toBe(false);
    expect(state("badge")).toBe("done");
  });

  it("a NumberInput step confirms on Enter and the second flow completes on its own", async () => {
    const { rt, id, state, type, behaviorExpr } = await boot();
    type("serial", "SN-12345");
    expect(rt.inputFlowConfirm(id("serial"))).toBe("invalid");
    type("serial", "SN-123456");
    expect(rt.inputFlowConfirm(id("serial"))).toBe("advanced");
    expect(state("qty")).toBe("active");
    expect(state("badge")).toBe("active"); // other flow untouched
    expect(rt.inputFlowConfirm(id("qty"))).toBe("completed");
    expect(behaviorExpr("scan", "done")).toBe(true);
    expect(state("qty")).toBe("done");
  });
});

/** In-memory screen for controller rules that the fixture does not reach. */
function fakeScreen(initial: Record<number, RuntimeValue>, opts?: { keep?: number[]; hidden?: number[] }) {
  const values = new Map<number, RuntimeValue>(Object.entries(initial).map(([k, v]) => [Number(k), v]));
  const focus: number[] = [];
  const events: string[] = [];
  const access: WidgetAccess = {
    isAvailable: (w) => !(opts?.hidden ?? []).includes(w),
    isComplete: (w) => typeof values.get(w) === "string" && values.get(w) !== "",
    readValue: (w) => values.get(w) ?? null,
    clearValue: (w) => values.set(w, ""),
    keepsValue: (w) => (opts?.keep ?? []).includes(w),
    autoAdvance: () => null,
    requestFocus: (w) => focus.push(w),
    changed: () => {},
  };
  return { values, focus, events, access };
}

function makeController(
  screen: ReturnType<typeof fakeScreen>,
  steps: number[],
  options: Partial<{ autoAdvance: boolean; backOnEmpty: boolean; reopenDone: boolean }> = {},
) {
  return new InputFlowController(
    "flow",
    steps,
    { autoAdvance: false, backOnEmpty: true, reopenDone: false, ...options },
    screen.access,
    {
      emit: (event, binders) => screen.events.push(`${event}(${(binders ?? []).join(",")})`),
      setTimeout: () => ({ cancel() {} }),
    },
  );
}

describe("InputFlowController rules", () => {
  it("reopen_done: a changed earlier value empties later steps except keep_value ones", () => {
    const screen = fakeScreen({ 1: "A", 2: "B", 3: "C" }, { keep: [3] });
    const flow = makeController(screen, [1, 2, 3], { reopenDone: true });
    flow.onConfirm(1);
    flow.onConfirm(2);
    expect(flow.activeIndex).toBe(2);

    expect(flow.onReopen(1)).toBe(true);
    expect(flow.stepInfo(2)?.state).toBe("locked");
    screen.values.set(1, "A2");
    flow.onConfirm(1);
    expect(screen.values.get(2)).toBe(""); // emptied: A changed
    expect(screen.values.get(3)).toBe("C"); // keep_value
    expect(flow.stepInfo(2)?.state).toBe("active");
  });

  it("reopen_done: an unchanged value keeps later steps and Enter steps through them", () => {
    const screen = fakeScreen({ 1: "A", 2: "B", 3: "C" });
    const flow = makeController(screen, [1, 2, 3], { reopenDone: true });
    flow.onConfirm(1);
    flow.onConfirm(2);
    flow.onReopen(1);
    flow.onConfirm(1);
    expect(screen.values.get(2)).toBe("B");
    expect(flow.onConfirm(2)).toBe("advanced");
    expect(flow.onConfirm(3)).toBe("completed");
    expect(screen.events.at(-1)).toBe("completed()");
  });

  it("skips hidden or disabled steps both ways", () => {
    const screen = fakeScreen({ 1: "A", 2: "", 3: "" }, { hidden: [2] });
    const flow = makeController(screen, [1, 2, 3]);
    flow.onConfirm(1);
    expect(flow.activeWidget()).toBe(3);
    expect(screen.events).toEqual(["step_changed(3)"]);
    expect(flow.onBackspaceEmpty(3)).toBe(true);
    expect(flow.activeWidget()).toBe(1);
  });

  it("back_on_empty: false turns the Backspace rule off; back() still works", () => {
    const screen = fakeScreen({ 1: "A", 2: "" });
    const flow = makeController(screen, [1, 2], { backOnEmpty: false });
    flow.onConfirm(1);
    expect(flow.onBackspaceEmpty(2)).toBe(false);
    expect(flow.back()).toBe(true);
    expect(flow.activeWidget()).toBe(1);
    expect(flow.back()).toBe(false); // already at the first step
  });

  it("ignores events from widgets that are not the active step", () => {
    const screen = fakeScreen({ 1: "A", 2: "B" });
    const flow = makeController(screen, [1, 2]);
    expect(flow.onConfirm(2)).toBe("ignored");
    expect(flow.onBackspaceEmpty(2)).toBe(false);
    expect(flow.stepInfo(99)).toBeNull();
  });
});
