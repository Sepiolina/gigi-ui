import type { HostBridge } from "@gembarq/host-bridge";
import type { Clock } from "./clock.js";

/**
 * Runtime logging (A-38). Entries come from the author's `log.debug/info/warn/error(…)` calls
 * (category `app`) and from the runtime itself: app start and screens (`screen`), events that
 * ran, were ignored or failed (`event`), and API calls with their status and time (`api`; never
 * request or response bodies). Each entry goes to `HostBridge.log` — Gembarq Instancer writes it to its
 * rotating log files — and to listeners such as Studio's Preview log.
 */

/** Levels from most to least severe. */
export type LogLevel = "error" | "warn" | "info" | "debug" | "trace";
/** A level setting; `off` drops a whole category. */
export type LogLevelSetting = LogLevel | "off";
/** What an entry is about. */
export type LogCategory = "app" | "screen" | "event" | "api";

export const LOG_LEVELS: readonly LogLevel[] = ["error", "warn", "info", "debug", "trace"];
export const LOG_CATEGORIES: readonly LogCategory[] = ["app", "screen", "event", "api"];

const RANK: Record<LogLevelSetting, number> = { off: 0, error: 1, warn: 2, info: 3, debug: 4, trace: 5 };

/** One log entry. */
export interface LogEntry {
  readonly id: number;
  /** Clock time in milliseconds. */
  readonly t: number;
  readonly level: LogLevel;
  readonly category: LogCategory;
  readonly msg: string;
  /** Context and details (`screen`, `event`, `endpoint`, `status`, `ms`, …). */
  readonly fields: Readonly<Record<string, unknown>>;
  /** The API request (`HttpRequestSpec.reqId`) an `api` line is about. For listeners only: the host's log does not get it. */
  readonly req?: number;
}

/** Levels per category; a missing category logs at `info`. */
export type LogLevels = Readonly<Partial<Record<LogCategory, LogLevelSetting>>>;

/** Parses level settings from boot info or config, ignoring unknown names. */
export function parseLogLevels(raw: Readonly<Record<string, unknown>> | undefined): LogLevels {
  const out: Partial<Record<LogCategory, LogLevelSetting>> = {};
  for (const c of LOG_CATEGORIES) {
    const v = raw?.[c];
    if (typeof v === "string" && v in RANK) out[c] = v as LogLevelSetting;
  }
  return out;
}

/** Entries kept in memory for listeners that attach late (Studio's log pane). */
const KEEP = 1000;

export class RuntimeLogger {
  readonly entries: LogEntry[] = [];
  private readonly listeners = new Set<(e: LogEntry) => void>();
  private nextId = 1;

  constructor(
    private readonly host: HostBridge,
    private readonly clock: Clock,
    private readonly levels: LogLevels = {},
    /** Fields added to every entry sent to the host (the app's name). */
    private readonly base: Readonly<Record<string, unknown>> = {},
  ) {}

  /** The level setting of `category`. */
  levelOf(category: LogCategory): LogLevelSetting {
    return this.levels[category] ?? "info";
  }

  /** Whether an entry of `level` in `category` would be kept. */
  enabled(category: LogCategory, level: LogLevel): boolean {
    return RANK[level] <= RANK[this.levelOf(category)];
  }

  log(category: LogCategory, level: LogLevel, msg: string, fields: Readonly<Record<string, unknown>> = {}, req?: number): void {
    if (!this.enabled(category, level)) return;
    const entry: LogEntry = { id: this.nextId++, t: this.clock.now(), level, category, msg, fields, ...(req !== undefined ? { req } : {}) };
    this.entries.push(entry);
    if (this.entries.length > KEEP) this.entries.splice(0, this.entries.length - KEEP);
    for (const l of this.listeners) l(entry);
    try {
      this.host.log(level, { category, msg, ...this.base, ...fields });
    } catch {
      // Logging never stops the app.
    }
  }

  /** Calls `listener` for every entry from now on; returns the unsubscribe function. */
  onEntry(listener: (e: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
