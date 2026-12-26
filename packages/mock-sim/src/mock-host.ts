import { MemoryFolders, MemoryRecords } from "@gembarq/host-bridge";
import type {
  DialogOpenSpec,
  DialogSaveAsSpec,
  DocumentInfo,
  DocumentSource,
  FileHandle,
  FolderListSpec,
  FolderPage,
  FolderSaved,
  FolderSaveSpec,
  FolderState,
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
import { MemoryCollection } from "./collection.js";
import { NETWORKS, NetworkSimulation } from "./networks.js";
import { samplePdf } from "./sample-pdf.js";
import type {
  MockActivity,
  MockHostOptions,
  MockNetwork,
  MockResponseRule,
  MockRulePlace,
  MockScenarioFile,
} from "./types.js";

function globMatch(pattern: string, actual: string): boolean {
  if (pattern === "*") return true;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "s").test(actual);
}

function readRequestField(spec: HttpRequestSpec, key: string): unknown {
  if (key === "path") return spec.path;
  if (key === "method") return spec.method;
  if (key.startsWith("query.")) {
    return spec.query[key.slice("query.".length)];
  }
  if (key.startsWith("headers.")) {
    // The name of a header may be written in capitals or not.
    const name = key.slice("headers.".length).toLowerCase();
    return Object.entries(spec.headers).find(([k]) => k.toLowerCase() === name)?.[1];
  }
  if (key.startsWith("body.")) {
    const parts = key.slice("body.".length).split(".");
    let cur: unknown = spec.body.kind === "json" ? spec.body.value : spec.body.kind === "form" ? spec.body.fields : undefined;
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
      // A list, such as `?tag=a&tag=b`, fits when one of its values does.
      if (!(Array.isArray(actual) ? actual : [actual]).some((v) => globMatch(expected, typeof v === "object" ? JSON.stringify(v) : String(v)))) return false;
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

/** Limits of the Instancer's HTTP engine (`gembarq-host` `HttpLimits`). */
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 10;
const MAX_BACKOFF_MS = 30_000;

/** Only calls that are safe to repeat are tried again (RFC-001 §10.4). */
function canRetry(spec: HttpRequestSpec): boolean {
  return spec.idempotent || ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"].includes(spec.method.toUpperCase());
}

function isRetryable(r: HttpResponse): boolean {
  if (r.ok) return false;
  return r.error.tag === "Timeout" || r.error.tag === "Network" || (r.error.tag === "Status" && r.error.code >= 502 && r.error.code <= 504);
}

/** Media type of a picture, by its file name. */
function pictureType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext || "png"}`;
}

/** A `data:` address for a picture's bytes (A-56). */
export function pictureUrl(path: string, bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${pictureType(path)};base64,${btoa(binary)}`;
}

const placeKey = (p: MockRulePlace): string => JSON.stringify([p.scenario, p.key, p.index]);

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

/** Three made-up files that fit `pattern`, so a new app shows something before anyone wrote example files (A-60). */
export function sampleFolder(pattern: string | undefined, text: (name: string) => string = (n) => `Made-up content of ${n}\n`): Record<string, string> {
  const some = (pattern ?? "").split(";").map((p) => p.trim()).filter((p) => p !== "");
  const names = [1, 2, 3].map((n) => (some[(n - 1) % Math.max(1, some.length)] ?? "*.log").replace(/^\*$|\.\*$/, (m) => (m === "*" ? "*.log" : ".log")).replace(/\*/g, `sample-${n}`).replace(/\?/g, "0"));
  return Object.fromEntries(names.map((n) => [n, text(n)]));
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
  /** Folders of this Preview session (`Folder`, A-60); kept across hot applies. */
  readonly folders = new MemoryFolders();
  /** Made-up REST resources of this Preview session (A-64); kept until their part of the file changes. */
  private collections = new Map<string, MemoryCollection>();
  /** Files of a folder keep the times they got when Preview started. */
  private readonly startedAt: number;
  private readonly now: () => number;

  private scenarioFile: MockScenarioFile;
  private activeScenario: string;
  private extraLatencyMs = 0;
  private readonly scheduleFn: (fn: () => void, ms: number, signal: AbortSignal) => void;
  private readonly forcedNext = new Map<string, MockResponseRule[]>();
  private switches: ReadonlyMap<string, MockResponseRule> = new Map();
  private readonly activeSse = new Map<number, ActiveSse>();
  private readonly activeWatches = new Map<number, ActiveWatch>();
  private readonly fileStore = new Map<string, { readonly handle: FileHandle; readonly content: string }>();
  private readonly listeners = new Set<(a: MockActivity) => void>();
  private network = new NetworkSimulation(NETWORKS.instant);
  /** Calls each rule with `times` has answered, by its place. */
  private readonly answered = new Map<string, number>();
  private nextDialogFiles: readonly FileHandle[] | null | undefined;
  private nextSaveOutcome: SaveOutcome | undefined;
  private readonly sample: MockHostOptions["sample"];
  private readonly numbered: MockHostOptions["numbered"];
  private readonly live: MockHostOptions["live"];
  private readonly asset: MockHostOptions["asset"];
  private readonly sampleFile: MockHostOptions["sampleFile"];
  private readonly defaultDialogFiles: readonly FileHandle[];
  private readonly defaultSaveOutcome: SaveOutcome;

  constructor(options: MockHostOptions = {}) {
    this.scenarioFile = options.scenarioFile ?? { scenarios: { default: {} } };
    const scenarioNames = Object.keys(this.scenarioFile.scenarios);
    this.activeScenario = options.initialScenario ?? scenarioNames[0] ?? "default";
    this.scheduleFn = options.schedule ?? defaultSchedule;
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
    this.sample = options.sample;
    this.numbered = options.numbered;
    this.live = options.live;
    this.asset = options.asset;
    this.sampleFile = options.sampleFile;
    this.defaultDialogFiles = options.defaultDialogFiles ?? [];
    this.defaultSaveOutcome = options.defaultSaveOutcome ?? { tag: "Saved", name: "export.xlsx" };

    this.seedRecords();
    this.seedFolders();
    this.seedCollections();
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

  /** Starts each record file of the scenario file that has no rows yet, or new ones in the file, with its `records` rows. */
  private seedRecords(before: MockScenarioFile["records"] = {}): void {
    for (const [file, rows] of Object.entries(this.scenarioFile.records ?? {})) {
      if (this.records.rows(file).length === 0 || JSON.stringify(before[file] ?? rows) !== JSON.stringify(rows)) this.records.seed(file, rows);
    }
  }

  /** Rows whose part of the file is as in `before` keep what the app did to them. */
  private seedCollections(before: MockScenarioFile["collections"] = {}): void {
    this.collections = new Map(
      Object.entries(this.scenarioFile.collections ?? {}).map(([name, c]) => {
        const kept = this.collections.get(name);
        return [name, kept && JSON.stringify(before[name]) === JSON.stringify(c) ? kept : new MemoryCollection(name, c, this.now, this.numbered?.(name))];
      }),
    );
  }

  /** The rows of the made-up REST resources as they are now, by name (A-73). */
  collectionRows(): Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>> {
    return Object.fromEntries([...this.collections].map(([name, c]) => [name, c.current()]));
  }

  /** Takes back what the app did to the rows of a collection (A-73). */
  resetCollection(name: string): void {
    this.collections.delete(name);
    this.seedCollections(this.scenarioFile.collections);
    this.emit({ kind: "rows", collection: name });
  }

  private seedFolders(before: MockScenarioFile["folders"] = {}): void {
    for (const [name, files] of Object.entries(this.scenarioFile.folders ?? {})) if (JSON.stringify(before[name]) !== JSON.stringify(files)) this.folders.seed(name, files, this.startedAt - 60_000);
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
    if (!Object.hasOwn(this.scenarioFile.scenarios, name)) {
      throw new Error(`Unknown mock scenario '${name}'`);
    }
    this.activeScenario = name;
    this.answered.clear();
  }

  /** Replaces the entire scenario file (e.g. when user edits `<app>.mocks.json` in Studio). */
  loadScenarioFile(file: MockScenarioFile, scenarioName?: string): void {
    const before = this.scenarioFile;
    this.scenarioFile = file;
    // A case that answers twice goes on counting while its request stays as it is.
    for (const at of this.answered.keys()) {
      const [scenario, key] = JSON.parse(at) as [string, string, number];
      if (JSON.stringify(before.scenarios[scenario]?.[key]) !== JSON.stringify(file.scenarios[scenario]?.[key])) this.answered.delete(at);
    }
    this.seedRecords(before.records);
    // An edit of other answers must not undo what the app saved in its folders.
    this.seedFolders(before.folders);
    this.seedCollections(before.collections);
    const names = Object.keys(file.scenarios);
    this.activeScenario = scenarioName ?? names[0] ?? "default";
  }

  /** Adds extra simulated latency (ms) to all subsequent responses. */
  setExtraLatencyMs(ms: number): void {
    this.extraLatencyMs = Math.max(0, ms);
  }

  /** The network the answers come over (A-72); the same delays come in the same order every time. */
  setNetwork(net: MockNetwork): void {
    this.network = new NetworkSimulation(net);
  }

  /** Forces a one-shot response or fault for `"Api.endpoint"` or `"*"` on the next matching call. */
  forceNextResponse(endpointKey: string, rule: MockResponseRule, first = false): void {
    const list = this.forcedNext.get(endpointKey) ?? [];
    if (first) list.unshift(rule);
    else list.push(rule);
    this.forcedNext.set(endpointKey, list);
  }

  /**
   * Requests that answer another way for now, by `"Api.endpoint"` (A-74): a switch goes before the
   * cases of the file and before a test server, and stays until it is put back. A message stream that
   * is open breaks off when its server is switched off.
   */
  setSwitches(rules: Readonly<Record<string, MockResponseRule>>): void {
    const before = this.switches;
    this.switches = new Map(Object.entries(rules));
    for (const [id, s] of this.activeSse) {
      const key = `${s.spec.api}.${s.spec.endpoint}`;
      if (s.closed || this.switches.get(key)?.fault !== "network" || before.get(key)?.fault === "network") continue;
      this.emitSse({ kind: "error", error: { tag: "Network", message: "No connection to the server" } }, id);
      this.emitSse({ kind: "closed" }, id);
    }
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

  /**
   * Answers a call the way Gembarq Instancer would (A-48): an answer slower than the endpoint's
   * `timeout` is a `Timeout`, calls that are safe to repeat are tried again after a timeout, a
   * network fault or a 502–504, and any status outside 200–299 is a `Status` error. The same rule
   * answers every try unless it has `times`, so a forced or scripted failure is what the app sees.
   * A `timeout` fault comes at once (or after the rule's `latency_ms`), to keep testing quick.
   */
  /** Calls that wait for their answer. */
  get waiting(): number {
    return this.waitingCalls;
  }
  private waitingCalls = 0;

  async httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    this.waitingCalls++;
    try {
      return await this.answer(spec, signal);
    } finally {
      this.waitingCalls--;
    }
  }

  private async answer(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    this.requestHistory.push(spec);
    let picked = this.selectRule(spec);
    const { forced } = picked;
    const routed = forced || picked.switched ? null : (this.live?.(spec, signal) ?? null);
    if (routed !== null && typeof routed !== "string") return this.liveAnswer(spec, routed, signal);
    const limitMs = spec.timeoutMs > 0 ? spec.timeoutMs : DEFAULT_TIMEOUT_MS;
    const most = canRetry(spec) ? 1 + Math.min(spec.retry?.max ?? 0, MAX_RETRIES) : 1;
    const aborted = (): HttpResponse => {
      this.emit({ kind: "aborted", api: spec.api, endpoint: spec.endpoint });
      return { ok: false, error: { tag: "Network", message: "aborted" } };
    };

    for (let n = 1; ; n++) {
      const way = this.network.next();
      // A call that got lost never reached the server: no row changes and no case is used up.
      const rule = way.lost ? undefined : this.fromCollection(picked.rule, spec);
      if (!way.lost) this.countAnswer(picked);
      const delayMs = (rule?.latency_ms ?? 0) + this.extraLatencyMs + way.delayMs;
      const late = delayMs > limitMs;
      const response: HttpResponse = way.lost ? { ok: false, error: { tag: "Network", message: "No connection to the server" } } : late ? { ok: false, error: { tag: "Timeout" } } : this.ruleToResponse(rule, spec);
      const tries = (rule || way.lost) && isRetryable(response) ? most : n;
      if (await this.pause(Math.min(delayMs, limitMs), signal)) return aborted();
      this.emit({
        kind: "response",
        api: spec.api,
        endpoint: spec.endpoint,
        outcome: way.lost ? "network" : !rule ? "no rule" : late ? "timeout" : (rule.fault ?? rule.status ?? 200),
        latencyMs: Math.min(delayMs, limitMs),
        forced,
        ...(picked.sample ? { sample: true } : {}),
        ...(tries > 1 ? { attempt: { n, of: tries } } : {}),
      });
      if (n >= tries) {
        // An answer kept for the next call waits for one that gets through.
        if (forced && way.lost) this.forceNextResponse(picked.key ?? "*", picked.rule!, true);
        this.emit({ kind: "call", spec, response, tries: n, sample: picked.sample === true, ...(!rule && !way.lost ? { noCase: true } : {}), ...(routed ? { notSent: routed } : {}), ...(picked.place && !way.lost ? { rule: picked.place } : {}), ...(picked.switched && !way.lost ? { switched: true } : {}) });
        return response;
      }
      const backoff = Math.min((spec.retry?.backoffMs ?? 0) * 2 ** (n - 1), MAX_BACKOFF_MS);
      if (await this.pause(backoff, signal)) return aborted();
      if (!forced) picked = this.selectRule(spec);
    }
  }

  private countAnswer({ rule, place }: { readonly rule: MockResponseRule | undefined; readonly place?: MockRulePlace }): void {
    if (rule?.times === undefined || !place) return;
    const at = placeKey(place);
    this.answered.set(at, (this.answered.get(at) ?? 0) + 1);
  }

  /** Whether a rule of the file answers now: switched on, not used up, and for this request. */
  private answersNow(rule: MockResponseRule, place: MockRulePlace, spec: HttpRequestSpec): boolean {
    return rule.off !== true && (rule.times === undefined || (this.answered.get(placeKey(place)) ?? 0) < rule.times) && ruleMatchesRequest(rule, spec);
  }

  /** Passes on what a test server answered. Its timeouts and tries are the real host's. */
  private async liveAnswer(spec: HttpRequestSpec, answer: Promise<HttpResponse>, signal: AbortSignal): Promise<HttpResponse> {
    const { api, endpoint } = spec;
    const started = Date.now();
    const response = await answer;
    if (signal.aborted) {
      this.emit({ kind: "aborted", api, endpoint });
      return { ok: false, error: { tag: "Network", message: "aborted" } };
    }
    const outcome = response.ok
      ? response.status
      : response.error.tag === "Status"
        ? response.error.code
        : response.error.tag === "Timeout"
          ? "timeout"
          : response.error.tag === "Denied"
            ? "denied"
            : "network";
    this.emit({ kind: "response", api, endpoint, outcome, latencyMs: Date.now() - started, forced: false, live: true });
    this.emit({ kind: "call", spec, response, tries: 1, sample: false, live: true });
    return response;
  }

  /** Waits `ms`; resolves `true` at once when `signal` aborts. */
  private pause(ms: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(true);
    if (ms <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const onAbort = () => resolve(true);
      signal.addEventListener("abort", onAbort, { once: true });
      this.scheduleFn(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve(false);
        },
        ms,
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
    const picked = this.selectRule(sseRequestSpec(entry.spec));
    const { rule } = picked;
    const steps: Array<{ delay: number; ev: SseEvent | null }> = [];
    const way = this.network.next();
    if (!way.lost) this.countAnswer(picked);
    steps.push({ delay: way.delayMs, ev: null });
    if (way.lost) {
      steps.push({ delay: 0, ev: { kind: "error", error: { tag: "Network", message: "No connection to the server" } } }, { delay: 0, ev: { kind: "closed" } });
    } else if (rule?.fault) {
      const message = rule.fault_message ?? `Simulated ${rule.fault}`;
      steps.push({
        delay: rule.latency_ms ?? 0,
        ev: {
          kind: "error",
          error: rule.fault === "timeout" ? { tag: "Timeout" } : { tag: "Network", message },
        },
      });
      steps.push({ delay: 0, ev: { kind: "closed" } });
    } else if (rule && rule.status !== undefined && (rule.status < 200 || rule.status > 299)) {
      const body = rule.body ?? "";
      steps.push({ delay: rule.latency_ms ?? 0, ev: { kind: "error", error: { tag: "Status", code: rule.status, body: typeof body === "string" ? body : JSON.stringify(body) } } }, { delay: 0, ev: { kind: "closed" } });
    } else if (rule?.events || rule?.keep_open !== undefined) {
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
      // No rule, or one without messages: the stream opens and waits for injected events.
      steps.push({ delay: rule?.latency_ms ?? 0, ev: { kind: "open" } });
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
    return Promise.resolve((this.contentOf(fileId) ?? "").slice(0, maxBytes));
  }

  private contentOf(fileId: string): string | undefined {
    return this.fileStore.get(fileId)?.content ?? this.folders.file(fileId)?.text ?? this.records.text(fileId)?.text;
  }

  private readonly opened = new Map<string, Uint8Array>();

  /**
   * A packed file comes from the project's `assets` folder. A file handle is one of the mock
   * files when it holds a PDF, the asset its id names (`"id": "asset:wi/a100.pdf"` in a mock
   * answer), or else a made-up document, since Preview downloads nothing (A-56).
   */
  async documentOpen(source: DocumentSource, _signal: AbortSignal): Promise<DocumentInfo> {
    const path = source.kind === "asset" ? source.path : source.fileId.startsWith("asset:") ? source.fileId.slice(6) : null;
    let id: string;
    let bytes: Uint8Array | null;
    let name: string;
    if (path !== null) {
      id = `asset:${path}`;
      name = path.split("/").pop() ?? path;
      bytes = (await this.asset?.(path)) ?? null;
      if (!bytes) throw new Error(`unknown file handle \`${path}\``);
    } else {
      id = (source as { readonly fileId: string }).fileId;
      name = this.fileStore.get(id)?.handle.name ?? this.folders.file(id)?.handle.name ?? "document.pdf";
      const text = this.contentOf(id);
      if (text?.startsWith("%PDF-")) bytes = Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
      else bytes = name.toLowerCase().endsWith(".pdf") ? samplePdf(name) : new TextEncoder().encode(text ?? "");
    }
    this.opened.set(id, bytes);
    return { id, name, size: bytes.length };
  }

  documentRead(id: string, offset: number, length: number, _signal: AbortSignal): Promise<Uint8Array> {
    return Promise.resolve((this.opened.get(id) ?? new Uint8Array()).slice(offset, offset + length));
  }

  async assetUrl(path: string): Promise<string | null> {
    const bytes = await this.asset?.(path);
    return bytes ? pictureUrl(path, bytes) : null;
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

  folderList(spec: FolderListSpec, _signal: AbortSignal): Promise<FolderPage> {
    if (!this.folders.has(spec.folder)) this.folders.seed(spec.folder, sampleFolder(spec.pattern, this.sampleFile), this.startedAt - 60_000);
    return Promise.resolve(this.folders.list(spec));
  }

  folderChoose(folder: string, _signal: AbortSignal): Promise<boolean> {
    return Promise.resolve().then(() => {
      const done = this.folders.choose(folder);
      this.emit({ kind: "folder", detail: done ? `${folder}: the operator points at another folder (Preview shows the same files)` : `${folder}: no other folder chosen` });
      return done;
    });
  }

  folderDefault(folder: string, _signal: AbortSignal): Promise<void> {
    this.folders.useDefault(folder);
    this.emit({ kind: "folder", detail: `${folder}: back to the usual folder` });
    return Promise.resolve();
  }

  folderSave(spec: FolderSaveSpec, _signal: AbortSignal): Promise<FolderSaved> {
    const text = spec.fileId === undefined ? spec.line : this.contentOf(spec.fileId);
    if (text === undefined) return Promise.reject(new Error("the file is not there any more"));
    return Promise.resolve().then(() => {
      const got = this.folders.put(spec, text, this.now());
      const done = got.waiting > 0 ? "kept on this PC until the folder is back:" : spec.fileId === undefined ? "added a line to" : "saved";
      this.emit({ kind: "folder", detail: `${spec.folder}: ${done} ${got.name}` });
      return got;
    });
  }

  folderMake(folder: string, name: string, _signal: AbortSignal): Promise<string> {
    return Promise.resolve().then(() => {
      const got = this.folders.make(folder, name);
      this.emit({ kind: "folder", detail: `${folder}: made the folder ${got}` });
      return got;
    });
  }

  folderCheck(folder: string, _signal: AbortSignal): Promise<FolderState> {
    return Promise.resolve(this.folders.check(folder));
  }

  /** Takes a folder off the made-up network, or brings it back with what was kept for it (A-76). */
  setFolderAway(folder: string, away: boolean): void {
    if (this.folders.isAway(folder) === away) return;
    const arrived = this.folders.setAway(folder, away, this.now());
    const files = arrived.length > 0 ? `, and got ${arrived.join(", ")}` : "";
    this.emit({ kind: "folder", detail: away ? `${folder}: cannot be reached` : `${folder}: can be reached again${files}` });
  }

  fileKeep(name: string, bytes: Uint8Array, mime?: string): FileHandle {
    const pdf = bytes[0] === 0x25 && bytes[1] === 0x50;
    // One character a byte keeps a PDF whole; everything else is text.
    const text = pdf ? Array.from(bytes, (b) => String.fromCharCode(b)).join("") : new TextDecoder().decode(bytes);
    return this.registerVirtualFile(name, text, mime);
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

  private selectRule(spec: HttpRequestSpec): { rule: MockResponseRule | undefined; forced: boolean; switched?: boolean; sample?: boolean; place?: MockRulePlace; key?: string } {
    const exactKey = `${spec.api}.${spec.endpoint}`;
    const apiWild = `${spec.api}.*`;

    // 1. One-shot forced overrides take priority.
    for (const key of [exactKey, apiWild, "*"]) {
      const forced = this.forcedNext.get(key);
      if (forced && forced.length > 0) {
        const idx = forced.findIndex((r) => ruleMatchesRequest(r, spec));
        if (idx >= 0) {
          return { rule: forced.splice(idx, 1)[0], forced: true, key };
        }
      }
    }

    // 2. What the author switched it to for now.
    const switched = this.switches.get(exactKey);
    if (switched) return { rule: switched, forced: false, switched: true };

    // 3. Active scenario rules (exact -> Api.* -> *).
    const scenario = this.scenarioFile.scenarios[this.activeScenario];
    if (scenario) {
      for (const key of [exactKey, apiWild, "*"]) {
        const index = scenario[key]?.findIndex((r, i) => this.answersNow(r, { scenario: this.activeScenario, key, index: i }, spec)) ?? -1;
        if (index >= 0) return { rule: scenario[key]![index], forced: false, place: { scenario: this.activeScenario, key, index } };
      }
    }

    // 4. This scenario has no answer for the endpoint: one made from its type (A-48, A-73). With
    // cases of its own the author decides, so a call that fits none of them stays an error.
    const mentioned = [exactKey, apiWild, "*"].some((k) => scenario?.[k] !== undefined && (scenario[k].length === 0 || scenario[k].some((r) => r.off !== true)));
    const made = mentioned ? undefined : this.sample?.(spec.api, spec.endpoint);
    if (made) return { rule: made, forced: false, sample: true };
    return { rule: undefined, forced: false };
  }

  /** The answer of the made-up REST resource that `rule` names (A-64). */
  private fromCollection(rule: MockResponseRule | undefined, spec: HttpRequestSpec): MockResponseRule | undefined {
    if (rule?.collection === undefined || rule.fault) return rule;
    const c = this.collections.get(rule.collection);
    if (!c) return rule;
    const answer = c.answer(spec);
    if (spec.method !== "GET" && (answer.status ?? 200) < 300) this.emit({ kind: "rows", collection: rule.collection });
    return { latency_ms: rule.latency_ms ?? 0, ...answer };
  }

  private ruleToResponse(rule: MockResponseRule | undefined, spec: HttpRequestSpec): HttpResponse {
    if (!rule) {
      return {
        ok: false,
        error: {
          tag: "Network",
          message: `No case of ${spec.api}.${spec.endpoint} fits this call in the scenario “${this.activeScenario}”`,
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
    const status = rule.status ?? 200;
    if (status < 200 || status > 299) {
      const body = rule.body ?? "";
      return { ok: false, error: { tag: "Status", code: status, body: typeof body === "string" ? body : JSON.stringify(body) } };
    }
    return {
      ok: true,
      status,
      headers: rule.headers ?? {},
      body: rule.body ?? null,
    };
  }
}
