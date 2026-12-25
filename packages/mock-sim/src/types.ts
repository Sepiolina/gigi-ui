import type { FileHandle, HttpRequestSpec, HttpResponse, SaveOutcome } from "@gembarq/host-bridge";

/** Single mock response or fault rule inside a scenario (RFC-001 §8.5). */
export interface MockResponseRule {
  /** What the author calls this case, such as `"Part not found"` (A-72). */
  readonly name?: string;
  /** Left out for now: the case stays in the file and answers nothing (A-72). */
  readonly off?: boolean;
  /**
   * Answers only this many calls, then the next rule that fits does (A-72): `times: 2` with
   * `status: 503` is a server that works at the third try.
   */
  readonly times?: number;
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
  /**
   * SSE endpoints only: the events the stream plays after it opens, in order. Each waits
   * `delay_ms` (default `0`) after the previous one. The stream closes after the last event
   * unless `keep_open` is `true`.
   */
  readonly events?: readonly MockStreamEvent[];
  /** SSE endpoints only: keep the stream open after the scripted `events`. */
  readonly keep_open?: boolean;
  /** Lets one of the file's `collections` answer: rows that stay changed, as on a real server (A-64). */
  readonly collection?: string;
}

/**
 * A made-up REST resource (A-64). `GET path` lists its rows, `GET path/{key}` gives one, `POST path`
 * adds, `PUT`/`PATCH path/{key}` change and `DELETE path/{key}` removes one.
 */
export interface MockCollection {
  /** Address of the list below the api's own, such as `/orders`. */
  readonly path: string;
  /** Field that names a row in the address (defaults to `id`). */
  readonly key?: string;
  /** Rows it starts with. */
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
  /** Fields that a new row gets when the app does not send them; `"$now"` is the time. */
  readonly new?: Readonly<Record<string, unknown>>;
  /** Shape of the list's answer, such as `{ "items": "$rows", "total": "$total" }`; without it, the plain list. */
  readonly answer?: Readonly<Record<string, unknown>>;
}

/** One scripted SSE event (RFC-001 §8.5). */
export interface MockStreamEvent {
  /** Message payload (JSON). Omit together with `error` to send nothing but the delay. */
  readonly data?: unknown;
  /** Sends a stream error instead of a message. */
  readonly error?: string;
  readonly delay_ms?: number;
}

/** Named scenario mapping `"Api.endpoint"` (or wildcard `"Api.*"` / `"*"`) to ordered rules. */
export type MockScenarioMap = Readonly<Record<string, readonly MockResponseRule[]>>;

/** Root `<app>.mocks.json` schema (RFC-001 §8.5). */
export interface MockScenarioFile {
  readonly scenarios: Readonly<Record<string, MockScenarioMap>>;
  /** Optional mock files `{ name: content }`, offered by file dialogs and the injection panel. */
  readonly files?: Readonly<Record<string, string>>;
  /** Optional `config` values for the preview (keys of the app's `config` block). */
  readonly config?: Readonly<Record<string, unknown>>;
  /**
   * Optional files of the app's folders, newest first (A-60). A `/` puts a file in a folder inside:
   * `{ "tester_logs": { "SN-1.csv": "Step,Value\n…", "line2/SN-2.csv": "…" } }`.
   */
  readonly folders?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /**
   * Optional rows a `RecordStore` file starts with in Preview, oldest first:
   * `{ "torque_checks": [{ "serial": "A1", "torque": 1.2 }] }` (A-44).
   */
  readonly records?: Readonly<Record<string, readonly unknown[]>>;
  /** Optional made-up REST resources, used by rules with `"collection": "name"` (A-64). */
  readonly collections?: Readonly<Record<string, MockCollection>>;
}

/** Where the rule that answered a call stands in the scenario file (A-72). */
export interface MockRulePlace {
  readonly scenario: string;
  /** `"Api.endpoint"`, `"Api.*"` or `"*"`. */
  readonly key: string;
  readonly index: number;
}

/** How the network between the app and its made-up servers behaves (A-72). */
export interface MockNetwork {
  /** Every answer takes this much longer, somewhere between the two (ms). */
  readonly delayMs: readonly [min: number, max: number];
  /** Every n-th try gets no answer. */
  readonly loseEvery?: number;
  /** The cable is out: nothing gets an answer. */
  readonly offline?: boolean;
}

/** Why a call was answered by the simulator although Live mode is on (A-52). */
export type NotSent = "changes" | "files" | "server";

/**
 * Takes a call to a real test server (A-52): its answer, why the simulator should answer it
 * after all, or `null` when Live mode is off.
 */
export type LiveRoute = (spec: HttpRequestSpec, signal: AbortSignal) => Promise<HttpResponse> | NotSent | null;

/** Something the simulator did, for Studio's trace viewer (RFC-001 §8.5). */
export type MockActivity =
  | {
      readonly kind: "response";
      readonly api: string;
      readonly endpoint: string;
      /** `200`, `"timeout"`, `"network"`, `"denied"` or `"no rule"`. */
      readonly outcome: number | "timeout" | "network" | "denied" | "no rule";
      readonly latencyMs: number;
      /** `true` when the rule came from a forced one-shot response. */
      readonly forced: boolean;
      /** `true` when no scenario mentions the endpoint and the answer was made from its type. */
      readonly sample?: boolean;
      /** `true` when a real test server answered (A-52). */
      readonly live?: boolean;
      /** Which try this was, when the endpoint retries: `{ n: 1, of: 3 }`. */
      readonly attempt?: { readonly n: number; readonly of: number };
    }
  /** A call that got its final answer, with what was sent and what came back (A-50). */
  | { readonly kind: "call"; readonly spec: HttpRequestSpec; readonly response: HttpResponse; readonly tries: number; readonly sample: boolean; readonly live?: boolean; readonly notSent?: NotSent; readonly rule?: MockRulePlace; readonly noCase?: boolean; readonly switched?: boolean }
  | { readonly kind: "aborted"; readonly api: string; readonly endpoint: string }
  | { readonly kind: "sse"; readonly api: string; readonly endpoint: string; readonly event: string }
  | { readonly kind: "dialog"; readonly detail: string }
  | { readonly kind: "folder"; readonly detail: string }
  | { readonly kind: "records"; readonly detail: string }
  /** The app added, changed or deleted a row of a collection (A-73). */
  | { readonly kind: "rows"; readonly collection: string };

/** Options for constructing [`MockHost`]. */
export interface MockHostOptions {
  readonly scenarioFile?: MockScenarioFile;
  readonly initialScenario?: string;
  /** Optional virtual timer function for deterministic latency tests; defaults to `globalThis.setTimeout`. */
  readonly schedule?: (fn: () => void, ms: number, signal: AbortSignal) => void;
  /** The time that files and new rows of a collection get; defaults to `Date.now`. */
  readonly now?: () => number;
  /**
   * The answer to an endpoint that no scenario in the file mentions yet (A-48). Without it such a
   * call fails with "No mock rule".
   */
  readonly sample?: (api: string, endpoint: string) => MockResponseRule | undefined;
  /** Whether the rows of a collection without any are numbered, or named by a text (A-73). */
  readonly numbered?: (collection: string) => boolean;
  /** Asked for every call that has no forced answer (A-52). */
  readonly live?: LiveRoute;
  /** Text for a made-up file with this name, for folders the scenario file does not mention (A-60). */
  readonly sampleFile?: (name: string) => string;
  /** Bytes of a file in the project's `assets` folder, or `null` if it is not there (A-56). */
  readonly asset?: (path: string) => Promise<Uint8Array | null>;
  /** Default files returned when `dialogOpen` is called without an override. */
  readonly defaultDialogFiles?: readonly FileHandle[];
  /** Default outcome returned when `dialogSaveAs` is called without an override. */
  readonly defaultSaveOutcome?: SaveOutcome;
}
