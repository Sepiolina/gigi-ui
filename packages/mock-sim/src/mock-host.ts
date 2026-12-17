import type {
  DialogOpenSpec,
  DialogSaveAsSpec,
  FileHandle,
  HostBridge,
  HttpRequestSpec,
  HttpResponse,
  SaveOutcome,
  SseEvent,
  SseSpec,
  SseSubscription,
  WatchEvent,
  WatchSpec,
  WatchSubscription,
} from "@gigiui/host-bridge";
import type { MockHostOptions, MockResponseRule, MockScenarioFile } from "./types.js";

function globMatch(pattern: string, actual: string): boolean {
  if (pattern === "*") return true;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(actual);
}

function readRequestField(spec: HttpRequestSpec, key: string): unknown {
  if (key === "path") return spec.path;
  if (key === "method") return spec.method;
  if (key.startsWith("query.")) {
    return spec.query[key.slice("query.".length)];
  }
  if (key.startsWith("headers.")) {
    return spec.headers[key.slice("headers.".length)];
  }
  if (key.startsWith("body.")) {
    const parts = key.slice("body.".length).split(".");
    let cur: unknown = spec.body.kind === "json" ? spec.body.value : undefined;
    for (const part of parts) {
      if (typeof cur === "object" && cur !== null && part in cur) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return undefined;
      }
    }
    return cur;
  }
  return undefined;
}

function ruleMatchesRequest(rule: MockResponseRule, spec: HttpRequestSpec): boolean {
  if (!rule.match) return true;
  for (const [key, expected] of Object.entries(rule.match)) {
    const actual = readRequestField(spec, key);
    if (actual === undefined || actual === null) return false;
    if (typeof expected === "string") {
      if (!globMatch(expected, String(actual))) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function defaultSchedule(fn: () => void, ms: number, signal: AbortSignal): void {
  if (signal.aborted) return;
  const id = globalThis.setTimeout(() => {
    signal.removeEventListener("abort", onAbort);
    if (!signal.aborted) fn();
  }, ms);
  const onAbort = () => {
    globalThis.clearTimeout(id);
  };
  signal.addEventListener("abort", onAbort, { once: true });
}

interface ActiveSse {
  readonly spec: SseSpec;
  readonly onEvent: (ev: SseEvent) => void;
  closed: boolean;
}

interface ActiveWatch {
  readonly spec: WatchSpec;
  readonly onEvent: (ev: WatchEvent) => void;
  stopped: boolean;
}

/**
 * In-memory REST Mock Simulator implementing [`HostBridge`] for GIGI Studio's Live Preview
 * and the `@gigiui/runtime-svelte` Vite playground (RFC-001 §8.5).
 */
export class MockHost implements HostBridge {
  readonly kind = "mock" as const;

  readonly audioCues: string[] = [];
  readonly requestHistory: HttpRequestSpec[] = [];
  readonly openScopes = new Set<string>();

  private scenarioFile: MockScenarioFile;
  private activeScenario: string;
  private extraLatencyMs = 0;
  private readonly scheduleFn: (fn: () => void, ms: number, signal: AbortSignal) => void;
  private readonly forcedNext = new Map<string, MockResponseRule[]>();
  private readonly activeSse = new Map<number, ActiveSse>();
  private readonly activeWatches = new Map<number, ActiveWatch>();
  private readonly fileStore = new Map<string, { readonly handle: FileHandle; readonly content: string }>();
  private nextDialogFiles: readonly FileHandle[] | null | undefined;
  private nextSaveOutcome: SaveOutcome | undefined;
  private readonly defaultDialogFiles: readonly FileHandle[];
  private readonly defaultSaveOutcome: SaveOutcome;

  constructor(options: MockHostOptions = {}) {
    this.scenarioFile = options.scenarioFile ?? { scenarios: { default: {} } };
    const scenarioNames = Object.keys(this.scenarioFile.scenarios);
    this.activeScenario = options.initialScenario ?? scenarioNames[0] ?? "default";
    this.scheduleFn = options.schedule ?? defaultSchedule;
    this.defaultDialogFiles = options.defaultDialogFiles ?? [];
    this.defaultSaveOutcome = options.defaultSaveOutcome ?? { tag: "Saved", name: "export.xlsx" };

    if (this.scenarioFile.files) {
      let idx = 1;
      for (const [name, content] of Object.entries(this.scenarioFile.files)) {
        const id = `mock-file-${idx++}`;
        this.fileStore.set(id, {
          handle: { id, name, size: content.length, mime: "text/plain" },
          content,
        });
      }
    }
  }

  /** Lists all available scenario names in the loaded scenario file. */
  listScenarios(): string[] {
    return Object.keys(this.scenarioFile.scenarios);
  }

  /** Current active scenario name. */
  get currentScenario(): string {
    return this.activeScenario;
  }

  /** Switches active scenario live (takes effect on the very next request). */
  setScenario(name: string): void {
    if (!(name in this.scenarioFile.scenarios)) {
      throw new Error(`Unknown mock scenario '${name}'`);
    }
    this.activeScenario = name;
  }

  /** Replaces the entire scenario file (e.g. when user edits `<app>.mocks.json` in Studio). */
  loadScenarioFile(file: MockScenarioFile, scenarioName?: string): void {
    this.scenarioFile = file;
    const names = Object.keys(file.scenarios);
    this.activeScenario = scenarioName ?? names[0] ?? "default";
  }

  /** Adds extra simulated latency (ms) to all subsequent responses. */
  setExtraLatencyMs(ms: number): void {
    this.extraLatencyMs = Math.max(0, ms);
  }

  /** Forces a one-shot response or fault for `"Api.endpoint"` or `"*"` on the next matching call. */
  forceNextResponse(endpointKey: string, rule: MockResponseRule): void {
    const list = this.forcedNext.get(endpointKey) ?? [];
    list.push(rule);
    this.forcedNext.set(endpointKey, list);
  }

  /** Sets the files returned by the next `dialogOpen` call. */
  setNextDialogFiles(files: readonly FileHandle[] | null): void {
    this.nextDialogFiles = files;
  }

  /** Sets the outcome returned by the next `dialogSaveAs` call. */
  setNextSaveOutcome(outcome: SaveOutcome): void {
    this.nextSaveOutcome = outcome;
  }

  /** Registers an in-memory file (e.g. from HTML5 FileDropZone) and returns its [`FileHandle`]. */
  registerVirtualFile(name: string, content: string, mime?: string): FileHandle {
    const id = `mock-file-${this.fileStore.size + 1}`;
    const handle: FileHandle =
      mime !== undefined
        ? { id, name, size: content.length, mime }
        : { id, name, size: content.length };
    this.fileStore.set(id, { handle, content });
    return handle;
  }

  /** Injects an SSE event into an active stream (or all active streams if `streamId` is omitted). */
  emitSse(ev: SseEvent, streamId?: number): number {
    let delivered = 0;
    for (const [id, stream] of this.activeSse) {
      if (stream.closed) continue;
      if (streamId !== undefined && id !== streamId) continue;
      stream.onEvent(ev);
      delivered++;
    }
    return delivered;
  }

  /** Injects a file-watcher event into an active watch (or all active watches). */
  emitWatch(ev: WatchEvent, watchId?: number): number {
    let delivered = 0;
    for (const [id, watch] of this.activeWatches) {
      if (watch.stopped) continue;
      if (watchId !== undefined && id !== watchId) continue;
      watch.onEvent(ev);
      delivered++;
    }
    return delivered;
  }

  scopeOpen(scopeId: string): void {
    this.openScopes.add(scopeId);
  }

  scopeClose(scopeId: string): void {
    this.openScopes.delete(scopeId);
    for (const stream of this.activeSse.values()) {
      if (stream.spec.scopeId === scopeId) stream.closed = true;
    }
    for (const watch of this.activeWatches.values()) {
      if (watch.spec.scopeId === scopeId) watch.stopped = true;
    }
  }

  httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    this.requestHistory.push(spec);
    const rule = this.selectRule(spec);
    const response = this.ruleToResponse(rule, spec);
    const delayMs = (rule?.latency_ms ?? 0) + this.extraLatencyMs;

    if (delayMs <= 0) {
      return Promise.resolve(response);
    }

    return new Promise<HttpResponse>((resolve) => {
      if (signal.aborted) {
        resolve({ ok: false, error: { tag: "Network", message: "aborted" } });
        return;
      }
      const onAbort = () => {
        resolve({ ok: false, error: { tag: "Network", message: "aborted" } });
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.scheduleFn(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve(response);
        },
        delayMs,
        signal,
      );
    });
  }

  sseOpen(spec: SseSpec, onEvent: (ev: SseEvent) => void, signal: AbortSignal): SseSubscription {
    const entry: ActiveSse = { spec, onEvent, closed: signal.aborted };
    this.activeSse.set(spec.streamId, entry);
    const close = () => {
      entry.closed = true;
    };
    if (!signal.aborted) {
      signal.addEventListener("abort", close, { once: true });
    }
    return { streamId: spec.streamId, close };
  }

  dialogOpen(_spec: DialogOpenSpec, signal: AbortSignal): Promise<readonly FileHandle[] | null> {
    if (signal.aborted) return Promise.resolve(null);
    if (this.nextDialogFiles !== undefined) {
      const res = this.nextDialogFiles;
      this.nextDialogFiles = undefined;
      return Promise.resolve(res);
    }
    if (this.defaultDialogFiles.length > 0) {
      return Promise.resolve(this.defaultDialogFiles);
    }
    const virtual = [...this.fileStore.values()].map((f) => f.handle);
    return Promise.resolve(virtual.length > 0 ? virtual : null);
  }

  dialogSaveAs(spec: DialogSaveAsSpec, signal: AbortSignal): Promise<SaveOutcome> {
    if (signal.aborted) return Promise.resolve({ tag: "Cancelled" });
    if (this.nextSaveOutcome !== undefined) {
      const res = this.nextSaveOutcome;
      this.nextSaveOutcome = undefined;
      return Promise.resolve(res);
    }
    return Promise.resolve(
      this.defaultSaveOutcome.tag === "Saved"
        ? { tag: "Saved", name: spec.suggestedName || this.defaultSaveOutcome.name }
        : this.defaultSaveOutcome,
    );
  }

  fileReadText(fileId: string, maxBytes: number, _signal: AbortSignal): Promise<string> {
    const entry = this.fileStore.get(fileId);
    return Promise.resolve(entry ? entry.content.slice(0, maxBytes) : "");
  }

  watchStart(
    spec: WatchSpec,
    onEvent: (ev: WatchEvent) => void,
    signal: AbortSignal,
  ): WatchSubscription {
    const entry: ActiveWatch = { spec, onEvent, stopped: signal.aborted };
    this.activeWatches.set(spec.watchId, entry);
    const stop = () => {
      entry.stopped = true;
    };
    if (!signal.aborted) {
      signal.addEventListener("abort", stop, { once: true });
    }
    return { watchId: spec.watchId, stop };
  }

  audioPlay(cue: string): void {
    this.audioCues.push(cue);
  }

  log(_level: string, _fields: Readonly<Record<string, unknown>>): void {
    // No-op in mock simulator; traces are recorded by GigiRuntime.
  }

  private selectRule(spec: HttpRequestSpec): MockResponseRule | undefined {
    const exactKey = `${spec.api}.${spec.endpoint}`;
    const apiWild = `${spec.api}.*`;

    // 1. One-shot forced overrides take priority.
    for (const key of [exactKey, apiWild, "*"]) {
      const forced = this.forcedNext.get(key);
      if (forced && forced.length > 0) {
        const idx = forced.findIndex((r) => ruleMatchesRequest(r, spec));
        if (idx >= 0) {
          return forced.splice(idx, 1)[0];
        }
      }
    }

    // 2. Active scenario rules (exact -> Api.* -> *).
    const scenario = this.scenarioFile.scenarios[this.activeScenario];
    if (!scenario) return undefined;
    for (const key of [exactKey, apiWild, "*"]) {
      const rules = scenario[key];
      if (!rules) continue;
      const found = rules.find((r) => ruleMatchesRequest(r, spec));
      if (found) return found;
    }
    return undefined;
  }

  private ruleToResponse(rule: MockResponseRule | undefined, spec: HttpRequestSpec): HttpResponse {
    if (!rule) {
      return {
        ok: false,
        error: {
          tag: "Network",
          message: `No mock rule for ${spec.api}.${spec.endpoint} in scenario '${this.activeScenario}'`,
        },
      };
    }
    if (rule.fault === "timeout") {
      return { ok: false, error: { tag: "Timeout" } };
    }
    if (rule.fault === "network") {
      return {
        ok: false,
        error: { tag: "Network", message: rule.fault_message ?? "Simulated network failure" },
      };
    }
    if (rule.fault === "denied") {
      return {
        ok: false,
        error: { tag: "Denied", message: rule.fault_message ?? "Simulated allowlist denial" },
      };
    }
    return {
      ok: true,
      status: rule.status ?? 200,
      headers: rule.headers ?? {},
      body: rule.body ?? null,
    };
  }
}
