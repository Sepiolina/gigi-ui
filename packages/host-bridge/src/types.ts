import type { IR_VERSION } from "@gembarq/ir-types";

/**
 * HostBridge abstraction separating `@gembarq/runtime-core` from `TauriHost`, `MockHost`, and `FakeHost`
 * (RFC-001 §10.1, §10.3, §10.4).
 */
export interface HostBridgeInfo {
  readonly kind: "tauri" | "mock" | "fake";
  readonly irVersion: typeof IR_VERSION;
}

/** Opaque handle to a host-managed file (webview never receives raw OS paths). */
export interface FileHandle {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mime?: string;
}

/** Built-in `HttpError` union matching DSL `HttpError` variants. */
export type HttpErrorValue =
  | { readonly tag: "Status"; readonly code: number; readonly body: string }
  | { readonly tag: "Timeout" }
  | { readonly tag: "Network"; readonly message: string }
  | { readonly tag: "Decode"; readonly message: string }
  | { readonly tag: "Denied"; readonly message: string };

/** Request body variants passed to `HostBridge.httpRequest`. */
export type HttpBodySpec =
  | { readonly kind: "none" }
  | { readonly kind: "json"; readonly value: unknown }
  | { readonly kind: "form"; readonly fields: Readonly<Record<string, string>> }
  | {
      readonly kind: "multipart";
      readonly parts: readonly (
        | { readonly kind: "json"; readonly name: string; readonly value: unknown }
        | { readonly kind: "file"; readonly name: string; readonly fileId: string }
        | { readonly kind: "files"; readonly name: string; readonly fileIds: readonly string[] }
      )[];
    };

/** Expected response wire decoding kind requested from the host. */
export type HttpResponseKind = "json" | "bytes" | "file" | "unit";

/** Authentication configuration resolved by the runtime for a single request. */
export type HttpAuthSpec =
  | { readonly kind: "none" }
  | { readonly kind: "profile"; readonly name: string }
  | { readonly kind: "bearer"; readonly token: string };

/** Full HTTP request specification sent across the `HostBridge` (RFC-001 §10.4). */
export interface HttpRequestSpec {
  readonly reqId: number;
  readonly scopeId: string;
  readonly epoch: number;
  readonly runId: number;
  readonly api: string;
  readonly endpoint: string;
  readonly method: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: HttpBodySpec;
  readonly responseKind: HttpResponseKind;
  readonly timeoutMs: number;
  readonly idempotent: boolean;
  readonly retry?: { readonly max: number; readonly backoffMs: number };
  readonly auth: HttpAuthSpec;
}

/** Raw HTTP response returned by the host prior to typed IR decoding in `runtime-core`. */
export type HttpResponse =
  | {
      readonly ok: true;
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: unknown;
    }
  | {
      readonly ok: false;
      readonly error: HttpErrorValue;
    };

/** SSE stream open specification (`HttpStream`). */
export interface SseSpec {
  readonly streamId: number;
  readonly scopeId: string;
  readonly epoch: number;
  readonly api: string;
  readonly endpoint: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly auth: HttpAuthSpec;
}

/** Event delivered by an open SSE stream. */
export type SseEvent =
  | { readonly kind: "open" }
  | { readonly kind: "message"; readonly data: unknown; readonly id?: string }
  | { readonly kind: "error"; readonly error: HttpErrorValue }
  | { readonly kind: "closed" };

/** Handle for closing an active SSE subscription. */
export interface SseSubscription {
  readonly streamId: number;
  close(): void;
}

/** Native file open dialog filter. */
export interface FileFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}

/** Specification for opening a native file picker dialog. */
export interface DialogOpenSpec {
  readonly scopeId: string;
  readonly epoch: number;
  readonly filters: readonly FileFilter[];
  readonly multiple: boolean;
}

/** Specification for saving a host-managed file handle via Save-As dialog. */
export interface DialogSaveAsSpec {
  readonly scopeId: string;
  readonly epoch: number;
  readonly fileId: string;
  readonly suggestedName: string;
  readonly filters: readonly FileFilter[];
}

/** Outcome of `dialogSaveAs`. */
export type SaveOutcome =
  | { readonly tag: "Saved"; readonly name: string }
  | { readonly tag: "Cancelled" };

/** Specification for watching an allowlisted directory (`FileWatcher`). */
export interface WatchSpec {
  readonly watchId: number;
  readonly scopeId: string;
  readonly epoch: number;
  readonly watchKey: string;
  readonly pattern?: string;
  readonly stableMs: number;
  readonly mode: "auto" | "native" | "poll";
}

/** Event emitted by a directory watcher. */
export type WatchEvent =
  | { readonly kind: "file_ready"; readonly file: FileHandle }
  | { readonly kind: "error"; readonly message: string };

/** Handle for stopping a directory watcher. */
export interface WatchSubscription {
  readonly watchId: number;
  stop(): void;
}

/** Newest records of one `RecordStore` file (A-44). */
export interface RecordsPage {
  /** Up to `limit` stored rows, newest first, as the JSON they were saved as. */
  readonly rows: readonly unknown[];
  /** How many rows the file holds in all. */
  readonly count: number;
}

/**
 * Asks for the newest rows of a `RecordStore` file (A-44). `file` is a plain name (letters,
 * digits, `-`, `_`), checked by the compiler and again by the host.
 */
export interface RecordsLoadSpec {
  readonly scopeId: string;
  readonly epoch: number;
  readonly file: string;
  readonly limit: number;
}

/** A text file the host keeps for a later `dialogSaveAs` (record exports, A-44). */
export interface TextFileSpec {
  readonly scopeId: string;
  readonly epoch: number;
  /** File name shown to the operator, such as `torque_checks.csv`. */
  readonly name: string;
  readonly text: string;
  readonly mime?: string;
}

/** What to open for reading in pieces (A-56): a file packed with the app, or a file handle. */
export type DocumentSource =
  /** `path` is under the app's `assets` folder, such as `wi/a100.pdf`. */
  | { readonly kind: "asset"; readonly path: string }
  | { readonly kind: "file"; readonly fileId: string };

/** An opened document; pass `id` to `documentRead`. */
export interface DocumentInfo {
  readonly id: string;
  /** File name without folders. */
  readonly name: string;
  readonly size: number;
}

/** Host capability seam implemented by `TauriHost`, `MockHost`, and `FakeHost`. */
export interface HostBridge {
  readonly kind: "tauri" | "mock" | "fake";
  scopeOpen(scopeId: string, parentScopeId?: string): void;
  scopeClose(scopeId: string): void;
  httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse>;
  sseOpen(spec: SseSpec, onEvent: (ev: SseEvent) => void, signal: AbortSignal): SseSubscription;
  dialogOpen(spec: DialogOpenSpec, signal: AbortSignal): Promise<readonly FileHandle[] | null>;
  dialogSaveAs(spec: DialogSaveAsSpec, signal: AbortSignal): Promise<SaveOutcome>;
  fileReadText(fileId: string, maxBytes: number, signal: AbortSignal): Promise<string>;
  watchStart(
    spec: WatchSpec,
    onEvent: (ev: WatchEvent) => void,
    signal: AbortSignal,
  ): WatchSubscription;
  audioPlay(cue: string): void;
  log(level: string, fields: Readonly<Record<string, unknown>>): void;
  /** Newest rows of a record file; an empty page when the file does not exist yet (A-44). */
  recordsLoad(spec: RecordsLoadSpec, signal: AbortSignal): Promise<RecordsPage>;
  /** Appends one row to a record file and returns the new row count (A-44). */
  recordsAppend(file: string, row: unknown, signal: AbortSignal): Promise<number>;
  /** Every row of a record file, oldest first (A-44). */
  recordsReadAll(file: string, signal: AbortSignal): Promise<readonly unknown[]>;
  /** Opens a document so a viewer can read it piece by piece (A-56). Rejects with the reason. */
  documentOpen(source: DocumentSource, signal: AbortSignal): Promise<DocumentInfo>;
  /** Up to `length` bytes from `offset`; fewer at the end, and at most 4 MiB a call (A-56). */
  documentRead(id: string, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
  /** Address of a picture in the app's `assets` folder, or `null` if there is none (A-56). */
  assetUrl(path: string): Promise<string | null>;
  /** Keeps `text` as a host-managed file of the scope and returns its handle (A-44). */
  fileCreateText(spec: TextFileSpec, signal: AbortSignal): Promise<FileHandle>;
}
