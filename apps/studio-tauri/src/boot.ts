import {
  BrowserStudioHost,
  MemoryStudioHost,
  WorkerEngineClient,
  type Endpoint,
  type EngineClient,
  type StudioHost,
} from "@gigiui/studio-ide";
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
      mes_station_rest: (await import("../../../examples/mes_station_rest.gigiui?raw")).default,
      tool_batch_processor: (await import("../../../examples/tool_batch_processor.gigiui?raw")).default,
      new_app: (await import("./templates/new_app.gigiui?raw")).default,
    };
    const files = Object.fromEntries(Object.entries(examples).map(([k, v]) => [`${k}.gigiui`, v]));
    const name = `${example}.gigiui`;
    return new MemoryStudioHost(files, name in files ? name : null);
  }
  return new BrowserStudioHost();
}
