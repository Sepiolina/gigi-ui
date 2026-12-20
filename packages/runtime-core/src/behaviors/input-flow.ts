import type { BehaviorDefinition, BehaviorInstance, WidgetAccess } from "../behavior.js";
import type { TimerHandle } from "../clock.js";
import { deepEqual, type RuntimeValue } from "../value.js";

/**
 * How long auto-advance waits after the last keystroke before moving on (A-31). A barcode
 * scanner types its characters a few milliseconds apart, so a scan is never split across
 * two fields; a person typing does not notice the pause.
 */
export const AUTO_ADVANCE_SETTLE_MS = 60;

/** Where a widget stands in its flow. */
export type FlowStepState = "locked" | "active" | "done";

/** Flow facts a renderer needs to draw one step (`runtime.inputFlowStep(widgetId)`). */
export interface FlowStepInfo {
  /** Flow (behavior instance) name. */
  readonly flow: string;
  /** Zero-based position of this widget in `steps`. */
  readonly index: number;
  /** Number of steps in the flow. */
  readonly count: number;
  readonly state: FlowStepState;
  /** Whether this step moves on by itself once its value is complete. */
  readonly autoAdvance: boolean;
  /** Whether a finished step can be clicked to reopen it (`reopen_done`). */
  readonly reopenable: boolean;
}

/** Outcome of confirming a step (Enter, auto-advance, a click on a Button step, `next()`). */
export type FlowConfirmResult = "advanced" | "completed" | "invalid" | "ignored";

/** Widget interaction hooks a behavior can expose to renderers (implemented by `InputFlow`). */
export interface WidgetInteraction {
  stepInfo(widget: number): FlowStepInfo | null;
  /** Widget of the active step, or `null` once the flow is finished. */
  activeWidget(): number | null;
  /** The widget's value changed by typing or picking (after the bind write). */
  onInput(widget: number): void;
  /** Enter on an input, or a click on a Button step. */
  onConfirm(widget: number): FlowConfirmResult;
  /** Backspace pressed in an empty input. Returns `true` when the flow moved back. */
  onBackspaceEmpty(widget: number): boolean;
  /** A finished step was clicked. Returns `true` when it reopened (`reopen_done`). */
  onReopen(widget: number): boolean;
}

/** Testable flow core: holds the active step and applies the A-31 rules. */
export class InputFlowController implements WidgetInteraction {
  private active = 0;
  /** Value of a step at the moment the operator went back to it. */
  private readonly snapshots = new Map<number, RuntimeValue>();
  private pending: TimerHandle | null = null;

  constructor(
    readonly name: string,
    readonly steps: readonly number[],
    private readonly options: {
      readonly autoAdvance: boolean;
      readonly backOnEmpty: boolean;
      readonly reopenDone: boolean;
    },
    private readonly widgets: WidgetAccess,
    private readonly events: {
      emit(event: string, binders?: readonly RuntimeValue[]): void;
      setTimeout(cb: () => void, ms: number): TimerHandle;
    },
  ) {
    // Focus on station enter is chosen by the engine (autofocus, else the first flow).
    this.active = this.nextAvailable(0);
  }

  activeWidget(): number | null {
    return this.done ? null : this.steps[this.active]!;
  }

  /** Zero-based active index; `steps.length` once the flow is finished. */
  get activeIndex(): number {
    return this.active;
  }

  get done(): boolean {
    return this.active >= this.steps.length;
  }

  /** 1-based number of the active step (the last step's number once finished). */
  get stepNumber(): number {
    return Math.min(this.active + 1, this.steps.length);
  }

  stepInfo(widget: number): FlowStepInfo | null {
    const index = this.steps.indexOf(widget);
    if (index < 0) return null;
    const state: FlowStepState =
      index < this.active ? "done" : index === this.active ? "active" : "locked";
    return {
      flow: this.name,
      index,
      count: this.steps.length,
      state,
      autoAdvance: this.autoAdvanceFor(widget),
      reopenable: this.options.reopenDone && state === "done",
    };
  }

  onInput(widget: number): void {
    this.cancelPending();
    if (!this.isActive(widget) || !this.autoAdvanceFor(widget)) return;
    if (!this.widgets.isComplete(widget, "auto")) return;
    this.pending = this.events.setTimeout(() => {
      this.pending = null;
      if (this.isActive(widget) && this.widgets.isComplete(widget, "auto")) {
        this.onConfirm(widget);
      }
    }, AUTO_ADVANCE_SETTLE_MS);
  }

  onConfirm(widget: number): FlowConfirmResult {
    if (!this.isActive(widget)) return "ignored";
    this.cancelPending();
    if (!this.widgets.isComplete(widget, "enter")) return "invalid";

    const index = this.active;
    if (this.snapshots.has(index)) {
      const before = this.snapshots.get(index)!;
      this.snapshots.delete(index);
      if (!deepEqual(before, this.widgets.readValue(widget))) {
        this.clearAfter(index);
      }
    }
    return this.moveTo(this.nextAvailable(index + 1));
  }

  onBackspaceEmpty(widget: number): boolean {
    if (!this.options.backOnEmpty || !this.isActive(widget)) return false;
    return this.back();
  }

  onReopen(widget: number): boolean {
    if (!this.options.reopenDone) return false;
    const index = this.steps.indexOf(widget);
    if (index < 0 || index >= this.active) return false;
    this.cancelPending();
    this.snapshots.set(index, this.widgets.readValue(widget));
    this.moveTo(index);
    return true;
  }

  /** `flow.next()`: confirm the active step as if Enter was pressed. */
  next(): FlowConfirmResult {
    if (this.done) return "ignored";
    return this.onConfirm(this.steps[this.active]!);
  }

  /** `flow.back()` and Backspace in an empty field: reopen the previous available step. */
  back(): boolean {
    const prev = this.prevAvailable(Math.min(this.active, this.steps.length) - 1);
    if (prev < 0) return false;
    this.cancelPending();
    this.snapshots.set(prev, this.widgets.readValue(this.steps[prev]!));
    this.moveTo(prev);
    return true;
  }

  /** `flow.restart()`: empty every step except `keep_value` ones and start from step 1. */
  restart(): void {
    this.cancelPending();
    this.snapshots.clear();
    for (const w of this.steps) {
      if (!this.widgets.keepsValue(w)) this.widgets.clearValue(w);
    }
    this.moveTo(this.nextAvailable(0), true);
  }

  dispose(): void {
    this.cancelPending();
  }

  private moveTo(index: number, forceEvent = false): FlowConfirmResult {
    const changed = index !== this.active;
    this.active = index;
    this.widgets.changed();
    if (this.done) {
      this.events.emit("completed", []);
      return "completed";
    }
    if (changed || forceEvent) {
      this.events.emit("step_changed", [this.active + 1]);
    }
    this.focusActive();
    return "advanced";
  }

  private clearAfter(index: number): void {
    for (let i = index + 1; i < this.steps.length; i++) {
      const w = this.steps[i]!;
      this.snapshots.delete(i);
      if (!this.widgets.keepsValue(w)) this.widgets.clearValue(w);
    }
  }

  private focusActive(): void {
    if (!this.done) this.widgets.requestFocus(this.steps[this.active]!);
  }

  private isActive(widget: number): boolean {
    return !this.done && this.steps[this.active] === widget;
  }

  private autoAdvanceFor(widget: number): boolean {
    return this.widgets.autoAdvance(widget) ?? this.options.autoAdvance;
  }

  private nextAvailable(from: number): number {
    let i = from;
    while (i < this.steps.length && !this.widgets.isAvailable(this.steps[i]!)) i++;
    return i;
  }

  private prevAvailable(from: number): number {
    let i = from;
    while (i >= 0 && !this.widgets.isAvailable(this.steps[i]!)) i--;
    return i;
  }

  private cancelPending(): void {
    if (this.pending) {
      this.pending.cancel();
      this.pending = null;
    }
  }
}

/** Built-in `InputFlow@1` behavior: guides the operator through inputs in order (A-31). */
export const inputFlowBehavior: BehaviorDefinition = {
  kind: "InputFlow",
  version: 1,
  triggers: ["completed", "step_changed"],
  actions: ["next", "back", "restart"],
  expressions: ["step", "done"],
  create(ctx): BehaviorInstance {
    const raw = ctx.props["steps"];
    const steps = Array.isArray(raw) ? raw.filter((v): v is number => typeof v === "number") : [];
    const widgets = ctx.widgets;
    if (!widgets || steps.length === 0) {
      return {
        readExpr: (prop) => (prop === "done" ? false : prop === "step" ? 0 : null),
        callAction: () => null,
      };
    }
    const controller = new InputFlowController(
      ctx.name,
      steps,
      {
        autoAdvance: ctx.props["auto_advance"] === true,
        backOnEmpty: ctx.props["back_on_empty"] !== false,
        reopenDone: ctx.props["reopen_done"] === true,
      },
      widgets,
      {
        emit: (event, binders) => ctx.emit(event, binders),
        setTimeout: (cb, ms) => ctx.clock.setTimeout(cb, ms, ctx.signal),
      },
    );
    ctx.signal.addEventListener("abort", () => controller.dispose(), { once: true });
    return {
      interaction: controller,
      callAction(action) {
        if (action === "next") controller.next();
        else if (action === "back") controller.back();
        else if (action === "restart") controller.restart();
        return null;
      },
      readExpr(prop) {
        if (prop === "step") return controller.stepNumber;
        if (prop === "done") return controller.done;
        return null;
      },
      dispose: () => controller.dispose(),
    };
  },
};
