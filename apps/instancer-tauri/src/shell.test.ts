import { describe, expect, it, vi } from "vitest";
import type { IrApp } from "@gembarq/ir-types";
import {
  ConfigValueError,
  SafePointGate,
  coerceConfig,
  describeBootError,
  installInstancerKeyGuards,
  parseDurationMs,
  routeOsDrop,
} from "./shell.js";

const ir = {
  config: [
    { slot: 0, key: "mes_base_url", ty: { k: "string" }, default: null },
    { slot: 1, key: "refresh_every", ty: { k: "duration" }, default: null },
    { slot: 2, key: "max_rows", ty: { k: "int" }, default: null },
    { slot: 3, key: "ratio", ty: { k: "float" }, default: null },
    { slot: 4, key: "beep", ty: { k: "bool" }, default: null },
  ],
} as unknown as Pick<IrApp, "config">;

describe("instancer config", () => {
  it("parses durations", () => {
    expect(parseDurationMs("5s")).toBe(5000);
    expect(parseDurationMs("250ms")).toBe(250);
    expect(parseDurationMs("2m")).toBe(120_000);
    expect(parseDurationMs("1.5h")).toBe(5_400_000);
    expect(parseDurationMs("40")).toBe(40);
    expect(parseDurationMs("soon")).toBeNull();
  });

  it("coerces instancer.toml values to the declared types", () => {
    expect(
      coerceConfig(ir, {
        mes_base_url: "http://mes.local:8080",
        refresh_every: "5s",
        max_rows: 100,
        ratio: 1,
        beep: true,
        unrelated: "x",
      }),
    ).toEqual({
      mes_base_url: "http://mes.local:8080",
      refresh_every: 5000,
      max_rows: 100,
      ratio: 1,
      beep: true,
    });
    expect(coerceConfig(ir, {})).toEqual({});
    expect(() => coerceConfig(ir, { refresh_every: "soon" })).toThrow(ConfigValueError);
    expect(() => coerceConfig(ir, { max_rows: 1.5 })).toThrow(/max_rows/);
    expect(() => coerceConfig(ir, { beep: "yes" })).toThrow(/Bool/);
    expect(() => coerceConfig(ir, { mes_base_url: 5 })).toThrow(/String/);
  });
});

describe("instancer chrome", () => {
  it("describes every boot stage", () => {
    for (const stage of ["config", "setup", "package", "requirements", "ipc"] as const) {
      expect(describeBootError({ stage, message: "x" }).title.length).toBeGreaterThan(0);
    }
  });

  it("suppresses browser shortcuts but not app hotkeys", () => {
    const target = new EventTarget();
    const off = installInstancerKeyGuards(target as unknown as Document);
    const press = (init: KeyboardEventInit) => {
      const ev = new KeyboardEvent("keydown", { cancelable: true, ...init });
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(press({ code: "F5", key: "F5" })).toBe(true);
    expect(press({ code: "F12", key: "F12" })).toBe(true);
    expect(press({ code: "KeyP", key: "p", ctrlKey: true })).toBe(true);
    expect(press({ code: "KeyR", key: "r", ctrlKey: true })).toBe(true);
    expect(press({ code: "KeyI", key: "I", ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press({ code: "F1", key: "F1" })).toBe(false);
    expect(press({ code: "F9", key: "F9" })).toBe(false);
    expect(press({ code: "KeyA", key: "a" })).toBe(false);
    off();
    expect(press({ code: "F5", key: "F5" })).toBe(false);
  });

  it("routes OS drops in physical pixels", () => {
    const dispatchOsDrop = vi.fn(() => 3);
    const files = [{ id: "f-1", name: "a.csv", size: 1 }];
    expect(routeOsDrop({ dispatchOsDrop }, { x: 300, y: 150, files }, 1.5)).toBe(3);
    expect(dispatchOsDrop).toHaveBeenCalledWith(300, 150, files, 1.5, true);
  });
});

describe("SafePointGate", () => {
  it("applies updates only when idle or after a station switch", () => {
    let now = 0;
    const gate = new SafePointGate(10_000, () => now);
    const idle = { isBusy: false, inflightRequests: 0, stationId: 1 };
    expect(gate.isSafe(idle)).toBe(false);

    gate.markPending(idle);
    expect(gate.pending).toBe(true);
    now = 5_000;
    expect(gate.isSafe(idle)).toBe(false);
    now = 10_000;
    expect(gate.isSafe(idle)).toBe(true);
    expect(gate.isSafe({ ...idle, isBusy: true })).toBe(false);
    expect(gate.isSafe({ ...idle, inflightRequests: 1 })).toBe(false);

    gate.noteInput();
    expect(gate.isSafe(idle)).toBe(false);
    expect(gate.isSafe({ ...idle, stationId: 2 })).toBe(true);

    gate.reset();
    expect(gate.pending).toBe(false);
    expect(gate.isSafe({ ...idle, stationId: 2 })).toBe(false);
  });
});
