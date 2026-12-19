import {
  isBuiltinEnumValue,
  isEnumValue,
  isFileValue,
  isTaggedValue,
  type RuntimeValue,
} from "./value.js";

/** Structured deterministic trace entry emitted by `GembarqRuntime` (RFC-001 §9.10). */
export interface TraceEvent {
  readonly t: number;
  readonly kind: string;
  readonly detail: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** Collects runtime trace events for conformance assertions and Studio's trace viewer. */
export class TraceLog {
  readonly events: TraceEvent[] = [];
  private readonly listeners = new Set<(e: TraceEvent) => void>();

  record(t: number, kind: string, detail: string, data?: Readonly<Record<string, unknown>>): void {
    const e: TraceEvent = data !== undefined ? { t, kind, detail, data } : { t, kind, detail };
    this.events.push(e);
    for (const l of this.listeners) l(e);
  }

  /** Calls `listener` for every event recorded from now on (Studio's live trace viewer). */
  onRecord(listener: (e: TraceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Renders all recorded events as deterministic single-line strings (`[t=0] kind detail`). */
  formatLines(): string[] {
    return this.events.map((e) => (e.detail ? `[t=${e.t}] ${e.kind} ${e.detail}` : `[t=${e.t}] ${e.kind}`));
  }

  /** Filters events by `kind`. */
  byKind(kind: string): TraceEvent[] {
    return this.events.filter((e) => e.kind === kind);
  }
}

export function formatTraceValue(v: RuntimeValue): string {
  if (v === null) return "none";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (isEnumValue(v)) return v.name;
  if (isBuiltinEnumValue(v)) return `${v.enumName}.${v.variant}`;
  if (isFileValue(v)) return `File(${v.handle.name})`;
  if (isTaggedValue(v)) {
    return v.args.length === 0
      ? v.ctor
      : `${v.ctor}(${v.args.map(formatTraceValue).join(", ")})`;
  }
  return JSON.stringify(v);
}
