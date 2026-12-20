import type {
  HostBridge,
  HttpAuthSpec,
  HttpBodySpec,
  HttpRequestSpec,
  HttpResponseKind,
} from "@gembarq/host-bridge";
import type {
  IrAction,
  IrApi,
  IrApp,
  IrBehavior,
  IrBehaviorScope,
  IrCondition,
  IrEndpoint,
  IrExpr,
  IrHandler,
  IrPlace,
  IrScopeRef,
  IrStation,
  IrTrigger,
  IrWidget,
} from "@gembarq/ir-types";
import {
  BehaviorRegistry,
  type BehaviorInstance,
  type KeyEventSource,
  type WidgetAccess,
} from "./behavior.js";
import { createDefaultBehaviorRegistry } from "./behaviors/index.js";
import type { FlowConfirmResult, FlowStepInfo, WidgetInteraction } from "./behaviors/input-flow.js";
import { SystemClock, type Clock } from "./clock.js";
import { evalExpr, extendEvalEnv, matchPattern, type EvalEnv } from "./eval.js";
import { RuntimeLogger, type LogLevels } from "./logger.js";
import { linkSignal } from "./signal.js";
import { formatTraceValue, TraceLog } from "./trace.js";
import {
  assertSafeInt,
  decodeWireValue,
  deepClone,
  deepEqual,
  encodeWireValue,
  formatValue,
  httpErrorToValue,
  isBuiltinEnumValue,
  isFileValue,
  isRecordValue,
  makeErr,
  makeOk,
  makeTagged,
  RuntimeFault,
  sameShape,
  type RuntimeValue,
} from "./value.js";

/** Maximum allowed post-segment `change` trigger cascade depth (RFC-001 §9.6). */
export const MAX_CHANGE_CASCADE_DEPTH = 32;

/** Toast notification emitted by `toast.info/success/warn/error` or runtime faults. */
export interface ToastMessage {
  readonly id: number;
  readonly severity: "info" | "success" | "warn" | "error";
  readonly text: string;
  readonly timestamp: number;
}

/** Evaluated widget snapshot returned to renderers (`@gembarq/runtime-svelte`). */
export interface EvaluatedWidget {
  readonly id: number;
  readonly kind: string;
  readonly name: string | null;
  readonly props: Readonly<Record<string, RuntimeValue>>;
  readonly binds: Readonly<Record<string, IrPlace>>;
  readonly children: readonly EvaluatedWidget[];
}

/** Options for constructing [`GembarqRuntime`]. */
export interface RuntimeOptions {
  readonly ir: IrApp;
  readonly host: HostBridge;
  readonly clock?: Clock;
  readonly config?: Readonly<Record<string, RuntimeValue>>;
  readonly behaviors?: BehaviorRegistry;
  readonly keySource?: KeyEventSource;
  readonly trace?: TraceLog;
  /** Log levels per category (A-38); the Station sends them at boot. Default: `info`. */
  readonly logLevels?: LogLevels;
  /**
   * Carry on from an earlier run of the same app after an edit (A-41): the start events do not
   * fire again, the named screen opens without its `enter` event, and kept values replace the
   * initial ones where the field still exists with the same shape.
   */
  readonly resume?: RuntimeResume;
}

/** What {@link GembarqRuntime.snapshotState} keeps across an edit (A-41). */
export interface RuntimeResume {
  /** The screen that was open, by name. */
  readonly station: string | null;
  readonly globals: Readonly<Record<string, RuntimeValue>>;
  readonly locals: Readonly<Record<string, RuntimeValue>>;
}

/** What {@link GembarqRuntime.runHandler} did (A-41). */
export type RunHandlerResult = "started" | "conditions" | "not_here";

type ScopeState = "active" | "exiting" | "disposed";

interface HandlerRuntimeState {
  readonly scopeKind: "app" | "station";
  readonly handler: IrHandler;
  /** The event in words for logs (`sign_in.click`, `Login.enter`). */
  readonly eventName: string;
  activeRun: RunContext | null;
  readonly queue: QueuedTrigger[];
}

interface QueuedTrigger {
  readonly binders: readonly RuntimeValue[];
  readonly guardBindings: ReadonlyMap<string, RuntimeValue>;
  readonly cascadeDepth: number;
}

interface ScopeRuntime {
  readonly kind: "app" | "station";
  readonly scopeId: string;
  readonly epoch: number;
  readonly stationId: number | null;
  readonly stationDef: IrStation | null;
  readonly controller: AbortController;
  readonly unlinkParent: () => void;
  state: ScopeState;
  locals: RuntimeValue[];
  readonly behaviors: Map<number, BehaviorInstance>;
  readonly handlerStates: Map<number, HandlerRuntimeState>;
}

interface RunContext {
  readonly runId: number;
  readonly scope: ScopeRuntime;
  readonly handlerState: HandlerRuntimeState;
  readonly controller: AbortController;
  readonly unlinkScope: () => void;
  readonly cascadeDepth: number;
  readonly inAppError: boolean;
  /** Clock time the run started, for the event log. */
  readonly startedAt: number;
  segmentWrites: Map<string, SegmentWriteRecord>;
}

interface SegmentWriteRecord {
  readonly place: IrPlace;
  readonly epoch: number;
  readonly oldValue: RuntimeValue;
}

type TriggerEvent =
  | { readonly kind: "app_lifecycle"; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "station_lifecycle"; readonly stationId: number; readonly epoch: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "change"; readonly place: IrPlace; readonly epoch: number; readonly oldValue: RuntimeValue; readonly newValue: RuntimeValue; readonly cascadeDepth: number }
  | { readonly kind: "app_behavior"; readonly behavior: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "station_behavior"; readonly stationId: number; readonly epoch: number; readonly behavior: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "widget"; readonly stationId: number; readonly epoch: number; readonly widget: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number };

type StepOutcome =
  | { readonly kind: "continue" }
  | { readonly kind: "stop" }
  | { readonly kind: "goto"; readonly stationId: number }
  | { readonly kind: "aborted" };

function isPromise<T>(val: T | Promise<T>): val is Promise<T> {
  return typeof val === "object" && val !== null && typeof (val as Promise<T>).then === "function";
}

function placeKey(place: IrPlace, epoch: number): string {
  const prefix = place.scope === "global" ? `g:${place.slot}` : `l:${epoch}:${place.slot}`;
  return place.fields.length > 0 ? `${prefix}.${place.fields.join(".")}` : prefix;
}

/**
 * Core framework-agnostic event-sheet runtime engine (RFC-001 §9).
 *
 * Manages app & station scopes, monotonic epochs, linked `AbortController`s, deterministic
 * trigger dispatch, concurrency policies (`drop_if_busy`, `queue`, `cancel_previous`),
 * coalesced `change` triggers, and atomic 9-step station transitions.
 */
export class GembarqRuntime {
  readonly ir: IrApp;
  readonly host: HostBridge;
  readonly clock: Clock;
  readonly trace: TraceLog;
  readonly behaviors: BehaviorRegistry;
  /** Log entries of the app and the runtime (A-38). */
  readonly logger: RuntimeLogger;
  private readonly keySource: KeyEventSource | undefined;

  private readonly configValues: RuntimeValue[] = [];
  private readonly globalValues: RuntimeValue[] = [];
  private readonly flushListeners = new Set<() => void>();
  private readonly toastListeners = new Set<(toast: ToastMessage) => void>();
  readonly toasts: ToastMessage[] = [];

  private appScope: ScopeRuntime | null = null;
  private stationScope: ScopeRuntime | null = null;
  private nextEpoch = 0;
  private nextRunId = 1;
  private nextReqId = 1;
  private nextToastId = 1;
  private started = false;
  private disposed = false;

  /** Pending request to move keyboard focus to a widget of the active station (A-31). */
  private focusRequest: { readonly widget: number; readonly epoch: number } | null = null;
  private readonly patternCache = new Map<string, RegExp | null>();

  private readonly triggerFifo: TriggerEvent[] = [];
  private drainingFifo = false;
  private readonly inFlightRuns = new Set<Promise<void>>();
  private readonly resume: RuntimeResume | undefined;

  constructor(options: RuntimeOptions) {
    this.ir = options.ir;
    this.host = options.host;
    this.clock = options.clock ?? new SystemClock();
    this.trace = options.trace ?? new TraceLog();
    this.behaviors = options.behaviors ?? createDefaultBehaviorRegistry();
    this.keySource = options.keySource;
    this.resume = options.resume;
    this.logger = new RuntimeLogger(this.host, this.clock, options.logLevels ?? {}, { app: this.ir.app.name });

    const providedConfig = options.config ?? {};
    const bootstrapEnv = this.makePureEnv(null, new Map());
    for (const cfg of this.ir.config) {
      if (cfg.key in providedConfig) {
        this.configValues[cfg.slot] = deepClone(providedConfig[cfg.key]!);
      } else if (cfg.default != null) {
        this.configValues[cfg.slot] = evalExpr(cfg.default, bootstrapEnv);
      } else {
        this.configValues[cfg.slot] = null;
      }
    }
  }

  /** Boots the application: opens `AppScope`, initializes globals, fires `app.start`, enters `start_station`. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;

    const appController = new AbortController();
    this.host.scopeOpen("app");
    this.trace.record(this.clock.now(), "scope:open", "app epoch=0");

    // Initialize globals in declaration order.
    const initEnv = this.makePureEnv(null, new Map());
    for (const g of this.ir.globals) {
      this.globalValues[g.slot] = deepClone(evalExpr(g.init, initEnv));
    }
    const resume = this.resume;
    if (resume) {
      for (const g of this.ir.globals) {
        if (g.name in resume.globals && sameShape(resume.globals[g.name]!, this.globalValues[g.slot]!)) {
          this.globalValues[g.slot] = deepClone(resume.globals[g.name]!);
        }
      }
    }

    const appScope: ScopeRuntime = {
      kind: "app",
      scopeId: "app",
      epoch: 0,
      stationId: null,
      stationDef: null,
      controller: appController,
      unlinkParent: () => {},
      state: "active",
      locals: [],
      behaviors: new Map(),
      handlerStates: new Map(),
    };
    this.appScope = appScope;

    for (const handler of this.ir.app_scope.handlers) {
      appScope.handlerStates.set(handler.id, {
        scopeKind: "app",
        handler,
        eventName: handlerEventName(handler, this.ir, null),
        activeRun: null,
        queue: [],
      });
    }

    this.instantiateBehaviors(appScope, this.ir.app_scope.behaviors);
    if (resume) {
      // An edit was applied: no start events, and the same screen stays open.
      const at = this.ir.stations.findIndex((st) => st.name === resume.station);
      this.trace.record(this.clock.now(), "app:resume", at >= 0 ? (resume.station ?? "") : "start station");
      this.logger.log("screen", "info", "Edits applied", { screen: at >= 0 ? resume.station : null });
      if (at >= 0) this.enterStation(at, resume.locals);
      else this.enterStation(this.ir.app.start_station);
      this.flushUi();
      return;
    }
    this.logger.log("screen", "info", "App started", {
      start: this.ir.stations[this.ir.app.start_station]?.name ?? null,
    });

    // Dispatch app.start, then enter the start station (unless app.start already transitioned).
    this.enqueueTrigger({
      kind: "app_lifecycle",
      event: "start",
      binders: [],
      cascadeDepth: 0,
    });
    if (!this.stationScope && !this.disposed) {
      this.enterStation(this.ir.app.start_station);
    }
    this.flushUi();
  }

  /** Tears down the entire application scope (cancels active station, all runs, timers, and host resources). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.stationScope) {
      this.teardownCurrentStation("app.dispose");
    }
    if (this.appScope) {
      const app = this.appScope;
      app.state = "disposed";
      this.trace.record(this.clock.now(), "scope:abort", `app epoch=${app.epoch}`);
      app.controller.abort("app.dispose");
      for (const hs of app.handlerStates.values()) {
        hs.queue.length = 0;
        hs.activeRun = null;
      }
      this.host.scopeClose(app.scopeId);
      for (const b of app.behaviors.values()) {
        b.dispose?.();
      }
      app.behaviors.clear();
      this.appScope = null;
    }
    this.triggerFifo.length = 0;
  }

  /** Subscribes to post-segment UI flush notifications. Returns an unsubscribe function. */
  onFlush(listener: () => void): () => void {
    this.flushListeners.add(listener);
    return () => {
      this.flushListeners.delete(listener);
    };
  }

  /** Subscribes to toast notifications. Returns an unsubscribe function. */
  onToast(listener: (toast: ToastMessage) => void): () => void {
    this.toastListeners.add(listener);
    return () => {
      this.toastListeners.delete(listener);
    };
  }

  /** Current active station ID, or `null` if not started / disposed. */
  get currentStationId(): number | null {
    return this.stationScope?.stationId ?? null;
  }

  /** Current active station name, or `null` if not started / disposed. */
  get currentStationName(): string | null {
    return this.stationScope?.stationDef?.name ?? null;
  }

  /** Current monotonic station epoch (`0` before first station entry). */
  get currentEpoch(): number {
    return this.stationScope?.epoch ?? 0;
  }

  /** Returns `true` if any app or current-station handler is currently executing. */
  get isBusy(): boolean {
    if (this.appScope) {
      for (const hs of this.appScope.handlerStates.values()) {
        if (hs.activeRun !== null) return true;
      }
    }
    if (this.stationScope) {
      for (const hs of this.stationScope.handlerStates.values()) {
        if (hs.activeRun !== null) return true;
      }
    }
    return false;
  }

  /** Reads a global state value by slot index or field name. */
  getGlobal(slotOrName: number | string): RuntimeValue {
    const slot =
      typeof slotOrName === "number"
        ? slotOrName
        : this.ir.globals.find((g) => g.name === slotOrName)?.slot;
    if (slot === undefined) return null;
    return this.globalValues[slot] ?? null;
  }

  /** Reads a current station-local state value by slot index or field name. */
  getLocal(slotOrName: number | string): RuntimeValue {
    const st = this.stationScope;
    if (!st || !st.stationDef) return null;
    const slot =
      typeof slotOrName === "number"
        ? slotOrName
        : st.stationDef.locals.find((l) => l.name === slotOrName)?.slot;
    if (slot === undefined) return null;
    return st.locals[slot] ?? null;
  }

  /** Returns whether a labeled handler (`as label`) is currently busy. */
  isLabelBusy(scope: IrScopeRef, handlerId: number): boolean {
    if (scope.scope === "app") {
      return this.appScope?.handlerStates.get(handlerId)?.activeRun !== null;
    }
    if (this.stationScope && this.stationScope.stationId === scope.station) {
      return this.stationScope.handlerStates.get(handlerId)?.activeRun !== null;
    }
    return false;
  }

  /** Returns the active station's IR definition, or `null` if not started / disposed. */
  getCurrentStationDef(): IrStation | null {
    return this.stationScope?.stationDef ?? null;
  }

  /** The values {@link RuntimeOptions.resume} keeps across an edit (A-41). */
  snapshotState(): RuntimeResume {
    const globals: Record<string, RuntimeValue> = {};
    for (const g of this.ir.globals) globals[g.name] = deepClone(this.globalValues[g.slot] ?? null);
    const locals: Record<string, RuntimeValue> = {};
    const st = this.stationScope;
    for (const l of st?.stationDef?.locals ?? []) locals[l.name] = deepClone(st!.locals[l.slot] ?? null);
    return { station: this.currentStationName, globals, locals };
  }

  /**
   * Runs one handler as if its trigger had fired (Studio's ▶, A-41): the guard and the policy
   * apply as usual, and no other handler hears it. A `change` handler gets the current value as
   * both old and new when no binders are given.
   */
  runHandler(
    scope: "app" | "station",
    handlerId: number,
    binders: readonly RuntimeValue[] = [],
  ): RunHandlerResult {
    const sc = scope === "app" ? this.appScope : this.stationScope;
    const hs = sc?.handlerStates.get(handlerId);
    if (this.disposed || !sc || !hs || sc.state !== "active") return "not_here";
    let args = binders;
    const t = hs.handler.trigger;
    if (t.kind === "change" && args.length === 0) {
      const cur = this.readPlace(t.place, this.stationScope);
      args = [deepClone(cur), deepClone(cur)];
    }
    this.trace.record(this.clock.now(), "trigger", `run ${hs.eventName}`);
    const guardBindings = this.evaluateGuard(sc, hs.handler, args);
    if (guardBindings === null) {
      this.logger.log("event", "info", `Skipped, the conditions are not met: ${hs.eventName}`, {
        event: hs.eventName,
        ...this.screenField(sc),
      });
      return "conditions";
    }
    const draining = this.drainingFifo;
    this.drainingFifo = true;
    try {
      this.applyPolicyAndStart(sc, hs, args, guardBindings, 0, false);
    } finally {
      this.drainingFifo = draining;
    }
    // Then what the run queued (changes, cascades), in order.
    if (!draining) this.drainFifo();
    this.flushUi();
    return "started";
  }

  /** Reads the current value of any `global` or `local` [`IrPlace`]. */
  readPlaceValue(place: IrPlace): RuntimeValue {
    return this.readPlace(place, this.stationScope);
  }

  /** Evaluates a pure [`IrExpr`] against the active station and global state. */
  evalPureExpr(expr: IrExpr): RuntimeValue {
    const env = this.makePureEnv(this.stationScope, new Map());
    return evalExpr(expr, env);
  }

  /** Evaluates a row-scoped [`IrExpr`] (for `DataTable` `Column` and `LogView` rows). */
  evalExprWithRow(expr: IrExpr, row: RuntimeValue): RuntimeValue {
    const base = this.makePureEnv(this.stationScope, new Map());
    const rowEnv: EvalEnv = {
      ...base,
      readRow: () => row,
    };
    return evalExpr(expr, rowEnv);
  }

  /** Evaluates the current station's layout widget tree against current stores and reactive state. */
  evaluateLayout(): EvaluatedWidget[] {
    const st = this.stationScope;
    if (!st || !st.stationDef) return [];
    const env = this.makePureEnv(st, new Map());
    return st.stationDef.layout.map((w) => this.evalWidget(w, env));
  }

  /** Applies a two-way widget binding write (e.g. `TextInput(bind: local.badge)`) and flushes `change` triggers. */
  writeTwoWayBind(place: IrPlace, value: RuntimeValue): void {
    if (this.disposed) return;
    const epoch = place.scope === "global" ? 0 : (this.stationScope?.epoch ?? 0);
    const oldVal = deepClone(this.readPlace(place, this.stationScope));
    const nextVal = deepClone(value);
    this.writePlace(place, nextVal, this.stationScope);
    if (!deepEqual(oldVal, nextVal)) {
      this.enqueueTrigger({
        kind: "change",
        place,
        epoch,
        oldValue: oldVal,
        newValue: nextVal,
        cascadeDepth: 1,
      });
    }
    this.flushUi();
  }

  /** Emits a widget trigger on the active station (by `#id` name or station-local widget ID). */
  emitWidgetEvent(
    widgetNameOrId: string | number,
    event: string,
    binders: readonly RuntimeValue[] = [],
  ): void {
    const st = this.stationScope;
    if (!st || !st.stationDef || st.state !== "active") return;
    const widgetId =
      typeof widgetNameOrId === "number"
        ? widgetNameOrId
        : findWidgetIdByName(st.stationDef.layout, widgetNameOrId);
    if (widgetId === null) return;
    this.enqueueTrigger({
      kind: "widget",
      stationId: st.stationId!,
      epoch: st.epoch,
      widget: widgetId,
      event,
      binders,
      cascadeDepth: 0,
    });
  }

  // ---- Input flows & focus (A-31) ----

  /** Flow facts for a widget of the active station, or `null` when it is in no flow. */
  inputFlowStep(widgetId: number): FlowStepInfo | null {
    for (const flow of this.stationInteractions()) {
      const info = flow.stepInfo(widgetId);
      if (info) return info;
    }
    return null;
  }

  /** Reports that an input's value changed by typing or picking (call after the bind write). */
  inputFlowInput(widgetId: number): void {
    this.flowFor(widgetId)?.onInput(widgetId);
  }

  /** Reports Enter on an input, or a click on a Button step. */
  inputFlowConfirm(widgetId: number): FlowConfirmResult {
    return this.flowFor(widgetId)?.onConfirm(widgetId) ?? "ignored";
  }

  /** Reports Backspace in an empty input; `true` when the flow moved back a step. */
  inputFlowBackspace(widgetId: number): boolean {
    return this.flowFor(widgetId)?.onBackspaceEmpty(widgetId) ?? false;
  }

  /** Reports a click on a finished step; `true` when it reopened (`reopen_done`). */
  inputFlowReopen(widgetId: number): boolean {
    return this.flowFor(widgetId)?.onReopen(widgetId) ?? false;
  }

  /** Requests keyboard focus for a widget of the active station. */
  requestFocus(widgetId: number): void {
    const st = this.stationScope;
    if (!st || st.state !== "active") return;
    this.focusRequest = { widget: widgetId, epoch: st.epoch };
    this.flushUi();
  }

  /** Renderers call this for their widget; `true` (once) when the widget should take focus. */
  takeFocusRequest(widgetId: number): boolean {
    const req = this.focusRequest;
    const st = this.stationScope;
    if (!req || !st || req.epoch !== st.epoch || req.widget !== widgetId) return false;
    this.focusRequest = null;
    return true;
  }

  private stationInteractions(): WidgetInteraction[] {
    const st = this.stationScope;
    if (!st || st.state !== "active") return [];
    const out: WidgetInteraction[] = [];
    for (const inst of st.behaviors.values()) {
      if (inst.interaction) out.push(inst.interaction);
    }
    return out;
  }

  private flowFor(widgetId: number): WidgetInteraction | null {
    return this.stationInteractions().find((f) => f.stepInfo(widgetId) !== null) ?? null;
  }

  private makeWidgetAccess(st: ScopeRuntime): WidgetAccess {
    const layout = st.stationDef?.layout ?? [];
    const env = () => this.makePureEnv(st, new Map());
    const prop = (w: IrWidget, name: string): RuntimeValue | undefined => {
      const expr = w.props[name];
      return expr ? evalExpr(expr, env()) : undefined;
    };
    const find = (id: number) => findWidgetPath(layout, id);
    const widget = (id: number) => find(id)?.at(-1) ?? null;
    const readBound = (w: IrWidget): RuntimeValue => {
      const place = w.binds["bind"];
      if (place) return this.readPlace(place, st);
      const v = prop(w, "bind");
      return v === undefined ? null : v;
    };
    return {
      isAvailable: (id) => {
        const path = find(id);
        if (!path) return false;
        if (path.some((w) => prop(w, "visible") === false)) return false;
        return prop(path.at(-1)!, "enabled") !== false;
      },
      isComplete: (id, mode) => {
        const w = widget(id);
        return w ? this.isWidgetValueComplete(w, readBound(w), prop, mode) : false;
      },
      readValue: (id) => {
        const w = widget(id);
        return w ? deepClone(readBound(w)) : null;
      },
      clearValue: (id) => {
        const w = widget(id);
        const place = w?.binds["bind"];
        if (!w || !place || st.state !== "active") return;
        let value: RuntimeValue;
        if (place.fields.length === 0) {
          const init =
            place.scope === "global"
              ? this.ir.globals[place.slot]?.init
              : st.stationDef?.locals[place.slot]?.init;
          value = init ? evalExpr(init, env()) : null;
        } else {
          value = w.kind === "Toggle" ? false : w.kind === "NumberInput" ? null : "";
        }
        this.writeTwoWayBind(place, value);
      },
      keepsValue: (id) => {
        const w = widget(id);
        return w ? prop(w, "keep_value") === true : false;
      },
      autoAdvance: (id) => {
        const w = widget(id);
        const v = w ? prop(w, "auto_advance") : undefined;
        return typeof v === "boolean" ? v : null;
      },
      requestFocus: (id) => {
        if (st.state === "active") this.focusRequest = { widget: id, epoch: st.epoch };
      },
      changed: () => this.flushUi(),
    };
  }

  private isWidgetValueComplete(
    w: IrWidget,
    value: RuntimeValue,
    prop: (w: IrWidget, name: string) => RuntimeValue | undefined,
    mode: "enter" | "auto",
  ): boolean {
    switch (w.kind) {
      case "TextInput": {
        if (typeof value !== "string" || value.length === 0) return false;
        const maxLen = prop(w, "max_length");
        const len = [...value].length;
        if (typeof maxLen === "number") {
          if (len > maxLen) return false;
          if (mode === "auto" && len !== maxLen) return false;
        }
        const pattern = prop(w, "pattern");
        if (typeof pattern === "string" && pattern.length > 0) {
          const re = this.compilePattern(pattern);
          if (re && !re.test(value)) return false;
        }
        return true;
      }
      case "NumberInput": {
        if (typeof value !== "number" || !Number.isFinite(value)) return false;
        const min = prop(w, "min");
        const max = prop(w, "max");
        if (typeof min === "number" && value < min) return false;
        if (typeof max === "number" && value > max) return false;
        return true;
      }
      case "Select":
        return typeof value === "string" && value.length > 0;
      case "Toggle":
      case "Button":
        return true;
      default:
        return false;
    }
  }

  private compilePattern(pattern: string): RegExp | null {
    if (!this.patternCache.has(pattern)) {
      let re: RegExp | null = null;
      try {
        re = new RegExp(`^(?:${pattern})$`, "u");
      } catch {
        re = null; // the compiler rejects invalid patterns (E2043); never block the operator
      }
      this.patternCache.set(pattern, re);
    }
    return this.patternCache.get(pattern)!;
  }

  /** Emits a behavior trigger into the dispatcher (used by behaviors and test harnesses). */
  emitBehaviorEvent(
    scope: IrBehaviorScope,
    behaviorNameOrId: string | number,
    event: string,
    binders: readonly RuntimeValue[] = [],
  ): void {
    if (this.disposed) return;
    if (scope === "app") {
      const app = this.appScope;
      if (!app || app.state !== "active") return;
      const bid =
        typeof behaviorNameOrId === "number"
          ? behaviorNameOrId
          : this.ir.app_scope.behaviors.find((b) => b.name === behaviorNameOrId)?.id;
      if (bid === undefined) return;
      this.enqueueTrigger({
        kind: "app_behavior",
        behavior: bid,
        event,
        binders,
        cascadeDepth: 0,
      });
    } else {
      const st = this.stationScope;
      if (!st || !st.stationDef || st.state !== "active") return;
      const bid =
        typeof behaviorNameOrId === "number"
          ? behaviorNameOrId
          : st.stationDef.behaviors.find((b) => b.name === behaviorNameOrId)?.id;
      if (bid === undefined) return;
      this.enqueueTrigger({
        kind: "station_behavior",
        stationId: st.stationId!,
        epoch: st.epoch,
        behavior: bid,
        event,
        binders,
        cascadeDepth: 0,
      });
    }
  }

  /** Awaits completion of all currently pending microtask continuations (helper for tests). */
  async settle(): Promise<void> {
    // Yield a few microtask ticks so settled host promises propagate through resumed segments.
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
  }

  /** Waits for all currently in-flight async runs to settle. */
  async waitForIdle(): Promise<void> {
    while (this.inFlightRuns.size > 0) {
      await Promise.all([...this.inFlightRuns]);
      await Promise.resolve();
    }
  }

  // ---- Internal lifecycle & station transitions (RFC-001 §9.7) ----

  private transitionTo(targetStationId: number): void {
    if (this.disposed) return;
    const prevName = this.stationScope?.stationDef?.name ?? "<none>";
    const nextDef = this.ir.stations[targetStationId];
    if (!nextDef) {
      throw new RuntimeFault("unknown_station", `Unknown station id ${targetStationId}`);
    }
    this.trace.record(this.clock.now(), "action:goto", `${prevName} -> ${nextDef.name}`);

    if (this.stationScope) {
      this.teardownCurrentStation("station.exit");
    }
    this.enterStation(targetStationId);
    this.flushUi();
  }

  private teardownCurrentStation(reason: string): void {
    const st = this.stationScope;
    if (!st || !st.stationDef) return;

    // Step 1: mark exiting so no further triggers route to A.
    st.state = "exiting";
    this.trace.record(this.clock.now(), "station:exit", `${st.stationDef.name} epoch=${st.epoch}`);

    // Step 2: run station.exit handlers synchronously (compile-time verified sync-only, D-05).
    for (const hs of st.handlerStates.values()) {
      if (hs.handler.trigger.kind === "station_lifecycle" && hs.handler.trigger.event === "exit") {
        this.runSyncExitHandler(st, hs);
      }
    }

    // Step 3: abort station controller — stops runs, clears queues, cancels timers, unbinds listeners.
    this.trace.record(this.clock.now(), "scope:abort", `${st.stationDef.name} epoch=${st.epoch}`);
    st.controller.abort(reason);
    st.unlinkParent();
    for (const hs of st.handlerStates.values()) {
      hs.queue.length = 0;
      hs.activeRun = null;
    }

    // Step 4: close host scope (cancels requests/SSE/watchers, deletes temp dir).
    this.host.scopeClose(st.scopeId);

    // Step 5: dispose station behaviors.
    for (const b of st.behaviors.values()) {
      b.dispose?.();
    }
    st.behaviors.clear();

    // Step 6: drop local store (no reference retained).
    st.locals = [];
    st.state = "disposed";
    this.stationScope = null;
  }

  private enterStation(stationId: number, keep?: Readonly<Record<string, RuntimeValue>>): void {
    const app = this.appScope;
    const def = this.ir.stations[stationId];
    if (!app || !def) return;

    // Step 7: create fresh StationScope with monotonic epoch and initialize locals in declaration order.
    const epoch = ++this.nextEpoch;
    const scopeId = `station:${def.name}#${epoch}`;
    const controller = new AbortController();
    const unlinkParent = linkSignal(app.controller.signal, controller);

    this.host.scopeOpen(scopeId, app.scopeId);
    this.trace.record(this.clock.now(), "scope:open", `${scopeId} epoch=${epoch}`);

    const st: ScopeRuntime = {
      kind: "station",
      scopeId,
      epoch,
      stationId,
      stationDef: def,
      controller,
      unlinkParent,
      state: "active",
      locals: new Array<RuntimeValue>(def.locals.length).fill(null),
      behaviors: new Map(),
      handlerStates: new Map(),
    };
    this.stationScope = st;

    const initEnv = this.makePureEnv(st, new Map());
    for (const local of def.locals) {
      st.locals[local.slot] = deepClone(evalExpr(local.init, initEnv));
      if (keep && local.name in keep && sameShape(keep[local.name]!, st.locals[local.slot]!)) {
        st.locals[local.slot] = deepClone(keep[local.name]!);
      }
    }

    for (const handler of def.handlers) {
      st.handlerStates.set(handler.id, {
        scopeKind: "station",
        handler,
        eventName: handlerEventName(handler, this.ir, def),
        activeRun: null,
        queue: [],
      });
    }

    // Step 8: instantiate station behaviors bound to st.controller.signal.
    this.instantiateBehaviors(st, def.behaviors);

    // Initial focus: the first `autofocus: true` widget, else the first input flow's first step.
    {
      const env = this.makePureEnv(st, new Map());
      const target = findWidget(def.layout, (w) => {
        const expr = w.props["autofocus"];
        return expr !== undefined && evalExpr(expr, env) === true;
      });
      const flowFirst = this.stationInteractions()
        .map((f) => f.activeWidget())
        .find((w): w is number => w !== null);
      const focusId = target?.id ?? flowFirst;
      this.focusRequest = focusId !== undefined ? { widget: focusId, epoch } : null;
    }
    this.trace.record(this.clock.now(), "station:enter", `${def.name} epoch=${epoch}`);
    // Kept after an edit: the screen did not open again, so no log line and no `enter` event.
    if (keep) return;
    this.logger.log("screen", "info", `Screen opened: ${def.name}`, { screen: def.name });

    // Step 9: dispatch station.enter (may be async under B's cancellation token).
    this.enqueueTrigger({
      kind: "station_lifecycle",
      stationId,
      epoch,
      event: "enter",
      binders: [],
      cascadeDepth: 0,
    });
  }

  private instantiateBehaviors(scope: ScopeRuntime, defs: readonly IrBehavior[]): void {
    const env = this.makePureEnv(scope.kind === "station" ? scope : null, new Map());
    const behaviorScope: IrBehaviorScope = scope.kind === "app" ? "app" : "station";

    for (const bdef of defs) {
      const defImpl = this.behaviors.get(bdef.kind);
      if (!defImpl) continue;
      const evaluatedProps: Record<string, RuntimeValue> = {};
      for (const [k, expr] of Object.entries(bdef.props)) {
        evaluatedProps[k] = evalExpr(expr, env);
      }
      const inst = defImpl.create({
        ir: this.ir,
        scope: behaviorScope,
        scopeId: scope.scopeId,
        epoch: scope.epoch,
        behaviorId: bdef.id,
        name: bdef.name,
        props: evaluatedProps,
        signal: scope.controller.signal,
        host: this.host,
        clock: this.clock,
        trace: this.trace,
        ...(this.keySource !== undefined ? { keySource: this.keySource } : {}),
        ...(scope.kind === "station" ? { widgets: this.makeWidgetAccess(scope) } : {}),
        resolveApiRequestMeta: (apiId) => this.resolveApiRequestMeta(apiId),
        emitToast: (severity, text) => this.pushToast(severity, text),
        emit: (event, binders = []) => {
          if (scope.controller.signal.aborted || scope.state !== "active") return;
          if (scope.kind === "app") {
            this.enqueueTrigger({
              kind: "app_behavior",
              behavior: bdef.id,
              event,
              binders,
              cascadeDepth: 0,
            });
          } else {
            this.enqueueTrigger({
              kind: "station_behavior",
              stationId: scope.stationId!,
              epoch: scope.epoch,
              behavior: bdef.id,
              event,
              binders,
              cascadeDepth: 0,
            });
          }
        },
      });
      scope.behaviors.set(bdef.id, inst);
    }
  }

  // ---- Trigger Dispatcher FIFO & Policies (RFC-001 §9.3, §9.4) ----

  private enqueueTrigger(ev: TriggerEvent): void {
    if (this.disposed) return;
    this.triggerFifo.push(ev);
    this.drainFifo();
  }

  private drainFifo(): void {
    if (this.drainingFifo) return;
    this.drainingFifo = true;
    try {
      while (this.triggerFifo.length > 0 && !this.disposed) {
        const next = this.triggerFifo.shift()!;
        this.dispatchTrigger(next);
      }
    } finally {
      this.drainingFifo = false;
    }
  }

  private dispatchTrigger(ev: TriggerEvent): void {
    // A local change from a station that has since exited keeps its slot number.
    const live = this.stationScope;
    const labelStation = live && (ev.kind !== "change" || ev.epoch === live.epoch) ? live.stationDef : null;
    this.trace.record(this.clock.now(), "trigger", describeTriggerEvent(ev, this.ir, labelStation));

    // Select subscribed handlers in deterministic order: station first, then app (D-07).
    const candidates: Array<{ scope: ScopeRuntime; state: HandlerRuntimeState }> = [];

    if (this.stationScope && this.stationScope.state === "active") {
      for (const hs of this.stationScope.handlerStates.values()) {
        if (matchesTrigger(hs.handler.trigger, ev, this.stationScope)) {
          candidates.push({ scope: this.stationScope, state: hs });
        }
      }
    }
    if (this.appScope && this.appScope.state === "active") {
      for (const hs of this.appScope.handlerStates.values()) {
        if (matchesTrigger(hs.handler.trigger, ev, this.appScope)) {
          candidates.push({ scope: this.appScope, state: hs });
        }
      }
    }

    const binders = extractBinders(ev);
    const inAppError = ev.kind === "app_lifecycle" && ev.event === "error";

    for (const { scope, state } of candidates) {
      // Re-check scope liveness before every handler invocation (RFC-001 §9.3 step 3).
      if (!this.isScopeLive(scope)) {
        continue;
      }

      // Evaluate dispatch-time guard (`when ...`). False guard ignores trigger without touching busy/queue.
      const guardBindings = this.evaluateGuard(scope, state.handler, binders);
      if (guardBindings === null) {
        continue;
      }

      this.applyPolicyAndStart(scope, state, binders, guardBindings, ev.cascadeDepth, inAppError);
    }
  }

  private applyPolicyAndStart(
    scope: ScopeRuntime,
    hs: HandlerRuntimeState,
    binders: readonly RuntimeValue[],
    guardBindings: ReadonlyMap<string, RuntimeValue>,
    cascadeDepth: number,
    inAppError: boolean,
  ): void {
    const policy = hs.handler.policy;
    if (hs.activeRun === null) {
      this.startRun(scope, hs, binders, guardBindings, cascadeDepth, inAppError);
      return;
    }

    switch (policy.kind) {
      case "drop_if_busy": {
        this.logger.log("event", "info", `Ignored while still busy: ${hs.eventName}`, { event: hs.eventName, ...this.screenField(scope) });
        this.trace.record(
          this.clock.now(),
          "policy:dropped",
          `handler#${hs.handler.id}${hs.handler.label ? `(${hs.handler.label})` : ""}`,
        );
        if (policy.feedback != null) {
          const env = this.makePureEnv(scope.kind === "station" ? scope : null, new Map());
          const cueVal = evalExpr(policy.feedback, env);
          const cue = isBuiltinEnumValue(cueVal)
            ? cueVal.variant.toLowerCase()
            : formatValue(cueVal).toLowerCase();
          this.host.audioPlay(cue);
          this.trace.record(this.clock.now(), "audio:play", cue);
        }
        return;
      }
      case "queue": {
        if (hs.queue.length >= policy.max) {
          this.logger.log("event", "warn", `Queue full (${policy.max}), dropped the ${policy.overflow === "drop_oldest" ? "oldest" : "newest"}: ${hs.eventName}`, {
            event: hs.eventName,
            ...this.screenField(scope),
          });
          if (policy.overflow === "drop_oldest") {
            hs.queue.shift();
            hs.queue.push({ binders, guardBindings, cascadeDepth });
            this.trace.record(
              this.clock.now(),
              "policy:queue_overflow",
              `handler#${hs.handler.id} drop_oldest`,
            );
          } else {
            this.trace.record(
              this.clock.now(),
              "policy:queue_overflow",
              `handler#${hs.handler.id} drop_newest`,
            );
          }
          return;
        }
        hs.queue.push({ binders, guardBindings, cascadeDepth });
        this.trace.record(
          this.clock.now(),
          "policy:queued",
          `handler#${hs.handler.id} depth=${hs.queue.length}`,
        );
        return;
      }
      case "cancel_previous": {
        const prev = hs.activeRun;
        this.logger.log("event", "debug", `Restarted: ${hs.eventName}`, { event: hs.eventName, ...this.screenField(scope) });
        this.trace.record(
          this.clock.now(),
          "policy:cancel_previous",
          `handler#${hs.handler.id} abort_run#${prev.runId}`,
        );
        prev.controller.abort("cancel_previous");
        prev.unlinkScope();
        hs.activeRun = null;
        this.startRun(scope, hs, binders, guardBindings, cascadeDepth, inAppError);
      }
    }
  }

  private evaluateGuard(
    scope: ScopeRuntime,
    handler: IrHandler,
    binders: readonly RuntimeValue[],
  ): Map<string, RuntimeValue> | null {
    const bindings = new Map<string, RuntimeValue>();
    for (let i = 0; i < handler.binders.length; i++) {
      bindings.set(handler.binders[i]!, binders[i] ?? null);
    }
    if (handler.guard.length === 0) {
      return bindings;
    }
    for (const cond of handler.guard) {
      const env = this.makePureEnv(scope.kind === "station" ? scope : null, bindings);
      if (!this.evalCondition(cond, env, bindings)) {
        return null;
      }
    }
    return bindings;
  }

  private evalCondition(
    cond: IrCondition,
    env: EvalEnv,
    bindings: Map<string, RuntimeValue>,
  ): boolean {
    const val = evalExpr(cond.expr, env);
    if (cond.pattern == null) {
      return Boolean(val);
    }
    return matchPattern(cond.pattern, val, bindings);
  }

  private runSyncExitHandler(st: ScopeRuntime, hs: HandlerRuntimeState): void {
    const runController = new AbortController();
    const run: RunContext = {
      runId: this.nextRunId++,
      scope: st,
      handlerState: hs,
      startedAt: this.clock.now(),
      controller: runController,
      unlinkScope: () => {},
      cascadeDepth: 0,
      inAppError: false,
      segmentWrites: new Map(),
    };
    const bindings = new Map<string, RuntimeValue>();
    try {
      const result = this.execActionList(hs.handler.body, run, bindings, true);
      if (isPromise(result)) {
        // Compile-time E4001 forbids async exit handlers; guard defensively.
        runController.abort("station.exit");
      }
      this.commitSegment(run, false);
    } catch (err) {
      this.handleRunFault(run, err);
    }
  }

  private startRun(
    scope: ScopeRuntime,
    hs: HandlerRuntimeState,
    binders: readonly RuntimeValue[],
    guardBindings: ReadonlyMap<string, RuntimeValue>,
    cascadeDepth: number,
    inAppError: boolean,
  ): void {
    const runController = new AbortController();
    const unlinkScope = linkSignal(scope.controller.signal, runController);
    const run: RunContext = {
      runId: this.nextRunId++,
      scope,
      handlerState: hs,
      controller: runController,
      unlinkScope,
      cascadeDepth,
      inAppError,
      startedAt: this.clock.now(),
      segmentWrites: new Map(),
    };

    hs.activeRun = run;
    this.logger.log("event", "debug", `Event started: ${hs.eventName}`, this.runFields(run));

    const bindings = new Map<string, RuntimeValue>(guardBindings);
    for (let i = 0; i < hs.handler.binders.length; i++) {
      if (!bindings.has(hs.handler.binders[i]!)) {
        bindings.set(hs.handler.binders[i]!, binders[i] ?? null);
      }
    }

    try {
      const outcome = this.execActionList(hs.handler.body, run, bindings, false);
      if (isPromise(outcome)) {
        const tracked = outcome
          .then(
            (finalOutcome) => {
              this.finishRun(run, finalOutcome);
            },
            (err: unknown) => {
              this.handleRunFault(run, err);
              this.finishRun(run, { kind: "aborted" });
            },
          )
          .finally(() => {
            this.inFlightRuns.delete(tracked);
          });
        this.inFlightRuns.add(tracked);
      } else {
        this.finishRun(run, outcome);
      }
    } catch (err) {
      this.handleRunFault(run, err);
      this.finishRun(run, { kind: "aborted" });
    }
  }

  private finishRun(run: RunContext, outcome: StepOutcome): void {
    const hs = run.handlerState;
    this.logger.log("event", "debug", `Event finished: ${hs.eventName}`, {
      ...this.runFields(run),
      outcome: outcome.kind,
      ms: this.clock.now() - run.startedAt,
    });
    const wasActive = hs.activeRun === run;
    if (wasActive) {
      hs.activeRun = null;
    }
    run.unlinkScope();

    if (outcome.kind === "goto") {
      // Commit global writes before station exit; suppress old-station local change triggers.
      this.commitSegment(run, true);
      this.transitionTo(outcome.stationId);
      // If an app-scope handler transitioned stations and has queued items, drain next.
      if (wasActive && run.scope.kind === "app" && this.isScopeLive(run.scope) && hs.queue.length > 0) {
        const next = hs.queue.shift()!;
        this.startRun(
          run.scope,
          hs,
          next.binders,
          next.guardBindings,
          next.cascadeDepth,
          false,
        );
      }
      return;
    }

    this.commitSegment(run, false);

    // Dequeue next queued trigger if this handler is still idle and its scope is still live.
    if (wasActive && hs.activeRun === null && this.isScopeLive(run.scope) && hs.queue.length > 0) {
      const next = hs.queue.shift()!;
      this.startRun(
        run.scope,
        hs,
        next.binders,
        next.guardBindings,
        next.cascadeDepth,
        false,
      );
    }
  }

  private handleRunFault(run: RunContext, err: unknown): void {
    // D-06: no partial rollback of already-committed writes.
    this.commitSegment(run, false);
    const fault =
      err instanceof RuntimeFault
        ? err
        : new RuntimeFault("runtime_error", err instanceof Error ? err.message : String(err));
    this.trace.record(this.clock.now(), "fault", `${fault.kind}: ${fault.message}`);
    this.logger.log("event", "error", `Event failed: ${run.handlerState.eventName}: ${fault.message}`, {
      ...this.runFields(run),
      fault: fault.kind,
    });
    this.pushToast("error", fault.message);

    if (!run.inAppError && !this.disposed) {
      this.enqueueTrigger({
        kind: "app_lifecycle",
        event: "error",
        binders: [fault.message],
        cascadeDepth: 0,
      });
    }
  }

  /**
   * Flushes UI subscribers and emits coalesced `change` triggers for any slots whose value
   * actually changed between segment start and segment end (RFC-001 §9.6).
   */
  private commitSegment(run: RunContext, suppressLocalChanges: boolean): void {
    const writes = run.segmentWrites;
    if (writes.size === 0) return;
    run.segmentWrites = new Map();

    const pendingChanges: TriggerEvent[] = [];
    for (const rec of writes.values()) {
      if (rec.place.scope === "local" && suppressLocalChanges) continue;
      if (
        rec.place.scope === "local" &&
        (!this.stationScope || this.stationScope.epoch !== rec.epoch)
      ) {
        continue;
      }
      const current = deepClone(this.readPlace(rec.place, this.stationScope));
      if (!deepEqual(rec.oldValue, current)) {
        const nextDepth = run.cascadeDepth + 1;
        if (nextDepth > MAX_CHANGE_CASCADE_DEPTH) {
          this.flushUi();
          const faultMsg = `change cascade limit (${MAX_CHANGE_CASCADE_DEPTH}) exceeded`;
          this.trace.record(this.clock.now(), "fault", `change_cascade_limit: ${faultMsg}`);
          this.pushToast("error", faultMsg);
          if (!run.inAppError && !this.disposed) {
            this.enqueueTrigger({
              kind: "app_lifecycle",
              event: "error",
              binders: [faultMsg],
              cascadeDepth: 0,
            });
          }
          return;
        }
        this.trace.record(
          this.clock.now(),
          "change:emit",
          `${this.formatPlaceName(rec.place)} ${formatTraceValue(rec.oldValue)} -> ${formatTraceValue(current)}`,
        );
        pendingChanges.push({
          kind: "change",
          place: rec.place,
          epoch: rec.epoch,
          oldValue: rec.oldValue,
          newValue: current,
          cascadeDepth: nextDepth,
        });
      }
    }

    this.flushUi();

    for (const changeEv of pendingChanges) {
      this.enqueueTrigger(changeEv);
    }
  }

  // ---- Sync-until-suspend statement interpreter (RFC-001 §9.1, §9.5) ----

  private execActionList(
    actions: readonly IrAction[],
    run: RunContext,
    bindings: Map<string, RuntimeValue>,
    allowExiting: boolean,
    startIndex = 0,
  ): StepOutcome | Promise<StepOutcome> {
    for (let i = startIndex; i < actions.length; i++) {
      if (!this.isRunLive(run, allowExiting)) {
        return { kind: "aborted" };
      }
      const res = this.execAction(actions[i]!, run, bindings, allowExiting);
      if (isPromise(res)) {
        return res.then((outcome) => {
          if (outcome.kind !== "continue") return outcome;
          if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
          return this.execActionList(actions, run, bindings, allowExiting, i + 1);
        });
      }
      if (res.kind !== "continue") {
        return res;
      }
    }
    return { kind: "continue" };
  }

  private execAction(
    action: IrAction,
    run: RunContext,
    bindings: Map<string, RuntimeValue>,
    allowExiting: boolean,
  ): StepOutcome | Promise<StepOutcome> {
    if (!this.isRunLive(run, allowExiting)) {
      return { kind: "aborted" };
    }

    const stationForEnv = run.scope.kind === "station" ? run.scope : this.stationScope;
    const env = this.makePureEnv(stationForEnv, bindings);

    switch (action.act) {
      case "set": {
        const rhs = evalExpr(action.value, env);
        const cur = this.readPlace(action.place, stationForEnv);
        let nextVal: RuntimeValue;
        if (action.op === "+=") {
          if (typeof cur === "number" && typeof rhs === "number") {
            nextVal = Number.isInteger(cur) && Number.isInteger(rhs) ? assertSafeInt(cur + rhs) : cur + rhs;
          } else if (Array.isArray(cur) && Array.isArray(rhs)) {
            nextVal = [...cur, ...rhs];
          } else if (Array.isArray(cur)) {
            nextVal = [...cur, rhs];
          } else {
            nextVal = formatValue(cur) + formatValue(rhs);
          }
        } else if (action.op === "-=") {
          if (typeof cur === "number" && typeof rhs === "number") {
            nextVal = Number.isInteger(cur) && Number.isInteger(rhs) ? assertSafeInt(cur - rhs) : cur - rhs;
          } else {
            nextVal = 0;
          }
        } else {
          nextVal = rhs;
        }
        this.recordAndWritePlace(run, action.place, nextVal, stationForEnv);
        this.trace.record(
          this.clock.now(),
          "action:set",
          `${this.formatPlaceName(action.place)} = ${formatTraceValue(nextVal)}`,
        );
        return { kind: "continue" };
      }

      case "reset": {
        const initExpr =
          action.place.scope === "global"
            ? this.ir.globals[action.place.slot]?.init
            : stationForEnv?.stationDef?.locals[action.place.slot]?.init;
        const resetVal = initExpr ? evalExpr(initExpr, env) : null;
        this.recordAndWritePlace(run, action.place, resetVal, stationForEnv);
        this.trace.record(
          this.clock.now(),
          "action:reset",
          `${this.formatPlaceName(action.place)} = ${formatTraceValue(resetVal)}`,
        );
        return { kind: "continue" };
      }

      case "let": {
        const val = this.evalMaybeAwait(action.value, run, bindings, allowExiting);
        if (isPromise(val)) {
          return val.then((resolved) => {
            if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
            bindings.set(action.name, resolved);
            return { kind: "continue" };
          });
        }
        bindings.set(action.name, val);
        return { kind: "continue" };
      }

      case "call_singleton": {
        const args = action.args.map((a) => evalExpr(a, env));
        this.invokeSingleton(action.singleton, action.action, args, run);
        return { kind: "continue" };
      }

      case "call_behavior": {
        const args = action.args.map((a) => evalExpr(a, env));
        this.invokeBehaviorAction(action.scope, action.behavior, action.action, args, run);
        return { kind: "continue" };
      }

      case "call_widget":
        // Widget imperative actions are handled by renderers (PR-09).
        return { kind: "continue" };

      case "await_endpoint": {
        const args = action.args.map((a) => evalExpr(a, env));
        return this.suspendEndpointCall(action.api, action.endpoint, args, run, allowExiting).then(
          (res) => (res === null ? { kind: "aborted" } : { kind: "continue" }),
        );
      }

      case "await_behavior": {
        const args = action.args.map((a) => evalExpr(a, env));
        return this.suspendBehaviorCall(
          action.scope,
          action.behavior,
          action.action,
          args,
          run,
          allowExiting,
        ).then((res) => (res === null ? { kind: "aborted" } : { kind: "continue" }));
      }

      case "when": {
        for (const branch of action.branches) {
          const branchBindings = new Map(bindings);
          if (branch.conditions == null) {
            return this.execActionList(branch.body, run, branchBindings, allowExiting);
          }
          let allMatch = true;
          for (const cond of branch.conditions) {
            const condEnv = this.makePureEnv(stationForEnv, branchBindings);
            if (!this.evalCondition(cond, condEnv, branchBindings)) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            return this.execActionList(branch.body, run, branchBindings, allowExiting);
          }
        }
        return { kind: "continue" };
      }

      case "match": {
        const scrut = this.evalMaybeAwait(action.scrutinee, run, bindings, allowExiting);
        const dispatchMatch = (scrutVal: RuntimeValue): StepOutcome | Promise<StepOutcome> => {
          if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
          for (const arm of action.arms) {
            const armBindings = new Map(bindings);
            if (matchPattern(arm.pat, scrutVal, armBindings)) {
              return this.execActionList(arm.body, run, armBindings, allowExiting);
            }
          }
          throw new RuntimeFault("non_exhaustive_match", "Match statement did not match any arm");
        };
        if (isPromise(scrut)) {
          return scrut.then((val) => {
            if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
            return dispatchMatch(val);
          });
        }
        return dispatchMatch(scrut);
      }

      case "for": {
        const iterVal = evalExpr(action.iterable, env);
        // §9.5: snapshot the list before iterating; abort check before each iteration.
        const snapshot = Array.isArray(iterVal) ? [...iterVal] : [];
        const stepLoop = (idx: number): StepOutcome | Promise<StepOutcome> => {
          for (let i = idx; i < snapshot.length; i++) {
            if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
            const loopBindings = new Map(bindings);
            loopBindings.set(action.binder, snapshot[i]!);
            const res = this.execActionList(action.body, run, loopBindings, allowExiting);
            if (isPromise(res)) {
              return res.then((outcome) => {
                if (outcome.kind !== "continue") return outcome;
                if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
                return stepLoop(i + 1);
              });
            }
            if (res.kind !== "continue") return res;
          }
          return { kind: "continue" };
        };
        return stepLoop(0);
      }

      case "wait": {
        const durVal = evalExpr(action.duration, env);
        const ms = typeof durVal === "number" ? durVal : 0;
        this.commitSegment(run, false);
        return new Promise<StepOutcome>((resolve) => {
          const onAbort = () => resolve({ kind: "aborted" });
          if (run.controller.signal.aborted) {
            resolve({ kind: "aborted" });
            return;
          }
          run.controller.signal.addEventListener("abort", onAbort, { once: true });
          this.clock.setTimeout(
            () => {
              run.controller.signal.removeEventListener("abort", onAbort);
              if (!this.isRunLive(run, allowExiting)) {
                resolve({ kind: "aborted" });
              } else {
                resolve({ kind: "continue" });
              }
            },
            ms,
            run.controller.signal,
          );
        });
      }

      case "goto":
        return { kind: "goto", stationId: action.station };

      case "stop":
        return { kind: "stop" };

      case "expr": {
        const res = this.evalMaybeAwait(action.expr, run, bindings, allowExiting);
        if (isPromise(res)) {
          return res.then(() =>
            this.isRunLive(run, allowExiting) ? { kind: "continue" } : { kind: "aborted" },
          );
        }
        return { kind: "continue" };
      }
    }
  }

  private evalMaybeAwait(
    expr: IrExpr,
    run: RunContext,
    bindings: Map<string, RuntimeValue>,
    allowExiting: boolean,
  ): RuntimeValue | Promise<RuntimeValue> {
    const stationForEnv = run.scope.kind === "station" ? run.scope : this.stationScope;
    const env = this.makePureEnv(stationForEnv, bindings);

    if (expr.op === "await_endpoint") {
      const args = expr.args.map((a) => evalExpr(a, env));
      return this.suspendEndpointCall(expr.api, expr.endpoint, args, run, allowExiting).then(
        (res) => res ?? null,
      );
    }
    if (expr.op === "await_behavior") {
      const args = expr.args.map((a) => evalExpr(a, env));
      return this.suspendBehaviorCall(
        expr.scope,
        expr.behavior,
        expr.action,
        args,
        run,
        allowExiting,
      ).then((res) => res ?? null);
    }
    return evalExpr(expr, env);
  }

  private suspendEndpointCall(
    apiId: number,
    endpointId: number,
    args: readonly RuntimeValue[],
    run: RunContext,
    allowExiting: boolean,
  ): Promise<RuntimeValue | null> {
    // Commit current segment BEFORE suspending (RFC-001 §9.1).
    this.commitSegment(run, false);

    const api = this.ir.apis[apiId];
    const ep = api?.endpoints[endpointId];
    if (!api || !ep) {
      return Promise.resolve(makeErr(makeTagged("Network", ["Unknown API endpoint"])));
    }

    const reqId = this.nextReqId++;
    const expectedEpoch = run.scope.epoch;
    const spec = this.buildHttpRequestSpec(reqId, run, api, ep, args);

    this.trace.record(
      this.clock.now(),
      "host:request",
      `req#${reqId} ${api.name}.${ep.name} ${spec.method} ${spec.path}`,
      { reqId, api: api.name, endpoint: ep.name, epoch: expectedEpoch },
    );

    const sentAt = this.clock.now();
    const callName = `${api.name}.${ep.name}`;
    const apiFields = (extra: Record<string, unknown>) => ({
      api: api.name,
      endpoint: ep.name,
      method: spec.method,
      ms: this.clock.now() - sentAt,
      ...this.runFields(run),
      ...extra,
    });
    return this.host.httpRequest(spec, run.controller.signal).then((resp) => {
      if (!resp.ok) {
        const why = "message" in resp.error ? resp.error.message : resp.error.tag === "Timeout" ? "timed out" : resp.error.tag;
        this.logger.log("api", "warn", `${callName} failed: ${why}`, apiFields({ error: resp.error.tag }));
      } else {
        const ms = this.clock.now() - sentAt;
        this.logger.log(
          "api",
          resp.status >= 400 ? "warn" : "info",
          `${callName} answered ${resp.status} in ${ms} ms`,
          apiFields({ status: resp.status }),
        );
      }
      // Cooperative cancellation + epoch guard (RFC-001 §9.1, §9.2).
      if (
        run.controller.signal.aborted ||
        !this.isRunLive(run, allowExiting) ||
        (run.scope.kind === "station" && this.stationScope?.epoch !== expectedEpoch)
      ) {
        this.trace.record(this.clock.now(), "host:result_ignored", `req#${reqId}`);
        return null;
      }

      if (!resp.ok) {
        return makeErr(httpErrorToValue(resp.error));
      }
      if (resp.status >= 400) {
        const bodyText =
          typeof resp.body === "string" ? resp.body : JSON.stringify(resp.body ?? "");
        return makeErr(makeTagged("Status", [resp.status, bodyText]));
      }

      const decoded = decodeWireValue(resp.body, ep.response, this.ir, api.json_case);
      if (!decoded.ok) {
        return makeErr(makeTagged("Decode", [decoded.message]));
      }
      return makeOk(decoded.value);
    });
  }

  private suspendBehaviorCall(
    scope: IrBehaviorScope,
    behaviorId: number,
    action: string,
    args: readonly RuntimeValue[],
    run: RunContext,
    allowExiting: boolean,
  ): Promise<RuntimeValue | null> {
    this.commitSegment(run, false);
    const expectedEpoch = run.scope.epoch;
    const res = this.invokeBehaviorAction(scope, behaviorId, action, args, run);
    return Promise.resolve(res).then((val) => {
      if (
        run.controller.signal.aborted ||
        !this.isRunLive(run, allowExiting) ||
        (run.scope.kind === "station" && this.stationScope?.epoch !== expectedEpoch)
      ) {
        this.trace.record(
          this.clock.now(),
          "host:result_ignored",
          `behavior#${behaviorId}.${action}`,
        );
        return null;
      }
      return val;
    });
  }

  private buildHttpRequestSpec(
    reqId: number,
    run: RunContext,
    api: IrApi,
    ep: IrEndpoint,
    args: readonly RuntimeValue[],
  ): HttpRequestSpec {
    const env = this.makePureEnv(run.scope.kind === "station" ? run.scope : this.stationScope, new Map());

    const paramByName = new Map<string, RuntimeValue>();
    const query: Record<string, string> = {};
    const headers: Record<string, string> = {};

    for (const [hk, hv] of Object.entries(api.headers)) {
      headers[hk] = formatValue(evalExpr(hv, env));
    }

    let body: HttpBodySpec = { kind: "none" };
    const multipartParts: Array<
      | { readonly kind: "json"; readonly name: string; readonly value: unknown }
      | { readonly kind: "file"; readonly name: string; readonly fileId: string }
      | { readonly kind: "files"; readonly name: string; readonly fileIds: readonly string[] }
    > = [];
    const formFields: Record<string, string> = {};

    for (let i = 0; i < ep.params.length; i++) {
      const param = ep.params[i]!;
      const argVal = args[i] ?? null;
      paramByName.set(param.name, argVal);

      switch (param.kind) {
        case "path":
          break;
        case "query":
          if (argVal !== null) {
            query[param.name] = formatValue(argVal);
          }
          break;
        case "header":
          if (argVal !== null) {
            headers[param.name] = formatValue(argVal);
          }
          break;
        case "body":
          if (ep.body_mode === "form") {
            formFields[param.name] = formatValue(argVal);
            body = { kind: "form", fields: formFields };
          } else {
            body = {
              kind: "json",
              value: encodeWireValue(argVal, param.ty, this.ir, api.json_case),
            };
          }
          break;
        case "part":
          if (isFileValue(argVal)) {
            multipartParts.push({ kind: "file", name: param.name, fileId: argVal.handle.id });
          } else if (Array.isArray(argVal) && argVal.every((x) => isFileValue(x))) {
            multipartParts.push({
              kind: "files",
              name: param.name,
              fileIds: argVal.map((f) => f.handle.id),
            });
          } else {
            multipartParts.push({
              kind: "json",
              name: param.name,
              value: encodeWireValue(argVal, param.ty, this.ir, api.json_case),
            });
          }
          break;
      }
    }

    if (ep.body_mode === "multipart") {
      body = { kind: "multipart", parts: multipartParts };
    }

    let path = "";
    for (const seg of ep.path) {
      if (seg.seg === "lit") {
        path += seg.text;
      } else {
        const pv = paramByName.get(seg.name);
        path += encodeURIComponent(formatValue(pv ?? ""));
      }
    }

    let auth: HttpAuthSpec;
    if (api.auth.kind === "profile") {
      auth = { kind: "profile", name: api.auth.name };
    } else if (api.auth.kind === "bearer") {
      auth = { kind: "bearer", token: formatValue(evalExpr(api.auth.expr, env)) };
    } else {
      auth = { kind: "none" };
    }

    const responseKind: HttpResponseKind =
      ep.response.k === "unit"
        ? "unit"
        : ep.response.k === "bytes"
          ? "bytes"
          : ep.response.k === "file"
            ? "file"
            : "json";

    const retryCfg = ep.retry ?? api.retry;
    const baseSpec: HttpRequestSpec = {
      reqId,
      scopeId: run.scope.scopeId,
      epoch: run.scope.epoch,
      runId: run.runId,
      api: api.name,
      endpoint: ep.name,
      method: ep.method,
      path,
      query,
      headers,
      body,
      responseKind,
      timeoutMs: ep.timeout_ms ?? api.timeout_ms,
      idempotent: ep.idempotent,
      auth,
    };

    return retryCfg
      ? { ...baseSpec, retry: { max: retryCfg.max, backoffMs: retryCfg.backoff_ms } }
      : baseSpec;
  }

  private resolveApiRequestMeta(apiId: number): {
    readonly headers: Readonly<Record<string, string>>;
    readonly auth: HttpAuthSpec;
  } {
    const api = this.ir.apis[apiId];
    if (!api) {
      return { headers: {}, auth: { kind: "none" } };
    }
    const env = this.makePureEnv(this.stationScope, new Map());
    const headers: Record<string, string> = {};
    for (const [hk, hv] of Object.entries(api.headers)) {
      headers[hk] = formatValue(evalExpr(hv, env));
    }
    let auth: HttpAuthSpec;
    if (api.auth.kind === "profile") {
      auth = { kind: "profile", name: api.auth.name };
    } else if (api.auth.kind === "bearer") {
      auth = { kind: "bearer", token: formatValue(evalExpr(api.auth.expr, env)) };
    } else {
      auth = { kind: "none" };
    }
    return { headers, auth };
  }

  private invokeSingleton(singleton: string, action: string, args: readonly RuntimeValue[], run?: RunContext): void {
    if (singleton === "log") {
      // A-38: the author's own log line, with the screen and event it came from.
      const level = action === "debug" || action === "warn" || action === "error" ? action : "info";
      const msg = formatValue(args[0] ?? "");
      this.trace.record(this.clock.now(), "log", `${level}: ${msg}`);
      this.logger.log("app", level, msg, run ? this.runFields(run) : {});
      return;
    }
    if (singleton === "audio" && action === "play") {
      const cueVal = args[0] ?? null;
      const cue = isBuiltinEnumValue(cueVal)
        ? cueVal.variant.toLowerCase()
        : formatValue(cueVal).toLowerCase();
      this.host.audioPlay(cue);
      this.trace.record(this.clock.now(), "audio:play", cue);
      return;
    }
    if (singleton === "toast") {
      const sev =
        action === "success" || action === "warn" || action === "error" ? action : "info";
      const text = formatValue(args[0] ?? "");
      this.pushToast(sev, text);
    }
  }

  /** `screen` and `event` fields of a run, for log entries. */
  private runFields(run: RunContext): Record<string, unknown> {
    return { ...this.screenField(run.scope), event: run.handlerState.eventName };
  }

  private screenField(scope: ScopeRuntime): Record<string, unknown> {
    const def = scope.stationDef ?? this.stationScope?.stationDef ?? null;
    return def ? { screen: def.name } : {};
  }

  private pushToast(severity: ToastMessage["severity"], text: string): void {
    const msg: ToastMessage = {
      id: this.nextToastId++,
      severity,
      text,
      timestamp: this.clock.now(),
    };
    this.toasts.push(msg);
    this.trace.record(this.clock.now(), "toast", `${severity}: ${text}`);
    for (const listener of this.toastListeners) {
      listener(msg);
    }
  }

  private invokeBehaviorAction(
    scope: IrBehaviorScope,
    behaviorId: number,
    action: string,
    args: readonly RuntimeValue[],
    run: RunContext,
  ): RuntimeValue | Promise<RuntimeValue> {
    const targetScope = scope === "app" ? this.appScope : run.scope.kind === "station" ? run.scope : this.stationScope;
    const inst = targetScope?.behaviors.get(behaviorId);
    if (!inst || !inst.callAction) return null;
    return inst.callAction(action, args);
  }

  // ---- Store read/write & reactive helpers ----

  private recordAndWritePlace(
    run: RunContext,
    place: IrPlace,
    value: RuntimeValue,
    station: ScopeRuntime | null,
  ): void {
    const epoch = place.scope === "global" ? 0 : (station?.epoch ?? 0);
    const key = placeKey(place, epoch);
    if (!run.segmentWrites.has(key)) {
      run.segmentWrites.set(key, {
        place,
        epoch,
        oldValue: deepClone(this.readPlace(place, station)),
      });
    }
    this.writePlace(place, deepClone(value), station);
  }

  private readPlace(place: IrPlace, station: ScopeRuntime | null): RuntimeValue {
    let cur: RuntimeValue =
      place.scope === "global"
        ? (this.globalValues[place.slot] ?? null)
        : (station?.locals[place.slot] ?? null);
    for (const f of place.fields) {
      if (isRecordValue(cur)) {
        cur = cur[f] ?? null;
      } else {
        return null;
      }
    }
    return cur;
  }

  private writePlace(place: IrPlace, value: RuntimeValue, station: ScopeRuntime | null): void {
    if (place.fields.length === 0) {
      if (place.scope === "global") {
        this.globalValues[place.slot] = value;
      } else if (station) {
        station.locals[place.slot] = value;
      }
      return;
    }
    const root =
      place.scope === "global"
        ? deepClone(this.globalValues[place.slot] ?? null)
        : deepClone(station?.locals[place.slot] ?? null);
    if (!isRecordValue(root)) return;
    let cursor = root as Record<string, RuntimeValue>;
    for (let i = 0; i < place.fields.length - 1; i++) {
      const next = cursor[place.fields[i]!];
      if (!next || !isRecordValue(next)) return;
      cursor = next as Record<string, RuntimeValue>;
    }
    cursor[place.fields[place.fields.length - 1]!] = value;
    if (place.scope === "global") {
      this.globalValues[place.slot] = root;
    } else if (station) {
      station.locals[place.slot] = root;
    }
  }

  private formatPlaceName(place: IrPlace): string {
    const base =
      place.scope === "global"
        ? `global.${this.ir.globals[place.slot]?.name ?? place.slot}`
        : `local.${this.stationScope?.stationDef?.locals[place.slot]?.name ?? place.slot}`;
    return place.fields.length > 0 ? `${base}.${place.fields.join(".")}` : base;
  }

  private isScopeLive(scope: ScopeRuntime): boolean {
    if (this.disposed || scope.controller.signal.aborted) return false;
    if (scope.kind === "app") return this.appScope === scope && scope.state === "active";
    return this.stationScope === scope && scope.state === "active";
  }

  private isRunLive(run: RunContext, allowExiting: boolean): boolean {
    if (this.disposed || run.controller.signal.aborted) return false;
    if (allowExiting) {
      return run.scope.state === "active" || run.scope.state === "exiting";
    }
    return this.isScopeLive(run.scope);
  }

  private flushUi(): void {
    for (const listener of this.flushListeners) {
      listener();
    }
  }

  private evalWidget(widget: IrWidget, env: EvalEnv): EvaluatedWidget {
    const props: Record<string, RuntimeValue> = {};
    for (const [k, expr] of Object.entries(widget.props)) {
      props[k] = evalExpr(expr, env);
    }
    const children = widget.children.map((c) => this.evalWidget(c, env));
    return {
      id: widget.id,
      kind: widget.kind,
      name: widget.name ?? null,
      props,
      binds: widget.binds,
      children,
    };
  }

  private makePureEnv(
    station: ScopeRuntime | null,
    bindings: ReadonlyMap<string, RuntimeValue>,
  ): EvalEnv {
    const base: EvalEnv = {
      ir: this.ir,
      clock: this.clock,
      readConfig: (slot) => this.configValues[slot] ?? null,
      readGlobal: (slot) => this.globalValues[slot] ?? null,
      readLocal: (slot) => station?.locals[slot] ?? null,
      readBinder: (name) => bindings.get(name) ?? null,
      readRow: () => null,
      readBehaviorExpr: (scope, behaviorId, prop) => {
        const target = scope === "app" ? this.appScope : station;
        const inst = target?.behaviors.get(behaviorId);
        return inst?.readExpr ? inst.readExpr(prop) : null;
      },
      readLabelBusy: (scope, handlerId) => this.isLabelBusy(scope, handlerId),
    };
    return bindings.size > 0 ? extendEvalEnv(base, bindings) : base;
  }
}

function findWidget(
  widgets: readonly IrWidget[],
  pred: (w: IrWidget) => boolean,
): IrWidget | null {
  for (const w of widgets) {
    if (pred(w)) return w;
    const found = findWidget(w.children, pred);
    if (found) return found;
  }
  return null;
}

/** Root-to-widget path of the widget with station-local `id`, or `null`. */
function findWidgetPath(widgets: readonly IrWidget[], id: number): IrWidget[] | null {
  for (const w of widgets) {
    if (w.id === id) return [w];
    const rest = findWidgetPath(w.children, id);
    if (rest) return [w, ...rest];
  }
  return null;
}

function findWidgetIdByName(widgets: readonly IrWidget[], name: string): number | null {
  for (const w of widgets) {
    if (w.name === name) return w.id;
    const found = findWidgetIdByName(w.children, name);
    if (found !== null) return found;
  }
  return null;
}

function matchesTrigger(trigger: IrTrigger, ev: TriggerEvent, scope: ScopeRuntime): boolean {
  switch (ev.kind) {
    case "app_lifecycle":
      return trigger.kind === "app_lifecycle" && trigger.event === ev.event;
    case "station_lifecycle":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "station_lifecycle" &&
        trigger.event === ev.event
      );
    case "change":
      if (trigger.kind !== "change") return false;
      if (trigger.place.scope !== ev.place.scope) return false;
      if (trigger.place.slot !== ev.place.slot) return false;
      if (trigger.place.scope === "local" && scope.epoch !== ev.epoch) return false;
      if (trigger.place.fields.length !== ev.place.fields.length) return false;
      for (let i = 0; i < trigger.place.fields.length; i++) {
        if (trigger.place.fields[i] !== ev.place.fields[i]) return false;
      }
      return true;
    case "app_behavior":
      return (
        trigger.kind === "app_behavior" &&
        trigger.behavior === ev.behavior &&
        trigger.event === ev.event
      );
    case "station_behavior":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "station_behavior" &&
        trigger.behavior === ev.behavior &&
        trigger.event === ev.event
      );
    case "widget":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "widget" &&
        trigger.widget === ev.widget &&
        trigger.event === ev.event
      );
  }
}

function extractBinders(ev: TriggerEvent): readonly RuntimeValue[] {
  if (ev.kind === "change") {
    return [ev.oldValue, ev.newValue];
  }
  return ev.binders;
}

/** Trace label of a trigger. Names come from the IR so the trace reads like the source (A-32). */
/** An event handler in words for log entries: `sign_in.click`, `Login.enter`, `app.start`. */
function handlerEventName(h: IrHandler, ir: IrApp, station: IrStation | null): string {
  if (h.label) return h.label;
  const t = h.trigger;
  switch (t.kind) {
    case "app_lifecycle":
      return `app.${t.event}`;
    case "station_lifecycle":
      return `${station?.name ?? "screen"}.${t.event}`;
    case "change":
      return t.place.scope === "global"
        ? `change of global.${ir.globals[t.place.slot]?.name ?? t.place.slot}`
        : `change of local.${station?.locals[t.place.slot]?.name ?? t.place.slot}`;
    case "app_behavior":
      return `${ir.app_scope.behaviors[t.behavior]?.name ?? `#${t.behavior}`}.${t.event}`;
    case "station_behavior":
      return `${station?.behaviors[t.behavior]?.name ?? `#${t.behavior}`}.${t.event}`;
    case "widget": {
      const w = station ? findWidget(station.layout, (x) => x.id === t.widget) : null;
      return `${w ? (w.name ?? `${w.kind}#${w.id}`) : `widget#${t.widget}`}.${t.event}`;
    }
  }
}

function describeTriggerEvent(ev: TriggerEvent, ir: IrApp, station: IrStation | null): string {
  switch (ev.kind) {
    case "app_lifecycle":
      return `app.${ev.event}`;
    case "station_lifecycle":
      return `station(${ir.stations[ev.stationId]?.name ?? ev.stationId}).${ev.event}`;
    case "change": {
      const target =
        ev.place.scope === "global"
          ? `global.${ir.globals[ev.place.slot]?.name ?? ev.place.slot}`
          : `local.${station?.locals[ev.place.slot]?.name ?? ev.place.slot}`;
      return `change ${target}`;
    }
    case "app_behavior": {
      const b = ir.app_scope.behaviors[ev.behavior]?.name ?? `#${ev.behavior}`;
      return `app:${b}.${ev.event}`;
    }
    case "station_behavior": {
      const b = ir.stations[ev.stationId]?.behaviors[ev.behavior]?.name ?? `#${ev.behavior}`;
      return `${b}.${ev.event}`;
    }
    case "widget": {
      const layout = ir.stations[ev.stationId]?.layout;
      const w = layout ? findWidget(layout, (x) => x.id === ev.widget) : null;
      const label = w ? (w.name ?? `${w.kind}#${w.id}`) : `widget#${ev.widget}`;
      return `${label}.${ev.event}`;
    }
  }
}
