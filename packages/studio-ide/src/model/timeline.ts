import type { LogRow, TraceRow } from "../preview/session.js";

/** One row of the preview's Timeline (A-40): a log line, or a trace row (engine details). */
export type TimelineItem =
  | { readonly type: "log"; readonly key: string; readonly row: LogRow }
  | { readonly type: "trace"; readonly key: string; readonly row: TraceRow };

/**
 * Log lines and trace rows in one list, by time. Both lists are already in time order; at the same
 * millisecond the trace row comes first, since the trace records a trigger before the runtime logs
 * the event it starts.
 */
export function mergeTimeline(logs: readonly LogRow[], trace: readonly TraceRow[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  let i = 0;
  let j = 0;
  for (;;) {
    const l = logs[i];
    const t = trace[j];
    if (t && (!l || t.t <= l.t)) {
      out.push({ type: "trace", key: `t${t.seq}`, row: t });
      j++;
    } else if (l) {
      out.push({ type: "log", key: `l${l.seq}`, row: l });
      i++;
    } else {
      return out;
    }
  }
}
