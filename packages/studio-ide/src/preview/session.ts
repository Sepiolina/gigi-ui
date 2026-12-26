import { said } from "../i18n/index.js";
import type { FileHandle, HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import type { IrApp, IrBehavior, IrHandler, IrWidget } from "@gembarq/ir-types";
import type { RuntimeResume } from "@gembarq/runtime-core";
import { MockHost, NETWORKS, type LiveRoute, type MockActivity, type NetworkName, type MockHostOptions, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import {
  GembarqRuntime,
  decodeWireValue,
  makeFileValue,
  type Clock,
  type KeyEventSource,
  type RuntimeValue,
  type TraceEvent,
  type LogCategory,
  type LogEntry,
  type LogLevel,
  type RunHandlerResult,
  type RunStep,
} from "@gembarq/runtime-core";
import { callDetail, type CallDetail } from "./call-detail.js";
import { PausableClock, pausableKeys } from "./pause.js";
import { isNumbered, textProp } from "../model/server-data.js";
import { sampleFile, sampleAnswer } from "./sample-mocks.js";

/**
 * Live Preview session (RFC-001 §8.5): the app's IR running on `GembarqRuntime` with a
 * {@link MockHost}, plus the injection commands of the simulator panel. It runs inside the
 * preview iframe; Studio talks to it through `preview/frame.ts`. Nothing here touches the network:
 * in Live mode (A-52) it asks Studio, and Studio asks the desktop host.
 */

/** What the preview needs to boot. */
export interface PreviewLoad {
  readonly ir: IrApp;
  readonly mocks: MockScenarioFile;
  /** Scenario to start with (default: the first). */
  readonly scenario?: string | undefined;
  /** Start in Live mode (a restart keeps it, A-52). */
  readonly live?: LiveMode | undefined;
  /** The screen to open first (**Play this screen**, A-71); default: the app's start screen. */
  readonly startAt?: string | undefined;
  /** How the network behaves (A-72); default: every answer comes at once. */
  readonly network?: NetworkName | undefined;
  /** Requests that answer another way for now, by `Api.request` (A-74). */
  readonly switches?: Readonly<Record<string, MockResponseRule>> | undefined;
  /** The words over a paused app and on its button, as {@link badge} (A-71). */
  readonly pausedWords?: { readonly title: string; readonly resume: string } | undefined;
  /** Write down what is done as the steps of a test (A-66). */
  readonly record?: boolean | undefined;
  /** What the badge on the app says, in the language of Studio, which the preview's page does not know (A-69). */
  readonly badge?: { readonly mock: string; readonly live: string } | undefined;
}

/** Which calls go to a real test server (A-52). */
export interface LiveMode {
  /** Connections that have a test server; the others stay simulated. */
  readonly apis: readonly string[];
  /** Send requests that can change data too, not only reads. */
  readonly changes: boolean;
}

/** Sends one call to the test server, through Studio. */
export type LiveSend = (spec: HttpRequestSpec, signal: AbortSignal) => Promise<HttpResponse>;

/** Reads a file of the app's `assets` folder, through Studio (A-56). */
export type AssetRead = (path: string) => Promise<Uint8Array | null>;

/** Where a call goes in Live mode. */
export function routeLive(mode: LiveMode, spec: HttpRequestSpec): "send" | "changes" | "files" | "server" {
  if (!mode.apis.includes(spec.api)) return "server";
  if (spec.method !== "GET" && spec.method !== "HEAD" && !mode.changes) return "changes";
  // Files in Preview are made up, and Studio does not download any.
  return spec.responseKind === "file" || (spec.body.kind === "multipart" && spec.body.parts.some((p) => p.kind === "file" || p.kind === "files")) ? "files" : "send";
}

/** A command from the simulator panel. */
export type PreviewCommand =
  /** A barcode scan on the station's scanner (`KeyInput` with a `wedge`), else the app's. */
  | { readonly kind: "scan"; readonly code: string }
  /** A hotkey (`F1`–`F12`, `Escape`, …) on every `KeyInput` that lists it, station first. */
  | { readonly kind: "hotkey"; readonly key: string }
  /** The answer of the next file dialog: mock file names, or `null` for Cancel. */
  | { readonly kind: "next_pick"; readonly names: readonly string[] | null }
  /** Files dropped on the station's first `FileDropZone`. */
  | { readonly kind: "drop"; readonly names: readonly string[] }
  /** The answer of the next Save As dialog. */
  | { readonly kind: "next_save"; readonly outcome: "saved" | "cancelled" }
  /** A file appears in every active folder watch. */
  | { readonly kind: "watch"; readonly name: string }
  /** Takes a folder off the network, or brings it back (A-76). */
  | { readonly kind: "folder"; readonly name: string; readonly away: boolean }
  /** An SSE event on the newest open stream. */
  | { readonly kind: "sse"; readonly event: "message"; readonly data: unknown }
  | { readonly kind: "sse"; readonly event: "error"; readonly message: string }
  | { readonly kind: "sse"; readonly event: "closed" }
  /** Forces the next response of `Api.endpoint` (or `Api.*`, `*`). */
  | { readonly kind: "force"; readonly endpoint: string; readonly rule: MockResponseRule }
  /** Extra latency for every response. */
  | { readonly kind: "latency"; readonly ms: number }
  | { readonly kind: "scenario"; readonly name: string }
  /** A quick, slow, shaky or unplugged network (A-72). */
  | { readonly kind: "network"; readonly name: NetworkName }
  /** All requests that answer another way for now; the others are as usual again (A-74). */
  | { readonly kind: "switches"; readonly rules: Readonly<Record<string, MockResponseRule>> }
  /** The app stands still, with its timers and waiting answers, or goes on (A-71). */
  | { readonly kind: "pause"; readonly on: boolean }
  /** Shows the app in another of its languages (A-68). */
  | { readonly kind: "language"; readonly code: string }
  /** Takes back what the app did to the rows of a made-up REST resource (A-73). */
  | { readonly kind: "reset_rows"; readonly name: string }
  /** Turns Live mode on, changes it, or turns it off (`null`) (A-52). */
  | { readonly kind: "live"; readonly mode: LiveMode | null }
  /** Adds a mock file (files pick and drop by name; the first with a name wins). */
  | { readonly kind: "add_file"; readonly name: string; readonly text: string }
  /**
   * Runs one event of the sheet (Studio's ▶, A-41): handler `index` of the app (`scope` `null`)
   * or of the named screen. `binders` are typed text, one per binder of the trigger.
   */
  | {
      readonly kind: "run_event";
      readonly scope: string | null;
      readonly index: number;
      readonly binders: readonly string[];
    };

/** One row of the runtime trace (the Timeline's engine details, A-40). */
export interface TraceRow {
  readonly seq: number;
  /** Milliseconds since the preview started. */
  readonly t: number;
  /** `runtime` (`GembarqRuntime` trace) or `mock` (simulator activity). */
  readonly source: "runtime" | "mock";
  readonly kind: string;
  readonly detail: string;
}

/** The made-up data as the running app has changed it (A-73). */
export interface DataNow {
  /** Rows of each made-up REST resource. */
  readonly rows: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
  /** Rows of each record file, oldest first. */
  readonly records: Readonly<Record<string, readonly unknown[]>>;
}

/** What the simulator panel shows next to the preview. */
export interface PreviewStatus {
  readonly station: string | null;
  readonly busy: boolean;
  /** The languages of the app, and the one it shows (A-68). */
  readonly languages: readonly string[];
  readonly language: string;
  readonly scenario: string;
  readonly scenarios: readonly string[];
  readonly latencyMs: number;
  readonly network: NetworkName;
  readonly paused: boolean;
  /** `station:scanner`, `app:app_keys`: where a scan goes, best first. */
  readonly scanTargets: readonly string[];
  /** Keys some `KeyInput` in scope listens for. */
  readonly hotkeys: readonly string[];
  readonly dropZones: readonly string[];
  readonly files: readonly string[];
  readonly streams: readonly string[];
  readonly watches: readonly string[];
  /** Folders of the screen and the app, and what waits on the PC for them (A-76). */
  readonly folders: readonly { readonly name: string; readonly away: boolean; readonly waiting: number }[];
  readonly audio: readonly string[];
  /** Live mode, or `null` while everything is simulated (A-52). */
  readonly live: LiveMode | null;
}

const KEY_NAMES = [
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  "Escape",
  "Enter",
] as const;

/** Keys the hotkey buttons offer (RFC-001 §8.5). */
export const PREVIEW_KEYS: readonly string[] = KEY_NAMES;

function keyValue(variant: string): RuntimeValue {
  return { $kind: "builtin_enum", enumName: "Key", variant } as unknown as RuntimeValue;
}

/** Config values for the preview: the mocks file's `config`, the defaults, then placeholders. */
export function previewConfig(
  ir: IrApp,
  given: Readonly<Record<string, unknown>> = {},
): { values: Record<string, RuntimeValue>; errors: string[] } {
  const values: Record<string, RuntimeValue> = {};
  const errors: string[] = [];
  for (const c of ir.config) {
    if (c.key in given) {
      const res = decodeWireValue(given[c.key], c.ty, ir, null, `config.${c.key}`);
      if (res.ok) values[c.key] = res.value;
      else errors.push(res.message);
    } else if (c.default == null) {
      // Required at boot on a PC; any value works with the mock host.
      const k = c.ty.k;
      values[c.key] =
        k === "string" ? `mock://${c.key}` : k === "bool" ? false : k === "opt" ? null : 0;
    }
  }
  return { values, errors };
}

function walk(ws: readonly IrWidget[], out: IrWidget[] = []): IrWidget[] {
  for (const w of ws) {
    out.push(w);
    walk(w.children, out);
  }
  return out;
}

/** One line of the preview's log (A-38): the author's `log.*` lines and the runtime's own. */
export interface LogRow {
  readonly seq: number;
  /** Milliseconds since the preview started. */
  readonly t: number;
  readonly level: LogLevel;
  readonly category: LogCategory;
  readonly msg: string;
  readonly fields: Readonly<Record<string, unknown>>;
  /** The call an API line is about ({@link CallDetail.id}, A-50). */
  readonly call?: number;
}

/**
 * What the last run of one event did (A-50). Spans are byte offsets in the source the app was
 * built from.
 */
export interface EventRun {
  readonly event: readonly [number, number];
  /** Runs of this event since the app started or took an edit. */
  readonly times: number;
  /** Start and end of each action that ran, and the branch or answer it took (`-1` for none). */
  readonly steps: readonly (readonly [from: number, to: number, part: number])[];
}

/** The app as **Play this screen** runs it: `screen` opens first. A name that is gone changes nothing. */
function startingAt(ir: IrApp, screen: string | undefined): IrApp {
  const at = screen === undefined ? -1 : ir.stations.findIndex((s) => s.name === screen);
  return at < 0 ? ir : { ...ir, app: { ...ir.app, start_station: at } };
}

/** What the scanner, the keys and the servers send: nothing gets to an app that is paused. */
const NEEDS_RUNNING: ReadonlySet<PreviewCommand["kind"]> = new Set(["scan", "hotkey", "drop", "watch", "sse", "run_event"]);

/** Calls whose details are kept. */
const KEEP_CALLS = 200;

/** The preview logs every level; the Timeline filters. */
const PREVIEW_LOG_LEVELS = { app: "debug", screen: "debug", event: "debug", api: "debug" } as const;

export class PreviewSession {
  /** Replaced by {@link apply}: render it again after an edit. */
  runtime: GembarqRuntime;
  readonly host: MockHost;
  configErrors: readonly string[];
  /** The app and mocks running now ({@link apply} replaces them). */
  load: PreviewLoad;
  private readonly rows: TraceRow[] = [];
  private readonly traceListeners = new Set<(r: TraceRow) => void>();
  private readonly logRows: LogRow[] = [];
  private readonly logListeners = new Set<(r: LogRow) => void>();
  private readonly changeListeners = new Set<() => void>();
  private readonly callList: CallDetail[] = [];
  private readonly callListeners = new Set<(c: CallDetail) => void>();
  private nextCall = 1;
  /** Call numbers by the current runtime's request number. */
  private readonly callOf = new Map<number, number>();
  private readonly runs = new Map<string, { runId: number; event: readonly [number, number]; times: number; steps: Map<string, readonly [number, number, number]> }>();
  private runsVersion = 0;
  private dataVersion = 1;
  private readonly unsub: Array<() => void> = [];
  /** Listeners on the current runtime (replaced with it). */
  private runtimeUnsub: Array<() => void> = [];
  private readonly t0: number;
  private latencyMs = 0;
  private network: NetworkName;
  private readonly clock: PausableClock;
  /** Told when the app is paused or goes on, for the page around it (A-71). */
  onPause: ((paused: boolean) => void) | null = null;
  private live: LiveMode | null;
  /** Told when Live mode changes, for the badge over the app (A-52). */
  onLive: ((mode: LiveMode | null) => void) | null = null;
  private readonly keySource: KeyEventSource | undefined;

  constructor(
    load: PreviewLoad,
    opts: {
      readonly keySource?: KeyEventSource;
      readonly clock?: Clock;
      /** Waits for the simulator's delays; an app test uses its own clock (A-66). */
      readonly schedule?: MockHostOptions["schedule"];
      readonly sendLive?: LiveSend;
      readonly asset?: AssetRead;
    } = {},
  ) {
    this.load = load;
    const clock = new PausableClock(opts.clock);
    this.clock = clock;
    this.keySource = opts.keySource ? pausableKeys(opts.keySource, clock) : undefined;
    const send = opts.sendLive;
    this.live = send ? (load.live ?? null) : null;
    const route: LiveRoute = (spec, signal) => {
      if (!this.live || !send) return null;
      const to = routeLive(this.live, spec);
      return to === "send" ? send(spec, signal).then((r) => clock.running().then(() => r)) : to;
    };
    this.host = new MockHost({
      scenarioFile: load.mocks,
      ...(load.scenario !== undefined && Object.hasOwn(load.mocks.scenarios, load.scenario)
        ? { initialScenario: load.scenario }
        : {}),
      sample: (api, endpoint) => sampleAnswer(this.load.ir, api, endpoint),
      sampleFile: (name) => sampleFile(this.load.ir, name),
      numbered: (name) => isNumbered(this.load.ir, this.load.mocks, name),
      schedule: opts.schedule ?? ((fn, ms, signal) => void clock.setTimeout(fn, ms, signal)),
      now: () => clock.now(),
      ...(send ? { live: route } : {}),
      ...(opts.asset ? { asset: opts.asset } : {}),
    });
    this.network = load.network ?? "instant";
    this.host.setNetwork(NETWORKS[this.network]);
    if (load.switches) this.host.setSwitches(load.switches);
    const made = this.makeRuntime(load);
    this.runtime = made.runtime;
    this.configErrors = made.errors;
    this.t0 = this.runtime.clock.now();
    this.unsub.push(this.host.onActivity((a) => this.pushMock(a)));
  }

  private makeRuntime(
    load: PreviewLoad,
    resume?: RuntimeResume,
  ): { runtime: GembarqRuntime; errors: string[] } {
    const { values, errors } = previewConfig(load.ir, load.mocks.config);
    const runtime = new GembarqRuntime({
      ir: startingAt(load.ir, load.startAt),
      host: this.host,
      config: values,
      ...(this.keySource ? { keySource: this.keySource } : {}),
      clock: this.clock,
      ...(resume ? { resume } : {}),
      logLevels: PREVIEW_LOG_LEVELS,
    });
    this.runtimeUnsub = [
      runtime.trace.onRecord((e) => this.push("runtime", e)),
      runtime.logger.onEntry((e) => this.pushLog(e)),
      runtime.onStep((s) => this.pushStep(s)),
      runtime.onFlush(() => this.changed()),
    ];
    return { runtime, errors };
  }

  start(): void {
    this.runtime.start();
    this.changed();
  }

  /**
   * Applies an edit without a restart (A-41): the new app takes over on the same screen with the
   * values that still fit. Running events stop; the mock host (files, scenario, latency) stays.
   * Rows keep counting, so the Timeline reads on. An edit of the servers alone leaves an app that
   * waits for an answer as it is: that call would be gone without a word (A-73).
   */
  apply(load: PreviewLoad): void {
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const goesOn = this.host.waiting > 0 && same(load.mocks.config, this.load.mocks.config) && same(load.ir, this.load.ir);
    if (goesOn) {
      this.loadServers(load);
      return this.changed();
    }
    const keep = this.runtime.snapshotState();
    for (const u of this.runtimeUnsub.splice(0)) u();
    this.runtime.dispose();
    this.loadServers(load);
    this.callOf.clear();
    this.runs.clear();
    this.runsVersion++;
    const made = this.makeRuntime(load, keep);
    this.runtime = made.runtime;
    this.configErrors = made.errors;
    this.runtime.start();
    this.changed();
  }

  /** The made-up servers and their data after an edit, in the same scenario. */
  private loadServers(load: PreviewLoad): void {
    const scenario = this.host.currentScenario;
    this.host.loadScenarioFile(
      load.mocks,
      Object.hasOwn(load.mocks.scenarios, scenario) ? scenario : undefined,
    );
    this.dataVersion++;
    const known = new Set(this.host.listFiles().map((f) => f.name));
    for (const [name, text] of Object.entries(load.mocks.files ?? {})) {
      if (!known.has(name)) this.host.registerVirtualFile(name, text);
    }
    this.load = load;
  }

  dispose(): void {
    for (const u of this.unsub.splice(0)) u();
    for (const u of this.runtimeUnsub.splice(0)) u();
    this.runtime.dispose();
  }

  /** Trace rows so far. */
  trace(): readonly TraceRow[] {
    return this.rows;
  }

  onTrace(listener: (r: TraceRow) => void): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  /** Log rows so far. */
  log(): readonly LogRow[] {
    return this.logRows;
  }

  onLog(listener: (r: LogRow) => void): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  /** The newest calls with what was sent and what came back. */
  calls(): readonly CallDetail[] {
    return this.callList;
  }

  onCall(listener: (c: CallDetail) => void): () => void {
    this.callListeners.add(listener);
    return () => this.callListeners.delete(listener);
  }

  /** What the last run of each event did, and a number that changes with it. */
  eventRuns(): { readonly version: number; readonly runs: readonly EventRun[] } {
    return { version: this.runsVersion, runs: [...this.runs.values()].map((r) => ({ event: r.event, times: r.times, steps: [...r.steps.values()] })) };
  }

  /** The made-up data as it is now, and a number that changes with it. */
  dataNow(): { readonly version: number; readonly data: () => DataNow } {
    return {
      version: this.dataVersion,
      data: () => ({ rows: this.host.collectionRows(), records: Object.fromEntries(this.host.records.fileNames().map((f) => [f, this.host.records.rows(f)])) }),
    };
  }

  private pushStep(s: RunStep): void {
    const key = s.event.join("-");
    let r = this.runs.get(key);
    if (!r || s.action === null) {
      r = { runId: s.runId, event: s.event, times: (r?.times ?? 0) + 1, steps: new Map() };
      this.runs.set(key, r);
    }
    // A run that was restarted may still end a step: only the newest one counts.
    if (s.runId === r.runId && s.action) {
      const step = [s.action[0], s.action[1], s.part ?? -1] as const;
      r.steps.set(step.join("-"), step);
    }
    this.runsVersion++;
    this.changed();
  }

  private pushLog(e: LogEntry): void {
    const call = e.req === undefined ? undefined : this.callOf.get(e.req);
    const row: LogRow = {
      seq: this.logRows.length,
      t: Math.max(0, e.t - this.t0),
      level: e.level,
      category: e.category,
      msg: e.msg,
      fields: e.fields,
      ...(call !== undefined ? { call } : {}),
    };
    this.logRows.push(row);
    for (const l of this.logListeners) l(row);
  }

  /** Called when the status may have changed (coalesce before reading it). */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private changed(): void {
    for (const l of this.changeListeners) l();
  }

  private push(source: TraceRow["source"], e: Pick<TraceEvent, "kind" | "detail">): void {
    const row: TraceRow = {
      seq: this.rows.length,
      t: Math.max(0, this.runtime.clock.now() - this.t0),
      source,
      kind: e.kind,
      detail: e.detail,
    };
    this.rows.push(row);
    for (const l of this.traceListeners) l(row);
    this.changed();
  }

  private pushMock(a: MockActivity): void {
    switch (a.kind) {
      case "response":
        this.push("mock", {
          kind: "mock:response",
          detail: `${a.api}.${a.endpoint} → ${a.outcome}${a.latencyMs ? ` after ${a.latencyMs} ms` : ""}${a.attempt ? `, try ${a.attempt.n} of ${a.attempt.of}` : ""}${a.forced ? " (forced)" : ""}${a.live ? " (test server)" : ""}${a.sample ? " (sample answer: no scenario mentions this call)" : ""}`,
        });
        break;
      case "call": {
        const c = callDetail(this.nextCall++, a.spec, a.response, a.tries, a.sample, { live: a.live, notSent: a.notSent, rule: a.rule, noCase: a.noCase, switched: a.switched });
        this.callOf.set(a.spec.reqId, c.id);
        this.callList.push(c);
        if (this.callList.length > KEEP_CALLS) this.callList.shift();
        for (const l of this.callListeners) l(c);
        break;
      }
      case "aborted":
        this.push("mock", { kind: "mock:aborted", detail: `${a.api}.${a.endpoint}` });
        break;
      case "sse":
        this.push("mock", { kind: "mock:sse", detail: `${a.api}.${a.endpoint} ${a.event}` });
        break;
      case "dialog":
        this.push("mock", { kind: "mock:dialog", detail: a.detail });
        break;
      case "folder":
        this.push("mock", { kind: "mock:folder", detail: a.detail });
        break;
      case "rows":
        this.dataVersion++;
        this.changed();
        break;
      case "records":
        this.dataVersion++;
        this.push("mock", { kind: "mock:records", detail: a.detail });
        break;
    }
  }

  private station() {
    return this.runtime.getCurrentStationDef();
  }

  /** `[scope, behavior]` pairs in scope, station first. */
  private behaviors(kind: string): Array<{ scope: "station" | "app"; b: IrBehavior }> {
    const st = this.station();
    return [
      ...(st?.behaviors ?? []).filter((b) => b.kind === kind).map((b) => ({ scope: "station" as const, b })),
      ...this.load.ir.app_scope.behaviors
        .filter((b) => b.kind === kind)
        .map((b) => ({ scope: "app" as const, b })),
    ];
  }

  private hotkeysOf(b: IrBehavior): string[] {
    const e = b.props["hotkeys"];
    if (!e) return [];
    try {
      const v = this.runtime.evalPureExpr(e);
      return Array.isArray(v)
        ? v.map((k) => (k as { variant?: string }).variant).filter((k): k is string => !!k)
        : [];
    } catch {
      return [];
    }
  }

  private dropZoneWidgets(): IrWidget[] {
    return walk(this.station()?.layout ?? []).filter((w) => w.kind === "FileDropZone");
  }

  status(): PreviewStatus {
    const keyInputs = this.behaviors("KeyInput");
    const hotkeys = new Set<string>();
    for (const { b } of keyInputs) for (const k of this.hotkeysOf(b)) hotkeys.add(k);
    return {
      station: this.runtime.currentStationName,
      busy: this.runtime.isBusy,
      languages: this.runtime.languages,
      language: this.runtime.language,
      scenario: this.host.currentScenario,
      scenarios: this.host.listScenarios(),
      latencyMs: this.latencyMs,
      network: this.network,
      paused: this.clock.paused,
      scanTargets: keyInputs.filter(({ b }) => "wedge" in b.props).map(({ scope, b }) => `${scope}:${b.name}`),
      hotkeys: KEY_NAMES.filter((k) => hotkeys.has(k)),
      dropZones: this.dropZoneWidgets().map((w) => w.name ?? `#${w.id}`),
      files: this.host.listFiles().map((f) => f.name),
      streams: this.host.openStreams().map((s) => s.label),
      watches: this.host.openWatches().map((w) => w.label),
      folders: this.folderNames().map((name) => ({ name, away: this.host.folders.isAway(name), waiting: this.host.folders.check(name).waiting })),
      audio: [...this.host.audioCues],
      live: this.live,
    };
  }

  /** The folders that the screen and the app use, by the names that PCs know. */
  private folderNames(): string[] {
    const names = this.behaviors("Folder").map(({ b }) => textProp(b, "folder"));
    return [...new Set(names)].filter((n) => n !== null);
  }

  /** Typed text → the value a trigger's binder gets. */
  private binderValue(trigger: IrHandler["trigger"], i: number, text: string): RuntimeValue {
    if (trigger.kind === "app_behavior" || trigger.kind === "station_behavior") {
      const defs = trigger.kind === "app_behavior" ? this.load.ir.app_scope.behaviors : (this.station()?.behaviors ?? []);
      const b = defs[trigger.behavior];
      if (b?.kind === "KeyInput" && trigger.event === "hotkey" && i === 0) return keyValue(text.trim());
      if (b?.kind === "KeyInput" || b?.kind === "Timer") return text;
    }
    if (trigger.kind === "widget" && trigger.event === "dropped" && i === 0) {
      const names = text.split(",").map((n) => n.trim()).filter(Boolean);
      return names.map((n) => makeFileValue(this.file(n))) as unknown as RuntimeValue;
    }
    if (trigger.kind === "widget" && (trigger.event === "picked" || trigger.event === "file_opened") && i === 0) return makeFileValue(this.file(text.trim()));
    const t = text.trim();
    if (t === "") return null;
    try {
      return JSON.parse(t) as RuntimeValue;
    } catch {
      return text;
    }
  }

  private runEvent(scope: string | null, index: number, binders: readonly string[]): string | null {
    const here = this.runtime.currentStationName;
    if (scope !== null && scope !== here) {
      return here ? said("The preview shows {1}. Open {2} there first, then run this event.", here, scope) : said("The preview shows no screen. Open {1} there first, then run this event.", scope);
    }
    const handlers = scope === null ? this.load.ir.app_scope.handlers : (this.station()?.handlers ?? []);
    const h = handlers[index];
    if (!h) return said("This event is not in the running app. Apply your edits first.");
    const values = h.binders.map((_, i) => this.binderValue(h.trigger, i, binders[i] ?? ""));
    this.push("mock", { kind: "inject", detail: `run event ${h.label ?? `#${index}`} of ${scope ?? "the app"}` });
    const res: RunHandlerResult = this.runtime.runHandler(scope === null ? "app" : "station", h.id, values);
    if (res === "conditions") return said("It did not run: its conditions are not met.");
    if (res === "not_here") return said("This event is not running right now.");
    return null;
  }

  private file(name: string): FileHandle {
    return this.host.listFiles().find((f) => f.name === name) ?? this.host.folders.named(name) ?? this.host.registerVirtualFile(name, "");
  }

  /** Stands around every simulator command while a test is recorded (A-66). */
  aroundCommand: ((cmd: PreviewCommand, go: () => string | null) => string | null) | null = null;

  /** Runs a simulator command. Returns why nothing happened, or `null`. */
  run(cmd: PreviewCommand): string | null {
    const go = (): string | null => this.runCommand(cmd);
    return this.aroundCommand ? this.aroundCommand(cmd, go) : go();
  }

  private runCommand(cmd: PreviewCommand): string | null {
    const note = (detail: string) => this.push("mock", { kind: "inject", detail });
    if (this.clock.paused && NEEDS_RUNNING.has(cmd.kind)) return said("The app is paused. Let it go on first.");
    switch (cmd.kind) {
      case "scan": {
        const target = this.behaviors("KeyInput").find(({ b }) => "wedge" in b.props);
        if (!target) return said("No scanner (KeyInput with a wedge) in this station or the app.");
        note(`scan ${JSON.stringify(cmd.code)} → ${target.scope}:${target.b.name}`);
        this.runtime.emitBehaviorEvent(target.scope, target.b.name, "scan", [cmd.code]);
        return null;
      }
      case "hotkey": {
        const targets = this.behaviors("KeyInput").filter(({ b }) => this.hotkeysOf(b).includes(cmd.key));
        if (targets.length === 0) return said("Nothing listens for {1} here.", cmd.key);
        note(`hotkey ${cmd.key} → ${targets.map((t) => `${t.scope}:${t.b.name}`).join(", ")}`);
        for (const { scope, b } of targets) {
          this.runtime.emitBehaviorEvent(scope, b.name, "hotkey", [keyValue(cmd.key)]);
        }
        return null;
      }
      case "next_pick":
        this.host.setNextDialogFiles(cmd.names ? cmd.names.map((n) => this.file(n)) : null);
        note(cmd.names ? `next file pick → ${cmd.names.join(", ")}` : "next file pick → cancel");
        return null;
      case "drop": {
        const zone = this.dropZoneWidgets()[0];
        if (!zone) return said("No FileDropZone in this station.");
        const files = cmd.names.map((n) => makeFileValue(this.file(n)));
        note(`drop ${cmd.names.join(", ")} → ${zone.name ?? `#${zone.id}`}`);
        this.runtime.emitWidgetEvent(zone.id, "dropped", [files as unknown as RuntimeValue]);
        return null;
      }
      case "next_save":
        this.host.setNextSaveOutcome(
          cmd.outcome === "saved" ? { tag: "Saved", name: "" } : { tag: "Cancelled" },
        );
        note(`next Save As → ${cmd.outcome}`);
        return null;
      case "folder":
        if (!this.folderNames().includes(cmd.name)) return said("This screen does not use a folder “{1}”.", cmd.name);
        this.host.setFolderAway(cmd.name, cmd.away);
        return null;
      case "watch": {
        const n = this.host.emitWatch({ kind: "file_ready", file: this.file(cmd.name) });
        if (n === 0) return said("No folder watch is active.");
        note(`watch file_ready ${cmd.name}`);
        return null;
      }
      case "sse": {
        const open = this.host.openStreams();
        const last = open.at(-1);
        if (!last) return said("No SSE stream is open.");
        note(`sse ${cmd.event} → ${last.label}`);
        this.host.emitSse(
          cmd.event === "message"
            ? { kind: "message", data: cmd.data }
            : cmd.event === "error"
              ? { kind: "error", error: { tag: "Network", message: cmd.message } }
              : { kind: "closed" },
          last.id,
        );
        return null;
      }
      case "force":
        this.host.forceNextResponse(cmd.endpoint, cmd.rule);
        note(`next ${cmd.endpoint} → ${cmd.rule.fault ?? cmd.rule.status ?? 200}`);
        return null;
      case "latency":
        this.latencyMs = Math.max(0, Math.round(cmd.ms));
        this.host.setExtraLatencyMs(this.latencyMs);
        note(`extra latency ${this.latencyMs} ms`);
        return null;
      case "scenario":
        if (!cmd.name || !this.host.listScenarios().includes(cmd.name)) return said("Unknown scenario {1}.", cmd.name);
        this.host.setScenario(cmd.name);
        note(`scenario ${cmd.name}`);
        return null;
      case "network":
        this.network = cmd.name;
        this.host.setNetwork(NETWORKS[cmd.name]);
        note(`network ${cmd.name}`);
        return null;
      case "switches":
        this.host.setSwitches(cmd.rules);
        note(`switched ${Object.keys(cmd.rules).join(", ") || "nothing"}`);
        return null;
      case "pause":
        if (cmd.on === this.clock.paused) return null;
        note(cmd.on ? "paused" : "goes on");
        if (cmd.on) this.clock.pause();
        else this.clock.resume();
        this.onPause?.(cmd.on);
        return null;
      case "language":
        this.runtime.setLanguage(cmd.code);
        return null;
      case "reset_rows":
        this.host.resetCollection(cmd.name);
        note(`rows ${cmd.name} start again`);
        return null;
      case "live":
        this.live = cmd.mode;
        this.onLive?.(cmd.mode);
        note(cmd.mode ? `live: ${cmd.mode.apis.join(", ")} (${cmd.mode.changes ? "reads and changes" : "reads only"})` : "live off");
        return null;
      case "add_file": {
        this.host.registerVirtualFile(cmd.name, cmd.text);
        note(`file ${cmd.name} (${cmd.text.length} bytes)`);
        return null;
      }
      case "run_event":
        return this.runEvent(cmd.scope, cmd.index, cmd.binders);
    }
  }
}
