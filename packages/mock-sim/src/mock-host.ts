import { MemoryRecords } from "@gembarq/host-bridge";
import type {
  DialogOpenSpec,
  DialogSaveAsSpec,
  FileHandle,
  HostBridge,
  HttpRequestSpec,
  HttpResponse,
  RecordsLoadSpec,
  RecordsPage,
  SaveOutcome,
  SseEvent,
  SseSpec,
  SseSubscription,
  TextFileSpec,
  WatchEvent,
  WatchSpec,
  WatchSubscription,
} from "@gembarq/host-bridge";
import type {
  MockActivity,
  MockHostOptions,
  MockResponseRule,
  MockScenarioFile,
} from "./types.js";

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
  /** Stops scripted events when the stream closes. */
  readonly script: AbortController;
  closed: boolean;
}

/** An open SSE stream or folder watch, for the injection panel. */
export interface MockStreamInfo {
  readonly id: number;
  readonly scopeId: string;
  /** `Api.endpoint` for a stream, the folder for a watch. */
  readonly label: string;
}

function sseRequestSpec(spec: SseSpec): HttpRequestSpec {
  return {
    reqId: 0,
    scopeId: spec.scopeId,
    epoch: spec.epoch,
    runId: 0,
    api: spec.api,
    endpoint: spec.endpoint,
    method: "GET",
    path: spec.path,
    query: spec.query,
    headers: spec.headers,
    body: { kind: "none" },
    responseKind: "json",
    timeoutMs: 0,
    idempotent: true,
    auth: spec.auth,
  };
}

interface ActiveWatch {
  readonly spec: WatchSpec;
  readonly onEvent: (ev: WatchEvent) => void;
  stopped: boolean;
}

/**
 * In-memory REST Mock Simulator implementing [`HostBridge`] for Gembarq Studio's Live Preview
 * and the `@gembarq/runtime-svelte` Vite playground (RFC-001 §8.5).
 */
export class MockHost implements HostBridge {
  readonly kind = "mock" as const;

  readonly audioCues: string[] = [];
  readonly requestHistory: HttpRequestSpec[] = [];
  readonly openScopes = new Set<string>();
  /** Record files of this Preview session (`RecordStore`, A-44); kept across hot applies. */
  readonly records = new MemoryRecords();

  private scenarioFile: MockScenarioFile;
  private activeScenario: string;
  private extraLatencyMs = 0;
  private readonly scheduleFn: (fn: () => void, ms: number, signal: AbortSignal) => void;
  private readonly forcedNext = new Map<string, MockResponseRule[]>();
  private readonly activeSse = new Map<number, ActiveSse>();
  private readonly activeWatches = new Map<number, ActiveWatch>();
  private readonly fileStore = new Map<string, { readonly handle: FileHandle; readonly content: string }>();
  private readonly listeners = new Set<(a: MockActivity) => void>();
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

    this.seedRecords();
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

  /** Starts each record file of the scenario file that has no rows yet with its `records` rows. */
  private seedRecords(): void {
    for (const [file, rows] of Object.entries(this.scenarioFile.records ?? {})) {
      if (this.records.rows(file).length === 0) this.records.seed(file, rows);
    }
  }

  /** Text of a file made by `fileCreateText` (a record export), for a download in Preview. */
  textFile(fileId: string): { readonly name: string; readonly text: string } | undefined {
    return this.records.text(fileId);
  }

  /** Calls `listener` for every response, fault, stream event and dialog answer. */
  onActivity(listener: (a: MockActivity) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(a: MockActivity): void {
    for (const l of this.listeners) l(a);
  }

  /** `config` values from the scenario file. */
  get config(): Readonly<Record<string, unknown>> {
    return this.scenarioFile.config ?? {};
  }

  /** Mock files from the scenario file and the ones registered since. */
  listFiles(): FileHandle[] {
    return [...this.fileStore.values()].map((f) => f.handle);
  }

  /** Open SSE streams (newest last). */
  openStreams(): MockStreamInfo[] {
    return [...this.activeSse.entries()]
      .filter(([, s]) => !s.closed)
      .map(([id, s]) => ({ id, scopeId: s.spec.scopeId, label: `${s.spec.api}.${s.spec.endpoint}` }));
  }

  /** Active folder watches (newest last). */
  openWatches(): MockStreamInfo[] {
    return [...this.activeWatches.entries()]
      .filter(([, w]) => !w.stopped)
      .map(([id, w]) => ({ id, scopeId: w.spec.scopeId, label: w.spec.watchKey }));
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
    this.seedRecords();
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
      this.deliverSse(stream, ev);
      delivered++;
    }
    return delivered;
  }

  private deliverSse(stream: ActiveSse, ev: SseEvent): void {
    if (stream.closed) return;
    if (ev.kind === "closed") {
      stream.closed = true;
      stream.script.abort();
    }
    this.emit({ kind: "sse", api: stream.spec.api, endpoint: stream.spec.endpoint, event: ev.kind });
    stream.onEvent(ev);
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
      if (stream.spec.scopeId === scopeId) {
        stream.closed = true;
        stream.script.abort();
      }
    }
    for (const watch of this.activeWatches.values()) {
      if (watch.spec.scopeId === scopeId) watch.stopped = true;
    }
  }

  httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    this.requestHistory.push(spec);
    const { rule, forced } = this.selectRule(spec);
    const response = this.ruleToResponse(rule, spec);
    const delayMs = (rule?.latency_ms ?? 0) + this.extraLatencyMs;
    const outcome: Extract<MockActivity, { kind: "response" }>["outcome"] = !rule
      ? "no rule"
      : (rule.fault ?? rule.status ?? 200);
    const answered = (): HttpResponse => {
      this.emit({
        kind: "response",
        api: spec.api,
        endpoint: spec.endpoint,
        outcome,
        latencyMs: delayMs,
        forced,
      });
      return response;
    };
    const aborted = (): HttpResponse => {
      this.emit({ kind: "aborted", api: spec.api, endpoint: spec.endpoint });
      return { ok: false, error: { tag: "Network", message: "aborted" } };
    };

    if (signal.aborted) return Promise.resolve(aborted());
    if (delayMs <= 0) return Promise.resolve(answered());

    return new Promise<HttpResponse>((resolve) => {
      const onAbort = () => resolve(aborted());
      signal.addEventListener("abort", onAbort, { once: true });
      this.scheduleFn(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve(answered());
        },
        delayMs,
        signal,
      );
    });
  }

  sseOpen(spec: SseSpec, onEvent: (ev: SseEvent) => void, signal: AbortSignal): SseSubscription {
    const entry: ActiveSse = { spec, onEvent, script: new AbortController(), closed: signal.aborted };
    this.activeSse.set(spec.streamId, entry);
    const close = () => {
      entry.closed = true;
      entry.script.abort();
    };
    if (!signal.aborted) {
      signal.addEventListener("abort", close, { once: true });
      this.playScript(entry);
    }
    return { streamId: spec.streamId, close };
  }

  /** Plays the active scenario's scripted events for a new stream (RFC-001 §8.5). */
  private playScript(entry: ActiveSse): void {
    const { rule } = this.selectRule(sseRequestSpec(entry.spec));
    const steps: Array<{ delay: number; ev: SseEvent | null }> = [];
    if (rule?.fault) {
      const message = rule.fault_message ?? `Simulated ${rule.fault}`;
      steps.push({
        delay: rule.latency_ms ?? 0,
        ev: {
          kind: "error",
          error: rule.fault === "timeout" ? { tag: "Timeout" } : { tag: "Network", message },
        },
      });
      steps.push({ delay: 0, ev: { kind: "closed" } });
    } else if (rule) {
      steps.push({ delay: rule.latency_ms ?? 0, ev: { kind: "open" } });
      for (const e of rule.events ?? []) {
        const ev: SseEvent | null =
          e.error !== undefined
            ? { kind: "error", error: { tag: "Network", message: e.error } }
            : e.data !== undefined
              ? { kind: "message", data: e.data }
              : null;
        steps.push({ delay: e.delay_ms ?? 0, ev });
      }
      if (!rule.keep_open) steps.push({ delay: 0, ev: { kind: "closed" } });
    } else {
      // No rule: the stream opens and waits for injected events.
      steps.push({ delay: 0, ev: { kind: "open" } });
    }
    const next = (i: number): void => {
      const step = steps[i];
      if (!step || entry.closed) return;
      this.scheduleFn(
        () => {
          if (step.ev) this.deliverSse(entry, step.ev);
          next(i + 1);
        },
        step.delay,
        entry.script.signal,
      );
    };
    // Never deliver synchronously inside `sseOpen`: the runtime registers the stream first.
    queueMicrotask(() => next(0));
  }

  dialogOpen(_spec: DialogOpenSpec, signal: AbortSignal): Promise<readonly FileHandle[] | null> {
    if (signal.aborted) return Promise.resolve(null);
    let res: readonly FileHandle[] | null;
    if (this.nextDialogFiles !== undefined) {
      res = this.nextDialogFiles;
      this.nextDialogFiles = undefined;
    } else if (this.defaultDialogFiles.length > 0) {
      res = this.defaultDialogFiles;
    } else {
      const virtual = this.listFiles();
      res = virtual.length > 0 ? virtual : null;
    }
    this.emit({
      kind: "dialog",
      detail: res ? `open → ${res.map((f) => f.name).join(", ")}` : "open → cancelled",
    });
    return Promise.resolve(res);
  }

  dialogSaveAs(spec: DialogSaveAsSpec, signal: AbortSignal): Promise<SaveOutcome> {
    if (signal.aborted) return Promise.resolve({ tag: "Cancelled" });
    let res: SaveOutcome;
    if (this.nextSaveOutcome !== undefined) {
      res = this.nextSaveOutcome;
      this.nextSaveOutcome = undefined;
      // `Saved` with no name: keep the suggested one.
      if (res.tag === "Saved" && !res.name) res = { tag: "Saved", name: spec.suggestedName || "export" };
    } else {
      res =
        this.defaultSaveOutcome.tag === "Saved"
          ? { tag: "Saved", name: spec.suggestedName || this.defaultSaveOutcome.name }
          : this.defaultSaveOutcome;
    }
    this.emit({
      kind: "dialog",
      detail: res.tag === "Saved" ? `save as → ${res.name}` : `save as → ${res.tag.toLowerCase()}`,
    });
    return Promise.resolve(res);
  }

  fileReadText(fileId: string, maxBytes: number, _signal: AbortSignal): Promise<string> {
    const entry = this.fileStore.get(fileId);
    return Promise.resolve(entry ? entry.content.slice(0, maxBytes) : "");
  }

  async recordsLoad(spec: RecordsLoadSpec, _signal: AbortSignal): Promise<RecordsPage> {
    const page = await this.records.load(spec);
    this.emit({ kind: "records", detail: `${spec.file}: ${page.count} saved` });
    return page;
  }

  async recordsAppend(file: string, row: unknown, _signal: AbortSignal): Promise<number> {
    const count = await this.records.append(file, row);
    this.emit({ kind: "records", detail: `${file}: saved row ${count}` });
    return count;
  }

  recordsReadAll(file: string, _signal: AbortSignal): Promise<readonly unknown[]> {
    return this.records.readAll(file);
  }

  fileCreateText(spec: TextFileSpec, _signal: AbortSignal): Promise<FileHandle> {
    return this.records.createText(spec);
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
    // No-op in mock simulator; traces are recorded by GembarqRuntime.
  }

  private selectRule(spec: HttpRequestSpec): { rule: MockResponseRule | undefined; forced: boolean } {
    const exactKey = `${spec.api}.${spec.endpoint}`;
    const apiWild = `${spec.api}.*`;

    // 1. One-shot forced overrides take priority.
    for (const key of [exactKey, apiWild, "*"]) {
      const forced = this.forcedNext.get(key);
      if (forced && forced.length > 0) {
        const idx = forced.findIndex((r) => ruleMatchesRequest(r, spec));
        if (idx >= 0) {
          return { rule: forced.splice(idx, 1)[0], forced: true };
        }
      }
    }

    // 2. Active scenario rules (exact -> Api.* -> *).
    const scenario = this.scenarioFile.scenarios[this.activeScenario];
    if (scenario) {
      for (const key of [exactKey, apiWild, "*"]) {
        const found = scenario[key]?.find((r) => ruleMatchesRequest(r, spec));
        if (found) return { rule: found, forced: false };
      }
    }
    return { rule: undefined, forced: false };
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
