import type { IrApp, IrExpr, IrNumericKind } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  applyJsonCase,
  createRuntimeStatus,
  decodeWireValue,
  type EvalEnv,
  evalExpr,
  formatLocalTime,
  linkSignal,
  MAX_SAFE_INT,
  RuntimeFault,
  TraceLog,
  VirtualClock,
} from "./index.js";

const EMPTY_IR: IrApp = {
  ir_version: 1,
  app: { name: "Test", version: "0.1.0", lang: 1, theme: null, start_station: 0 },
  requires: { behaviors: [], host_capabilities: [] },
  config: [],
  types: [],
  enums: [
    {
      id: 0,
      name: "ItemStatus",
      variants: [
        { name: "Passed", wire: "PASSED" },
        { name: "Failed", wire: "FAILED" },
      ],
    },
  ],
  globals: [],
  apis: [],
  app_scope: { behaviors: [], handlers: [] },
  stations: [],
  source_map: { file: "test.gembarq" },
};

describe("@gembarq/runtime-core primitives", () => {
  it("wires ir-types and host-bridge", () => {
    expect(createRuntimeStatus("fake")).toEqual({
      irVersion: 1,
      host: { kind: "fake", irVersion: 1 },
    });
  });

  it("linkSignal propagates parent abort synchronously and supports unlink", () => {
    const parent = new AbortController();
    const child = new AbortController();
    const unlink = linkSignal(parent.signal, child);
    expect(child.signal.aborted).toBe(false);

    parent.abort("station.exit");
    expect(child.signal.aborted).toBe(true);
    expect(child.signal.reason).toBe("station.exit");
    unlink();

    // Already-aborted parent aborts child synchronously on link.
    const child2 = new AbortController();
    linkSignal(parent.signal, child2);
    expect(child2.signal.aborted).toBe(true);
    expect(child2.signal.reason).toBe("station.exit");

    // Unlinked child does not abort when parent aborts.
    const p3 = new AbortController();
    const c3 = new AbortController();
    const unlink3 = linkSignal(p3.signal, c3);
    unlink3();
    p3.abort("later");
    expect(c3.signal.aborted).toBe(false);
  });

  it("VirtualClock fires timers in exact chronological order and respects AbortSignal", () => {
    const clock = new VirtualClock(0);
    const ac = new AbortController();
    const fired: string[] = [];

    clock.setTimeout(() => fired.push("t100"), 100);
    clock.setInterval(() => fired.push(`i50@${clock.now()}`), 50, ac.signal);
    expect(clock.activeTimerCount).toBe(2);

    clock.advanceTo(120);
    expect(fired).toEqual(["i50@50", "t100", "i50@100"]);
    expect(clock.activeTimerCount).toBe(1);

    ac.abort("done");
    expect(clock.activeTimerCount).toBe(0);
    clock.advanceTo(500);
    expect(fired).toEqual(["i50@50", "t100", "i50@100"]);
  });

  it("decodeWireValue enforces 53-bit safe Int, enum wire mapping, and json_case", () => {
    const ok = decodeWireValue(
      { operatorId: "OP-1", status: "PASSED", count: MAX_SAFE_INT },
      {
        k: "record",
        fields: [
          { name: "operator_id", wire: "operator_id", ty: { k: "string" } },
          { name: "status", wire: "status", ty: { k: "enum", id: 0 } },
          { name: "count", wire: "count", ty: { k: "int" } },
        ],
      },
      EMPTY_IR,
      "camel",
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value).toEqual({
        operator_id: "OP-1",
        status: { $kind: "enum", enumId: 0, variant: 0, name: "Passed", wire: "PASSED" },
        count: MAX_SAFE_INT,
      });
    }

    // Unsafe integer (> 2^53 - 1) must fail decode (D-24).
    const unsafeInt = decodeWireValue(MAX_SAFE_INT + 1, { k: "int" }, EMPTY_IR, null);
    expect(unsafeInt.ok).toBe(false);
    if (!unsafeInt.ok) {
      expect(unsafeInt.message).toContain("53-bit safe Int");
    }

    // Invalid enum wire string produces JSON-path decode error.
    const badEnum = decodeWireValue("UNKNOWN", { k: "enum", id: 0 }, EMPTY_IR, null, "$.verdict");
    expect(badEnum.ok).toBe(false);
    if (!badEnum.ok) {
      expect(badEnum.message).toContain("$.verdict");
    }
  });

  it("uses the compiler's numeric tag for Int vs Float arithmetic", () => {
    const env = { clock: new VirtualClock() } as unknown as EvalEnv;
    const int = (value: number): IrExpr => ({ op: "int", value });
    const float = (value: number): IrExpr => ({ op: "float", value });
    const bin = (operator: string, lhs: IrExpr, rhs: IrExpr, numeric: IrNumericKind): IrExpr => ({
      op: "bin_op",
      operator,
      lhs,
      rhs,
      numeric,
    });

    // Whole-valued Floats must not fall into Int division (10.0 / 4.0 == 2.5).
    expect(evalExpr(bin("/", float(10), float(4), "float"), env)).toBe(2.5);
    expect(
      evalExpr(bin("/", bin("*", float(1.5), float(2), "float"), float(4), "float"), env),
    ).toBe(0.75);
    expect(evalExpr(bin("%", float(5.5), float(2), "float"), env)).toBe(1.5);
    // Int + Float is typed Float by the checker.
    expect(evalExpr(bin("/", int(7), float(2), "float"), env)).toBe(3.5);

    // Int semantics: truncating division and 53-bit overflow faults (D-24).
    expect(evalExpr(bin("/", int(7), int(2), "int"), env)).toBe(3);
    expect(evalExpr(bin("/", int(-7), int(2), "int"), env)).toBe(-3);
    expect(() => evalExpr(bin("+", int(MAX_SAFE_INT), int(1), "int"), env)).toThrow(RuntimeFault);
    expect(() => evalExpr(bin("/", int(1), int(0), "int"), env)).toThrow(RuntimeFault);
  });

  it("decodes Timestamps from RFC 3339 or epoch ms into canonical UTC", () => {
    const ts = { k: "timestamp" } as const;
    const fromOffset = decodeWireValue("2026-12-17T17:30:00+07:00", ts, EMPTY_IR, null);
    expect(fromOffset).toEqual({ ok: true, value: "2026-12-17T10:30:00.000Z" });
    const fromMs = decodeWireValue(Date.UTC(2026, 11, 17, 10, 30), ts, EMPTY_IR, null);
    expect(fromMs).toEqual({ ok: true, value: "2026-12-17T10:30:00.000Z" });
    expect(decodeWireValue("not a time", ts, EMPTY_IR, null).ok).toBe(false);
  });

  it("formats Timestamps in local time", () => {
    const d = new Date("2026-03-04T05:06:07.000Z");
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(formatLocalTime(d, "YYYY-MM-DD HH:mm:ss")).toBe(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    );
    // Every occurrence of a token is replaced, not just the first.
    expect(formatLocalTime(d, "mm/mm")).toBe(`${pad(d.getMinutes())}/${pad(d.getMinutes())}`);
  });

  it("maps json_case kebab", () => {
    expect(applyJsonCase("operator_id", "kebab")).toBe("operator-id");
    expect(applyJsonCase("operator_id", "camel")).toBe("operatorId");
    expect(applyJsonCase("operator_id", "pascal")).toBe("OperatorId");
    expect(applyJsonCase("operator_id", "snake")).toBe("operator_id");
  });
});

describe("TraceLog", () => {
  it("notifies listeners of new events until they unsubscribe (Studio trace viewer)", () => {
    const log = new TraceLog();
    log.record(0, "scope:open", "app epoch=0");
    const seen: string[] = [];
    const off = log.onRecord((e) => seen.push(`${e.kind} ${e.detail}`));
    log.record(5, "trigger", "scanner.scan", { n: 1 });
    off();
    log.record(9, "fault", "x");
    expect(seen).toEqual(["trigger scanner.scan"]);
    expect(log.formatLines()).toEqual(["[t=0] scope:open app epoch=0", "[t=5] trigger scanner.scan", "[t=9] fault x"]);
  });
});
