import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import { BUILTIN_DESCRIPTORS, type IrApp } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  audioCueBehavior,
  BehaviorRegistry,
  checkDescriptorParity,
  codeToUsChar,
  createDefaultBehaviorRegistry,
  FakeKeySource,
  filePickerBehavior,
  fileWatcherBehavior,
  GembarqRuntime,
  httpClientBehavior,
  httpStreamBehavior,
  isBuiltinEnumValue,
  isEnumValue,
  isFileValue,
  keyInputBehavior,
  runBehaviorConformance,
  timerBehavior,
  toastBehavior,
  VirtualClock,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const irFixturesDir = path.join(repoRoot, "tests", "fixtures", "ir");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(irFixturesDir, snapFile), "utf8");
  const jsonStart = raw.indexOf("\n{");
  if (jsonStart < 0) throw new Error(`Invalid snapshot: ${snapFile}`);
  return JSON.parse(raw.slice(jsonStart + 1)) as IrApp;
}

describe("PR-08 descriptor <-> registry parity", () => {
  it("default BehaviorRegistry has exact 1:1 parity with Rust BUILTIN_DESCRIPTORS", () => {
    const registry = createDefaultBehaviorRegistry();
    const mismatches = checkDescriptorParity(registry);
    expect(mismatches).toEqual([]);
    expect(registry.kinds()).toEqual(Object.keys(BUILTIN_DESCRIPTORS.behaviors).sort());
  });

  it("checkDescriptorParity flags missing or mismatched behaviors", () => {
    const partial = new BehaviorRegistry().register(timerBehavior);
    const mismatches = checkDescriptorParity(partial);
    expect(mismatches.length).toBe(Object.keys(BUILTIN_DESCRIPTORS.behaviors).length - 1);
  });
});

describe("PR-08 behaviorConformance ('nothing fires after abort' for every behavior)", () => {
  it("Timer: stops interval/oneshot on abort and never fires again", async () => {
    const h = await runBehaviorConformance(timerBehavior, {
      props: { every: 100, autostart: true, immediate: true },
      activate: (h) => {
        h.clock.advanceBy(250);
        expect(h.emittedBeforeAbort).toHaveLength(3); // t=0, t=100, t=200
        expect(h.instance.readExpr?.("running")).toBe(true);
      },
      stimulateAfterAbort: (h) => {
        h.clock.advanceBy(10_000);
        expect(h.instance.readExpr?.("running")).toBe(false);
      },
    });
    expect(h.emittedAfterAbort).toHaveLength(0);
  });

  it("KeyInput: unbinds key & blur listeners on abort and never fires again", async () => {
    const h = await runBehaviorConformance(keyInputBehavior, {
      props: {
        hotkeys: [{ $kind: "builtin_enum", enumName: "Key", variant: "F5" }],
        wedge: {
          prefix: { $kind: "builtin_enum", enumName: "Key", variant: "F9" },
          suffix: { $kind: "builtin_enum", enumName: "Key", variant: "Enter" },
        },
      },
      activate: (h) => {
        h.keySource.dispatchKeyDown({ code: "F5" });
        expect(h.emittedBeforeAbort).toHaveLength(1);
      },
      stimulateAfterAbort: (h) => {
        h.keySource.dispatchKeyDown({ code: "F5" });
        h.keySource.dispatchKeyDown({ code: "F9" });
        h.keySource.dispatchKeyDown({ code: "KeyA" });
        h.keySource.dispatchKeyDown({ code: "Enter" });
      },
    });
    expect(h.emittedAfterAbort).toHaveLength(0);
  });

  it("HttpStream: closes SSE stream on abort and ignores late messages", async () => {
    let openedStreamId = 0;
    const h = await runBehaviorConformance(httpStreamBehavior, {
      props: { source: { $kind: "sse_endpoint", api: 0, endpoint: 0 } },
      activate: (h) => {
        h.instance.callAction?.("open", []);
        const sseLog = h.host.logEntries.find((e) => e.op === "sse_open");
        if (sseLog && sseLog.op === "sse_open") {
          openedStreamId = sseLog.spec.streamId;
        }
        expect(h.instance.readExpr?.("open")).toBe(true);
        h.host.emitSse(openedStreamId, { kind: "message", data: "hello" });
        expect(h.emittedBeforeAbort).toHaveLength(1);
      },
      stimulateAfterAbort: (h) => {
        expect(h.instance.readExpr?.("open")).toBe(false);
        h.host.emitSse(openedStreamId, { kind: "message", data: "stale" });
        h.host.emitSse(openedStreamId, { kind: "closed" });
      },
    });
    expect(h.emittedAfterAbort).toHaveLength(0);
  });

  it("FilePicker: aborting mid-dialog settles safely without firing anything", async () => {
    await runBehaviorConformance(filePickerBehavior, {
      props: { multiple: true },
      activate: (h) => {
        void h.instance.callAction?.("open", []);
      },
      stimulateAfterAbort: (h) => {
        h.host.resolveDialogOpen([{ id: "f1", name: "late.csv", size: 10 }]);
      },
    });
  });

  it("FileWatcher: stops watcher on abort and ignores late file_ready events", async () => {
    let watchId = 0;
    const h = await runBehaviorConformance(fileWatcherBehavior, {
      props: { dir: "drop_dir", pattern: "*.csv", stable_ms: 250, mode: "auto" },
      activate: (h) => {
        h.instance.callAction?.("start", []);
        const log = h.host.logEntries.find((e) => e.op === "watch_start");
        if (log && log.op === "watch_start") {
          watchId = log.spec.watchId;
        }
        expect(h.instance.readExpr?.("watching")).toBe(true);
        h.host.emitWatch(watchId, {
          kind: "file_ready",
          file: { id: "f1", name: "a.csv", size: 128 },
        });
        expect(h.emittedBeforeAbort).toHaveLength(1);
      },
      stimulateAfterAbort: (h) => {
        expect(h.instance.readExpr?.("watching")).toBe(false);
        h.host.emitWatch(watchId, {
          kind: "file_ready",
          file: { id: "f2", name: "stale.csv", size: 128 },
        });
      },
    });
    expect(h.emittedAfterAbort).toHaveLength(0);
  });

  it("AudioCue, Toast, and HttpClient: clean post-abort no-op", async () => {
    const audioHarness = await runBehaviorConformance(audioCueBehavior, {
      stimulateAfterAbort: (h) => {
        h.instance.callAction?.("play", [
          { $kind: "builtin_enum", enumName: "Cue", variant: "Pass" },
        ]);
      },
    });
    expect(audioHarness.host.audioCues).toEqual([]);

    const toastHarness = await runBehaviorConformance(toastBehavior, {
      stimulateAfterAbort: (h) => {
        h.instance.callAction?.("info", ["should not appear"]);
      },
    });
    expect(toastHarness.toasts).toEqual([]);

    await runBehaviorConformance(httpClientBehavior, {
      stimulateAfterAbort: () => {},
    });
  });
});

describe("PR-08 KeyInput USB-wedge & Thai-layout decoding (RFC-001 §10.7, D-09)", () => {
  it("decodes prefix-mode USB-wedge barcode identically under Thai Kedmanee input language", () => {
    expect(codeToUsChar("KeyS", true)).toBe("S");
    expect(codeToUsChar("KeyN", true)).toBe("N");
    expect(codeToUsChar("Minus", false)).toBe("-");
    expect(codeToUsChar("Digit1", false)).toBe("1");

    const host = new FakeHost();
    const clock = new VirtualClock(0);
    const keySource = new FakeKeySource();
    const controller = new AbortController();
    const scans: string[] = [];
    const hotkeys: string[] = [];

    const inst = keyInputBehavior.create({
      ir: loadGoldenIr("mes_station_rest.snap"),
      scope: "station",
      scopeId: "station:ShopFloor#1",
      epoch: 1,
      behaviorId: 0,
      name: "scanner",
      props: {
        hotkeys: [{ $kind: "builtin_enum", enumName: "Key", variant: "F5" }],
        wedge: {
          prefix: { $kind: "builtin_enum", enumName: "Key", variant: "F9" },
          suffix: { $kind: "builtin_enum", enumName: "Key", variant: "Enter" },
          min_length: 6,
        },
      },
      signal: controller.signal,
      host,
      clock,
      trace: { events: [], record() {}, formatLines: () => [], byKind: () => [] } as never,
      keySource,
      resolveApiRequestMeta: () => ({ headers: {}, auth: { kind: "none" } }),
      emitToast: () => {},
      bindType: () => null,
      readBind: () => null,
      writeBind: () => {},
      emit: (ev, binders = []) => {
        if (ev === "scan") scans.push(String(binders[0]));
        if (ev === "hotkey") {
          const b = binders[0];
          if (b !== undefined && isBuiltinEnumValue(b)) {
            hotkeys.push(b.variant);
          }
        }
      },
    });

    // Simulate barcode "SN-12345" scanned while OS input language is Thai Kedmanee!
    // Notice `ev.key` contains Thai glyphs ("ฆ", "์", "ข", "ๅ", "/", "-", "ภ", "ถ"),
    // which MUST be ignored in favor of physical `ev.code`.
    const thaiSequence: Array<{ code: string; key: string; shiftKey?: boolean }> = [
      { code: "F9", key: "F9" },
      { code: "ShiftLeft", key: "Shift", shiftKey: true },
      { code: "KeyS", key: "ฆ", shiftKey: true },
      { code: "KeyN", key: "์", shiftKey: true },
      { code: "Minus", key: "ข" },
      { code: "Digit1", key: "ๅ" },
      { code: "Digit2", key: "/" },
      { code: "Digit3", key: "-" },
      { code: "Digit4", key: "ภ" },
      { code: "Digit5", key: "ถ" },
      { code: "Enter", key: "Enter" },
    ];

    for (const k of thaiSequence) {
      const prevented = keySource.dispatchKeyDown(k);
      expect(prevented).toBe(true); // Never leaks into a focused input!
      clock.advanceBy(8);
    }

    expect(scans).toEqual(["SN-12345"]);
    expect(hotkeys).toEqual([]);

    // Window blur mid-capture clears partial buffer cleanly.
    keySource.dispatchKeyDown({ code: "F9" });
    keySource.dispatchKeyDown({ code: "KeyA" });
    keySource.dispatchBlur();
    keySource.dispatchKeyDown({ code: "Enter" });
    expect(scans).toEqual(["SN-12345"]);

    // Hotkey F5 triggers cleanly when idle.
    expect(keySource.dispatchKeyDown({ code: "F5" })).toBe(true);
    expect(hotkeys).toEqual(["F5"]);

    controller.abort();
    inst.dispose?.();
  });

  it("timing-mode fallback captures rapid bursts and retroactively restores focused input", () => {
    const host = new FakeHost();
    const clock = new VirtualClock(0);
    const keySource = new FakeKeySource();
    const controller = new AbortController();
    const scans: string[] = [];

    const inst = keyInputBehavior.create({
      ir: loadGoldenIr("mes_station_rest.snap"),
      scope: "station",
      scopeId: "station:ShopFloor#1",
      epoch: 1,
      behaviorId: 0,
      name: "scanner",
      props: {
        wedge: {
          suffix: { $kind: "builtin_enum", enumName: "Key", variant: "Enter" },
          min_length: 4,
          max_gap: 40,
        },
      },
      signal: controller.signal,
      host,
      clock,
      trace: { events: [], record() {}, formatLines: () => [], byKind: () => [] } as never,
      keySource,
      resolveApiRequestMeta: () => ({ headers: {}, auth: { kind: "none" } }),
      emitToast: () => {},
      bindType: () => null,
      readBind: () => null,
      writeBind: () => {},
      emit: (ev, binders = []) => {
        if (ev === "scan") scans.push(String(binders[0]));
      },
    });

    // Simulate focused <input> currently holding "operator-note"
    let inputVal = "operator-note";
    const sendBurstChar = (code: string, key: string, shiftKey = false) => {
      keySource.dispatchKeyDown({
        code,
        key,
        shiftKey,
        targetIsInput: true,
        getTargetValue: () => inputVal,
        setTargetValue: (v) => {
          inputVal = v;
        },
      });
      // Browser appends typed char into input during burst before suffix arrives:
      inputVal += key;
      clock.advanceBy(10); // 10ms <= 40ms max_gap
    };

    sendBurstChar("KeyA", "ฟ", true); // Thai glyph typed into input
    sendBurstChar("KeyB", "ิ", true);
    sendBurstChar("Digit1", "ๅ");
    sendBurstChar("Digit2", "/");

    const enterPrevented = keySource.dispatchKeyDown({
      code: "Enter",
      key: "Enter",
      targetIsInput: true,
      getTargetValue: () => inputVal,
      setTargetValue: (v) => {
        inputVal = v;
      },
    });
    expect(enterPrevented).toBe(true);
    expect(scans).toEqual(["AB12"]);
    // Focused input was retroactively restored to its pre-burst value!
    expect(inputVal).toBe("operator-note");

    // Slow human typing (120ms gap > 40ms) does NOT emit a scan.
    clock.advanceBy(200);
    for (const code of ["KeyX", "KeyY", "KeyZ", "Digit9"]) {
      keySource.dispatchKeyDown({ code });
      clock.advanceBy(120);
    }
    keySource.dispatchKeyDown({ code: "Enter" });
    expect(scans).toEqual(["AB12"]);

    controller.abort();
    inst.dispose?.();
  });
});

describe("PR-08 End-to-End Reference Apps with real behaviors", () => {
  it("Reference App 1 (mes_station_rest): Thai-layout keyboard scan -> login -> shop-floor scan -> F12 logout", async () => {
    const ir = loadGoldenIr("mes_station_rest.snap");
    const host = new FakeHost();
    const clock = new VirtualClock(0);
    const keySource = new FakeKeySource();

    const rt = new GembarqRuntime({
      ir,
      host,
      clock,
      keySource,
      config: { mes_base_url: "http://mes.local:8080", refresh_every: 5000 },
    });
    rt.start();
    await rt.settle();

    expect(rt.currentStationName).toBe("Login");

    // Scan badge "OP-17" via F9 prefix under Thai layout on Login station!
    for (const k of [
      { code: "F9", key: "F9" },
      { code: "KeyO", key: "ฯ", shiftKey: true },
      { code: "KeyP", key: "ญ", shiftKey: true },
      { code: "Minus", key: "ข" },
      { code: "Digit1", key: "ๅ" },
      { code: "Digit7", key: "ึ" },
      { code: "Enter", key: "Enter" },
    ]) {
      keySource.dispatchKeyDown(k);
    }
    expect(rt.getLocal("badge")).toBe("OP-17");

    // Click sign_in -> resolve login -> enters ShopFloor.
    rt.emitWidgetEvent("sign_in", "click");
    host.resolveHttp(1, 200, { operatorId: "OP-17", displayName: "Somchai" });
    await rt.settle();
    expect(rt.currentStationName).toBe("ShopFloor");

    // Resolve initial immediate refresh tick (req#2).
    host.resolveHttp(2, 200, []);
    await rt.settle();

    // Scan serial "SN-7788" via real KeyInput wedge -> sends POST /scans (req#3).
    for (const k of [
      { code: "F9", key: "F9" },
      { code: "KeyS", key: "ฆ", shiftKey: true },
      { code: "KeyN", key: "์", shiftKey: true },
      { code: "Minus", key: "ข" },
      { code: "Digit7", key: "ึ" },
      { code: "Digit7", key: "ึ" },
      { code: "Digit8", key: "ค" },
      { code: "Digit8", key: "ค" },
      { code: "Enter", key: "Enter" },
    ]) {
      keySource.dispatchKeyDown(k);
    }
    host.resolveHttp(3, 200, { serial: "SN-7788", verdict: "PASSED", message: "PASS" });
    await rt.settle();
    expect(rt.getGlobal("scans_today")).toBe(1);
    const phase = rt.getLocal("phase");
    expect(isEnumValue(phase) && phase.name).toBe("Pass");

    // Press F12 -> app-scope KeyInput logs out and returns to Login with 0 active timers!
    keySource.dispatchKeyDown({ code: "F12", key: "F12" });
    await rt.settle();
    expect(rt.currentStationName).toBe("Login");
    expect(rt.getGlobal("operator_id")).toBeNull();
    expect(clock.activeTimerCount).toBe(0);

    rt.dispose();
    expect(keySource.keyListenerCount).toBe(0);
  });

  it("Reference App 2 (tool_batch_processor): FilePicker -> multipart upload -> SSE LogLine feed -> results -> Save-As", async () => {
    const ir = loadGoldenIr("tool_batch_processor.snap");
    const host = new FakeHost();
    const clock = new VirtualClock(0);

    const rt = new GembarqRuntime({
      ir,
      host,
      clock,
      config: { tools_base_url: "http://tools.local:9000" },
    });
    rt.start();
    await rt.settle();

    // 1. Setup station: enter operator and click Continue -> Processor.
    expect(rt.currentStationName).toBe("Setup");
    rt.writeTwoWayBind({ scope: "local", slot: 0, fields: [] }, "  ENG-42  ");
    rt.emitWidgetEvent("go", "click");
    await rt.settle();
    expect(rt.currentStationName).toBe("Processor");
    expect(rt.getGlobal("operator_id")).toBe("ENG-42");

    // 2. Click Browse -> FilePicker.open() returns CSV file handle.
    host.queueDialogOpen([{ id: "fh-1", name: "batch_ok.csv", size: 2048, mime: "text/csv" }]);
    rt.emitWidgetEvent("browse", "click");
    await rt.settle();
    const files = rt.getLocal("files");
    expect(Array.isArray(files) && files.length === 1 && isFileValue(files[0]!)).toBe(true);

    // 3. Click Upload & process -> multipart POST /batches (req#1) -> opens SSE stream Tools.log.
    rt.emitWidgetEvent("run", "click");
    const uploadReq = host.getHttpRequest(1);
    expect(uploadReq?.spec.endpoint).toBe("upload");
    expect(uploadReq?.spec.body.kind).toBe("multipart");

    host.resolveHttp(1, 200, { id: "JOB-42", state: "Running" });
    await rt.settle();
    expect(host.activeSseCount).toBe(1);

    const sseOpenEntry = host.logEntries.find((e) => e.op === "sse_open");
    expect(sseOpenEntry?.op).toBe("sse_open");
    const streamId = sseOpenEntry && sseOpenEntry.op === "sse_open" ? sseOpenEntry.spec.streamId : 0;
    if (sseOpenEntry && sseOpenEntry.op === "sse_open") {
      expect(sseOpenEntry.spec.path).toBe("/batches/JOB-42/log");
    }

    // 4. Emit typed LogLine SSE messages -> local.log appends!
    host.emitSse(streamId, {
      kind: "message",
      data: { ts: "2026-12-17T10:00:00Z", level: "Info", text: "Started batch" },
    });
    host.emitSse(streamId, {
      kind: "message",
      data: { ts: "2026-12-17T10:00:01Z", level: "Warn", text: "1 row out of spec" },
    });
    await rt.settle();
    const logLines = rt.getLocal("log");
    expect(Array.isArray(logLines) && logLines.length).toBe(2);

    // 5. Close SSE stream -> triggers Tools.results("JOB-42") (req#2) -> computes fail_count == 1!
    host.emitSse(streamId, { kind: "closed" });
    await rt.settle();
    host.resolveHttp(2, 200, [
      { name: "V_out", value: 3.31, unit: "V", pass: true },
      { name: "I_leak", value: 12.4, unit: "mA", pass: false },
    ]);
    await rt.settle();
    expect(rt.getLocal("fail_count")).toBe(1);
    expect(rt.getLocal("status")).toBe("Done: 2 results, 1 failed");
    expect(host.audioCues).toEqual(["fail"]);

    // 6. Click Save (#save) -> Tools.report (req#3 returns FileHandle) -> FilePicker.save_as -> Saved toast!
    host.queueDialogSaveAs({ tag: "Saved", name: "report-JOB-42.xlsx" });
    rt.emitWidgetEvent("save", "click");
    host.resolveHttp(3, 200, { id: "dl-1", name: "report.xlsx", size: 8192 });
    await rt.settle();
    expect(rt.toasts.some((t) => t.severity === "success" && t.text === "Saved report-JOB-42.xlsx")).toBe(true);

    rt.dispose();
    expect(host.activeSseCount).toBe(0);
  });
});
