import type { EngineClient, EngineMethod } from "./client.js";

/**
 * Worker message protocol between {@link WorkerEngineClient} and {@link serveEngine}.
 * Requests carry an id; the worker answers each with exactly one response, in order.
 */
export type EngineRequest = { id: number; method: EngineMethod; args: unknown[] };

/** Response to an {@link EngineRequest}. */
export type EngineResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: 0; ok: false; error: string; fatal: true };

/** Minimal `postMessage` endpoint (a `Worker`, the worker's `self`, or a `MessagePort`). */
export interface Endpoint {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (ev: { data: unknown }) => void): void;
  removeEventListener?(type: "message", listener: (ev: { data: unknown }) => void): void;
}

const METHODS: ReadonlySet<string> = new Set<EngineMethod>([
  "legend",
  "open",
  "close",
  "applyText",
  "applyCommand",
  "format",
  "resolve",
  "nodeAt",
  "symbolAt",
  "build",
  "diagramIndex",
  "diagram",
  "diagramMermaid",
  "docs",
  "readTests",
  "explain",
  "setTexts",
]);

/**
 * Serves `engine` on `port` (inside the worker). `engine` may be a promise, so the worker can
 * start listening before the WASM module has loaded; requests wait for it. If loading fails,
 * every request is answered with the load error.
 */
export function serveEngine(port: Endpoint, engine: EngineClient | Promise<EngineClient>): void {
  const ready = Promise.resolve(engine);
  let chain: Promise<unknown> = ready;
  ready.catch((e: unknown) => {
    port.postMessage({ id: 0, ok: false, error: message(e), fatal: true } satisfies EngineResponse);
  });
  port.addEventListener("message", (ev) => {
    const req = ev.data as EngineRequest;
    if (typeof req !== "object" || req === null || typeof req.id !== "number") return;
    chain = chain
      .catch(() => undefined)
      .then(async () => {
        try {
          if (!METHODS.has(req.method)) throw new Error(`unknown engine method ${req.method}`);
          const target = await ready;
          const fn = target[req.method] as (...a: unknown[]) => Promise<unknown>;
          const value = await fn.apply(target, req.args);
          port.postMessage({ id: req.id, ok: true, value } satisfies EngineResponse);
        } catch (e) {
          port.postMessage({ id: req.id, ok: false, error: message(e) } satisfies EngineResponse);
        }
      });
  });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** {@link EngineClient} that talks to an engine served by {@link serveEngine}. */
export class WorkerEngineClient implements EngineClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private fatal: Error | null = null;
  private readonly onMessage = (ev: { data: unknown }): void => {
    const res = ev.data as EngineResponse;
    if (res.id === 0 && !res.ok) {
      this.fatal = new Error(`engine failed to load: ${res.error}`);
      for (const p of this.pending.values()) p.reject(this.fatal);
      this.pending.clear();
      return;
    }
    const p = this.pending.get(res.id);
    if (!p) return;
    this.pending.delete(res.id);
    if (res.ok) p.resolve(res.value);
    else p.reject(new Error(res.error));
  };

  /** `terminate` stops the underlying worker on {@link dispose}. */
  constructor(
    private readonly port: Endpoint,
    private readonly terminate: () => void = () => {},
  ) {
    port.addEventListener("message", this.onMessage);
  }

  private call<T>(method: EngineMethod, ...args: unknown[]): Promise<T> {
    if (this.fatal) return Promise.reject(this.fatal);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.port.postMessage({ id, method, args } satisfies EngineRequest);
    });
  }

  legend: EngineClient["legend"] = () => this.call("legend");
  open: EngineClient["open"] = (uri, text) => this.call("open", uri, text);
  close: EngineClient["close"] = (uri) => this.call("close", uri);
  applyText: EngineClient["applyText"] = (uri, v, edits) => this.call("applyText", uri, v, edits);
  applyCommand: EngineClient["applyCommand"] = (uri, v, cmd) =>
    this.call("applyCommand", uri, v, cmd);
  format: EngineClient["format"] = (uri, range) =>
    range === undefined ? this.call("format", uri) : this.call("format", uri, range);
  resolve: EngineClient["resolve"] = (uri, node) => this.call("resolve", uri, node);
  nodeAt: EngineClient["nodeAt"] = (uri, at) => this.call("nodeAt", uri, at);
  symbolAt: EngineClient["symbolAt"] = (uri, at) => this.call("symbolAt", uri, at);
  build: EngineClient["build"] = (uri, file) => this.call("build", uri, file);
  diagramIndex: EngineClient["diagramIndex"] = (uri) => this.call("diagramIndex", uri);
  diagram: EngineClient["diagram"] = (uri, id, collapsed = [], style = "modern") =>
    this.call("diagram", uri, id, collapsed, style);
  diagramMermaid: EngineClient["diagramMermaid"] = (uri, id, collapsed = [], style = "modern") =>
    this.call("diagramMermaid", uri, id, collapsed, style);
  docs: EngineClient["docs"] = (uri, file, near = {}, style = "modern") => this.call("docs", uri, file, near, style);
  readTests: EngineClient["readTests"] = (text) => this.call("readTests", text);
  explain: EngineClient["explain"] = (code) => this.call("explain", code);
  setTexts: EngineClient["setTexts"] = (texts) => this.call("setTexts", texts);

  dispose(): void {
    this.port.removeEventListener?.("message", this.onMessage);
    const err = new Error("engine disposed");
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.terminate();
  }
}
