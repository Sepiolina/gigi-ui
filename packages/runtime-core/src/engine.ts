import type { FileFilter, FileHandle, HostBridge } from "@gembarq/host-bridge";
import type {
  IrAction,
  IrApp,
  IrBehavior,
  IrBehaviorScope,
  IrCondition,
  IrExpr,
  IrHandler,
  IrPlace,
  IrScopeRef,
  IrStation,
  IrTy,
  IrWidget,
} from "@gembarq/ir-types";
import {
  BehaviorRegistry,
  type KeyEventSource,
  type WidgetAccess,
} from "./behavior.js";
import { createDefaultBehaviorRegistry } from "./behaviors/index.js";
import { apiRequestMeta, buildHttpRequestSpec, withoutValues } from "./engine-http.js";
import type {
  HandlerRuntimeState,
  RunContext,
  ScopeRuntime,
  StepOutcome,
  TriggerEvent,
  RunStep,
} from "./engine-state.js";
import {
  describeTriggerEvent,
  extractBinders,
  findWidget,
  findWidgetIdByName,
  findWidgetPath,
  handlerEventName,
  isPromise,
  matchesTrigger,
  placeKey,
} from "./engine-triggers.js";
import type { FolderAccess } from "./behaviors/folder.js";
import type { FlowConfirmResult, FlowStepInfo, WidgetInteraction } from "./behaviors/input-flow.js";
import { AlertQueue, type AlertKind, type AlertView } from "./alerts.js";
import type { BuiltinText } from "./builtin-texts.js";
import { SystemClock, type Clock } from "./clock.js";
import { evalExpr, extendEvalEnv, matchPattern, type EvalEnv } from "./eval.js";
import { AppLanguages } from "./languages.js";
import { RuntimeLogger, type LogLevels } from "./logger.js";
import type { OutsideInput } from "./operator.js";
import { patternOf } from "./pattern.js";
import { ScreenParts, type BannerMessage, type LockPanelView } from "./screen-parts.js";
import { linkSignal } from "./signal.js";
import { formatTraceValue, TraceLog } from "./trace.js";
import {
  assertSafeInt,
  decodeWireValue,
  deepClone,
  deepEqual,
  formatValue,
  httpErrorToValue,
  isBuiltinEnumValue,
  isRecordValue,
  makeErr,
  makeOk,
  isTaggedValue,
  makeTagged,
  readTaggedField,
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
  /** Log levels per category (A-38); Gembarq Instancer sends them at boot. Default: `info`. */
  readonly logLevels?: LogLevels;
  /** The language to show first (A-68), when the app has it. Default: the one it is written in. */
  readonly language?: string;
  /**
   * Carry on from an earlier run of the same app after an edit (A-41): the start events do not
   * fire again, the named screen opens without its `enter` event, and kept values replace the
   * initial ones where the field still exists with the same shape.
   */
  readonly resume?: RuntimeResume;
}

/** Triggers of a widget that tell what happened to it, not what the operator did. */
const PART_EVENTS: ReadonlySet<string> = new Set(["shown", "closed", "locked", "unlocked"]);

/** What {@link GembarqRuntime.snapshotState} keeps across an edit (A-41). */
export interface RuntimeResume {
  /** The screen that was open, by name. */
  readonly station: string | null;
  /** The language that was shown (A-68). */
  readonly language?: string;
  readonly globals: Readonly<Record<string, RuntimeValue>>;
  readonly locals: Readonly<Record<string, RuntimeValue>>;
  /** Locked values of every screen, the popups that were open, and visibility overrides (A-81, A-82). */
  readonly locked?: KeptLocks;
  readonly popups?: readonly string[];
  readonly visibility?: readonly { readonly name: string; readonly shown: boolean }[];
}

/** By screen and `LockPanel`, the `local` fields it holds while it is locked. */
type KeptLocks = Readonly<Record<string, Readonly<Record<string, RuntimeValue>>>>;

/** What {@link GembarqRuntime.runHandler} did (A-41). */
export type RunHandlerResult = "started" | "conditions" | "not_here";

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
  private readonly shownFaults = new Set<string>();
  private readonly keySource: KeyEventSource | undefined;

  private readonly configValues: RuntimeValue[] = [];
  private readonly globalValues: RuntimeValue[] = [];
  private readonly flushListeners = new Set<() => void>();
  private readonly stepListeners = new Set<(step: RunStep) => void>();
  private readonly inputListeners = new Set<(input: OutsideInput) => void>();
  private readonly toastListeners = new Set<(toast: ToastMessage) => void>();
  readonly toasts: ToastMessage[] = [];
  private readonly alerts: AlertQueue;
  private readonly speech: AppLanguages;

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

  /** How often a focus was asked for, so that Enter does not take it from the app again. */
  private focusAsks = 0;
  /**
   * Values in a locked `LockPanel` stay when the operator leaves the screen, until they press
   * Change (A-82). By `Screen/panel`.
   */
  private locked: Record<string, Readonly<Record<string, RuntimeValue>>> = {};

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
    this.speech = new AppLanguages(this.ir, options.language);
    if (options.resume?.language !== undefined) this.speech.set(options.resume.language);
    this.logger = new RuntimeLogger(this.host, this.clock, options.logLevels ?? {}, { app: this.ir.app.name });
    this.alerts = new AlertQueue(this.clock, () => this.logger.log("event", "error", "An alert has no code that opens it. Holding its button closes it instead.", {}));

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
      parts: null,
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
      this.locked = { ...resume.locked };
      const at = this.ir.stations.findIndex((st) => st.name === resume.station);
      this.trace.record(this.clock.now(), "app:resume", at >= 0 ? (resume.station ?? "") : "start station");
      this.logger.log("screen", "info", "Edits applied", { screen: at >= 0 ? resume.station : null });
      if (at >= 0) {
        this.enterStation(at, resume.locals);
        for (const p of resume.popups ?? []) this.stationScope?.parts?.restorePopup(p);
        for (const v of resume.visibility ?? []) this.stationScope?.parts?.restoreVisible(v.name, v.shown);
      } else this.enterStation(this.ir.app.start_station);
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

  /** Calls `listener` for every step a run takes (Studio's marks in the sheet, A-50). */
  onStep(listener: (step: RunStep) => void): () => void {
    this.stepListeners.add(listener);
    return () => {
      this.stepListeners.delete(listener);
    };
  }

  /**
   * Calls `listener` for what an operator, a scanner or a timer does, before the app hears it: a
   * recorder of tests in Studio (A-66). Typed and scanned values are in it, so never log them.
   */
  onInput(listener: (input: OutsideInput) => void): () => void {
    this.inputListeners.add(listener);
    return () => {
      this.inputListeners.delete(listener);
    };
  }

  private input(i: OutsideInput): void {
    for (const l of this.inputListeners) l(i);
  }

  /** Tells {@link onInput} about a trigger that came from outside the app. */
  private noteInput(ev: TriggerEvent): void {
    if (this.inputListeners.size === 0) return;
    if (ev.kind === "widget" && PART_EVENTS.has(ev.event)) return;
    if (ev.kind === "widget") return this.input({ kind: "widget", widget: ev.widget, event: ev.event, binders: ev.binders });
    const defs = ev.kind === "station_behavior" ? this.ir.stations[ev.stationId]?.behaviors : ev.kind === "app_behavior" ? this.ir.app_scope.behaviors : undefined;
    if (!defs || (ev.kind !== "station_behavior" && ev.kind !== "app_behavior")) return;
    const kind = defs[ev.behavior]?.kind;
    if (kind === "Timer") this.input({ kind: "timer" });
    else if (kind === "KeyInput" && (ev.event === "scan" || ev.event === "hotkey")) this.input({ kind: ev.event, value: ev.binders[0] ?? null });
  }

  private step(run: RunContext, action: readonly [number, number] | null, part?: number): void {
    if (this.stepListeners.size === 0) return;
    const s: RunStep = { runId: run.runId, event: run.handlerState.handler.src, action, ...(part !== undefined ? { part } : {}) };
    for (const l of this.stepListeners) l(s);
  }

  /** Subscribes to toast notifications. Returns an unsubscribe function. */
  onToast(listener: (toast: ToastMessage) => void): () => void {
    this.toastListeners.add(listener);
    return () => {
      this.toastListeners.delete(listener);
    };
  }

  // ---- Languages (A-68) ----

  /** The language the app is written in, then the ones it is translated into. */
  get languages(): readonly string[] {
    return this.speech.all;
  }

  /** The language of the texts on the screen. */
  get language(): string {
    return this.speech.current;
  }

  /** Shows the app in one of its {@link languages}. What it keeps and sends does not change. */
  setLanguage(code: string): void {
    if (code === this.language || !this.speech.set(code)) return;
    this.trace.record(this.clock.now(), "language", code);
    this.logger.log("screen", "info", "Language changed", { language: code });
    this.flushUi();
  }

  /** A text of Gembarq itself, such as the name of a button in a file list. */
  say(text: BuiltinText, ...values: (string | number)[]): string {
    return this.speech.say(text, values);
  }

  /** A finished text in the language of the screen, or as it is when nobody translated it. */
  translate(text: string): string {
    return this.speech.text(text);
  }

  // ---- Popups (A-54) ----

  /** The popup on the screen, or `null`. */
  get alert(): AlertView | null {
    return this.alerts.current;
  }

  /** How many popups wait behind {@link alert}. */
  get alertsWaiting(): number {
    return this.alerts.waiting;
  }

  /** Subscribes to popups opening, changing and closing. Returns an unsubscribe function. */
  onAlert(listener: () => void): () => void {
    return this.alerts.subscribe(listener);
  }

  /** Reports a press on button `index` of popup `id`. */
  pressAlert(id: number, index: number): void {
    const button = this.alert?.id === id ? this.alert.buttons[index] : undefined;
    if (button !== undefined) this.input({ kind: "popup", button });
    this.alerts.press(id, index);
  }

  /** Reports that the button of a hold-to-close popup is pressed down (`true`) or let go. */
  holdAlert(id: number, down: boolean): void {
    const open = this.alert;
    if (open?.id === id && open.kind === "hold" && open.holding !== down) {
      this.input(down ? { kind: "popup", button: open.buttons[0] ?? "" } : { kind: "popup_let_go" });
    }
    if (down) this.alerts.holdStart(id);
    else this.alerts.holdStop(id);
  }

  /** Reports that the operator closed the list of popup `id` (`choose`) without a pick. */
  dismissAlert(id: number): void {
    if (this.alert?.id === id && this.alert.kind === "choose") this.input({ kind: "popup_dismissed" });
    this.alerts.dismiss(id);
  }

  /** Reports a code typed into popup `id`. `true` when it opened it. */
  tryAlertCode(id: number, code: string): boolean {
    if (this.alert?.id === id && code.trim() !== "") this.input({ kind: "popup_code", code });
    const ok = this.alerts.tryCode(id, code);
    if (!ok && code.trim() !== "") this.logger.log("event", "warn", "A wrong code was typed into an alert", {});
    return ok;
  }

  // ---- Popups of the screen, locked values, banners (A-81, A-82) ----

  /** The open `Popup` widgets, the one in front last. */
  get popups(): readonly IrWidget[] {
    return this.stationScope?.parts?.popups ?? [];
  }

  /** The operator closed `Popup` `id`. */
  dismissPopup(id: number): void {
    if (this.alert || !this.popups.some((w) => w.id === id)) return;
    this.input({ kind: "widget", widget: id, event: "dismiss", binders: [] });
    this.stationScope?.parts?.dismiss(id);
  }

  /** What an event says in banner `id`, or `null` while it shows its own text. */
  bannerMessage(id: number): BannerMessage | null {
    return this.stationScope?.parts?.banner(id) ?? null;
  }

  /** How `LockPanel` `id` stands. */
  lockPanel(id: number): LockPanelView | null {
    return this.stationScope?.parts?.panel(id) ?? null;
  }

  /** Whether widget `id` is a field in a locked `LockPanel`, so its value can only be read. */
  isLocked(id: number): boolean {
    return this.stationScope?.parts?.isLocked(id) ?? false;
  }

  /** Whether widget `id` is currently shown (respecting `show()`/`hide()`/`toggle()` overrides). */
  isVisible(id: number): boolean {
    return this.stationScope?.parts?.isVisible(id) ?? true;
  }

  /** Whether the operator can get at widget `id`: not in a closed popup and not locked. */
  isReachable(id: number): boolean {
    return this.stationScope?.parts?.reachable(id) ?? true;
  }

  /** The operator pressed the button of `LockPanel` `id`. */
  pressLock(id: number): void {
    if (this.alert) return;
    this.input({ kind: "widget", widget: id, event: "press_lock", binders: [] });
    this.stationScope?.parts?.press(id);
  }

  /**
   * Enter in a field: in a `LockPanel` the cursor goes on. Give `asked` from {@link focusCount}
   * before the app heard of the Enter, so that a focus it asked for stays.
   */
  enterField(id: number, asked: number): FlowConfirmResult {
    return asked === this.focusAsks ? (this.stationScope?.parts?.enter(id) ?? "ignored") : "ignored";
  }

  /** How many times a widget was asked to take the focus. */
  get focusCount(): number {
    return this.focusAsks;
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
    if (st) this.keepLocked(st);
    const popups = this.popups.map((w) => w.name).filter((n) => n != null);
    const visibility = this.stationScope?.parts?.visibilityOverrides() ?? [];
    return { station: this.currentStationName, language: this.language, globals, locals, locked: deepClone(this.locked) as KeptLocks, popups, visibility };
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
    const guard = this.evaluateGuard(sc, hs.handler, args);
    if (!guard.ok) {
      this.logSkipped(sc, hs, guard.failed, "info");
      return "conditions";
    }
    const draining = this.drainingFifo;
    this.drainingFifo = true;
    try {
      this.applyPolicyAndStart(sc, hs, args, guard.bindings, 0, false);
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
    return this.evalShown(expr, this.makeShownEnv());
  }

  /** Evaluates a row-scoped [`IrExpr`] (for `DataTable` `Column` and `LogView` rows). */
  evalExprWithRow(expr: IrExpr, row: RuntimeValue): RuntimeValue {
    return this.evalShown(expr, { ...this.makeShownEnv(), readRow: () => row });
  }

  /**
   * What an operator reads for `expr`, in the language of the screen (A-68). Use it for the
   * settings that the descriptors mark as `shown`, and {@link evalPureExpr} for values.
   */
  evalText(expr: IrExpr): RuntimeValue {
    return this.evalShown(expr, this.makeShownEnv(), true);
  }

  /** {@link evalText} for a cell of a table or a line of a log. */
  evalTextWithRow(expr: IrExpr, row: RuntimeValue): RuntimeValue {
    return this.evalShown(expr, { ...this.makeShownEnv(), readRow: () => row }, true);
  }

  /**
   * A value of the screen. One that cannot be worked out is `null`, so the setting falls back to
   * its default and the rest of the screen stays usable.
   */
  private evalShown(expr: IrExpr, env: EvalEnv, translated = false): RuntimeValue {
    try {
      return translated ? this.speech.eval(expr, env) : evalExpr(expr, env);
    } catch (fault) {
      this.displayFault(fault);
      return null;
    }
  }

  private makeShownEnv(): EvalEnv {
    return {
      ...this.makePureEnv(this.stationScope, new Map()),
      onDisplayFault: (fault) => this.displayFault(fault),
    };
  }

  /** Logged once per screen visit: the screen is drawn again at every change. */
  private displayFault(fault: unknown): void {
    const message = fault instanceof Error ? fault.message : String(fault);
    const scope = this.stationScope;
    const key = `${scope?.epoch ?? 0}:${message}`;
    if (this.shownFaults.has(key)) return;
    this.shownFaults.add(key);
    this.logger.log("screen", "error", `A value on the screen cannot be worked out: ${message}`, {
      ...(scope ? this.screenField(scope) : {}),
      fault: fault instanceof RuntimeFault ? fault.kind : "runtime_error",
    });
  }

  /** Evaluates the current station's layout widget tree against current stores and reactive state. */
  evaluateLayout(): EvaluatedWidget[] {
    const st = this.stationScope;
    if (!st || !st.stationDef) return [];
    const env = this.makeShownEnv();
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

  // ---- Folders and files (A-60) ----

  /** The `Folder` that a widget's `folder` setting names, while its scope is open. */
  folder(expr: IrExpr | undefined): FolderAccess | null {
    if (expr?.op !== "behavior_ref") return null;
    const target = expr.scope === "app" ? this.appScope : this.stationScope;
    return target?.behaviors.get(expr.behavior)?.folder ?? null;
  }

  /**
   * Lets the operator pick files in the system's dialog, for the open screen. `null` when they
   * closed it, or left the screen before it answered.
   */
  async pickFiles(filters: readonly FileFilter[], multiple: boolean): Promise<readonly FileHandle[] | null> {
    const st = this.stationScope;
    if (!st || st.state !== "active") return null;
    const files = await this.host.dialogOpen({ scopeId: st.scopeId, epoch: st.epoch, filters, multiple }, st.controller.signal);
    return this.stationScope === st && files !== null && files.length > 0 ? files : null;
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
    this.input({ kind: "confirm", widget: widgetId });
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
    this.askFocus(widgetId, st);
    this.flushUi();
  }

  private askFocus(widget: number, st: ScopeRuntime): void {
    this.focusRequest = { widget, epoch: st.epoch };
    this.focusAsks++;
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
        if (path.some((w) => (st.parts ? !st.parts.isVisible(w.id) : prop(w, "visible") === false))) return false;
        if (st.parts?.reachable(id) === false) return false;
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
        if (st.state === "active") this.askFocus(id, st);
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
          // The compiler rejects invalid patterns (E2043); never block the operator.
          if (patternOf(pattern)?.fits(value) === false) return false;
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
      case "FileField":
        return value !== null;
      case "Toggle":
      case "Button":
        return true;
      default:
        return false;
    }
  }

  private makeParts(st: ScopeRuntime): ScreenParts {
    const def = st.stationDef!;
    // As a value of the app: a setting that cannot be worked out counts as not set.
    const prop = (w: IrWidget, name: string): RuntimeValue | undefined => {
      const expr = w.props[name];
      return expr ? this.evalShown(expr, this.makePureEnv(st, new Map())) : undefined;
    };
    const value = (w: IrWidget): RuntimeValue => {
      const place = w.binds["bind"];
      return place ? this.readPlace(place, st) : (prop(w, "bind") ?? null);
    };
    return new ScreenParts({
      layout: def.layout,
      prop,
      value,
      complete: (w) => this.isWidgetValueComplete(w, value(w), prop, "enter"),
      emit: (widget, event, depth) => {
        if (st.state !== "active") return;
        if (depth > MAX_CHANGE_CASCADE_DEPTH) throw new RuntimeFault("change_cascade_limit", `events set each other off more than ${MAX_CHANGE_CASCADE_DEPTH} times`);
        this.enqueueTrigger({ kind: "widget", stationId: st.stationId!, epoch: st.epoch, widget, event, binders: [], cascadeDepth: depth });
      },
      focus: (widget) => {
        if (st.state !== "active") return;
        this.askFocus(widget, st);
        // At once: the next key of a scanner comes a few milliseconds later.
        this.flushUi();
      },
      sound: (cue) => this.playCue(cue),
      trace: (kind, detail) => this.trace.record(this.clock.now(), kind, detail),
      changed: () => this.flushUi(),
    });
  }

  /** Remembers what the locked panels of `st` hold, for when its screen opens again. */
  private keepLocked(st: ScopeRuntime): void {
    const def = st.stationDef;
    if (!def || !st.parts) return;
    const prefix = `${def.name}/`;
    for (const key of Object.keys(this.locked)) if (key.startsWith(prefix)) delete this.locked[key];
    for (const { name, fields } of st.parts.locked()) {
      const held: Record<string, RuntimeValue> = {};
      for (const f of fields) {
        const place = f.binds["bind"];
        const local = place?.scope === "local" ? def.locals[place.slot] : undefined;
        if (local) held[local.name] = deepClone(st.locals[local.slot] ?? null);
      }
      this.locked[prefix + name] = held;
    }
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

    this.keepLocked(st);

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
      parts: null,
    };
    st.parts = this.makeParts(st);
    this.stationScope = st;

    const initEnv = this.makePureEnv(st, new Map());
    for (const local of def.locals) {
      st.locals[local.slot] = deepClone(evalExpr(local.init, initEnv));
      if (keep && local.name in keep && sameShape(keep[local.name]!, st.locals[local.slot]!)) {
        st.locals[local.slot] = deepClone(keep[local.name]!);
      }
    }

    // Locked values stay until the operator presses Change, whatever screen they go to (A-82).
    for (const [key, held] of Object.entries(this.locked)) {
      if (!key.startsWith(`${def.name}/`)) continue;
      for (const local of def.locals) {
        if (local.name in held && sameShape(held[local.name]!, st.locals[local.slot]!)) st.locals[local.slot] = deepClone(held[local.name]!);
      }
    }
    for (const key of Object.keys(this.locked)) {
      if (key.startsWith(`${def.name}/`)) st.parts.restoreLock(key.slice(def.name.length + 1));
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

    // Initial focus: the first `autofocus: true` widget that can be reached, else the first input
    // flow's first step.
    {
      const env = this.makePureEnv(st, new Map());
      const target = findWidget(def.layout, (w) => {
        const expr = w.props["autofocus"];
        return expr !== undefined && evalExpr(expr, env) === true && st.parts!.reachable(w.id);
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
        resolveApiRequestMeta: (apiId) => apiRequestMeta(this.ir.apis[apiId], this.makePureEnv(this.stationScope, new Map())),
        emitToast: (severity, text) => this.pushToast(severity, this.translate(text)),
        openAlert: (kind, args, signal) => this.openAlert(kind, args, args.map((a) => this.speech.value(a)), signal),
        alertOpen: () => this.alerts.current !== null,
        bindType: (prop) => {
          const place = bdef.binds?.[prop];
          return place ? this.placeType(place, scope) : null;
        },
        readBind: (prop) => {
          const place = bdef.binds?.[prop];
          if (!place || !this.isScopeLive(scope)) return null;
          return deepClone(this.readPlace(place, scope.kind === "station" ? scope : null));
        },
        writeBind: (prop, value) => {
          const place = bdef.binds?.[prop];
          if (!place || !this.isScopeLive(scope)) return;
          // A local can only be written while its station is the open one.
          if (place.scope === "local" && this.stationScope !== scope) return;
          this.writeTwoWayBind(place, value);
        },
        changed: () => {
          if (this.isScopeLive(scope)) this.flushUi();
        },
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
    this.noteInput(ev);
    if (this.disposed || this.heldByAlert(ev)) return;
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
    let ran = false;
    const skipped: Array<{ scope: ScopeRuntime; state: HandlerRuntimeState; failed: number }> = [];

    for (const { scope, state } of candidates) {
      // Re-check scope liveness before every handler invocation (RFC-001 §9.3 step 3).
      if (!this.isScopeLive(scope)) {
        continue;
      }

      // Evaluate dispatch-time guard (`when ...`). False guard ignores trigger without touching busy/queue.
      const guard = this.evaluateGuard(scope, state.handler, binders);
      if (!guard.ok) {
        skipped.push({ scope, state, failed: guard.failed });
        continue;
      }

      ran = true;
      this.applyPolicyAndStart(scope, state, binders, guard.bindings, ev.cascadeDepth, inAppError);
    }

    // Someone pressed or scanned and nothing happened: say why. Anything else (timers, changes,
    // another event that did run) is a detail.
    const level = !ran && this.isOperatorInput(ev) ? "info" : "debug";
    for (const s of skipped) this.logSkipped(s.scope, s.state, s.failed, level);
  }

  /**
   * While a popup is open, presses and scans are for the popup, so nothing goes on behind it
   * (A-54). Timers, answers and changes still run.
   */
  private heldByAlert(ev: TriggerEvent): boolean {
    const open = this.alerts.current;
    if (!open || !this.isOperatorInput(ev)) return false;
    if ("event" in ev && ev.event === "scan") {
      // The code itself is never logged: it may be someone's badge.
      const res = this.alerts.scan(formatValue(ev.binders[0] ?? ""));
      if (res === "wrong_code") this.logger.log("event", "warn", "A wrong code was scanned for an alert", {});
      if (res === "ignored") this.logger.log("event", "info", "Ignored a scan: an alert is open", {});
    } else {
      this.logger.log("event", "info", "Ignored: an alert is open", {});
    }
    return true;
  }

  private openAlert(kind: AlertKind, args: readonly RuntimeValue[], seen: readonly RuntimeValue[], signal: AbortSignal, fields: Record<string, unknown> = {}): Promise<RuntimeValue> {
    this.trace.record(this.clock.now(), "alert", `${kind}: ${formatValue(args[0] ?? "")}`);
    // The title may hold a value of the app, so the log names the event instead.
    this.logger.log("event", "info", "Alert opened", { ...fields, alert: kind });
    const openedAt = this.clock.now();
    return this.alerts.open(kind, args, signal, seen, this.say("OK")).then((answer) => {
      const picked = kind === "ask" || (kind === "choose" && answer !== null);
      const how = signal.aborted ? "its event stopped" : picked ? `“${formatValue(answer)}” was pressed` : kind === "unlock" ? "a code opened it" : "the operator closed it";
      this.trace.record(this.clock.now(), "alert:closed", how);
      this.logger.log("event", "info", `Alert closed: ${how}`, { ...fields, alert: kind, ms: this.clock.now() - openedAt });
      return answer;
    });
  }

  /** Whether a person or a scanner caused this trigger. */
  private isOperatorInput(ev: TriggerEvent): boolean {
    if (ev.kind === "widget") return !PART_EVENTS.has(ev.event);
    const kind =
      ev.kind === "station_behavior"
        ? this.ir.stations[ev.stationId]?.behaviors[ev.behavior]?.kind
        : ev.kind === "app_behavior"
          ? this.ir.app_scope.behaviors[ev.behavior]?.kind
          : undefined;
    return kind === "KeyInput";
  }

  /**
   * Logs that an event did not run because of a condition (A-48). `row` is its place in the event
   * sheet and `condition` the first condition that was not met, both counted from 1.
   */
  private logSkipped(scope: ScopeRuntime, hs: HandlerRuntimeState, failed: number, level: "info" | "debug"): void {
    this.logger.log("event", level, `Skipped, the conditions are not met: ${hs.eventName}`, {
      ...this.screenField(scope),
      event: hs.eventName,
      row: hs.handler.id + 1,
      condition: failed + 1,
    });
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
          const oldest = policy.overflow === "drop_oldest";
          this.logger.log(
            "event",
            "warn",
            oldest ? `Queue full (${policy.max}), dropped the oldest: ${hs.eventName}` : `Queue full (${policy.max}), dropped the newest: ${hs.eventName}`,
            { event: hs.eventName, ...this.screenField(scope) },
          );
          if (oldest) {
            hs.queue.shift();
            hs.queue.push({ binders, cascadeDepth });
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
        hs.queue.push({ binders, cascadeDepth });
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

  /**
   * The operator is changing what stands in field `widget`. A `submit` with `cancel_previous` that
   * still works on the old text is out of date now, so its answer must not count for the new one
   * (A-82). Called before the new text is written.
   */
  outdateEntry(widget: number): void {
    const st = this.stationScope;
    for (const hs of st?.handlerStates.values() ?? []) {
      const { trigger, policy } = hs.handler;
      const run = hs.activeRun;
      if (!run || policy.kind !== "cancel_previous" || trigger.kind !== "widget" || trigger.widget !== widget || trigger.event !== "submit") continue;
      this.logger.log("event", "debug", `Stopped, another entry was started: ${hs.eventName}`, { event: hs.eventName, ...this.screenField(st!) });
      this.trace.record(this.clock.now(), "policy:cancel_previous", `handler#${hs.handler.id} abort_run#${run.runId}`);
      run.controller.abort("cancel_previous");
      run.unlinkScope();
      hs.activeRun = null;
    }
  }

  /** Tests the `when` conditions in order; `failed` is the index of the first one not met. */
  private evaluateGuard(
    scope: ScopeRuntime,
    handler: IrHandler,
    binders: readonly RuntimeValue[],
  ): { readonly ok: true; readonly bindings: Map<string, RuntimeValue> } | { readonly ok: false; readonly failed: number } {
    const bindings = new Map<string, RuntimeValue>();
    for (let i = 0; i < handler.binders.length; i++) {
      bindings.set(handler.binders[i]!, binders[i] ?? null);
    }
    for (const [i, cond] of handler.guard.entries()) {
      const env = this.makePureEnv(scope.kind === "station" ? scope : null, bindings);
      if (!this.evalCondition(cond, env, bindings)) {
        return { ok: false, failed: i };
      }
    }
    return { ok: true, bindings };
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
    this.step(run, null);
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

    this.step(run, null);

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
      if (wasActive && run.scope.kind === "app") this.startNextQueued(run.scope, hs);
      return;
    }

    this.commitSegment(run, false);

    // Dequeue next queued trigger if this handler is still idle and its scope is still live.
    if (wasActive) this.startNextQueued(run.scope, hs);
  }

  /**
   * Starts the next waiting trigger whose conditions still hold (A-48). They were met when it was
   * queued, but the run before it may have changed that, so they are tested again with the values
   * of now; a trigger that no longer fits is skipped and logged.
   */
  private startNextQueued(scope: ScopeRuntime, hs: HandlerRuntimeState): void {
    while (hs.activeRun === null && hs.queue.length > 0 && this.isScopeLive(scope)) {
      const next = hs.queue.shift()!;
      let guard: ReturnType<typeof this.evaluateGuard>;
      try {
        guard = this.evaluateGuard(scope, hs.handler, next.binders);
      } catch (err) {
        this.reportFault(scope, hs, err, false);
        continue;
      }
      if (guard.ok) this.startRun(scope, hs, next.binders, guard.bindings, next.cascadeDepth, false);
      else this.logSkipped(scope, hs, guard.failed, "info");
    }
  }

  private handleRunFault(run: RunContext, err: unknown): void {
    // D-06: no partial rollback of already-committed writes.
    this.commitSegment(run, false);
    this.reportFault(run.scope, run.handlerState, err, run.inAppError);
  }

  /** Traces, logs and shows a fault of an event, then raises `app.error`. */
  private reportFault(scope: ScopeRuntime, hs: HandlerRuntimeState, err: unknown, inAppError: boolean): void {
    const fault =
      err instanceof RuntimeFault
        ? err
        : new RuntimeFault("runtime_error", err instanceof Error ? err.message : String(err));
    this.trace.record(this.clock.now(), "fault", `${fault.kind}: ${fault.message}`);
    this.logger.log("event", "error", `Event failed: ${hs.eventName}: ${fault.message}`, {
      ...this.screenField(scope),
      event: hs.eventName,
      fault: fault.kind,
    });
    this.pushToast("error", this.translate(fault.message));

    if (!inAppError && !this.disposed) {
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
    this.step(run, action.src);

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
        const text = action.singleton === "toast" && action.args[0] ? formatValue(this.speech.eval(action.args[0], env)) : "";
        this.invokeSingleton(action.singleton, action.action, args, text, run);
        return { kind: "continue" };
      }

      case "call_behavior": {
        const args = action.args.map((a) => evalExpr(a, env));
        this.invokeBehaviorAction(action.scope, action.behavior, action.action, args, run);
        return { kind: "continue" };
      }

      case "call_widget": {
        // The words are kept as the operator reads them now.
        const text = action.args[0] ? formatValue(this.speech.eval(action.args[0], env)) : "";
        stationForEnv?.parts?.call(action.widget, action.action, text, run.cascadeDepth + 1);
        return { kind: "continue" };
      }

      case "await_endpoint": {
        const args = action.args.map((a) => evalExpr(a, env));
        return this.suspendEndpointCall(action.api, action.endpoint, args, run, allowExiting).then(
          (res) => (res === null ? { kind: "aborted" } : { kind: "continue" }),
        );
      }

      case "await_singleton": {
        const args = action.args.map((a) => evalExpr(a, env));
        return this.suspendSingletonCall(action.singleton, action.action, args, action.args.map((a) => this.speech.eval(a, env)), run, allowExiting).then(
          (): StepOutcome => ({ kind: this.isRunLive(run, allowExiting) ? "continue" : "aborted" }),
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
        ).then((res) => (res === null ? { kind: "aborted" } : { kind: this.wentWell(res, action.action) ? "continue" : "stop" }));
      }

      case "when": {
        for (const [part, branch] of action.branches.entries()) {
          const branchBindings = new Map(bindings);
          if (branch.conditions == null) {
            this.step(run, action.src, part);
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
            this.step(run, action.src, part);
            return this.execActionList(branch.body, run, branchBindings, allowExiting);
          }
        }
        return { kind: "continue" };
      }

      case "match": {
        const scrut = this.evalMaybeAwait(action.scrutinee, run, bindings, allowExiting);
        const dispatchMatch = (scrutVal: RuntimeValue): StepOutcome | Promise<StepOutcome> => {
          if (!this.isRunLive(run, allowExiting)) return { kind: "aborted" };
          for (const [part, arm] of action.arms.entries()) {
            const armBindings = new Map(bindings);
            if (matchPattern(arm.pat, scrutVal, armBindings)) {
              this.step(run, action.src, part);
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
    if (expr.op === "await_singleton") {
      const args = expr.args.map((a) => evalExpr(a, env));
      return this.suspendSingletonCall(expr.singleton, expr.action, args, expr.args.map((a) => this.speech.eval(a, env)), run, allowExiting);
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
    const env = this.makePureEnv(run.scope.kind === "station" ? run.scope : this.stationScope, new Map());
    const spec = buildHttpRequestSpec(this.ir, env, reqId, run, api, ep, args);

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
      const ms = this.clock.now() - sentAt;
      // A refusal comes as an error from Gembarq Instancer and as a status from a test host.
      const refused =
        !resp.ok && resp.error.tag === "Status"
          ? { code: resp.error.code, body: resp.error.body }
          : resp.ok && resp.status >= 400
            ? { code: resp.status, body: typeof resp.body === "string" ? resp.body : JSON.stringify(resp.body ?? "") }
            : null;
      const decoded = resp.ok && !refused ? decodeWireValue(resp.body, ep.response, this.ir, api.json_case) : null;

      if (refused) {
        this.logger.log("api", "warn", `${callName} answered ${refused.code} in ${ms} ms`, apiFields({ status: refused.code }), reqId);
      } else if (!resp.ok) {
        const why = "message" in resp.error ? resp.error.message : resp.error.tag === "Timeout" ? "timed out" : resp.error.tag;
        this.logger.log("api", "warn", `${callName} failed: ${why}`, apiFields({ error: resp.error.tag }), reqId);
      } else if (decoded && !decoded.ok) {
        this.logger.log(
          "api",
          "warn",
          `${callName} answered ${resp.status}, but the answer does not fit its type: ${withoutValues(decoded.message)}`,
          apiFields({ status: resp.status, error: "Decode" }),
          reqId,
        );
      } else {
        this.logger.log("api", "info", `${callName} answered ${resp.status} in ${ms} ms`, apiFields({ status: resp.status }), reqId);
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

      if (refused) return makeErr(makeTagged("Status", [refused.code, refused.body]));
      if (!resp.ok) return makeErr(httpErrorToValue(resp.error));
      if (!decoded!.ok) return makeErr(makeTagged("Decode", [decoded!.message]));
      if (ep.ok_when) {
        // A server that always answers 200 says in a field whether it worked (A-82).
        const said = isRecordValue(decoded!.value) ? (decoded!.value[ep.ok_when.field] ?? null) : null;
        if (formatValue(said ?? "").trim() !== ep.ok_when.text) {
          this.logger.log("api", "warn", `${callName} answered ${resp.status}, but its "${ep.ok_when.field}" says that it did not work`, apiFields({ status: resp.status, error: "Refused" }), reqId);
          return makeErr(said === null || said === "" ? makeTagged("Decode", [`"${ep.ok_when.field}" is empty`]) : makeTagged("Status", [resp.status, formatValue(said)]));
        }
      }
      return makeOk(decoded!.value);
    });
  }

  /**
   * `await store.export("…")` on its own: an error is shown to the operator, and the event goes on
   * only when it worked (A-82). Apps built before that were left alone, and still are.
   */
  private wentWell(res: RuntimeValue, action: string): boolean {
    if (!this.ir.requires.host_capabilities.includes("blocks") || !isTaggedValue(res)) return true;
    if (res.ctor === "Err") {
      const why = res.args[0] ?? null;
      const reason = this.translate(isTaggedValue(why) ? formatValue(readTaggedField(why, "message")) : formatValue(why));
      const writes = ["export", "save", "save_as", "save_text"].includes(action);
      this.pushToast("error", action === "add" ? this.say("Not kept on this PC: {1}", reason) : writes ? this.say("The file was not saved: {1}", reason) : reason);
      return false;
    }
    const got = res.ctor === "Ok" ? (res.args[0] ?? null) : null;
    return !(isTaggedValue(got) && got.ctor === "Cancelled");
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

  /** `await alert.ask(…)`: the event waits, as it does for a server. */
  private suspendSingletonCall(singleton: string, action: string, args: readonly RuntimeValue[], seen: readonly RuntimeValue[], run: RunContext, allowExiting: boolean): Promise<RuntimeValue | null> {
    this.commitSegment(run, false);
    if (singleton !== "alert") return Promise.resolve(null);
    return this.openAlert(action as AlertKind, args, seen, run.controller.signal, this.runFields(run)).then((answer) => (this.isRunLive(run, allowExiting) ? answer : null));
  }

  private invokeSingleton(singleton: string, action: string, args: readonly RuntimeValue[], toast: string, run?: RunContext): void {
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
      this.playCue(cue);
      return;
    }
    if (singleton === "toast") {
      const sev =
        action === "success" || action === "warn" || action === "error" ? action : "info";
      this.pushToast(sev, toast);
    }
  }

  private playCue(cue: string): void {
    this.host.audioPlay(cue.toLowerCase());
    this.trace.record(this.clock.now(), "audio:play", cue.toLowerCase());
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

  /** Declared type of a state place, following record fields and type aliases (A-44). */
  private placeType(place: IrPlace, scope: ScopeRuntime): IrTy | null {
    let ty: IrTy | null =
      place.scope === "global"
        ? (this.ir.globals[place.slot]?.ty ?? null)
        : (scope.stationDef?.locals[place.slot]?.ty ?? null);
    for (const field of place.fields) {
      while (ty && (ty.k === "type_ref" || ty.k === "opt")) {
        ty = ty.k === "type_ref" ? (this.ir.types[ty.id]?.ty ?? null) : ty.of;
      }
      if (!ty || ty.k !== "record") return null;
      ty = ty.fields.find((f) => f.name === field)?.ty ?? null;
    }
    return ty;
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
      props[k] = this.evalShown(expr, env);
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
      readWidgetExpr: (widget, prop) => station?.parts?.read(widget, prop) ?? null,
      readLabelBusy: (scope, handlerId) => this.isLabelBusy(scope, handlerId),
    };
    return bindings.size > 0 ? extendEvalEnv(base, bindings) : base;
  }
}
