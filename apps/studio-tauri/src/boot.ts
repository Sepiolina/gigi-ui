import {
  BrowserStudioHost,
  MemoryStudioHost,
  WorkerEngineClient,
  type Endpoint,
  type EngineClient,
  type StudioExample,
  type StudioHost,
} from "@gembarq/studio-ide";
import { TauriStudioHost, isTauri } from "./tauri-host.js";

/** Starts the engine worker. */
export function startEngine(): EngineClient {
  const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  return new WorkerEngineClient(worker as unknown as Endpoint, () => worker.terminate());
}

/**
 * Picks the host: the Tauri shell, or browser dev mode (D-01). `?example=<name>` opens a
 * reference app from `examples/` (or `new_app`, a one-station template) in memory (no disk
 * access), as the Playwright suite does.
 */
export async function pickHost(search: string): Promise<StudioHost> {
  if (isTauri()) return new TauriStudioHost();
  const example = new URLSearchParams(search).get("example");
  if (example) {
    const examples: Record<string, string> = {
      mes_station_rest: (await import("../../../examples/mes_station_rest.gembarq?raw")).default,
      tool_batch_processor: (await import("../../../examples/tool_batch_processor.gembarq?raw")).default,
      guided_entry: (await import("../../../examples/guided_entry.gembarq?raw")).default,
      torque_log: (await import("../../../examples/torque_log.gembarq?raw")).default,
      packing_alerts: (await import("../../../examples/packing_alerts.gembarq?raw")).default,
      new_app: (await import("./templates/new_app.gembarq?raw")).default,
    };
    const files: Record<string, string> = Object.fromEntries(
      Object.entries(examples).map(([k, v]) => [`${k}.gembarq`, v]),
    );
    // Scenarios for Live Preview (RFC-001 §8.5) sit next to the source.
    files["mes_station_rest.mocks.json"] = (await import("../../../examples/mes_station_rest.mocks.json?raw")).default;
    files["tool_batch_processor.mocks.json"] = (await import("../../../examples/tool_batch_processor.mocks.json?raw")).default;
    files["torque_log.mocks.json"] = (await import("../../../examples/torque_log.mocks.json?raw")).default;
    const name = `${example}.gembarq`;
    return new MemoryStudioHost(files, name in files ? name : null);
  }
  return new BrowserStudioHost();
}

/** The reference apps, offered on the welcome screen as unsaved copies (A-33). */
export const EXAMPLES: readonly StudioExample[] = [
  {
    id: "mes_station_rest",
    title: "MES station (REST)",
    blurb: "Sign in with a badge, scan a work order and send the result",
    load: async () => ({
      source: (await import("../../../examples/mes_station_rest.gembarq?raw")).default,
      mocks: (await import("../../../examples/mes_station_rest.mocks.json?raw")).default,
    }),
  },
  {
    id: "tool_batch_processor",
    title: "Tool batch processor",
    blurb: "Send a file, watch it work and read the results in a table",
    load: async () => ({
      source: (await import("../../../examples/tool_batch_processor.gembarq?raw")).default,
      mocks: (await import("../../../examples/tool_batch_processor.mocks.json?raw")).default,
    }),
  },
  {
    id: "guided_entry",
    title: "Guided entry",
    blurb: "The next box opens when the one before is filled in",
    load: async () => ({ source: (await import("../../../examples/guided_entry.gembarq?raw")).default }),
  },
  {
    id: "torque_log",
    title: "Torque log",
    blurb: "Save checks on the PC and show them in a table. No server needed",
    load: async () => ({
      source: (await import("../../../examples/torque_log.gembarq?raw")).default,
      mocks: (await import("../../../examples/torque_log.mocks.json?raw")).default,
    }),
  },
  {
    id: "packing_alerts",
    title: "Packing alerts",
    blurb: "Popups with buttons, and alerts that are hard to close by accident",
    load: async () => ({ source: (await import("../../../examples/packing_alerts.gembarq?raw")).default }),
  },
];
