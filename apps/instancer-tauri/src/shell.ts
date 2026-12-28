import type { BootError, OsDropEvent } from "@gembarq/host-bridge";
import { BUILTIN_DESCRIPTORS, type IrApp } from "@gembarq/ir-types";
import type { RuntimeValue } from "@gembarq/runtime-core";
import type { FileDropZoneRegistry } from "@gembarq/runtime-svelte";

/** Thrown when a `instancer.toml` `[config]` value does not fit the app's declared type. */
export class ConfigValueError extends Error {}

/** The title bar's colours, from the look of the app it belongs to (A-55), as inline CSS. */
export function barColors(theme: string | null | undefined): string {
  const themes = BUILTIN_DESCRIPTORS.themes;
  const c = (themes.find((t) => t.id === theme) ?? themes[0]!).colors;
  const parts = { page: "bg", raised: "surface-alt", bg: "surface", text: "text", muted: "text-muted", line: "border", accent: "primary", "accent-text": "primary-text" };
  return Object.entries(parts)
    .map(([name, part]) => `--bar-${name}:${c[part]}`)
    .join(";");
}

const DURATION_UNITS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

/** Parses `250ms`, `5s`, `2m`, `1h` (or a bare number of ms) into milliseconds. */
export function parseDurationMs(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)?\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]) * (DURATION_UNITS[m[2] ?? "ms"] ?? 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Converts the read-only `config_view` from `instancer.toml` into runtime values for the app's
 * `config { }` block: durations become milliseconds, numbers and booleans are checked. Keys the
 * app does not declare are dropped. Missing required keys were already rejected by the host.
 */
export function coerceConfig(
  ir: Pick<IrApp, "config">,
  view: Readonly<Record<string, unknown>>,
): Record<string, RuntimeValue> {
  const out: Record<string, RuntimeValue> = {};
  for (const field of ir.config) {
    if (!(field.key in view)) continue;
    const raw = view[field.key];
    const bad = (want: string) =>
      new ConfigValueError(
        `instancer.toml [config] ${field.key} = ${JSON.stringify(raw)} is not a valid ${want}`,
      );
    switch (field.ty.k) {
      case "duration": {
        const ms =
          typeof raw === "number" ? raw : typeof raw === "string" ? parseDurationMs(raw) : null;
        if (ms === null || ms < 0) throw bad("duration (e.g. 5s)");
        out[field.key] = ms;
        break;
      }
      case "int":
        if (typeof raw !== "number" || !Number.isSafeInteger(raw)) throw bad("Int");
        out[field.key] = raw;
        break;
      case "float":
        if (typeof raw !== "number") throw bad("Float");
        out[field.key] = raw;
        break;
      case "bool":
        if (typeof raw !== "boolean") throw bad("Bool");
        out[field.key] = raw;
        break;
      case "string":
        if (typeof raw !== "string") throw bad("String");
        out[field.key] = raw;
        break;
      default:
        out[field.key] = raw as RuntimeValue;
    }
  }
  return out;
}

/** Headline and hint for each boot stage on the error screen. */
export function describeBootError(error: BootError): { title: string; hint: string } {
  switch (error.stage) {
    case "config":
      return {
        title: "Instancer configuration is missing or invalid",
        hint: "Ask an administrator to check instancer.toml.",
      };
    case "setup":
      return {
        title: "Instancer configuration could not be applied",
        hint: "Check the [trust], [package] and [profiles] sections of instancer.toml.",
      };
    case "package":
      return {
        title: "No valid app package",
        hint: "The package source is unreachable or the package failed verification, and there is no cached copy.",
      };
    case "requirements":
      return {
        title: "This app cannot run on this PC",
        hint: "The package needs a newer Gembarq Instancer or settings that instancer.toml does not provide.",
      };
    default:
      return {
        title: "Gembarq Instancer could not start",
        hint: "Restart Gembarq Instancer. If it keeps failing, collect the instancer log for IT.",
      };
  }
}

/**
 * Browser shortcuts that must not reach the webview in the Instancer (§10.7): reload, devtools, print,
 * find, zoom and history navigation. Returns the uninstall function.
 */
export function installInstancerKeyGuards(target: Pick<Document, "addEventListener" | "removeEventListener">): () => void {
  const handler = (ev: KeyboardEvent) => {
    const ctrl = ev.ctrlKey || ev.metaKey;
    const key = ev.key.toLowerCase();
    const blocked =
      ev.code === "F5" ||
      ev.code === "F12" ||
      ev.code === "F7" ||
      (ev.code === "F3" && !ctrl) ||
      (ctrl && ["r", "p", "f", "g", "u", "j", "+", "-", "=", "0"].includes(key)) ||
      (ctrl && ev.shiftKey && ["i", "c"].includes(key)) ||
      (ev.altKey && (ev.code === "ArrowLeft" || ev.code === "ArrowRight"));
    if (blocked) ev.preventDefault();
  };
  target.addEventListener("keydown", handler as EventListener, { capture: true });
  return () => target.removeEventListener("keydown", handler as EventListener, { capture: true });
}

/** Whether an app has this key as a hotkey, so that it is the app's and not the window's. */
export function usesKey(ir: IrApp, key: string): boolean {
  return JSON.stringify([ir.app_scope, ir.stations]).includes(`"variant":"${key}"`);
}

/** Routes an OS drop (physical pixels) to the `FileDropZone` under the cursor. */
export function routeOsDrop(
  registry: Pick<FileDropZoneRegistry, "dispatchOsDrop">,
  drop: OsDropEvent,
  devicePixelRatio: number,
): number | null {
  return registry.dispatchOsDrop(drop.x, drop.y, drop.files, devicePixelRatio, true);
}

/** What the reload gate needs to know about the running app. */
export interface RuntimeActivity {
  readonly isBusy: boolean;
  readonly inflightRequests: number;
  readonly stationId: number | null;
}

/**
 * Decides when a pending package update may be applied (D-21): the app is idle (no busy
 * handler, no request in flight) and no input arrived for `idleMs`, or the app switched station
 * since the update was announced.
 */
export class SafePointGate {
  private lastInput: number;
  private pendingSince: { stationId: number | null } | null = null;

  constructor(
    private readonly idleMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.lastInput = now();
  }

  /** Call on every key, pointer or scan input. */
  noteInput(): void {
    this.lastInput = this.now();
  }

  /** An update was announced while `activity.stationId` was showing. */
  markPending(activity: RuntimeActivity): void {
    this.pendingSince ??= { stationId: activity.stationId };
  }

  get pending(): boolean {
    return this.pendingSince !== null;
  }

  /** `true` when a pending update may be applied now. */
  isSafe(activity: RuntimeActivity): boolean {
    if (!this.pendingSince) return false;
    if (activity.isBusy || activity.inflightRequests > 0) return false;
    if (activity.stationId !== this.pendingSince.stationId) return true;
    return this.now() - this.lastInput >= this.idleMs;
  }

  /** The update was applied. */
  reset(): void {
    this.pendingSince = null;
  }
}
