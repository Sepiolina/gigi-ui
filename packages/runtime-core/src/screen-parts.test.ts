import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp, IrPlace, IrWidget } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { fillIn, GembarqRuntime, pressButton, pressEnter, VirtualClock, type RuntimeOptions } from "./index.js";
import { findWidget } from "./engine-triggers.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/** `examples/batch_record.gembarq`. */
const golden = fs.readFileSync(path.join(root, "tests/fixtures/ir/batch_record.snap"), "utf8");
const example = (): IrApp => JSON.parse(golden.slice(golden.indexOf("\n{") + 1)) as IrApp;

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const UNIT = { job: "J-1", model: "M-1", error_message: "" };

function boot(options: Partial<RuntimeOptions> = {}) {
  const host = new FakeHost();
  const rt = new GembarqRuntime({ ir: example(), host, clock: new VirtualClock(0), ...options });
  rt.start();
  const widget = (name: string): IrWidget => findWidget(rt.getCurrentStationDef()!.layout, (w) => w.name === name)!;
  const id = (name: string): number => widget(name).id;
  return {
    host,
    rt,
    widget,
    id,
    panel: () => rt.lockPanel(id("batch"))!,
    banner: () => rt.bannerMessage(id("info")),
    /** The widget that would take the cursor now. */
    focus: (): string | null => {
      const all: string[] = [];
      findWidget(rt.getCurrentStationDef()!.layout, (w) => {
        if (rt.takeFocusRequest(w.id)) all.push(w.name ?? w.kind);
        return false;
      });
      return all[0] ?? null;
    },
    type: (name: string, text: string) => fillIn(rt, widget(name), text),
    enter: async (name: string, text: string) => {
      const how = pressEnter(rt, widget(name), text);
      await flush();
      return how;
    },
    press: async (name: string) => {
      pressButton(rt, widget(name));
      await flush();
    },
    /** The server answers the request that waits. */
    answer: (body: unknown) => {
      expect(host.resolveHttp(host.getPendingHttp()[0]!.spec.reqId, 200, body)).toBe(true);
    },
    /** What happened, without times. */
    trace: (...kinds: string[]) => rt.trace.events.filter((e) => kinds.includes(e.kind)).map((e) => e.detail),
  };
}

type App = ReturnType<typeof boot>;

function fill(app: App): void {
  app.type("glue_in", " gl-7 ");
  app.type("opened_in", "31/12");
}

describe("locked values (A-82)", () => {
  it("locks when every field is filled in, and says which one is missing", () => {
    const app = boot();
    expect(app.focus()).toBe("glue_in");
    expect(app.panel()).toMatchObject({ locked: false, refused: false, missing: { empty: true } });

    app.type("glue_in", "gl-7");
    app.rt.pressLock(app.id("batch"));
    expect(app.panel()).toMatchObject({ locked: false, refused: true, missing: { widget: { name: "opened_in" } } });
    expect([app.focus(), app.trace("audio:play")]).toEqual(["opened_in", ["warn"]]);

    app.type("opened_in", "31/12");
    expect(app.panel()).toEqual({ locked: false, refused: false, missing: null });
    app.rt.pressLock(app.id("batch"));
    expect(app.panel().locked).toBe(true);
    expect(app.rt.isLocked(app.id("glue_in"))).toBe(true);
    expect(app.rt.isLocked(app.id("serial_in"))).toBe(false);
    // The next field of the screen waits for the scanner.
    expect(app.focus()).toBe("serial_in");

    app.rt.pressLock(app.id("batch"));
    expect([app.panel().locked, app.focus()]).toEqual([false, "glue_in"]);
    expect(app.trace("lock")).toEqual(["batch locked", "batch unlocked"]);
  });

  it("goes from field to field with Enter, then to the button", async () => {
    const app = boot();
    expect(await app.enter("glue_in", "")).toBe("invalid");
    fill(app);
    app.focus();
    expect([await app.enter("glue_in", "gl-7"), app.focus()]).toEqual(["advanced", "opened_in"]);
    expect([await app.enter("opened_in", "31/12"), app.focus()]).toEqual(["advanced", "batch"]);
    expect(await app.enter("serial_in", "")).toBe("ignored");
  });

  it("keeps locked values when the screen opens again, and after an edit", () => {
    const app = boot();
    fill(app);
    app.rt.pressLock(app.id("batch"));
    app.type("serial_in", "sn-1");
    const kept = app.rt.snapshotState();
    expect(kept.locked).toEqual({ "Record/batch": { glue_batch: "GL-7", opened: "31/12" } });

    // Another screen and back: the same screen opens afresh, but for what is locked.
    const jump = app.rt as unknown as { transitionTo(station: number): void };
    jump.transitionTo(0);
    expect(app.panel().locked).toBe(true);
    expect([app.rt.getLocal("glue_batch"), app.rt.getLocal("serial")]).toEqual(["GL-7", ""]);
    expect(app.focus()).toBe("serial_in");

    const edited = boot({ resume: kept });
    expect([edited.panel().locked, edited.rt.getLocal("serial")]).toEqual([true, "SN-1"]);

    // Once they are open, they are values like any other.
    app.rt.pressLock(app.id("batch"));
    jump.transitionTo(0);
    expect([app.panel().locked, app.rt.getLocal("glue_batch")]).toEqual([false, ""]);
  });

  it("gives the app clean capital letters", () => {
    const app = boot();
    app.type("glue_in", "  gl-7a ");
    app.type("opened_in", " as it is ");
    expect([app.rt.getLocal("glue_batch"), app.rt.getLocal("opened")]).toEqual(["GL-7A", " as it is "]);
  });
});

describe("a record station from the first scan to the report (A-82)", () => {
  it("checks, saves and reports a unit", async () => {
    const app = boot();
    fill(app);
    app.rt.pressLock(app.id("batch"));
    app.focus();
    app.type("serial_in", "sn-1");
    const sent = app.enter("serial_in", "sn-1");
    app.answer(UNIT);
    await sent;
    expect(app.trace("banner")).toEqual(["info info: Checking SN-1…", "info ok: SN-1 is good. Press SAVE"]);
    expect(app.banner()).toEqual({ text: "SN-1 is good. Press SAVE", tone: "success", icon: "check" });
    expect(app.focus()).toBe("save");

    await app.press("save");
    app.answer({ message: "saved" });
    await flush();
    expect(app.banner()?.text).toBe("SN-1 is saved. Scan the next one");
    expect([app.rt.getLocal("serial"), app.focus()]).toEqual(["", "serial_in"]);
    expect(app.rt.getLocal("rows")).toMatchObject([{ serial: "SN-1", job: "J-1", glue_batch: "GL-7" }]);
    expect(app.trace("audio:play")).toEqual(["pass", "pass"]);
  });

  it("takes an answer that says no as a problem, in the words of the server", async () => {
    const app = boot();
    app.type("serial_in", "sn-2");
    const said = async (body: unknown): Promise<string | undefined> => {
      const sent = app.enter("serial_in", "sn-2");
      app.answer(body);
      await sent;
      return app.banner()?.text;
    };
    expect(await said({ ...UNIT, error_message: "Wrong station" })).toBe("SN-2 cannot be saved: Wrong station");
    expect(app.banner()).toMatchObject({ tone: "danger", icon: "cross" });
    // A field that has to say something and is not there is an answer that cannot be read.
    expect(await said({ message: "?" })).toBe("SN-2 cannot be saved: The server's answer could not be read");
    expect(await said(UNIT)).toBe("SN-2 is good. Press SAVE");
  });

  it("forgets the answer for a serial number that is no longer in the field", async () => {
    const { host, type, enter, answer, rt, focus, trace } = boot();
    const checking = () => rt.isLabelBusy({ scope: "station", station: rt.getCurrentStationDef()!.id }, rt.getCurrentStationDef()!.handlers.find((h) => h.label === "checking")!.id);
    const unit: IrPlace = { scope: "local", slot: rt.getCurrentStationDef()!.locals.findIndex((l) => l.name === "unit"), fields: [] };
    type("serial_in", "SN-1");
    await enter("serial_in", "SN-1");
    expect(checking()).toBe(true);
    focus();
    // The same text again is no change.
    type("serial_in", "SN-1");
    expect(checking()).toBe(true);
    // The next scan starts while the server still works on the first one.
    type("serial_in", "SN-2");
    expect(checking()).toBe(false);
    expect(host.getPendingHttp().every((r) => r.cancelled)).toBe(true);
    answer(UNIT);
    await flush();
    expect([rt.readPlaceValue(unit), focus()]).toEqual([null, null]);
    await enter("serial_in", "SN-2");
    answer(UNIT);
    await flush();
    expect(rt.readPlaceValue(unit)).toMatchObject({ job: "J-1" });
    expect(focus()).toBe("save");
    expect(trace("policy:cancel_previous")).toHaveLength(1);
  });

  it("asks before it saves a unit twice, whether the list shows it or not", async () => {
    const app = boot();
    const row = (serial: string) => ({ "Serial No.": serial, Job: "J-0", "Glue batch": "GL", Note: "", "Saved at": "2026-12-01T08:15:00Z" });
    for (let i = 0; i < 60; i++) await app.host.recordsAppend("batch_record", row(`SN-${i}`), new AbortController().signal);
    fill(app);
    for (const serial of ["SN-0", "SN-99"]) {
      app.type("serial_in", serial);
      const sent = app.enter("serial_in", serial);
      app.answer(UNIT);
      await sent;
      await app.press("save");
      if (serial === "SN-0") {
        expect(app.rt.alert).toMatchObject({ kind: "ask", message: "SN-0 is in the report already." });
        app.rt.pressAlert(app.rt.alert!.id, 1);
        await flush();
      }
    }
    expect(app.rt.alert).toBeNull();
    expect(app.trace("host:request").filter((l) => l.includes("Mes.save"))).toHaveLength(1);
  });

  it("says so itself when a step on its own fails, and stops there", async () => {
    const app = boot();
    await flush();
    app.host.fileCreateText = () => Promise.reject(new Error("The disk is full"));
    await app.press("export");
    expect(app.rt.toasts.map((t) => [t.severity, t.text])).toEqual([["error", "The file was not saved: The disk is full"]]);

    // An app from before that did not hear of it, and still does not.
    const ir = example();
    ir.requires.host_capabilities = [];
    const old = boot({ ir });
    await flush();
    old.host.fileCreateText = () => Promise.reject(new Error("The disk is full"));
    await old.press("export");
    expect(old.rt.toasts).toEqual([]);
  });
});

describe("popups with widgets of their own (A-81)", () => {
  it("opens, takes the cursor, and closes with a button, × or by leaving the screen", async () => {
    const app = boot();
    expect(app.rt.popups).toEqual([]);
    expect(app.rt.isReachable(app.id("note_done"))).toBe(false);
    await app.press("add_note");
    expect(app.rt.popups.map((w) => w.name)).toEqual(["note_popup"]);
    expect([app.rt.isReachable(app.id("note_done")), app.focus()]).toEqual([true, "note_in"]);
    await app.press("note_done");
    expect(app.rt.popups).toEqual([]);

    await app.press("add_note");
    app.rt.dismissPopup(app.id("note_popup"));
    expect(app.rt.popups).toEqual([]);
    expect(app.trace("popup")).toEqual(["note_popup opened", "note_popup closed", "note_popup opened", "note_popup closed"]);

    await app.press("add_note");
    // An edit of the app keeps it open.
    expect(boot({ resume: app.rt.snapshotState() }).rt.popups.map((w) => w.name)).toEqual(["note_popup"]);
    (app.rt as unknown as { transitionTo(station: number): void }).transitionTo(0);
    expect(app.rt.popups).toEqual([]);
  });

  it("lets the operator pick from a list, close it, or scan the choice", async () => {
    const app = boot();
    await app.press("choose_line");
    expect(app.rt.alert).toMatchObject({ kind: "choose", title: "Line", tone: "info", buttons: ["Line 1", "Line 2", "Line 3"], current: "Line 1" });
    app.rt.pressAlert(app.rt.alert!.id, 1);
    await flush();
    expect([app.rt.alert, app.rt.getGlobal("line")]).toEqual([null, "Line 2"]);

    await app.press("choose_line");
    expect(app.rt.alert?.current).toBe("Line 2");
    app.rt.dismissAlert(app.rt.alert!.id);
    await flush();
    expect([app.rt.alert, app.rt.getGlobal("line")]).toEqual([null, "Line 2"]);
    expect(app.trace("alert:closed")).toEqual(["“Line 2” was pressed", "the operator closed it"]);
  });
});

describe("widget visibility (show/hide/toggle/shown)", () => {
  it("toggles widget visibility directly, reads .shown, and preserves overrides across resume", () => {
    const ir = example();
    const saveBtn = findWidget(ir.stations[0]!.layout, (w) => w.name === "save")!;
    saveBtn.props["visible"] = { op: "bool", value: false };
    const rt = new GembarqRuntime({ ir, host: new FakeHost(), clock: new VirtualClock(0) });
    rt.start();
    const parts = (rt as unknown as { stationScope: { parts: { call: (id: number, action: string, text: string, depth: number) => void; read: (id: number, prop: string) => unknown } } }).stationScope.parts;

    expect(rt.isVisible(saveBtn.id)).toBe(false);
    expect(parts.read(saveBtn.id, "shown")).toBe(false);

    parts.call(saveBtn.id, "show", "", 0);
    expect(rt.isVisible(saveBtn.id)).toBe(true);
    expect(parts.read(saveBtn.id, "shown")).toBe(true);

    parts.call(saveBtn.id, "toggle", "", 0);
    expect(rt.isVisible(saveBtn.id)).toBe(false);

    parts.call(saveBtn.id, "toggle", "", 0);
    expect(rt.isVisible(saveBtn.id)).toBe(true);

    const snap = rt.snapshotState();
    expect(snap.visibility).toContainEqual({ name: "save", shown: true });

    const rt2 = new GembarqRuntime({ ir, host: new FakeHost(), clock: new VirtualClock(0), resume: snap });
    rt2.start();
    expect(rt2.isVisible(saveBtn.id)).toBe(true);

    parts.call(saveBtn.id, "hide", "", 0);
    expect(rt.isVisible(saveBtn.id)).toBe(false);
    expect(rt.trace.events.filter((e) => e.kind === "widget:show" || e.kind === "widget:hide").map((e) => `${e.kind}:${e.detail}`)).toEqual([
      "widget:show:save",
      "widget:hide:save",
      "widget:show:save",
      "widget:hide:save",
    ]);
  });

  it("ignores hidden widgets inside a LockPanel when checking missing fields", () => {
    const ir = example();
    const glue = findWidget(ir.stations[0]!.layout, (w) => w.name === "glue_in")!;
    const opened = findWidget(ir.stations[0]!.layout, (w) => w.name === "opened_in")!;
    const rt = new GembarqRuntime({ ir, host: new FakeHost(), clock: new VirtualClock(0) });
    rt.start();
    const parts = (rt as unknown as { stationScope: { parts: { call: (id: number, action: string, text: string, depth: number) => void } } }).stationScope.parts;
    const panel = findWidget(ir.stations[0]!.layout, (w) => w.name === "batch")!;
    expect(rt.lockPanel(panel.id)?.missing?.widget.name).toBe("glue_in");
    parts.call(glue.id, "hide", "", 0);
    expect(rt.lockPanel(panel.id)?.missing?.widget.name).toBe("opened_in");
    parts.call(opened.id, "hide", "", 0);
    expect(rt.lockPanel(panel.id)?.missing).toBeNull();
  });
});
