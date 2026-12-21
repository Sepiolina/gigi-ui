import type { LogLevel } from "@gembarq/runtime-core";

/**
 * Helpers for the log lines in the preview's Timeline (A-38, A-40). A floor is the least severe level shown: `info`
 * shows info, warnings and errors.
 */
export type LogFloor = "error" | "warn" | "info" | "debug";

const SEVERITY: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3, trace: 4 };

/** Whether a line at `level` shows under `floor` (trace lines show with debug). */
export function logLevelShown(level: LogLevel, floor: LogFloor): boolean {
  return Math.min(SEVERITY[level], SEVERITY.debug) <= SEVERITY[floor];
}

/** `key=value` pairs, as the Instancer's text log writes them. */
export function logFieldsText(fields: Readonly<Record<string, unknown>>): string {
  return Object.entries(fields)
    .map(([k, v]) => {
      const text = typeof v === "string" && v !== "" && !/\s/.test(v) ? v : JSON.stringify(v);
      return `${k}=${text}`;
    })
    .join(" ");
}
