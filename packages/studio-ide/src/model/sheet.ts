import { tr } from "../i18n/index.js";
import type { EventView, NodeRef, StationView, StmtView, ViewModel } from "@gembarq/ir-types/edit";

/**
 * A run of a statement block as the Event Sheet shows it (RFC-001 §8.1). `.gembarq` keeps
 * textual order, so consecutive actions form one group and every sub-event, `match` or `for`
 * is its own row, exactly where it occurs between the groups.
 */
export type Segment =
  | { readonly kind: "actions"; readonly items: readonly { readonly stmt: StmtView; readonly index: number }[] }
  | { readonly kind: "compound"; readonly stmt: StmtView; readonly index: number };

/** Statement kinds that render as nested rows instead of action cells. */
export function isCompound(stmt: StmtView): boolean {
  return stmt.kind === "sub_event" || stmt.kind === "match" || stmt.kind === "for";
}

/** Splits a block body into action groups and compound rows (indexes are body indexes). */
export function segments(body: readonly StmtView[]): Segment[] {
  const out: Segment[] = [];
  body.forEach((stmt, index) => {
    if (isCompound(stmt)) {
      out.push({ kind: "compound", stmt, index });
      return;
    }
    const last = out.at(-1);
    if (last?.kind === "actions") (last.items as { stmt: StmtView; index: number }[]).push({ stmt, index });
    else out.push({ kind: "actions", items: [{ stmt, index }] });
  });
  return out;
}

/**
 * Splits a condition list on its top-level commas (`a, b is Some(x)` → two conditions), so each
 * condition gets its own chip. Commas inside brackets, braces, parentheses and strings stay.
 */
export function splitConditions(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === '"') quote = false;
      continue;
    }
    if (c === '"') quote = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      out.push(src.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = src.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/** Joins conditions back into a condition list (`,` = AND). */
export function joinConditions(conds: readonly string[]): string | null {
  const parts = conds.map((c) => c.trim()).filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** Text of a policy chip: `drop_if_busy`, `queue(max: 5)`, `drop_if_busy(feedback: Cue.Warn)`. */
export function policyLabel(ev: EventView): string {
  if (!ev.policyArgs.length) return ev.policy;
  const args = ev.policyArgs.map((a) => (a.name ? `${a.name}: ${a.exprSrc}` : a.exprSrc)).join(", ");
  return `${ev.policy}(${args})`;
}

/** Leading keyword of an action row, for its icon/colour (`set`, `goto`, `call`, …). */
export function actionKind(stmt: StmtView): string {
  return stmt.kind === "expr" ? "call" : stmt.kind;
}

/** Statement templates offered when adding an action (the author edits the placeholders). */
export const ACTION_TEMPLATES: readonly { readonly label: string; readonly src: string }[] = [
  { label: "set", src: "set local.x = 0" },
  { label: "reset", src: "reset local.x" },
  { label: "goto", src: "goto Station" },
  { label: "wait", src: "wait 1s" },
  { label: "stop", src: "stop" },
  { label: "sound", src: "audio.play(Cue.Pass)" },
  { label: "toast", src: 'toast.info("Done")' },
  { label: "popup", src: 'await alert.show("Done", "")' },
  { label: "log", src: 'log.info("Done")' },
];

/** Event scopes the sheet can show: the app sheet, then every station's. */
export function sheetScopes(view: ViewModel): { readonly id: string; readonly label: string; readonly events: readonly EventView[]; readonly station?: StationView }[] {
  return [
    { id: "app", label: tr("App events"), events: view.events },
    ...view.stations.map((s) => ({ id: `station:${s.name}`, label: tr("{1} events", s.name), events: s.events, station: s })),
  ];
}

/** Where a statement can be dropped: a holder (event, branch, arm, `for`) and a body index. */
export interface StmtSlot {
  readonly holder: NodeRef;
  readonly index: number;
}

/**
 * `move_node.index` for moving the statement at `from.holder/body/from.index` to `to`: the new
 * holder's statements are counted without the moved one. `null` when nothing would move.
 */
export function stmtMoveIndex(from: StmtSlot, to: StmtSlot): number | null {
  if (from.holder.path !== to.holder.path) return to.index;
  if (to.index === from.index || to.index === from.index + 1) return null;
  return to.index > from.index ? to.index - 1 : to.index;
}

/**
 * Chip `i` of a condition list in words (A-40): the engine's words for it, after `lead` ("if",
 * "and" or nothing). `null` (show the code) when the words do not line up with the chips, as
 * while the view is a step behind the text.
 */
export function condWords(words: readonly string[] | undefined, conds: readonly string[], i: number, lead: string): string | null {
  if (!words || words.length !== conds.length) return null;
  const w = words[i];
  if (!w) return null;
  return lead ? `${lead} ${w}` : w;
}

/** One value the ▶ button asks for before it runs an event (A-41). */
export interface RunInput {
  /** The binder's name in the trigger (`code`, `key`, `files`). */
  readonly name: string;
  /** Prefilled from a condition such as `key == Key.F12`. */
  readonly value: string;
  readonly hint: string;
}

/**
 * The values an event's trigger hands to it (`on scanner.scan(code)` → `code`), for the ▶ form.
 * A `change` event needs none: it gets the field's current value.
 */
export function runInputs(ev: Pick<EventView, "triggerSrc" | "guardSrc">): RunInput[] {
  const src = ev.triggerSrc.trim();
  if (src.startsWith("change")) return [];
  const m = /\(([^()]*)\)\s*$/.exec(src);
  if (!m) return [];
  const names = m[1]!.split(",").map((n) => n.trim()).filter(Boolean);
  const event = /\.(\w+)\s*\(/.exec(src)?.[1] ?? "";
  const conds = splitConditions(ev.guardSrc ?? "");
  return names.map((name) => {
    let value = "";
    for (const c of conds) {
      const eq = new RegExp(`^${name}\\s*==\\s*(.+)$`).exec(c.trim());
      if (!eq) continue;
      const rhs = eq[1]!.trim();
      value = /^Key\.\w+$/.test(rhs) ? rhs.slice(4) : /^".*"$/.test(rhs) ? rhs.slice(1, -1) : rhs;
      break;
    }
    const hint =
      event === "hotkey" ? tr("A key, such as F12") :
      event === "scan" ? tr("The scanned code") :
      event === "dropped" ? tr("File names, separated by commas") :
      tr("Text, a number, or JSON");
    return { name, value, hint };
  });
}
