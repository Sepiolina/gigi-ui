import { tr } from "../i18n/index.js";
import type { FileHandle } from "@gembarq/host-bridge";
import type { IrWidget } from "@gembarq/ir-types";
import { formatValue, isFileValue, isRecordValue, type GembarqRuntime, type RuntimeValue } from "@gembarq/runtime-core";

/**
 * What is on the open screen, read without drawing it (A-66): the recorder names widgets with
 * it, and a test finds them and the texts it looks for. It follows what `runtime-svelte` shows.
 */

/** A widget the operator can see. */
export interface ShownWidget {
  readonly widget: IrWidget;
  /** The text on it or beside it; empty when it has none. */
  readonly label: string;
  /** Why it cannot be used now, or `null` when it can. */
  readonly off: string | null;
  /** An open popup of the app stands in front of it. */
  readonly behind: boolean;
}

/** A row of a table on the screen. */
export interface ShownRow {
  readonly table: ShownWidget;
  readonly row: RuntimeValue;
  readonly cells: readonly string[];
}

const LABEL_OF: Readonly<Record<string, readonly string[]>> = {
  Button: ["text"],
  TextInput: ["label", "placeholder"],
  NumberInput: ["label"],
  Select: ["label"],
  Toggle: ["label"],
  FileField: ["label"],
  FolderField: ["label"],
  FileDropZone: ["hint"],
};

const TEXTS_OF: Readonly<Record<string, readonly string[]>> = {
  Heading: ["text"],
  Text: ["text"],
  StatusBanner: ["text"],
  Badge: ["text"],
  Panel: ["title"],
  LockPanel: ["title"],
  Popup: ["title"],
  ProgressBar: ["label"],
  Image: ["alt"],
  LanguagePicker: ["label"],
  ...LABEL_OF,
};

/** Texts are compared without regard to case and line breaks. */
export function sameText(a: string): string {
  return a.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Reads the open screen of a running app. */
export class ScreenReader {
  /** The tab picked in each `Tabs` that does not keep it in the app, by screen visit and widget. */
  private readonly picked = new Map<string, number>();

  constructor(private readonly runtime: () => GembarqRuntime) {}

  /** The value of a setting, or `undefined`. */
  prop(w: IrWidget, name: string): RuntimeValue | undefined {
    const e = w.props[name];
    return e ? this.runtime().evalPureExpr(e) : undefined;
  }

  /** The value an input holds. */
  value(w: IrWidget): RuntimeValue {
    const place = w.binds["bind"];
    return place ? this.runtime().readPlaceValue(place) : (this.prop(w, "bind") ?? null);
  }

  private text(w: IrWidget, name: string): string {
    const v = this.prop(w, name);
    return v === undefined || v === null ? "" : formatValue(v);
  }

  /** The tabs of a `Tabs`, with the key an app knows each by. */
  tabs(w: IrWidget): { readonly tab: IrWidget; readonly title: string; readonly key: string; readonly open: boolean }[] {
    const all = w.children
      .filter((c) => c.kind === "Tab")
      .map((tab, i) => {
        const title = this.text(tab, "title") || `Tab ${i + 1}`;
        return { tab, title, key: this.text(tab, "key") || title };
      });
    const place = w.binds["active"];
    const bound = place ? this.runtime().readPlaceValue(place) : this.prop(w, "active");
    const key = bound === undefined || bound === null ? "" : formatValue(bound);
    const own = this.picked.get(this.visit(w));
    const now = (key !== "" ? all.find((t) => t.key === key) : undefined) ?? all.find((t) => t.tab.id === own) ?? all[0];
    return all.map((t) => ({ ...t, open: t === now }));
  }

  private visit(w: IrWidget): string {
    return `${this.runtime().currentEpoch}:${w.id}`;
  }

  /** The operator picked the tab with this key. */
  tabPicked(w: IrWidget, key: string): void {
    const t = this.tabs(w).find((x) => x.key === key);
    if (t) this.picked.set(this.visit(w), t.tab.id);
  }

  /** Every widget that is shown, in the order of the screen; those of open popups come last. */
  widgets(): ShownWidget[] {
    const out: ShownWidget[] = [];
    const popups = this.runtime().popups;
    const front = popups.at(-1);
    let within: IrWidget | undefined;
    const add = (w: IrWidget): void => {
      const behind = within !== front;
      const off = behind ? tr("the popup “{1}” is in front of it", this.text(front!, "title") || (front!.name ?? "Popup")) : this.offBecause(w);
      out.push({ widget: w, label: this.labelOf(w), off, behind });
    };
    const walk = (list: readonly IrWidget[]): void => {
      for (const w of list) {
        if (w.kind === "Popup" || this.prop(w, "visible") === false) continue;
        add(w);
        if (w.kind === "Tabs") walk(this.tabs(w).find((t) => t.open)?.tab.children ?? []);
        else if (w.kind !== "DataTable") walk(w.children);
      }
    };
    walk(this.runtime().getCurrentStationDef()?.layout ?? []);
    for (const p of popups) {
      within = p;
      add(p);
      walk(p.children);
    }
    return out;
  }

  private labelOf(w: IrWidget): string {
    // The buttons that Gembarq puts on them itself (A-81, A-82).
    if (w.kind === "LockPanel") return this.runtime().say(this.runtime().lockPanel(w.id)?.locked ? "Change" : "Lock values");
    if (w.kind === "Popup") return this.prop(w, "closable") === false ? "" : this.runtime().say("Close");
    for (const p of LABEL_OF[w.kind] ?? []) {
      const t = this.text(w, p);
      if (t !== "") return t;
    }
    return "";
  }

  private offBecause(w: IrWidget): string | null {
    if (this.runtime().isLocked(w.id)) return tr("its value is locked");
    if (this.prop(w, "enabled") === false) return tr("it is switched off");
    if (this.prop(w, "busy") === true) return tr("it is busy");
    if (this.prop(w, "readonly") === true) return tr("it is only for reading");
    const step = this.runtime().inputFlowStep(w.id);
    if (step?.state === "locked") return tr("the fields before it come first");
    if (step?.state === "done" && !step.reopenable) return tr("it is filled in already");
    return null;
  }

  /** The rows of the tables on the screen. */
  rows(): ShownRow[] {
    return this.widgets()
      .filter((s) => s.widget.kind === "DataTable")
      .flatMap((table) => {
        const rows = this.prop(table.widget, "rows");
        const cols = table.widget.children.filter((c) => c.kind === "Column");
        return (Array.isArray(rows) ? rows : []).map((row) => ({
          table,
          row,
          cells: cols.map((c) => this.inRow(c, "value", row)),
        }));
      });
  }

  private inRow(w: IrWidget, prop: string, row: RuntimeValue): string {
    const e = w.props[prop];
    const v = e ? this.runtime().evalExprWithRow(e, row) : null;
    return v === null ? "" : formatValue(v);
  }

  /** The files of the file lists on the screen. */
  files(): { readonly list: ShownWidget; readonly file: FileHandle }[] {
    return this.widgets()
      .filter((s) => s.widget.kind === "FileList")
      .flatMap((list) => (this.runtime().folder(list.widget.props["folder"])?.view().files ?? []).map((file) => ({ list, file })));
  }

  /** Every text the operator can read now, the popup first. */
  texts(): string[] {
    const out: string[] = [];
    const popup = this.runtime().alert;
    if (popup) out.push(popup.title, popup.message, ...popup.buttons);
    for (const { widget: w, label } of this.widgets()) {
      const said = this.runtime().bannerMessage(w.id);
      if (said) out.push(said.text);
      else for (const p of TEXTS_OF[w.kind] ?? []) out.push(this.text(w, p));
      const lock = this.runtime().lockPanel(w.id);
      if (lock) out.push(label);
      if (lock?.refused && lock.missing) out.push(this.runtime().say(lock.missing.empty ? "Fill in “{1}” first." : "“{1}” is not right yet.", this.labelOf(lock.missing.widget)));
      const v = w.binds["bind"] ? this.value(w) : null;
      if (typeof v === "string" || typeof v === "number") out.push(String(v));
      else if (isFileValue(v) && w.kind === "FileField") out.push(v.handle.name);
      if (w.kind === "Tabs") out.push(...this.tabs(w).map((t) => t.title));
      else if (w.kind === "DataTable") out.push(...w.children.filter((c) => c.kind === "Column").map((c) => this.text(c, "title")));
      else if (w.kind === "LogView") {
        const rows = this.prop(w, "rows");
        for (const r of Array.isArray(rows) ? rows : []) out.push(["time", "level", "text"].map((p) => this.inRow(w, p, r)).filter(Boolean).join(" "));
      } else if (w.kind === "KeyValue") {
        const items = this.prop(w, "items");
        for (const i of Array.isArray(items) ? items : []) {
          if (isRecordValue(i)) out.push(formatValue(i["label"] ?? ""), formatValue(i["value"] ?? ""));
        }
      }
    }
    for (const r of this.rows()) out.push(...r.cells);
    for (const f of this.files()) out.push(f.file.name);
    return [...new Set(out.map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t !== ""))];
  }
}
