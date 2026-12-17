import type { IrApp } from "@gigiui/ir-types";
import { describe, expect, it } from "vitest";
import {
  createRuntimeStatus,
  decodeWireValue,
  linkSignal,
  MAX_SAFE_INT,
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
  source_map: { file: "test.gigiui" },
};

describe("@gigiui/runtime-core primitives", () => {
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
});
