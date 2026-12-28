import {
  BrowserStudioHost,
  MemoryStudioHost,
  pretendUpdates,
  texts,
  WorkerEngineClient,
  type Endpoint,
  type EngineClient,
  type StudioExample,
  type StudioHost,
} from "@gembarq/studio-ide";
import type { WindowFrame, WindowState } from "@gembarq/host-bridge";
import { TauriStudioHost, isTauri } from "./tauri-host.js";

/** Starts the engine worker. */
export function startEngine(): EngineClient {
  const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  return new WorkerEngineClient(worker as unknown as Endpoint, () => worker.terminate());
}

/** Files of the work instruction example, read when it is opened (A-56). */
async function instructionPdfs(): Promise<Record<string, Uint8Array>> {
  const urls = {
    "wi/A-100.pdf": (await import("../../../examples/work_instructions/assets/wi/A-100.pdf?no-inline")).default,
    "wi/B-200.pdf": (await import("../../../examples/work_instructions/assets/wi/B-200.pdf?no-inline")).default,
  };
  const read = async (url: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(url)).arrayBuffer());
  return Object.fromEntries(await Promise.all(Object.entries(urls).map(async ([path, url]) => [path, await read(url)] as const)));
}

/** Pictures of the part picker example (A-70). */
async function partPictures(): Promise<Record<string, Uint8Array>> {
  const texts = {
    "parts/bolt.svg": (await import("../../../examples/part_picker/assets/parts/bolt.svg?raw")).default,
    "parts/nut.svg": (await import("../../../examples/part_picker/assets/parts/nut.svg?raw")).default,
    "parts/washer.svg": (await import("../../../examples/part_picker/assets/parts/washer.svg?raw")).default,
    "parts/bracket.svg": (await import("../../../examples/part_picker/assets/parts/bracket.svg?raw")).default,
  };
  return Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, new TextEncoder().encode(text)]));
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
      batch_record: (await import("../../../examples/batch_record.gembarq?raw")).default,
      torque_log: (await import("../../../examples/torque_log.gembarq?raw")).default,
      packing_alerts: (await import("../../../examples/packing_alerts.gembarq?raw")).default,
      log_files: (await import("../../../examples/log_files.gembarq?raw")).default,
      report_reader: (await import("../../../examples/report_reader.gembarq?raw")).default,
      shared_results: (await import("../../../examples/shared_results.gembarq?raw")).default,
      rest_orders: (await import("../../../examples/rest_orders.gembarq?raw")).default,
      count_boxes: (await import("../../../examples/count_boxes.gembarq?raw")).default,
      work_instructions: (await import("../../../examples/work_instructions/work_instructions.gembarq?raw")).default,
      part_picker: (await import("../../../examples/part_picker/part_picker.gembarq?raw")).default,
      new_app: (await import("./templates/new_app.gembarq?raw")).default,
    };
    const files: Record<string, string> = Object.fromEntries(
      Object.entries(examples).map(([k, v]) => [`${k}.gembarq`, v]),
    );
    // Scenarios for Live Preview (RFC-001 §8.5) sit next to the source.
    files["mes_station_rest.mocks.json"] = (await import("../../../examples/mes_station_rest.mocks.json?raw")).default;
    files["mes_station_rest.tests.json"] = (await import("../../../examples/mes_station_rest.tests.json?raw")).default;
    files["tool_batch_processor.mocks.json"] = (await import("../../../examples/tool_batch_processor.mocks.json?raw")).default;
    files["tool_batch_processor.tests.json"] = (await import("../../../examples/tool_batch_processor.tests.json?raw")).default;
    files["batch_record.mocks.json"] = (await import("../../../examples/batch_record.mocks.json?raw")).default;
    files["batch_record.tests.json"] = (await import("../../../examples/batch_record.tests.json?raw")).default;
    files["torque_log.mocks.json"] = (await import("../../../examples/torque_log.mocks.json?raw")).default;
    files["torque_log.tests.json"] = (await import("../../../examples/torque_log.tests.json?raw")).default;
    files["log_files.mocks.json"] = (await import("../../../examples/log_files.mocks.json?raw")).default;
    files["log_files.tests.json"] = (await import("../../../examples/log_files.tests.json?raw")).default;
    files["report_reader.mocks.json"] = (await import("../../../examples/report_reader.mocks.json?raw")).default;
    files["report_reader.tests.json"] = (await import("../../../examples/report_reader.tests.json?raw")).default;
    files["shared_results.mocks.json"] = (await import("../../../examples/shared_results.mocks.json?raw")).default;
    files["shared_results.tests.json"] = (await import("../../../examples/shared_results.tests.json?raw")).default;
    files["rest_orders.mocks.json"] = (await import("../../../examples/rest_orders.mocks.json?raw")).default;
    files["rest_orders.tests.json"] = (await import("../../../examples/rest_orders.tests.json?raw")).default;
    files["guided_entry.tests.json"] = (await import("../../../examples/guided_entry.tests.json?raw")).default;
    files["packing_alerts.tests.json"] = (await import("../../../examples/packing_alerts.tests.json?raw")).default;
    files["count_boxes.tests.json"] = (await import("../../../examples/count_boxes.tests.json?raw")).default;
    files["part_picker.tests.json"] = (await import("../../../examples/part_picker/part_picker.tests.json?raw")).default;
    const name = `${example}.gembarq`;
    const host = new MemoryStudioHost(files, name in files ? name : null);
    // `?update=1.1.0`: that version is out (A-77), so its window can be looked at and tested.
    const update = new URLSearchParams(search).get("update");
    if (update) host.updates = pretendUpdates(update, "## What's new\n- Pages open twice as fast\n- The **Table** can be sorted by its headings\n- Thai texts read better\n\n## Files\n| File | |", 20, 60);
    if (new URLSearchParams(search).has("window")) host.studioSize = pretendSize();
    if (example === "work_instructions") for (const [k, v] of Object.entries(await instructionPdfs())) host.assets.set(`assets/${k}`, v);
    if (example === "part_picker") for (const [k, v] of Object.entries(await partPictures())) host.assets.set(`assets/${k}`, v);
    return host;
  }
  return new BrowserStudioHost();
}

/** Studio's size (A-79) for the pretend window: a page as large as the browser's. */
function pretendSize(): (percent?: number) => Promise<{ wanted: number; drawn: number }> {
  let wanted = 100;
  return (percent) => {
    wanted = percent ?? wanted;
    return Promise.resolve({ wanted, drawn: Math.min(wanted, Math.round((100 * window.innerWidth) / 1024)) });
  };
}

/**
 * `?window=windows` or `?window=linux` in a browser: a pretend desktop window, so the window
 * frame (A-55) can be looked at and tested without the shell. Its calls are listed on
 * `window.__gembarqFrame`.
 */
export function demoFrame(search: string): WindowFrame | undefined {
  const os = new URLSearchParams(search).get("window");
  if (!os) return undefined;
  let state: WindowState = { maximized: false, fullscreen: false, focused: true };
  let tell: (s: WindowState) => void = () => undefined;
  const calls: string[] = [];
  const set = (s: Partial<WindowState>): void => tell((state = { ...state, ...s }));
  Object.assign(window, { __gembarqFrame: { calls, set } });
  return {
    edge: os === "windows" ? "system" : "page",
    minimize: () => void calls.push("minimize"),
    toggleMaximize: () => {
      calls.push("toggleMaximize");
      set({ maximized: !state.maximized });
    },
    setFullscreen: (on) => {
      calls.push(`setFullscreen ${on}`);
      set({ fullscreen: on });
    },
    close: () => void calls.push("close"),
    startDrag: () => void calls.push("startDrag"),
    watch: (cb) => {
      tell = cb;
      cb(state);
      return () => (tell = () => undefined);
    },
  };
}

/** The reference apps, offered on the welcome screen as unsaved copies (A-33). */
export const EXAMPLES: readonly StudioExample[] = texts(["title", "blurb"], [
  {
    id: "mes_station_rest",
    title: "MES station (REST)",
    blurb: "Sign in with a badge, scan a work order and send the result",
    load: async () => ({
      source: (await import("../../../examples/mes_station_rest.gembarq?raw")).default,
      mocks: (await import("../../../examples/mes_station_rest.mocks.json?raw")).default,
      tests: (await import("../../../examples/mes_station_rest.tests.json?raw")).default,
    }),
  },
  {
    id: "batch_record",
    title: "Batch record",
    blurb: "Lock the batch, check and save one unit after the other, and export a report",
    load: async () => ({
      source: (await import("../../../examples/batch_record.gembarq?raw")).default,
      mocks: (await import("../../../examples/batch_record.mocks.json?raw")).default,
      tests: (await import("../../../examples/batch_record.tests.json?raw")).default,
    }),
  },
  {
    id: "rest_orders",
    title: "Work orders (REST)",
    blurb: "List, search, add, change and delete on a normal REST server",
    load: async () => ({
      source: (await import("../../../examples/rest_orders.gembarq?raw")).default,
      mocks: (await import("../../../examples/rest_orders.mocks.json?raw")).default,
      tests: (await import("../../../examples/rest_orders.tests.json?raw")).default,
    }),
  },
  {
    id: "tool_batch_processor",
    title: "Tool batch processor",
    blurb: "Send a file, watch it work and read the results in a table",
    load: async () => ({
      source: (await import("../../../examples/tool_batch_processor.gembarq?raw")).default,
      mocks: (await import("../../../examples/tool_batch_processor.mocks.json?raw")).default,
      tests: (await import("../../../examples/tool_batch_processor.tests.json?raw")).default,
    }),
  },
  {
    id: "guided_entry",
    title: "Guided entry",
    blurb: "The next box opens when the one before is filled in",
    load: async () => ({
      source: (await import("../../../examples/guided_entry.gembarq?raw")).default,
      tests: (await import("../../../examples/guided_entry.tests.json?raw")).default,
    }),
  },
  {
    id: "torque_log",
    title: "Torque log",
    blurb: "Save checks on the PC and show them in a table. No server needed",
    load: async () => ({
      source: (await import("../../../examples/torque_log.gembarq?raw")).default,
      mocks: (await import("../../../examples/torque_log.mocks.json?raw")).default,
      tests: (await import("../../../examples/torque_log.tests.json?raw")).default,
    }),
  },
  {
    id: "count_boxes",
    title: "Count boxes (two languages)",
    blurb: "One screen in English and Thai, with buttons to switch",
    load: async () => ({
      source: (await import("../../../examples/count_boxes.gembarq?raw")).default,
      tests: (await import("../../../examples/count_boxes.tests.json?raw")).default,
    }),
  },
  {
    id: "part_picker",
    title: "Part picker",
    blurb: "Buttons with pictures and icons, in your own colour. No server needed",
    load: async () => ({
      source: (await import("../../../examples/part_picker/part_picker.gembarq?raw")).default,
      tests: (await import("../../../examples/part_picker/part_picker.tests.json?raw")).default,
      assets: await partPictures(),
    }),
  },
  {
    id: "packing_alerts",
    title: "Packing alerts",
    blurb: "Popups with buttons, and alerts that are hard to close by accident",
    load: async () => ({
      source: (await import("../../../examples/packing_alerts.gembarq?raw")).default,
      tests: (await import("../../../examples/packing_alerts.tests.json?raw")).default,
    }),
  },
  {
    id: "log_files",
    title: "Log files",
    blurb: "Find a tester's log in a folder, look inside it and keep a copy",
    load: async () => ({
      source: (await import("../../../examples/log_files.gembarq?raw")).default,
      mocks: (await import("../../../examples/log_files.mocks.json?raw")).default,
      tests: (await import("../../../examples/log_files.tests.json?raw")).default,
    }),
  },
  {
    id: "shared_results",
    title: "Shared results",
    blurb: "Save to a folder on the network. When it is down, results wait on the PC",
    load: async () => ({
      source: (await import("../../../examples/shared_results.gembarq?raw")).default,
      mocks: (await import("../../../examples/shared_results.mocks.json?raw")).default,
      tests: (await import("../../../examples/shared_results.tests.json?raw")).default,
    }),
  },
  {
    id: "report_reader",
    title: "Report reader",
    blurb: "Pull serial numbers, values and error codes out of a tester's text reports",
    load: async () => ({
      source: (await import("../../../examples/report_reader.gembarq?raw")).default,
      mocks: (await import("../../../examples/report_reader.mocks.json?raw")).default,
      tests: (await import("../../../examples/report_reader.tests.json?raw")).default,
    }),
  },
  {
    id: "work_instructions",
    title: "Work instructions",
    blurb: "Scan a part and read its PDF: zoom, drag and turn pages",
    load: async () => ({
      source: (await import("../../../examples/work_instructions/work_instructions.gembarq?raw")).default,
      assets: await instructionPdfs(),
    }),
  },
]);
