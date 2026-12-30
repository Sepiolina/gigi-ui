/**
 * What the open screen itself remembers about its parts: which popups are open (A-81), which
 * values are locked, and what a banner says now (A-82). Renderers draw it and report what the
 * operator does; the rules live here, so they run under the virtual clock and in tests. No DOM.
 */
import type { IrWidget } from "@gembarq/ir-types";
import { findWidget, findWidgetPath } from "./engine-triggers.js";
import type { RuntimeValue } from "./value.js";

/** A message that an event put in a `StatusBanner`. It stands instead of the banner's own look. */
export interface BannerMessage {
  /** In the language that was shown when it came. */
  readonly text: string;
  /** Lower-case `Tone` variant. */
  readonly tone: "info" | "success" | "warn" | "danger";
  /** Its drawing in the icon list. */
  readonly icon: "info" | "check" | "alert" | "cross";
}

/** A `LockPanel` as renderers see it. */
export interface LockPanelView {
  readonly locked: boolean;
  /** The first field that is not filled in, or `null` when the values can be locked. */
  readonly missing: LockField | null;
  /** The operator pressed the button too early, and {@link missing} is why. */
  readonly refused: boolean;
}

/** A field of a `LockPanel` that is not ready. */
export interface LockField {
  readonly widget: IrWidget;
  /** It is empty; otherwise what is in it does not fit. */
  readonly empty: boolean;
}

/** What {@link ScreenParts} needs of the engine. */
export interface PartsAccess {
  /** The widgets of the screen. */
  readonly layout: readonly IrWidget[];
  /** A setting of a widget, or `undefined` when it is not set. */
  prop(widget: IrWidget, name: string): RuntimeValue | undefined;
  /** What an input holds. */
  value(widget: IrWidget): RuntimeValue;
  /** Whether what an input holds is complete and fits its settings. */
  complete(widget: IrWidget): boolean;
  /** Fires a trigger of a widget; `depth` counts events that cause each other. */
  emit(widget: number, event: string, depth: number): void;
  focus(widget: number): void;
  sound(cue: "Pass" | "Fail" | "Warn"): void;
  trace(kind: string, detail: string): void;
  /** Something to draw changed. */
  changed(): void;
}

/** Widgets an operator puts a value in. */
const FIELDS: ReadonlySet<string> = new Set(["TextInput", "NumberInput", "Select", "Toggle", "FileField"]);

const MESSAGES: Readonly<Record<string, Omit<BannerMessage, "text"> & { readonly cue?: "Pass" | "Fail" | "Warn" }>> = {
  info: { tone: "info", icon: "info" },
  ok: { tone: "success", icon: "check", cue: "Pass" },
  warn: { tone: "warn", icon: "alert", cue: "Warn" },
  fail: { tone: "danger", icon: "cross", cue: "Fail" },
};

const nameOf = (w: IrWidget): string => w.name ?? `${w.kind}#${w.id}`;

/** The parts of one open screen. */
export class ScreenParts {
  /** Open popups, the one in front last. */
  private open: number[] = [];
  private readonly locks = new Set<number>();
  /** Widgets explicitly shown or hidden by events (overrides the `visible` prop). */
  private readonly visibility = new Map<number, boolean>();
  /** Panels whose button was pressed too early, with the field that was missing. */
  private readonly refusals = new Map<number, number>();
  private readonly banners = new Map<number, BannerMessage>();

  constructor(private readonly screen: PartsAccess) {}

  // ---- What renderers, expressions and tests read ----

  /** The open popups, the one in front last. */
  get popups(): readonly IrWidget[] {
    return this.open.map((id) => this.widget(id)).filter((w) => w !== null);
  }

  /** The message an event put in banner `id`, or `null` while it shows its own text. */
  banner(id: number): BannerMessage | null {
    return this.banners.get(id) ?? null;
  }

  /** How `LockPanel` `id` stands, or `null` when it is none. */
  panel(id: number): LockPanelView | null {
    const w = this.widget(id);
    if (w?.kind !== "LockPanel") return null;
    const missing = this.missing(w);
    return { locked: this.locks.has(id), missing, refused: missing !== null && this.refusals.get(id) === missing.widget.id };
  }

  /** Whether widget `id` is shown, honoring event `show()`/`hide()`/`toggle()` overrides. */
  isVisible(id: number): boolean {
    const override = this.visibility.get(id);
    if (override !== undefined) return override;
    const w = this.widget(id);
    return w ? this.screen.prop(w, "visible") !== false : false;
  }

  /** Whether widget `id` is a field in a locked `LockPanel`. Its buttons still work. */
  isLocked(id: number): boolean {
    const path = this.pathTo(id);
    return FIELDS.has(path.at(-1)?.kind ?? "") && path.some((w) => this.locks.has(w.id));
  }

  /** Whether the operator can get at widget `id`: not in a closed popup and not locked. */
  reachable(id: number): boolean {
    return !this.isLocked(id) && this.pathTo(id).every((w) => w.kind !== "Popup" || this.open.includes(w.id));
  }

  /** `lot.locked`, `lot.missing`, `<widget>.shown`. A label is given as the app writes it. */
  read(id: number, prop: string): RuntimeValue {
    if (prop === "shown") return this.isVisible(id);
    const w = this.widget(id);
    if (w?.kind !== "LockPanel") return null;
    if (prop === "locked") return this.locks.has(id);
    if (prop !== "missing") return null;
    const at = this.missing(w);
    return at ? this.labelOf(at.widget) : null;
  }

  /** Event overrides for widget visibility, kept across live edits. */
  visibilityOverrides(): { readonly name: string; readonly shown: boolean }[] {
    const out: { name: string; shown: boolean }[] = [];
    for (const [id, shown] of this.visibility) {
      const w = this.widget(id);
      if (w) out.push({ name: nameOf(w), shown });
    }
    return out;
  }

  /** The `LockPanel`s that are locked, by name, with the fields in them. */
  locked(): { readonly name: string; readonly fields: readonly IrWidget[] }[] {
    return [...this.locks].map((id) => this.widget(id)!).map((w) => ({ name: nameOf(w), fields: this.fields(w, true) }));
  }

  // ---- What events do ----

  /** Runs `widget.action(…)`. `text` is the message in the language of the screen. */
  call(id: number, action: string, text: string, depth: number): void {
    const w = this.widget(id);
    if (!w) return;
    if (action === "focus") return this.screen.focus(id);
    if (action === "show") return this.setVisible(w, true);
    if (action === "hide") return this.setVisible(w, false);
    if (action === "toggle") return this.setVisible(w, !this.isVisible(w.id));
    switch (w.kind) {
      case "Popup":
        return action === "open" ? this.openPopup(w, depth) : this.closePopup(w, depth);
      case "LockPanel":
        if (action === "unlock") return this.setLock(w, false, depth);
        // Values that are not all there cannot be locked; `lot.missing` tells which.
        if (this.missing(w) === null) this.setLock(w, true, depth);
        return;
      case "StatusBanner":
        return this.say(w, action, text);
    }
  }

  // ---- What the operator does ----

  /** The operator closed popup `id` with its × or Escape. */
  dismiss(id: number): void {
    const w = this.widget(id);
    if (w?.kind === "Popup" && this.screen.prop(w, "closable") !== false) this.closePopup(w, 0);
  }

  /** The operator pressed the button of `LockPanel` `id`: "Lock values" or "Change". */
  press(id: number): void {
    const w = this.widget(id);
    if (w?.kind !== "LockPanel") return;
    if (this.locks.has(id)) {
      this.setLock(w, false, 0, () => this.focusOn(this.fields(w)[0]));
      return;
    }
    const at = this.missing(w);
    if (at) {
      this.refusals.set(id, at.widget.id);
      this.screen.sound("Warn");
      this.screen.focus(at.widget.id);
      return this.screen.changed();
    }
    // The next field of the screen is what comes next, so the cursor waits there.
    this.setLock(w, true, 0, () => this.focusOn(this.fieldAfter(w)));
  }

  /**
   * Enter in a field of a `LockPanel` goes on to the next one, and after the last to the button.
   * `ignored` for any other field.
   */
  enter(id: number): "advanced" | "invalid" | "ignored" {
    const panel = this.pathTo(id).filter((w) => w.kind === "LockPanel").at(-1);
    if (!panel || this.locks.has(panel.id)) return "ignored";
    const fields = this.fields(panel);
    const at = fields.findIndex((w) => w.id === id);
    if (at < 0) return "ignored";
    if (!this.screen.complete(fields[at]!)) return "invalid";
    this.screen.focus(fields[at + 1]?.id ?? panel.id);
    return "advanced";
  }

  // ---- Kept while the app runs ----

  /** Locks a panel again without telling the app: its values were kept (see `engine.ts`). */
  restoreLock(name: string): void {
    const w = findWidget(this.screen.layout, (x) => x.kind === "LockPanel" && nameOf(x) === name);
    if (w && this.missing(w) === null) this.locks.add(w.id);
  }

  /** Opens a popup again without telling the app, after an edit of it. */
  restorePopup(name: string): void {
    const w = findWidget(this.screen.layout, (x) => x.kind === "Popup" && nameOf(x) === name);
    if (w) this.open.push(w.id);
  }

  /** Restores an event-driven visibility override after a live edit. */
  restoreVisible(name: string, shown: boolean): void {
    const w = findWidget(this.screen.layout, (x) => nameOf(x) === name);
    if (w) this.visibility.set(w.id, shown);
  }

  // ---- Inside ----

  private setVisible(w: IrWidget, shown: boolean): void {
    this.visibility.set(w.id, shown);
    this.screen.trace(shown ? "widget:show" : "widget:hide", nameOf(w));
    this.screen.changed();
  }

  private widget(id: number): IrWidget | null {
    return findWidget(this.screen.layout, (w) => w.id === id);
  }

  private pathTo(id: number): IrWidget[] {
    return findWidgetPath(this.screen.layout, id) ?? [];
  }

  private usable(w: IrWidget): boolean {
    return this.isVisible(w.id) && this.screen.prop(w, "enabled") !== false;
  }

  /** The fields in `box` that the operator fills in, in their order; `all` takes hidden ones too. */
  private fields(box: IrWidget, all = false): IrWidget[] {
    const out: IrWidget[] = [];
    const walk = (list: readonly IrWidget[]): void => {
      for (const w of list) {
        if (!all && (!this.usable(w) || (w.kind === "Popup" && !this.open.includes(w.id)))) continue;
        if (FIELDS.has(w.kind) && (all || this.screen.prop(w, "readonly") !== true)) out.push(w);
        walk(w.children);
      }
    };
    walk(box.children);
    return out;
  }

  private missing(panel: IrWidget): LockField | null {
    const widget = this.fields(panel).find((w) => !this.screen.complete(w));
    if (!widget) return null;
    const v = this.screen.value(widget);
    return { widget, empty: v === null || v === "" };
  }

  private labelOf(w: IrWidget): string {
    for (const p of ["label", "placeholder"]) {
      const v = this.screen.prop(w, p);
      if (typeof v === "string" && v !== "") return v;
    }
    return nameOf(w);
  }

  /** The first field of the screen behind `panel` that can be filled in. */
  private fieldAfter(panel: IrWidget): IrWidget | undefined {
    const all = this.fields({ ...panel, children: this.screen.layout as IrWidget[] });
    const inside = new Set(this.fields(panel).map((w) => w.id));
    const last = all.reduce((at, w, i) => (inside.has(w.id) ? i : at), -1);
    return all.slice(last + 1).find((w) => this.reachable(w.id));
  }

  private focusOn(w: IrWidget | undefined): void {
    if (w) this.screen.focus(w.id);
  }

  /** `before` runs once the state is new, and the app hears of it after that. */
  private setLock(w: IrWidget, locked: boolean, depth: number, before?: () => void): void {
    if (this.locks.has(w.id) === locked) return;
    if (locked) this.locks.add(w.id);
    else this.locks.delete(w.id);
    this.refusals.delete(w.id);
    const event = locked ? "locked" : "unlocked";
    this.screen.trace("lock", `${nameOf(w)} ${event}`);
    before?.();
    this.screen.changed();
    this.screen.emit(w.id, event, depth);
  }

  private openPopup(w: IrWidget, depth: number): void {
    if (this.open.includes(w.id)) return;
    this.open.push(w.id);
    this.screen.trace("popup", `${nameOf(w)} opened`);
    const fields = this.fields(w);
    this.focusOn(fields.find((f) => this.screen.prop(f, "autofocus") === true) ?? fields[0]);
    this.screen.changed();
    this.screen.emit(w.id, "shown", depth);
  }

  private closePopup(w: IrWidget, depth: number): void {
    if (!this.open.includes(w.id)) return;
    // A popup inside it goes with it.
    this.open = this.open.filter((id) => !this.pathTo(id).some((x) => x.id === w.id));
    this.screen.trace("popup", `${nameOf(w)} closed`);
    this.screen.changed();
    this.screen.emit(w.id, "closed", depth);
  }

  private say(w: IrWidget, action: string, text: string): void {
    const m = MESSAGES[action];
    if (m) this.banners.set(w.id, { text, tone: m.tone, icon: m.icon });
    else this.banners.delete(w.id);
    this.screen.trace("banner", m ? `${nameOf(w)} ${action}: ${text}` : `${nameOf(w)} cleared`);
    if (m?.cue && this.screen.prop(w, "sound") !== false) this.screen.sound(m.cue);
    this.screen.changed();
  }
}
