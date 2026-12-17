import {
  isBuiltinEnumValue,
  isEnumValue,
  isFileValue,
  isTaggedValue,
  type RuntimeValue,
} from "./value.js";

/** Structured deterministic trace entry emitted by `GigiRuntime` (RFC-001 §9.10). */
export interface TraceEvent {
  readonly t: number;
  readonly kind: string;
  readonly detail: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** Collects runtime trace events for conformance assertions and Studio's trace viewer. */
export class TraceLog {
  readonly events: TraceEvent[] = [];

  record(t: number, kind: string, detail: string, data?: Readonly<Record<string, unknown>>): void {
    this.events.push(data !== undefined ? { t, kind, detail, data } : { t, kind, detail });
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
