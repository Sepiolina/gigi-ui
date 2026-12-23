import type { HostBridge, HttpAuthSpec } from "@gembarq/host-bridge";
import type { IrApp, IrBehaviorScope, IrTy } from "@gembarq/ir-types";
import type { AlertKind } from "./alerts.js";
import type { Clock } from "./clock.js";
import type { TraceLog } from "./trace.js";
import type { RuntimeValue } from "./value.js";
import type { FolderAccess } from "./behaviors/folder.js";
import type { WidgetInteraction } from "./behaviors/input-flow.js";

/**
 * DOM-free keyboard event shape consumed by `KeyInput` (RFC-001 §10.7, D-09/D-10).
 * Uses physical `KeyboardEvent.code` rather than layout-dependent `key`.
 */
export interface KeyInputEvent {
  /** Physical key code (e.g. `"KeyS"`, `"Digit1"`, `"Minus"`, `"F9"`, `"Enter"`, `"Escape"`). */
  readonly code: string;
  /** Layout-dependent character (ignored by wedge decoder; kept for debugging only). */
  readonly key?: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly repeat?: boolean;
  /** Whether an editable `<input>`/`<textarea>` currently has focus. */
  readonly targetIsInput?: boolean;
  /** Reads the current value of the focused input (for timing-mode retroactive rollback). */
  getTargetValue?(): string;
  /** Restores the focused input's value to its pre-burst snapshot (timing-mode rollback). */
  setTargetValue?(value: string): void;
  /** Suppresses default browser/input handling. */
  preventDefault(): void;
}

/** Injectable keyboard event source (DOM `window`/`document` in Instancer/Studio, fake in Node tests). */
export interface KeyEventSource {
  onKeyDown(listener: (ev: KeyInputEvent) => void): () => void;
  onBlur(listener: () => void): () => void;
}

/** In-memory [`KeyEventSource`] for deterministic Vitest testing (including Thai-layout wedge tests). */
export class FakeKeySource implements KeyEventSource {
  private readonly keyListeners = new Set<(ev: KeyInputEvent) => void>();
  private readonly blurListeners = new Set<() => void>();

  onKeyDown(listener: (ev: KeyInputEvent) => void): () => void {
    this.keyListeners.add(listener);
    return () => {
      this.keyListeners.delete(listener);
    };
  }

  onBlur(listener: () => void): () => void {
    this.blurListeners.add(listener);
    return () => {
      this.blurListeners.delete(listener);
    };
  }

  /** Number of currently attached `keydown` listeners (verifies zero leaks after abort). */
  get keyListenerCount(): number {
    return this.keyListeners.size;
  }

  /** Number of currently attached `blur` listeners. */
  get blurListenerCount(): number {
    return this.blurListeners.size;
  }

  /** Dispatches a synthetic keydown event and returns whether `preventDefault()` was called. */
  dispatchKeyDown(
    event: Omit<KeyInputEvent, "preventDefault"> & { preventDefault?: () => void },
  ): boolean {
    let prevented = false;
    const ev: KeyInputEvent = {
      ...event,
      preventDefault: () => {
        prevented = true;
        event.preventDefault?.();
      },
    };
    for (const listener of [...this.keyListeners]) {
      listener(ev);
    }
    return prevented;
  }

  /** Dispatches a synthetic window blur event. */
  dispatchBlur(): void {
    for (const listener of [...this.blurListeners]) {
      listener();
    }
  }
}

/**
 * Station widget access for behaviors that guide input (`InputFlow`, A-31). Widget IDs are the
 * station-local IDs that `IrExpr.widget_ref` evaluates to.
 */
export interface WidgetAccess {
  /** Visible and enabled; unavailable steps are skipped. */
  isAvailable(widget: number): boolean;
  /**
   * Whether the widget's current value finishes its step. `"enter"`: non-empty, matches
   * `pattern`, within `max_length`/`min`/`max`. `"auto"`: additionally exactly `max_length`
   * characters when `max_length` is set.
   */
  isComplete(widget: number, mode: "enter" | "auto"): boolean;
  /** Current bound value (`null` when unbound). */
  readValue(widget: number): RuntimeValue;
  /** Resets the bound place to its declared starting value. */
  clearValue(widget: number): void;
  /** `keep_value: true` on the widget. */
  keepsValue(widget: number): boolean;
  /** The widget's own `auto_advance`, or `null` when it does not set one. */
  autoAdvance(widget: number): boolean | null;
  /** Asks the renderer to move keyboard focus to the widget. */
  requestFocus(widget: number): void;
  /** Tells renderers that flow state changed. */
  changed(): void;
}

/** Context provided to a behavior instance on creation (RFC-001 §10.9). */
export interface BehaviorContext {
  readonly ir: IrApp;
  readonly scope: IrBehaviorScope;
  readonly scopeId: string;
  readonly epoch: number;
  readonly behaviorId: number;
  readonly name: string;
  readonly props: Readonly<Record<string, RuntimeValue>>;
  readonly signal: AbortSignal;
  readonly host: HostBridge;
  readonly clock: Clock;
  readonly trace: TraceLog;
  readonly keySource?: KeyEventSource;
  /** Widget access of the owning station (station-scoped behaviors only). */
  readonly widgets?: WidgetAccess;
  /** Resolves dynamic API headers and auth for a given API ID (used by `HttpStream`). */
  resolveApiRequestMeta(apiId: number): {
    readonly headers: Readonly<Record<string, string>>;
    readonly auth: HttpAuthSpec;
  };
  /** Emits a toast notification through the runtime. */
  emitToast(severity: "info" | "success" | "warn" | "error", text: string): void;
  /** Shows a popup and waits until it closes (A-54). */
  openAlert?(kind: AlertKind, args: readonly RuntimeValue[], signal: AbortSignal): Promise<RuntimeValue>;
  /** A popup is open: keys belong to it, not to the app's hotkeys (A-54). */
  alertOpen?(): boolean;
  /**
   * Declared type of the state field a `writes` prop is bound to (`RecordStore.rows`, A-44), or
   * `null` when the prop is not bound.
   */
  bindType(prop: string): IrTy | null;
  /** Current value of the state field bound to `prop` (`null` when unbound). */
  readBind(prop: string): RuntimeValue;
  /**
   * Writes the state field bound to `prop`, as a two-way widget binding does: renderers update
   * and `change` events fire. Ignored once the behavior's scope has closed.
   */
  writeBind(prop: string, value: RuntimeValue): void;
  /** Draws the screen again, because one of the behavior's expressions changed by itself (A-60). */
  changed?(): void;
  /** Emits a behavior trigger into the runtime dispatcher FIFO. */
  emit(event: string, binders?: readonly RuntimeValue[]): void;
}

/** Live behavior instance created when its owning scope opens and disposed on scope exit. */
export interface BehaviorInstance {
  /** Action call (`refresh.restart()`, `picker.open()`, `feed.open(id)`, …). */
  callAction?(action: string, args: readonly RuntimeValue[]): RuntimeValue | Promise<RuntimeValue>;
  /** Reactive read-only expression property (`refresh.running`, `feed.open`, `watcher.watching`). */
  readExpr?(prop: string): RuntimeValue;
  /** Cleanup hook invoked after `ctx.signal` aborts. */
  dispose?(): void;
  /** Widget interaction hooks offered to renderers (`InputFlow`). */
  readonly interaction?: WidgetInteraction;
  /** What `FileList` and `FolderField` use of a `Folder` (A-60). */
  readonly folder?: FolderAccess;
}

/** Plugin contract for a behavior kind (`Timer`, `KeyInput`, `HttpStream`, …). */
export interface BehaviorDefinition {
  readonly kind: string;
  readonly version: number;
  /** Declared triggers supported by this implementation (verified against `BUILTIN_DESCRIPTORS`). */
  readonly triggers: readonly string[];
  /** Declared actions supported by this implementation (verified against `BUILTIN_DESCRIPTORS`). */
  readonly actions: readonly string[];
  /** Declared reactive expressions supported by this implementation. */
  readonly expressions: readonly string[];
  create(ctx: BehaviorContext): BehaviorInstance;
}

/** Registry mapping behavior kind names to their [`BehaviorDefinition`]. */
export class BehaviorRegistry {
  private readonly defs = new Map<string, BehaviorDefinition>();

  register(def: BehaviorDefinition): this {
    this.defs.set(def.kind, def);
    return this;
  }

  get(kind: string): BehaviorDefinition | undefined {
    return this.defs.get(kind);
  }

  all(): BehaviorDefinition[] {
    return [...this.defs.values()];
  }

  kinds(): string[] {
    return [...this.defs.keys()].sort();
  }
}
