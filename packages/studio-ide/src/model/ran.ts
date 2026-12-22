import type { StmtView, ViewModel } from "@gembarq/ir-types/edit";
import type { EventRun } from "../preview/session.js";

/** What the last run of each event did in Preview, by node path (A-50). */
export interface RanSteps {
  /** Runs of each event since the preview started or took an edit. */
  readonly events: ReadonlyMap<string, number>;
  /** Actions, sub-events, questions, branches and answers the last run went through. */
  readonly nodes: ReadonlySet<string>;
}

/** Offsets of `text` in UTF-8 bytes (as the compiler counts) → UTF-16 units (as the view counts). */
function toUnits(text: string): (byte: number) => number {
  const at = new Map<number, number>();
  let byte = 0;
  for (let i = 0; i <= text.length; ) {
    at.set(byte, i);
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    byte += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    i += cp < 0x10000 ? 1 : 2;
  }
  return (b) => at.get(b) ?? -1;
}

/** Finds the rows of `view` (read from `text`, the source the app was built from) that ran. */
export function ranSteps(view: ViewModel, text: string, runs: readonly EventRun[]): RanSteps {
  const unit = toUnits(text);
  const byStart = new Map(runs.map((r) => [unit(r.event[0]), r]));
  const events = new Map<string, number>();
  const nodes = new Set<string>();
  for (const ev of [...view.events, ...view.stations.flatMap((s) => s.events)]) {
    const run = byStart.get(ev.span.from);
    if (!run) continue;
    events.set(ev.node.path, run.times);
    const parts = new Map<number, Set<number>>();
    for (const [from, , part] of run.steps) {
      const at = unit(from);
      parts.set(at, (parts.get(at) ?? new Set()).add(part));
    }
    const walk = (body: readonly StmtView[]): void => {
      for (const s of body) {
        const took = parts.get(s.span.from);
        if (!took) continue;
        nodes.add(s.node.path);
        for (const [i, b] of (s.branches ?? s.arms ?? []).entries()) {
          if (!took.has(i)) continue;
          nodes.add(b.node.path);
          walk(b.body);
        }
        walk(s.body ?? []);
      }
    };
    walk(ev.body);
  }
  return { events, nodes };
}
