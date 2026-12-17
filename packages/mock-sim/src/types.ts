import type { FileHandle, SaveOutcome } from "@gigiui/host-bridge";

/** Single mock response or fault rule inside a scenario (RFC-001 §8.5). */
export interface MockResponseRule {
  /**
   * Optional request field matchers (all must match).
   * Keys may use dot paths into `body.*`, `query.*`, `headers.*`, or `path` / `method`.
   * String values support `*` wildcards (e.g. `"SN-FAIL*"`).
   */
  readonly match?: Readonly<Record<string, string | number | boolean>>;
  /** HTTP status code (defaults to `200`). */
  readonly status?: number;
  /** Simulated network latency in milliseconds (defaults to `0`). */
  readonly latency_ms?: number;
  /** Optional response headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** JSON/file response payload. */
  readonly body?: unknown;
  /** Simulated transport fault (`timeout` | `network` | `denied`). */
  readonly fault?: "timeout" | "network" | "denied";
  /** Optional message attached to `network` or `denied` faults. */
  readonly fault_message?: string;
}

/** Named scenario mapping `"Api.endpoint"` (or wildcard `"Api.*"` / `"*"`) to ordered rules. */
export type MockScenarioMap = Readonly<Record<string, readonly MockResponseRule[]>>;

/** Root `<app>.mocks.json` schema (RFC-001 §8.5). */
export interface MockScenarioFile {
  readonly scenarios: Readonly<Record<string, MockScenarioMap>>;
  /** Optional mock files `{ name: contentOrFixturePath }`. */
  readonly files?: Readonly<Record<string, string>>;
}

/** Options for constructing [`MockHost`]. */
export interface MockHostOptions {
  readonly scenarioFile?: MockScenarioFile;
  readonly initialScenario?: string;
  /** Optional virtual timer function for deterministic latency tests; defaults to `globalThis.setTimeout`. */
  readonly schedule?: (fn: () => void, ms: number, signal: AbortSignal) => void;
  /** Default files returned when `dialogOpen` is called without an override. */
  readonly defaultDialogFiles?: readonly FileHandle[];
  /** Default outcome returned when `dialogSaveAs` is called without an override. */
  readonly defaultSaveOutcome?: SaveOutcome;
}
