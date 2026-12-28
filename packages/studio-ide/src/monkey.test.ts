import { GembarqApp } from "@gembarq/runtime-svelte/svelte";
import { FakeKeySource, GembarqRuntime, VirtualClock } from "@gembarq/runtime-core";
import { MockHost } from "@gembarq/mock-sim";
import type { IrApp } from "@gembarq/ir-types";
import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "./engine/client.js";
import { appendTemplate, instantiate, SCREEN_TEMPLATES } from "./model/templates.js";
import { loadWasm, readRepoFile, wasmAvailable } from "./test-utils.js";

/** The same clicks every time, so that a failure can be repeated. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}

const WORDS = ["", "12345678", "SN-1", "abc", "A very long text that nobody would type into this field", "-1", "0", "ก", "<b>"];
const EXAMPLES = ["batch_record", "count_boxes", "guided_entry", "log_files", "mes_station_rest", "packing_alerts", "report_reader", "rest_orders", "shared_results", "tool_batch_processor", "torque_log"];
const SEEDS = Number(process.env["MONKEY_SEEDS"] ?? 8);
const BLANK = 'app "Try" version "0.1.0" start Main\n\nstation Main {\n  layout {\n    Text(text: "Hi")\n  }\n}\n';

afterEach(cleanup);

describe.runIf(wasmAvailable)("any app survives any operator", () => {
  // Vitest runs this body even when the tests are skipped, so the engine loads later.
  let engine: LocalEngineClient;
  beforeAll(() => {
    engine = new LocalEngineClient(loadWasm());
  });

  async function compile(name: string, source: string): Promise<IrApp> {
    await engine.open(name, source);
    const { ir } = JSON.parse((await engine.build(name, `${name}.gembarq`))!) as { ir: IrApp };
    expect(ir.stations.length).toBeGreaterThan(0);
    return ir;
  }

  async function play(ir: IrApp, scenarioFile: unknown, seed: number): Promise<void> {
    const roll = dice(seed);
    const clock = new VirtualClock(1_700_000_000_000);
    const host = new MockHost({
      ...(scenarioFile ? { scenarioFile: scenarioFile as never } : {}),
      schedule: (fn, ms, signal) => void clock.setTimeout(fn, ms, signal),
    });
    const faults: string[] = [];
    host.log = (level: string, fields: Readonly<Record<string, unknown>>) => {
      if ("fault" in fields) faults.push(`${level} ${JSON.stringify(fields)}`);
    };
    const keySource = new FakeKeySource();
    const rt = new GembarqRuntime({ ir, host, clock, keySource, config: {} });
    const did: string[] = [];
    rt.start();
    const { container } = render(GembarqApp, { props: { runtime: rt } });
    const settle = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
      await tick();
    };
    try {
      for (let step = 0; step < 60; step++) {
        const pieces = [...container.querySelectorAll<HTMLElement>("button, input, select, textarea, tr[data-clickable='true'], [role='option'], li")]
          .filter((e) => !(e as HTMLButtonElement).disabled);
        const what = roll(10);
        if (what < 6 && pieces.length) {
          const el = pieces[roll(pieces.length)]!;
          did.push(`${el.tagName} ${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}`);
          if (el instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(el.type)) {
            el.value = WORDS[roll(WORDS.length)]!;
            el.dispatchEvent(new InputEvent("input", { bubbles: true }));
            if (roll(2)) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          } else if (el instanceof HTMLSelectElement) {
            el.selectedIndex = roll(Math.max(1, el.options.length));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          } else el.click();
        } else if (what < 8) {
          const text = WORDS[roll(WORDS.length)]!;
          did.push(`scan ${text}`);
          for (const key of [...text, "Enter"]) {
            keySource.dispatchKeyDown({ key, code: /\d/.test(key) ? `Digit${key}` : key.length === 1 ? `Key${key.toUpperCase()}` : key, timeStamp: clock.now(), ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false } as never);
          }
        } else {
          const ms = [10, 500, 5_000, 60_000][roll(4)]!;
          did.push(`wait ${ms}`);
          clock.advanceBy(ms);
        }
        await settle();
      }
      expect(container.querySelector(".gembarq-root"), did.join("\n")).toBeTruthy();
      expect(faults, did.join("\n")).toEqual([]);
    } finally {
      rt.dispose();
      cleanup();
      await settle();
    }
    expect(clock.activeTimerCount, "timers left after closing").toBe(0);
  }

  it.each(EXAMPLES)("%s", async (name) => {
    const err = vi.spyOn(console, "error");
    const ir = await compile(name, readRepoFile(`examples/${name}.gembarq`));
    let mocks: unknown = null;
    try {
      mocks = JSON.parse(readRepoFile(`examples/${name}.mocks.json`));
    } catch {
      // An app without a server.
    }
    for (let seed = 1; seed <= SEEDS; seed++) await play(ir, mocks, seed);
    expect(err.mock.calls).toEqual([]);
  });

  it.each(SCREEN_TEMPLATES.map((t) => [t.id, t] as const))("screen %s", async (id, t) => {
    const { source } = instantiate(t, { stations: [], types: [], enums: [] } as never, "Main");
    const src = appendTemplate(BLANK.slice(0, BLANK.indexOf("station")), source);
    const ir = await compile(id, src);
    for (let seed = 1; seed <= SEEDS; seed++) await play(ir, null, seed);
  });
});
