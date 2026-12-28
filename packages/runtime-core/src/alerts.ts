/**
 * Popups of a running app (`alert.show/ask/hold/unlock`, A-54, and `alert.choose`, A-81): which one is on the screen, what
 * closes it, and what waits behind it. Renderers draw {@link AlertQueue.current} and report what
 * the operator does; the rules live here, so they run under the virtual clock. No DOM.
 */
import type { Clock, TimerHandle } from "./clock.js";
import { formatValue, isBuiltinEnumValue, type RuntimeValue } from "./value.js";

/** How long `alert.hold`'s button must be held. */
export const ALERT_HOLD_MS = 3000;

/**
 * What closes a popup: one press (`show`), a press on one of its buttons (`ask`), holding its
 * button (`hold`), a code that is scanned or typed (`unlock`), or a pick from a list (`choose`).
 */
export type AlertKind = "show" | "ask" | "hold" | "unlock" | "choose";

/** What went wrong last on a popup, for a line under its controls. */
export type AlertNote = "wrong_code" | "let_go" | "ignored_scan";

/** A popup as renderers see it. */
export interface AlertView {
  readonly id: number;
  readonly kind: AlertKind;
  readonly title: string;
  readonly message: string;
  /** Lower-case `Tone` variant (`info`, `warn`, `danger`, …). */
  readonly tone: string;
  /** Its buttons as the app names them, which is what `ask` and `choose` answer; empty for `unlock`. */
  readonly buttons: readonly string[];
  /** The option of a `choose` that is picked now (else `null`). */
  readonly current: string | null;
  /** The buttons as the operator reads them, in the language of the screen (A-68). */
  readonly labels: readonly string[];
  /** How long the button must be held (`hold` only, else 0). */
  readonly holdMs: number;
  /** The button is being held right now. */
  readonly holding: boolean;
  readonly note: AlertNote | null;
  /** Goes up each time {@link note} is set, so the popup can shake again. */
  readonly nudges: number;
}

interface Entry {
  view: AlertView;
  readonly codes: readonly string[];
  readonly close: (answer: RuntimeValue | null) => void;
}

const DEFAULT_TONE: Readonly<Record<AlertKind, string>> = { show: "info", ask: "info", choose: "info", hold: "danger", unlock: "danger" };

/** Popups that must not be closed by accident; they stand in front of the others. */
export function isHardAlert(kind: AlertKind): boolean {
  return kind === "hold" || kind === "unlock";
}

const texts = (v: RuntimeValue | undefined): string[] => (Array.isArray(v) ? v.map((x) => formatValue(x).trim()).filter((x) => x !== "") : []);

/** The popups of one running app, shown one at a time. */
export class AlertQueue {
  private readonly entries: Entry[] = [];
  private readonly listeners = new Set<() => void>();
  private holdTimer: TimerHandle | null = null;
  private nextId = 1;

  constructor(
    private readonly clock: Clock,
    /** Told when an `unlock` has no code that could open it. */
    private readonly onNoCode: () => void = () => undefined,
  ) {}

  /** The popup on the screen: the oldest hard one, else the oldest. */
  get current(): AlertView | null {
    return this.top()?.view ?? null;
  }

  /** How many popups wait behind {@link current}. */
  get waiting(): number {
    return Math.max(0, this.entries.length - 1);
  }

  /** Subscribes to every change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Shows a popup. Resolves with the pressed button's text (`ask`, `choose`), the code (`unlock`) or
   * `null` when it closes, and with `null` when `signal` aborts: its event stopped, so it goes away.
   * `seen` has the arguments in the language of the screen, and `ok` its word for OK.
   */
  open(kind: AlertKind, args: readonly RuntimeValue[], signal: AbortSignal, seen: readonly RuntimeValue[] = args, ok = "OK"): Promise<RuntimeValue> {
    if (signal.aborted) return Promise.resolve(null);
    const codes = kind === "unlock" ? texts(args[2]) : [];
    let shown: AlertKind = kind;
    // A setting with no code in it would lock the screen for good. Holding a button still opens it.
    if (kind === "unlock" && codes.length === 0) {
      shown = "hold";
      this.onNoCode();
    }
    const last = args[kind === "show" ? 2 : kind === "choose" ? 4 : 3];
    const names = (from: readonly RuntimeValue[]): string[] => (kind === "ask" || kind === "choose" ? texts(from[2]) : kind === "hold" ? texts([from[2] ?? ""]) : []);
    const named = names(args);
    const bare = shown === "unlock" || shown === "choose";
    const buttons = named.length ? named : bare ? [] : ["OK"];
    const labels = named.length ? names(seen) : bare ? [] : [ok];
    const now = kind === "choose" ? args[3] : null;
    return new Promise((resolve) => {
      const onAbort = (): void => entry.close(null);
      const entry: Entry = {
        codes,
        view: {
          id: this.nextId++,
          kind: shown,
          title: formatValue(seen[0] ?? ""),
          message: formatValue(seen[1] ?? ""),
          tone: last !== undefined && isBuiltinEnumValue(last) ? last.variant.toLowerCase() : DEFAULT_TONE[kind],
          buttons,
          labels: labels.length === buttons.length ? labels : buttons,
          current: typeof now === "string" ? now : null,
          holdMs: shown === "hold" ? ALERT_HOLD_MS : 0,
          holding: false,
          note: null,
          nudges: 0,
        },
        close: (answer) => {
          const at = this.entries.indexOf(entry);
          if (at < 0) return;
          if (this.top() === entry) this.stopHold();
          this.entries.splice(at, 1);
          signal.removeEventListener("abort", onAbort);
          resolve(answer);
          this.changed();
        },
      };
      signal.addEventListener("abort", onAbort, { once: true });
      // A hard popup may come in front of the one whose button is being held.
      this.letGo(null);
      this.entries.push(entry);
      this.changed();
    });
  }

  /** The operator pressed button `index` of popup `id`. Closes `show`, `ask` and `choose` only. */
  press(id: number, index: number): void {
    const e = this.at(id);
    const text = e?.view.buttons[index];
    if (!e || text === undefined || e.view.kind === "hold" || e.view.kind === "unlock") return;
    e.close(e.view.kind === "show" ? null : text);
  }

  /** The operator closed a `choose` without picking anything. */
  dismiss(id: number): void {
    const e = this.at(id);
    if (e?.view.kind === "choose") e.close(null);
  }

  /** The operator starts holding the button of popup `id` (`hold`). */
  holdStart(id: number): void {
    const e = this.at(id);
    if (!e || e.view.kind !== "hold" || e.view.holding) return;
    e.view = { ...e.view, holding: true, note: null };
    this.holdTimer = this.clock.setTimeout(() => e.close(null), e.view.holdMs);
    this.changed();
  }

  /** The operator lets go before the time is up. */
  holdStop(id: number): void {
    if (this.at(id)?.view.holding) this.letGo("let_go");
  }

  /** A typed or scanned code for popup `id`. `true` when it opened it. */
  tryCode(id: number, code: string): boolean {
    const e = this.at(id);
    if (!e || e.view.kind !== "unlock") return false;
    const c = code.trim();
    if (c === "") return false;
    if (!e.codes.includes(c)) {
      this.nudge(e, "wrong_code");
      return false;
    }
    e.close(c);
    return true;
  }

  /**
   * A scan while a popup is open: a code for `unlock`, a pick for `choose`, otherwise ignored with
   * a shake.
   */
  scan(code: string): "opened" | "wrong_code" | "ignored" {
    const e = this.top();
    if (!e) return "ignored";
    if (e.view.kind === "unlock") return this.tryCode(e.view.id, code) ? "opened" : "wrong_code";
    if (e.view.kind === "choose" && e.view.buttons.includes(code.trim())) {
      e.close(code.trim());
      return "opened";
    }
    this.nudge(e, "ignored_scan");
    return "ignored";
  }

  private top(): Entry | undefined {
    return this.entries.find((e) => isHardAlert(e.view.kind)) ?? this.entries[0];
  }

  /** Popup `id` if it is the one on the screen: only that one can be answered. */
  private at(id: number): Entry | undefined {
    const e = this.top();
    return e?.view.id === id ? e : undefined;
  }

  private nudge(e: Entry, note: AlertNote): void {
    e.view = { ...e.view, note, nudges: e.view.nudges + 1 };
    this.changed();
  }

  private letGo(note: AlertNote | null): void {
    const e = this.top();
    if (!e?.view.holding) return;
    this.stopHold();
    e.view = { ...e.view, holding: false, ...(note ? { note } : {}) };
    this.changed();
  }

  private stopHold(): void {
    this.holdTimer?.cancel();
    this.holdTimer = null;
  }

  private changed(): void {
    for (const l of [...this.listeners]) l();
  }
}
