import type { IrApp, IrHandler } from "@gembarq/ir-types";
import type { EventView, Snapshot, StmtView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import {
  designIr,
  dropIndex,
  effectiveSpan,
  moveIndex,
  palette,
  parseSpan,
  setSpan,
  stepZoom,
  widgetParent,
  zipWidgets,
  ZOOM_STEPS,
} from "./canvas.js";
import { condWords, joinConditions, policyLabel, runInputs, segments, splitConditions, stmtMoveIndex } from "./sheet.js";
import { fromWire, previewFields, toWire } from "./state-preview.js";

const stmt = (kind: string, i: number): StmtView => ({
  kind,
  node: { path: `e/body/${i}`, version: 1 },
  span: { from: i, to: i + 1 },
  ...(kind === "set" ? { src: `set local.x = ${i}` } : { head: "x", branches: [] }),
});

describe("canvas model", () => {
  it("steps the zoom from a fitted value to the next level and stops at the ends (A-32)", () => {
    expect(stepZoom(0.38, 1)).toBe(0.5);
    expect(stepZoom(0.38, -1)).toBe(0.33);
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(ZOOM_STEPS[0]!, -1)).toBe(ZOOM_STEPS[0]);
    expect(stepZoom(2, 1)).toBe(2);
  });

  it("computes drop indexes for grid rows and flex axes", () => {
    // Two rows: [a b] [c].
    const rects = [
      { left: 0, top: 0, right: 100, bottom: 50 },
      { left: 100, top: 0, right: 200, bottom: 50 },
      { left: 0, top: 60, right: 200, bottom: 110 },
    ];
    expect(dropIndex(rects, 10, 20, "grid")).toBe(0);
    expect(dropIndex(rects, 90, 20, "grid")).toBe(1);
    expect(dropIndex(rects, 190, 20, "grid")).toBe(2);
    expect(dropIndex(rects, 150, 80, "grid")).toBe(3);
    expect(dropIndex(rects, 10, 80, "grid")).toBe(2);
    expect(dropIndex(rects, 0, 70, "column")).toBe(2);
    expect(dropIndex(rects, 120, 0, "row")).toBe(1);
    expect(dropIndex([], 0, 0, "grid")).toBe(0);
  });

  it("counts move indexes without the moved node", () => {
    expect(moveIndex(true, 0, 0)).toBeNull();
    expect(moveIndex(true, 0, 1)).toBeNull();
    expect(moveIndex(true, 0, 3)).toBe(2);
    expect(moveIndex(true, 2, 0)).toBe(0);
    expect(moveIndex(false, 2, 0)).toBe(0);
    const from = { holder: { path: "e", version: 1 }, index: 1 };
    expect(stmtMoveIndex(from, { holder: { path: "e", version: 1 }, index: 4 })).toBe(3);
    expect(stmtMoveIndex(from, { holder: { path: "e", version: 1 }, index: 2 })).toBeNull();
    expect(stmtMoveIndex(from, { holder: { path: "e/body/0/branch/0", version: 1 }, index: 0 })).toBe(0);
  });

  it("parses and writes span per breakpoint", () => {
    expect(parseSpan(null)).toEqual({});
    expect(parseSpan("6")).toEqual({ sm: 6, md: 6, lg: 6 });
    expect(parseSpan("{ sm: 12, lg: 6 }")).toEqual({ sm: 12, lg: 6 });
    expect(parseSpan("local.x")).toBeNull();
    expect(effectiveSpan(1024, { sm: 12, lg: 6 })).toBe(12);
    expect(effectiveSpan(1366, { sm: 12, lg: 6 })).toBe(6);
    expect(effectiveSpan(1920, {})).toBe(12);
    // Editing at 1366 keeps 1024; editing at 1024 keeps 1366.
    expect(setSpan({}, 1366, 6)).toBe("{ sm: 12, lg: 6 }");
    expect(setSpan({ sm: 12, lg: 6 }, 1024, 8)).toBe("{ sm: 8, lg: 6 }");
    expect(setSpan({ sm: 12, lg: 6 }, 1366, 12)).toBe("12");
    expect(setSpan({ sm: 12, md: 8, lg: 6 }, 1024, 10)).toBe("{ sm: 12, md: 10, lg: 6 }");
  });

  it("offers every top-level widget with valid required props", () => {
    const items = palette();
    expect(items.map((i) => i.kind)).not.toContain("Column");
    expect(items.map((i) => i.kind)).not.toContain("Tab");
    expect(items.find((i) => i.kind === "Button")?.spec.props).toEqual([{ name: "text", exprSrc: '"Button"' }]);
    expect(items[0]?.container).toBe(true);
    // Flex comes as Row and Column (A-45).
    const row = items.find((i) => i.id === "Flex.row")!;
    expect(row).toMatchObject({ kind: "Flex", label: "Row" });
    expect(row.spec.props).toContainEqual({ name: "direction", exprSrc: '"row"' });
    expect(items.find((i) => i.id === "Flex.column")?.spec.props).toContainEqual({ name: "direction", exprSrc: '"column"' });
    expect(items.some((i) => i.id === "Flex")).toBe(false);
  });
});

describe("event sheet model", () => {
  it("groups actions between compound rows in text order", () => {
    const segs = segments([stmt("set", 0), stmt("set", 1), stmt("sub_event", 2), stmt("set", 3)]);
    expect(segs.map((s) => (s.kind === "actions" ? s.items.map((i) => i.index) : s.stmt.kind))).toEqual([[0, 1], "sub_event", [3]]);
  });

  it("splits condition lists on top-level commas", () => {
    expect(splitConditions('global.op is Some(op), f(a, b) == "x, y", [1, 2] == l')).toEqual([
      "global.op is Some(op)",
      'f(a, b) == "x, y"',
      "[1, 2] == l",
    ]);
    expect(splitConditions("")).toEqual([]);
    expect(joinConditions(["a", " ", "b"])).toBe("a, b");
    expect(joinConditions([])).toBeNull();
  });

  it("shows a condition chip in words only when the words line up with the chips (A-40)", () => {
    const conds = ["local.a == 1", "local.b"];
    expect(condWords(["the a is equal to 1", "the b is true"], conds, 0, "if")).toBe("if the a is equal to 1");
    expect(condWords(["the a is equal to 1", "the b is true"], conds, 1, "")).toBe("the b is true");
    expect(condWords(["the a is equal to 1"], conds, 0, "if")).toBeNull();
    expect(condWords(undefined, conds, 0, "if")).toBeNull();
  });

  it("asks the ▶ button for the trigger's values, prefilled from the conditions (A-41)", () => {
    expect(runInputs({ triggerSrc: "sign_in.click" })).toEqual([]);
    expect(runInputs({ triggerSrc: "change local.badge" })).toEqual([]);
    expect(runInputs({ triggerSrc: "app_keys.hotkey(key)", guardSrc: "key == Key.F12" })).toEqual([
      { name: "key", value: "F12", hint: "A key, such as F12" },
    ]);
    expect(runInputs({ triggerSrc: "scanner.scan(code)", guardSrc: 'local.ready, code == "SN-1"' })).toEqual([
      { name: "code", value: "SN-1", hint: "The scanned code" },
    ]);
    expect(runInputs({ triggerSrc: "drop.dropped(files)" })[0]?.hint).toBe("File names, separated by commas");
  });

  it("labels policies with their arguments", () => {
    const ev = {
      body: [],
      node: { path: "e", version: 0 },
      span: { from: 0, to: 0 },
      triggerSrc: "x.click",
      policy: "drop_if_busy",
      policyExplicit: true,
      policyArgs: [{ name: "feedback", exprSrc: "Cue.Warn", span: { from: 0, to: 0 } }],
    };
    expect(policyLabel(ev)).toBe("drop_if_busy(feedback: Cue.Warn)");
  });
});

describe.runIf(wasmAvailable)("canvas model with the engine", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");

  async function build(): Promise<{ ir: IrApp; snap: Snapshot }> {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open("file:///mes.gembarq", src);
    const payload = JSON.parse((await client.build("file:///mes.gembarq", "mes.gembarq"))!) as { ok: boolean; ir: IrApp };
    expect(payload.ok).toBe(true);
    return { ir: payload.ir, snap };
  }

  it("zips IR widgets with the view and quiets handlers in design mode", async () => {
    const { ir, snap } = await build();
    const station = snap.view.stations.find((s) => s.name === "ShopFloor")!;
    const irStation = ir.stations.find((s) => s.name === "ShopFloor")!;
    const map = zipWidgets(irStation.layout, station.widgets);
    expect([...map.values()].map((w) => w.id).filter(Boolean)).toEqual(["banner", "queue"]);
    expect(widgetParent(station, "station:ShopFloor/layout/#queue")?.parent?.kind).toBe("Grid");
    expect(widgetParent(station, "station:ShopFloor/layout/0")?.parent).toBeNull();

    const design = designIr(ir, "ShopFloor")!;
    expect(design.app.start_station).toBe(irStation.id);
    expect(design.stations.every((s) => s.behaviors.length === 0 && s.handlers.every((h) => h.body.length === 0 && h.guard.length === 0))).toBe(true);
    expect(design.app_scope.behaviors).toEqual([]);
    expect(designIr(ir, "Nope")).toBeNull();

    // "{checks.count} saved" says 0 on the canvas, not "none".
    const client = new LocalEngineClient(loadWasm());
    await client.open("file:///torque.gembarq", readRepoFile("examples/torque_log.gembarq"));
    const torque = (JSON.parse((await client.build("file:///torque.gembarq", "torque.gembarq"))!) as { ir: IrApp }).ir;
    expect(JSON.stringify(torque.stations[0]!.layout)).toContain("behavior_expr");
    const still = JSON.stringify(designIr(torque, torque.stations[0]!.name)!.stations[0]!.layout);
    expect(still).not.toContain("behavior_expr");
    expect(still).toContain('{"op":"int","value":0}');
    // A folder on the network is there while its app is drawn (A-76).
    await client.open("file:///shared.gembarq", readRepoFile("examples/shared_results.gembarq"));
    const shared = (JSON.parse((await client.build("file:///shared.gembarq", "shared.gembarq"))!) as { ir: IrApp }).ir;
    const banner = JSON.stringify(designIr(shared, "Weigh")!.stations[0]!.layout);
    expect(banner).toContain('{"op":"bool","value":true}');
    expect(banner).not.toContain('{"op":"bool","value":false}');
  });

  it("decodes state-preview values against the field types", async () => {
    const { ir } = await build();
    const fields = previewFields(ir, "ShopFloor");
    expect(fields.map((f) => f.key).slice(0, 5)).toEqual(["local.phase", "local.active_item", "local.message", "local.items", "local.online"]);
    const phase = fields.find((f) => f.key === "local.phase")!;
    expect(phase.control).toEqual({ kind: "enum", variants: ["Idle", "Submitting", "Pass", "Fail"] });
    const fail = fromWire("Fail", phase, ir);
    expect(fail.ok && toWire(fail.value, phase, ir)).toBe("Fail");
    expect(fromWire("Nope", phase, ir).ok).toBe(false);
    const item = fields.find((f) => f.key === "local.active_item")!;
    expect(item.optional).toBe(true);
    expect(fromWire(null, item, ir)).toEqual({ ok: true, value: null });
    expect(fields.find((f) => f.key === "local.items")!.control.kind).toBe("json");
  });
});

describe.runIf(wasmAvailable)("event sheet words from the engine (A-40)", () => {
  it("words triggers and conditions with each name's kind", async () => {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open("file:///mes.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const login = snap.view.stations.find((s) => s.name === "Login")!;
    const signIn = login.events.find((e) => e.triggerSrc === "sign_in.click")!;
    expect(signIn.triggerWords).toBe("When the sign in button is pressed");
    const floor = snap.view.stations.find((s) => s.name === "ShopFloor")!;
    const tick = floor.events.find((e) => e.triggerSrc === "refresh.tick")!;
    expect(tick.triggerWords).toBe("Every time the refresh timer ticks");
    expect(tick.guardWords).toEqual(["the line id is set"]);
    const keys = snap.view.events.find((e) => e.triggerSrc.startsWith("app_keys.hotkey"))!;
    expect(keys.triggerWords).toBe("When a key is pressed");
    expect(keys.guardWords).toEqual(["the key is F12"]);
  });
});

describe.runIf(wasmAvailable)("sheet rows line up with compiled handlers (A-41)", () => {
  it("the ▶ button's event index is the handler's index in the IR", async () => {
    const client = new LocalEngineClient(loadWasm());
    for (const name of ["mes_station_rest", "tool_batch_processor", "guided_entry"]) {
      const uri = `file:///${name}.gembarq`;
      const snap = await client.open(uri, readRepoFile(`examples/${name}.gembarq`));
      const raw = await client.build(uri, `${name}.gembarq`);
      const ir = (JSON.parse(raw!) as { ir: IrApp }).ir;
      const pairs: [EventView[], IrHandler[]][] = [
        [snap.view.events, ir.app_scope.handlers],
        ...snap.view.stations.map((s): [EventView[], IrHandler[]] => [s.events, ir.stations.find((x) => x.name === s.name)!.handlers]),
      ];
      for (const [events, handlers] of pairs) {
        expect(handlers).toHaveLength(events.length);
        events.forEach((ev, i) => {
          const t = handlers[i]!.trigger;
          const event = /\.(\w+)\s*(\(|$)/.exec(ev.triggerSrc)?.[1];
          if ("event" in t && event) expect(t.event, `${name}: ${ev.triggerSrc}`).toBe(event);
          const asked = runInputs(ev).map((x) => x.name);
          if (asked.length > 0) expect(handlers[i]!.binders).toEqual(asked);
        });
      }
    }
  });
});
