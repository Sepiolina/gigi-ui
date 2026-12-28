import { tr } from "../i18n/index.js";
import type { HttpRequestSpec } from "@gembarq/host-bridge";
import type { IrWidget } from "@gembarq/ir-types";
import { formatValue, isBuiltinEnumValue, isFileValue, type OutsideInput, type RuntimeValue } from "@gembarq/runtime-core";
import type { PreviewCommand, PreviewSession } from "../preview/session.js";
import { PATIENCE_MS } from "./run.js";
import { ScreenReader, sameText } from "./screen.js";

/**
 * Writes down what is done in Preview as the steps of a test (A-66), and adds the checks that
 * follow from it: the screen that opens, and the data that is sent. It runs next to the app and
 * only listens. Steps are written as in `<app>.tests.json`.
 */

/** A step as it is written in the file. */
export type RawStep = Readonly<Record<string, unknown>>;

/** What a recording has so far, and what could be checked now. */
export interface Recording {
  readonly steps: readonly RawStep[];
  /** Texts the operator can read now. */
  readonly texts: readonly string[];
  /** Buttons on the screen, and whether they can be pressed. */
  readonly buttons: readonly { readonly target: string; readonly nth?: number; readonly can: boolean }[];
  /** Something was done that a test cannot repeat. */
  readonly note: string | null;
}

/** A text that came this long after the last step needs a wait before it (see {@link PATIENCE_MS}). */
const LATE_MS = PATIENCE_MS - 1_000;

/** The widget an entry was typed into, so that more typing changes the same step. */
interface Entry {
  readonly step: RawStep;
  readonly widget: number;
}

export class TestRecorder {
  private steps: RawStep[] = [];
  private note: string | null = null;
  private readonly screen: ScreenReader;
  private typing: Entry | null = null;
  /** Presses Enter gave, so `confirm` after `submit` is not a second one. */
  private enterAt: { readonly widget: number; readonly at: number } | null = null;
  /** The last scan or key, which every listener of the app reports. */
  private keyAt: { readonly of: string; readonly at: number } | null = null;
  /** Inside a simulator command: what the app hears then is that command. */
  private muted = false;
  private station: string | null;
  private sent: number;
  private lastAt: number;
  /** When each text now on the screen came. */
  private since = new Map<string, number>();
  /** What the operator entered; data that is sent is only checked where it holds one of these. */
  private readonly entered = new Set<string>();
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly session: PreviewSession,
    private readonly changed: () => void = () => undefined,
  ) {
    this.screen = new ScreenReader(() => session.runtime);
    this.station = session.runtime.currentStationName;
    this.sent = session.host.requestHistory.length;
    this.lastAt = this.now();
    this.offs.push(
      session.runtime.onInput((i) => this.input(i)),
      session.onChange(() => this.look()),
    );
    session.aroundCommand = (cmd, go) => this.command(cmd, go);
  }

  dispose(): void {
    for (const off of this.offs.splice(0)) off();
    this.session.aroundCommand = null;
  }

  private now(): number {
    return this.session.runtime.clock.now();
  }

  state(): Recording {
    this.look();
    const names = new Map<string, number>();
    const buttons = this.screen
      .widgets()
      .filter((s) => s.widget.kind === "Button" || s.widget.kind === "LockPanel")
      .map((s) => ({ ...this.nameOf(s.widget), can: s.off === null }));
    for (const b of buttons) names.set(b.target, (names.get(b.target) ?? 0) + 1);
    return { steps: this.steps, texts: this.texts(), buttons, note: this.note };
  }

  private texts(): string[] {
    // A test sees the messages since its last step, so an older one is no use for a check.
    const messages = this.session.runtime.toasts.filter((t) => t.timestamp >= this.lastAt).map((t) => t.text);
    return [...new Set([...messages, ...this.screen.texts()])];
  }

  // ---- The list ----

  /** Adds a check or a wait the author asked for. */
  add(step: RawStep): void {
    this.typing = null;
    const text = step["see"] ?? step["press"];
    if (typeof text === "string") this.waitFor(text);
    this.push(step);
  }

  /** Takes a step out again. */
  remove(index: number): void {
    const gone = this.steps[index];
    this.steps = this.steps.filter((_, i) => i !== index);
    if (this.typing?.step === gone) this.typing = null;
    this.changed();
  }

  private push(step: RawStep): void {
    this.steps = [...this.steps, step];
    this.changed();
  }

  /** Something the operator does: what was seen before it no longer counts as new. */
  private act(step: RawStep, waitText?: string): void {
    this.typing = null;
    this.look();
    if (waitText !== undefined) this.waitFor(waitText);
    this.push(step);
    this.lastAt = this.now();
  }

  /** A pause before something that only came after a while, as the test does not wait that long. */
  private waitFor(text: string): void {
    const want = sameText(text);
    const came = [...this.since].filter(([t]) => t.includes(want)).map(([, at]) => at);
    if (came.length > 0) this.pause(Math.min(...came));
  }

  private pause(until: number): void {
    const ms = until - this.lastAt;
    if (ms < LATE_MS) return;
    this.push({ wait: `${Math.ceil(ms / 1_000)}s` });
    this.lastAt = until;
  }

  // ---- What happens by itself ----

  /** Notes new texts, an opened screen and data that was sent. */
  private look(): void {
    const now = this.now();
    const next = new Map<string, number>();
    for (const t of this.texts()) next.set(sameText(t), this.since.get(sameText(t)) ?? now);
    this.since = next;

    const all = this.session.host.requestHistory;
    for (; this.sent < all.length; this.sent++) this.request(all[this.sent]!);
    const station = this.session.runtime.currentStationName;
    // Between two screens there is none for a moment; the first one opens by itself.
    if (station !== null && station !== this.station) {
      const first = this.station === null;
      this.station = station;
      this.typing = null;
      if (!first) {
        this.pause(now);
        this.push({ screen: station });
      }
    }
  }

  private request(r: HttpRequestSpec): void {
    if (r.method === "GET" || r.method === "HEAD") return;
    const found: Record<string, unknown> = {};
    const walk = (v: unknown, path: string): void => {
      if (typeof v === "object" && v !== null && !Array.isArray(v)) {
        for (const [k, x] of Object.entries(v)) if (!k.includes(".")) walk(x, `${path}.${k}`);
      } else if ((typeof v === "string" || typeof v === "number") && this.entered.has(String(v))) found[path] = v;
    };
    if (r.body.kind === "json") walk(r.body.value, "body");
    this.typing = null;
    this.push({ sent: `${r.api}.${r.endpoint}`, ...(Object.keys(found).length > 0 ? { with: found } : {}) });
  }

  // ---- What the operator does ----

  /** How a step names a widget: its text, or `#name`, and which one when there are more. */
  private nameOf(w: IrWidget): { target: string; nth?: number } {
    const all = this.screen.widgets().filter((s) => s.widget.kind === w.kind || (isField(s.widget) && isField(w)));
    const me = all.find((s) => s.widget.id === w.id);
    const label = me?.label ?? "";
    // The words on a button of Gembarq's own say what the press does.
    if (label !== "" && (w.kind === "LockPanel" || w.kind === "Popup")) {
      const same = all.filter((s) => sameText(s.label) === sameText(label) && !s.behind);
      return same.length > 1 ? { target: label, nth: same.findIndex((s) => s.widget.id === w.id) + 1 } : { target: label };
    }
    if (label !== "" && !label.startsWith("#")) {
      const same = all.filter((s) => sameText(s.label) === sameText(label));
      // A text with a value in it is another one tomorrow, but the name stays.
      const changes = label !== this.fixedText(w) && w.name;
      if (!changes) return same.length > 1 ? (w.name ? { target: `#${w.name}` } : { target: label, nth: same.findIndex((s) => s.widget.id === w.id) + 1 }) : { target: label };
    }
    if (w.name) return { target: `#${w.name}` };
    const plain = all.filter((s) => s.widget.kind === w.kind && s.label === "");
    return { target: w.kind, ...(plain.length > 1 ? { nth: plain.findIndex((s) => s.widget.id === w.id) + 1 } : {}) };
  }

  /** The text of a widget when it is written in the app as it is. */
  private fixedText(w: IrWidget): string | null {
    for (const p of ["text", "label", "placeholder"]) {
      const e = w.props[p];
      if (e?.op === "string" && e.value !== "") return e.value;
    }
    return null;
  }

  private find(id: number): IrWidget | undefined {
    return this.screen.widgets().find((s) => s.widget.id === id)?.widget;
  }

  private input(i: OutsideInput): void {
    if (this.muted) return;
    switch (i.kind) {
      case "timer":
        return;
      case "popup":
        return this.act({ press: i.button }, i.button);
      case "popup_let_go":
        // The button of a popup that must be held was let go too early: nothing happened.
        if (this.steps.at(-1)?.["press"] !== undefined) this.remove(this.steps.length - 1);
        return;
      case "popup_dismissed":
        return this.act({ press: this.session.runtime.say("Close") });
      case "popup_code":
        return this.act({ unlock: i.code });
      case "scan":
      case "hotkey": {
        const text = isBuiltinEnumValue(i.value) ? i.value.variant : formatValue(i.value);
        const of = `${i.kind}:${text}`;
        if (this.keyAt?.of === of && this.keyAt.at === this.now()) return;
        this.keyAt = { of, at: this.now() };
        if (i.kind === "hotkey") return this.act({ key: text });
        this.entered.add(text);
        return this.act({ scan: text });
      }
      case "confirm": {
        const w = this.find(i.widget);
        const done = this.enterAt?.widget === i.widget && this.enterAt.at === this.now();
        if (w && w.kind !== "Button" && !done) this.enter(w);
        return;
      }
      case "widget":
        return this.widget(i.widget, i.event, i.binders[0] ?? null);
    }
  }

  private enter(w: IrWidget): void {
    this.enterAt = { widget: w.id, at: this.now() };
    const { target, nth } = this.nameOf(w);
    this.act({ enter: target, ...(nth ? { nth } : {}) });
  }

  private widget(id: number, event: string, value: RuntimeValue): void {
    const w = this.find(id);
    if (!w) return;
    const { target, nth } = this.nameOf(w);
    const which = nth ? { nth } : {};
    switch (event) {
      case "press_lock":
      case "dismiss":
        return this.act({ press: target, ...which });
      case "click":
        return this.act({ press: target, ...which }, target.startsWith("#") ? undefined : target);
      case "submit":
        return this.enter(w);
      case "changed":
        if (w.kind === "Tabs") {
          const tab = this.screen.tabs(w).find((t) => t.key === value);
          if (!tab) return;
          this.act({ open_tab: tab.title });
          return this.screen.tabPicked(w, tab.key);
        }
        if (w.kind === "Toggle") return this.act({ [value === true ? "turn_on" : "turn_off"]: target, ...which });
        if (w.kind === "Select") {
          this.entered.add(formatValue(value));
          return this.act({ choose: formatValue(value), in: target, ...which });
        }
        return this.typed(w, formatValue(value), { into: target, ...which });
      case "row_selected":
        return this.pickRow(w, value);
      case "picked":
      case "file_opened": {
        if (!isFileValue(value)) return;
        const lists = this.screen.widgets().filter((s) => s.widget.kind === w.kind).length;
        const where = lists > 1 || (w.kind === "FileField" && w.name) ? { in: target } : {};
        return this.act({ [event === "picked" ? "pick_file" : "open_file"]: value.handle.name, ...where });
      }
      case "dropped":
        return this.act({ drop_files: (Array.isArray(value) ? value : []).filter(isFileValue).map((f) => f.handle.name) });
      default:
        this.note = tr("“{1}” cannot be repeated by a test, so it was left out.", event);
        this.changed();
    }
  }

  /** Every key changes the text: only the last one counts. */
  private typed(w: IrWidget, text: string, where: object): void {
    const step: RawStep = { type: text, ...where };
    this.entered.add(text);
    if (this.typing?.widget === w.id && this.steps.at(-1) === this.typing.step) {
      this.steps = [...this.steps.slice(0, -1), step];
      this.lastAt = this.now();
      this.changed();
    } else this.act(step);
    this.typing = { step, widget: w.id };
  }

  /** Names a row by the first of its texts that no other row has. */
  private pickRow(w: IrWidget, value: RuntimeValue): void {
    const rows = this.screen.rows();
    const mine = rows.find((r) => r.table.widget.id === w.id && r.row === value);
    if (!mine) return;
    const tables = new Set(rows.map((r) => r.table.widget.id)).size;
    const where = tables > 1 ? { in: this.nameOf(w).target } : {};
    const pool = tables > 1 ? rows.filter((r) => r.table.widget.id === w.id) : rows;
    const have = (text: string): typeof rows => pool.filter((r) => r.cells.some((c) => sameText(c) === sameText(text)));
    const own = mine.cells.find((c) => c !== "" && have(c).length === 1);
    const text = own ?? mine.cells.find((c) => c !== "");
    if (text === undefined) return;
    this.act({ pick_row: text, ...where, ...(own === undefined ? { nth: have(text).indexOf(mine) + 1 } : {}) }, text);
  }

  private command(cmd: PreviewCommand, go: () => string | null): string | null {
    const step = commandStep(cmd);
    if (step === "nothing") return go();
    const before = { steps: this.steps, lastAt: this.lastAt };
    if (step === null) {
      this.note = tr("A test cannot repeat that, so it was left out of the recording.");
    } else {
      if (cmd.kind === "scan") this.entered.add(cmd.code);
      this.act(step);
    }
    this.muted = true;
    let failed: string | null;
    try {
      failed = go();
    } finally {
      this.muted = false;
    }
    if (failed !== null) {
      this.steps = before.steps;
      this.lastAt = before.lastAt;
    }
    this.changed();
    return failed;
  }
}

/** A field that is typed into. */
function isField(w: IrWidget): boolean {
  return w.kind === "TextInput" || w.kind === "NumberInput";
}

/** The step for a simulator command; `null` when a test has none, `"nothing"` when it needs none. */
function commandStep(cmd: PreviewCommand): RawStep | null | "nothing" {
  switch (cmd.kind) {
    case "scan":
      return { scan: cmd.code };
    case "hotkey":
      return { key: cmd.key };
    case "next_pick":
      return { next_file: cmd.names?.[0] ?? null };
    case "drop":
      return { drop_files: [...cmd.names] };
    case "next_save":
      return { next_save: cmd.outcome };
    case "watch":
      return { new_file: cmd.name };
    case "folder":
      return cmd.away ? { folder_away: cmd.name } : { folder_back: cmd.name };
    case "sse":
      return cmd.event === "message" ? { message: cmd.data } : null;
    case "force": {
      const { status, body, fault } = cmd.rule;
      if (!/^\w+\.\w+$/.test(cmd.endpoint)) return null;
      return { answer: cmd.endpoint, ...(fault !== undefined ? { fault } : { status: status ?? 200, ...(body !== undefined ? { body } : {}) }) };
    }
    case "scenario":
      return { scenario: cmd.name };
    // Slower answers change nothing for a test: its clock runs ahead.
    case "latency":
      return "nothing";
    default:
      return null;
  }
}
