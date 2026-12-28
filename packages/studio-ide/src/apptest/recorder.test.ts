import { beforeAll, describe, expect, it } from "vitest";
import type { IrApp, IrWidget } from "@gembarq/ir-types";
import { VirtualClock, fillIn, pressButton, pressEnter } from "@gembarq/runtime-core";
import { LocalEngineClient } from "../engine/client.js";
import { PreviewSession } from "../preview/session.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { TestRecorder, type RawStep } from "./recorder.js";
import { testMocks } from "./run.js";
import { testApp } from "./suite.js";

/** An app in Preview, used by hand on a clock that the test moves. */
class Hands {
  readonly clock = new VirtualClock(1_000_000);
  readonly session: PreviewSession;
  readonly recorder: TestRecorder;

  constructor(ir: IrApp, mocks: string | null, scenario?: string) {
    const m = testMocks(ir, mocks);
    if ("error" in m) throw new Error(m.error);
    this.session = new PreviewSession(
      { ir, mocks: m.mocks, ...(scenario ? { scenario } : {}) },
      { clock: this.clock, schedule: (fn, ms, signal) => void this.clock.setTimeout(fn, ms, signal) },
    );
    this.recorder = new TestRecorder(this.session);
    this.session.start();
  }

  /** Lets the app work for `ms`. */
  async wait(ms = 1_000): Promise<void> {
    for (let t = 0; t < ms; t += 50) {
      await this.clock.advanceBy(50);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  widget(name: string): IrWidget {
    const walk = (l: readonly IrWidget[]): IrWidget | undefined => l.flatMap((w) => (w.name === name ? [w] : [walk(w.children) ?? []].flat()))[0];
    const w = walk(this.session.runtime.getCurrentStationDef()!.layout);
    if (!w) throw new Error(`no #${name}`);
    return w;
  }

  press(name: string): void {
    pressButton(this.session.runtime, this.widget(name));
  }
  /** Types as a person does: one letter after the other. */
  type(name: string, text: string): void {
    for (let i = 1; i <= text.length; i++) fillIn(this.session.runtime, this.widget(name), text.slice(0, i));
  }
  enter(name: string, value: string): void {
    pressEnter(this.session.runtime, this.widget(name), value);
  }
}

describe.runIf(wasmAvailable)("recording a test", () => {
  let engine: LocalEngineClient;
  beforeAll(() => {
    engine = new LocalEngineClient(loadWasm());
  });

  async function hands(app: string, mocks = true, scenario?: string): Promise<{ h: Hands; again: () => Promise<unknown> }> {
    const source = readRepoFile(`examples/${app}.gembarq`);
    const text = mocks ? readRepoFile(`examples/${app}.mocks.json`) : null;
    await engine.open(app, source);
    const ir = (JSON.parse((await engine.build(app, app))!) as { ir: IrApp }).ir;
    const h = new Hands(ir, text, scenario);
    // What was recorded passes as a test.
    const again = async (): Promise<unknown> => {
      const steps = h.recorder.state().steps;
      const r = await testApp(engine, { name: `${app}.gembarq`, source, mocks: text, tests: JSON.stringify({ tests: [{ name: "Recorded", ...(scenario ? { scenario } : {}), steps }] }) });
      return [r.errors, r.results.filter((t) => !t.ok)];
    };
    return { h, again };
  }

  it("writes locked values, popups and a choice from a list (A-81, A-82)", async () => {
    const { h, again } = await hands("batch_record");
    await h.wait();
    const rt = h.session.runtime;
    h.type("glue_in", "gl-8");
    rt.pressLock(h.widget("batch").id);
    h.type("opened_in", "28/12");
    rt.pressLock(h.widget("batch").id);
    h.press("choose_line");
    await h.wait(100);
    rt.dismissAlert(rt.alert!.id);
    await h.wait(100);
    h.press("choose_line");
    await h.wait(1_000);
    rt.pressAlert(rt.alert!.id, 1);
    await h.wait(100);
    h.press("add_note");
    h.type("note_in", "New label");
    rt.dismissPopup(h.widget("note_popup").id);
    h.type("serial_in", "sn-5");
    h.enter("serial_in", "sn-5");
    await h.wait(1_000);
    h.recorder.add({ see: "SN-5 is good. Press SAVE" });
    h.press("save");
    await h.wait(1_500);
    const { steps, note } = h.recorder.state();
    expect(note).toBeNull();
    expect(steps).toEqual([
      { type: "GL-8", into: "Glue batch" },
      { press: "Lock values" },
      { type: "28/12", into: "Opened on" },
      { press: "Lock values" },
      { press: "Line" },
      { press: "Close" },
      { press: "Line" },
      { press: "Line 2" },
      { press: "Note" },
      { type: "New label", into: "Note" },
      { press: "Close" },
      { type: "SN-5", into: "Serial No." },
      { enter: "Serial No." },
      { see: "SN-5 is good. Press SAVE" },
      { press: "SAVE" },
      { sent: "Mes.save", with: { "body.serial": "SN-5", "body.glue_batch": "GL-8", "body.opened": "28/12", "body.note": "New label" } },
    ]);
    expect(await again()).toEqual([[], []]);
  });

  it("writes what is typed and pressed, the screen that opens and the data that is sent", async () => {
    const { h, again } = await hands("rest_orders");
    await h.wait();
    h.press("new_order");
    h.type("part", "PCB-900");
    fillIn(h.session.runtime, h.widget("quantity"), 12);
    h.press("create");
    await h.wait();
    expect(h.recorder.state().texts).toContain("WO-1020 created");
    h.recorder.add({ see: "PCB-900" });
    expect(h.recorder.state().steps).toEqual<RawStep[]>([
      { press: "New order" },
      { screen: "AddOrder" },
      { type: "PCB-900", into: "Part number" },
      { type: "12", into: "Quantity" },
      { press: "Create order" },
      { sent: "OrderServer.create", with: { "body.partNo": "PCB-900", "body.quantity": 12 } },
      { screen: "Orders" },
      { see: "PCB-900" },
    ]);
    expect(await again()).toEqual([[], []]);
  });

  it("names a row by a text that only this row has, and a popup button by its text", async () => {
    const { h, again } = await hands("rest_orders");
    await h.wait();
    const table = h.widget("list");
    const rows = h.session.runtime.evalPureExpr(table.props["rows"]!) as never[];
    h.session.runtime.emitWidgetEvent(table.id, "row_selected", [rows[1]!]);
    await h.wait();
    h.press("delete_btn");
    await h.wait(100);
    const popup = h.session.runtime.alert!;
    h.session.runtime.pressAlert(popup.id, 0);
    await h.wait();
    expect(h.recorder.state().steps).toEqual([{ pick_row: "WO-1018" }, { screen: "OrderDetail" }, { press: "Delete order" }, { press: "Delete" }, { sent: "OrderServer.remove" }, { screen: "Orders" }]);
    expect(await again()).toEqual([[], []]);
  });

  it("writes simulator commands once, and takes back those that did nothing", async () => {
    const { h, again } = await hands("mes_station_rest", true, "happy_path");
    expect(h.session.run({ kind: "scan", code: "10422" })).toBeNull();
    h.press("sign_in");
    await h.wait();
    expect(h.session.run({ kind: "drop", names: ["x"] })).not.toBeNull();
    h.session.run({ kind: "latency", ms: 500 });
    h.session.run({ kind: "force", endpoint: "Mes.scan", rule: { status: 409, body: "Twice" } });
    h.session.run({ kind: "scan", code: "SN-000001" });
    await h.wait();
    h.session.run({ kind: "hotkey", key: "F12" });
    await h.wait(100);
    expect(h.recorder.state().steps).toEqual([
      { scan: "10422" },
      { press: "Start shift" },
      { sent: "Mes.login", with: { "body.badge": "10422" } },
      { screen: "ShopFloor" },
      { answer: "Mes.scan", status: 409, body: "Twice" },
      { scan: "SN-000001" },
      { sent: "Mes.scan", with: { "body.serial": "SN-000001" } },
      { key: "F12" },
      { screen: "Login" },
    ]);
    expect(h.recorder.state().note).toBeNull();
    h.session.run({ kind: "add_file", name: "a.csv", text: "" });
    expect(h.recorder.state().note).toContain("cannot repeat");
    expect(await again()).toEqual([[], []]);
  });

  it("follows the steps of an input flow, and lets a popup be held", async () => {
    const { h, again } = await hands("guided_entry", false);
    h.type("badge", "10421042");
    await h.wait(300);
    h.enter("line", "L01");
    h.type("pin", "1234");
    await h.wait(300);
    h.press("start_shift");
    await h.wait(100);
    expect(h.recorder.state().steps).toEqual([{ type: "10421042", into: "Badge" }, { enter: "Line" }, { type: "1234", into: "PIN" }, { press: "Start shift" }, { screen: "Receive" }]);
    expect(await again()).toEqual([[], []]);

    const two = await hands("packing_alerts", false);
    two.h.press("pack_wrong");
    await two.h.wait(100);
    const id = two.h.session.runtime.alert!.id;
    two.h.session.runtime.holdAlert(id, true);
    await two.h.wait(500);
    two.h.session.runtime.holdAlert(id, false);
    expect(two.h.recorder.state().steps).toEqual([{ press: "Scan a wrong part" }]);
    two.h.session.runtime.holdAlert(id, true);
    await two.h.wait(4_000);
    two.h.session.runtime.holdAlert(id, false);
    expect(two.h.session.runtime.alert).toBeNull();
    expect(two.h.recorder.state().steps).toEqual([{ press: "Scan a wrong part" }, { press: "It is in the red bin" }]);
    expect(await two.again()).toEqual([[], []]);
  });

  it("adds a wait only before what came late", async () => {
    const { h, again } = await hands("mes_station_rest", true, "happy_path");
    h.session.run({ kind: "scan", code: "10422" });
    h.press("sign_in");
    await h.wait();
    h.session.run({ kind: "scenario", name: "mes_down" });
    await h.wait(8_000);
    h.recorder.add({ see: "MES OFFLINE" });
    const steps = h.recorder.state().steps;
    expect(steps.at(-1)).toEqual({ see: "MES OFFLINE" });
    expect(steps.at(-2)).toHaveProperty("wait");
    expect(steps.filter((s) => "wait" in s)).toHaveLength(1);
    h.recorder.remove(steps.length - 1);
    expect(h.recorder.state().steps).toHaveLength(steps.length - 1);
    h.recorder.add({ see: "MES OFFLINE" });
    expect(await again()).toEqual([[], []]);
  });

  it("tells which buttons can be pressed", async () => {
    const { h } = await hands("rest_orders");
    h.press("new_order");
    await h.wait(100);
    expect(h.recorder.state().buttons).toEqual([{ target: "Create order", can: false }, { target: "Cancel", can: true }]);
  });
});
