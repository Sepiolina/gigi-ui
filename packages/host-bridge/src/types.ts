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
  /** When the file was last changed, in milliseconds since 1970 (A-60). */
  readonly modified?: number;
  /** Folder inside the listed one, such as `line2/shift1`; absent at its top (A-60). */
  readonly folder?: string;
}

/** Built-in `HttpError` union matching DSL `HttpError` variants. */
export type HttpErrorValue =
  | { readonly tag: "Status"; readonly code: number; readonly body: string }
  | { readonly tag: "Timeout" }
  | { readonly tag: "Network"; readonly message: string }
  | { readonly tag: "Decode"; readonly message: string }
  | { readonly tag: "Denied"; readonly message: string };

/** Values by name, as they follow `?` or fill a form. A list repeats its name: `tag=a&tag=b` (A-64). */
export type SentFields = Readonly<Record<string, string | readonly string[]>>;

/** Request body variants passed to `HostBridge.httpRequest`. */
export type HttpBodySpec =
  | { readonly kind: "none" }
  | { readonly kind: "json"; readonly value: unknown }
  | { readonly kind: "form"; readonly fields: SentFields }
  | {
      readonly kind: "multipart";
      readonly parts: readonly (
        | { readonly kind: "json"; readonly name: string; readonly value: unknown }
        /** One plain value, sent as text (A-64). */
        | { readonly kind: "text"; readonly name: string; readonly value: string }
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
  readonly query: SentFields;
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
  readonly query: SentFields;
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

/** Asks for the newest files of a folder (A-60). `folder` is a name from `instancer.toml`. */
export interface FolderListSpec {
  readonly scopeId: string;
  readonly epoch: number;
  readonly folder: string;
  /** `*.csv`, or several as `*.csv;*.txt`; all files when absent. */
  readonly pattern?: string;
  readonly subfolders: boolean;
  readonly limit: number;
}

/** The newest files of a folder (A-60). */
export interface FolderPage {
  /** Where the files are, as text to show. It gives no access. */
  readonly path: string;
  /** The operator pointed at this folder; it is not the usual one. */
  readonly chosen: boolean;
  /** Whether this PC lets the operator point at another folder. */
  readonly canChoose: boolean;
  /** How many files match, also those not in `files`. */
  readonly total: number;
  /** Newest first. */
  readonly files: readonly FileHandle[];
  /** Why the files could not be listed. */
  readonly problem?: string;
}

/** Something to save in a folder: a copy of a file, or a line for the end of one (A-76). */
export interface FolderSaveSpec {
  readonly folder: string;
  /** The file to copy. Without it `line` is added. */
  readonly fileId?: string;
  readonly line?: string;
  /** Name of the file in the folder. */
  readonly name: string;
  /** Folders inside the folder, with `/` between them. They are made when they are needed. */
  readonly into?: string;
  /** Keeps it on the PC while the folder is away, and sends it later. */
  readonly keep?: boolean;
}

/** What became of something that was saved (A-76). */
export interface FolderSaved {
  /** Where it is in the folder, such as `2026-12-26/result.csv`. */
  readonly name: string;
  /** How many files wait on the PC until the folder is back. */
  readonly waiting: number;
}

/** Whether a folder can be reached now (A-76). */
export interface FolderState {
  readonly reachable: boolean;
  /** How many files wait on the PC until the folder is back. */
  readonly waiting: number;
  /** Why it cannot be reached. */
  readonly problem?: string;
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
  /** The newest files of a folder. A folder that cannot be read is told in `problem` (A-60). */
  folderList(spec: FolderListSpec, signal: AbortSignal): Promise<FolderPage>;
  /** Lets the operator point at another folder; `false` when they changed their mind (A-60). */
  folderChoose(folder: string, signal: AbortSignal): Promise<boolean>;
  /** Goes back to the usual folder (A-60). */
  folderDefault(folder: string, signal: AbortSignal): Promise<void>;
  /** Copies a file into a folder, under another name if that one is taken (A-60), or adds a line (A-76). */
  folderSave(spec: FolderSaveSpec, signal: AbortSignal): Promise<FolderSaved>;
  /** Makes a folder inside a folder; returns its name (A-76). */
  folderMake(folder: string, name: string, signal: AbortSignal): Promise<string>;
  /** Whether a folder can be reached now. Answers within seconds, also when a server hangs (A-76). */
  folderCheck(folder: string, signal: AbortSignal): Promise<FolderState>;
  /** Hosts without file drops of their own keep the content of a file dropped in the page (A-60). */
  fileKeep?(name: string, bytes: Uint8Array, mime?: string): FileHandle;
}
