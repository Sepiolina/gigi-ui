import { MemoryFolders } from "./memory-folders.js";
import { MemoryRecords } from "./memory-records.js";
import type {
  DialogOpenSpec,
  DialogSaveAsSpec,
  DocumentInfo,
  DocumentSource,
  FileHandle,
  FolderListSpec,
  FolderPage,
  FolderSaved,
  FolderSaveSpec,
  FolderState,
  HostBridge,
  HttpErrorValue,
  HttpRequestSpec,
  HttpResponse,
  RecordsLoadSpec,
  RecordsPage,
  SaveOutcome,
  SseEvent,
  SseSpec,
  SseSubscription,
  TextFileSpec,
  WatchEvent,
  WatchSpec,
  WatchSubscription,
} from "./types.js";

/** Recorded host operation entry for deterministic assertions. */
export type FakeHostLogEntry =
  | { readonly op: "scope_open"; readonly scopeId: string; readonly parentScopeId?: string }
  | { readonly op: "scope_close"; readonly scopeId: string }
  | { readonly op: "http_request"; readonly spec: HttpRequestSpec }
  | { readonly op: "http_cancelled"; readonly reqId: number; readonly reason: string }
  | { readonly op: "sse_open"; readonly spec: SseSpec }
  | { readonly op: "sse_close"; readonly streamId: number }
  | { readonly op: "dialog_open"; readonly spec: DialogOpenSpec }
  | { readonly op: "dialog_save_as"; readonly spec: DialogSaveAsSpec }
  | { readonly op: "watch_start"; readonly spec: WatchSpec }
  | { readonly op: "watch_stop"; readonly watchId: number }
  | { readonly op: "audio_play"; readonly cue: string }
  | { readonly op: "log"; readonly level: string; readonly fields: Readonly<Record<string, unknown>> }
  | { readonly op: "records_load"; readonly spec: RecordsLoadSpec }
  | { readonly op: "records_append"; readonly file: string; readonly row: unknown }
  | { readonly op: "records_read_all"; readonly file: string }
  | { readonly op: "folder_list"; readonly spec: FolderListSpec }
  | { readonly op: "folder_choose" | "folder_default"; readonly folder: string }
  | { readonly op: "folder_save"; readonly spec: FolderSaveSpec }
  | { readonly op: "folder_make"; readonly folder: string; readonly name: string }
  | { readonly op: "folder_check"; readonly folder: string }
  | { readonly op: "file_create_text"; readonly spec: TextFileSpec };

/** Pending in-flight HTTP request tracked by [`FakeHost`]. */
export interface PendingHttpRequest {
  readonly spec: HttpRequestSpec;
  readonly signal: AbortSignal;
  cancelled: boolean;
  settled: boolean;
  resolve(response: HttpResponse): void;
}

interface PendingDialogOpen {
  readonly spec: DialogOpenSpec;
  settled: boolean;
  resolve(files: readonly FileHandle[] | null): void;
}

interface PendingDialogSaveAs {
  readonly spec: DialogSaveAsSpec;
  settled: boolean;
  resolve(outcome: SaveOutcome): void;
}

interface ActiveSse {
  readonly spec: SseSpec;
  readonly onEvent: (ev: SseEvent) => void;
  closed: boolean;
}

interface ActiveWatch {
  readonly spec: WatchSpec;
  readonly onEvent: (ev: WatchEvent) => void;
  stopped: boolean;
}

/**
 * Deterministic in-memory `HostBridge` for `runtime-core` unit tests and conformance scenarios
 * (RFC-001 §9.10, §13.4).
 *
 * Supports both:
 * - Manual resolution (`resolveHttp`, `failHttp`, `emitSse`, `emitWatch`) for exact timeline testing.
 * - Pre-queued auto responses (`queueHttpResponse`, `queueDialogOpen`, `queueDialogSaveAs`).
 */
export class FakeHost implements HostBridge {
  readonly kind = "fake" as const;

  readonly logEntries: FakeHostLogEntry[] = [];
  readonly openScopes = new Set<string>();
  readonly closedScopes = new Set<string>();
  readonly audioCues: string[] = [];
  /** Record files kept in memory (`RecordStore`, A-44). */
  readonly records = new MemoryRecords();
  /** Folders kept in memory (`Folder`, A-60). */
  readonly folders = new MemoryFolders();

  private readonly pendingHttp = new Map<number, PendingHttpRequest>();
  private readonly queuedHttp = new Map<string, HttpResponse[]>();
  private readonly activeSse = new Map<number, ActiveSse>();
  private readonly activeWatches = new Map<number, ActiveWatch>();
  private readonly pendingOpens: PendingDialogOpen[] = [];
  private readonly queuedOpens: (readonly FileHandle[] | null)[] = [];
  private readonly pendingSaves: PendingDialogSaveAs[] = [];
  private readonly queuedSaves: SaveOutcome[] = [];
  private readonly fileContents = new Map<string, string>();
  private readonly documents = new Map<string, Uint8Array>();

  scopeOpen(scopeId: string, parentScopeId?: string): void {
    this.openScopes.add(scopeId);
    this.logEntries.push(
      parentScopeId !== undefined
        ? { op: "scope_open", scopeId, parentScopeId }
        : { op: "scope_open", scopeId },
    );
  }

  scopeClose(scopeId: string): void {
    this.openScopes.delete(scopeId);
    this.closedScopes.add(scopeId);
    this.logEntries.push({ op: "scope_close", scopeId });

    // Mirror Rust ScopeRegistry teardown: cancel all in-flight resources bound to this scope.
    for (const [reqId, pending] of this.pendingHttp) {
      if (pending.spec.scopeId === scopeId && !pending.cancelled) {
        pending.cancelled = true;
        this.logEntries.push({ op: "http_cancelled", reqId, reason: "scope_close" });
      }
    }
    for (const [streamId, stream] of this.activeSse) {
      if (stream.spec.scopeId === scopeId && !stream.closed) {
        stream.closed = true;
        this.logEntries.push({ op: "sse_close", streamId });
      }
    }
    for (const [watchId, watch] of this.activeWatches) {
      if (watch.spec.scopeId === scopeId && !watch.stopped) {
        watch.stopped = true;
        this.logEntries.push({ op: "watch_stop", watchId });
      }
    }
  }

  /** Queues an automatic response for `"Api.endpoint"` (or `"*"` wildcard). */
  queueHttpResponse(key: string, response: HttpResponse): void {
    const list = this.queuedHttp.get(key) ?? [];
    list.push(response);
    this.queuedHttp.set(key, list);
  }

  /** Queues an automatic result for the next `dialogOpen` call. */
  queueDialogOpen(files: readonly FileHandle[] | null): void {
    this.queuedOpens.push(files);
  }

  /** Queues an automatic result for the next `dialogSaveAs` call. */
  queueDialogSaveAs(outcome: SaveOutcome): void {
    this.queuedSaves.push(outcome);
  }

  /** Registers mock UTF-8 text content for `fileReadText(fileId)`. */
  setFileText(fileId: string, content: string): void {
    this.fileContents.set(fileId, content);
  }

  /** Bytes of a document (A-56): a file handle's id, or `asset:<path>` for a packed file. */
  setDocument(id: string, bytes: Uint8Array | null): void {
    if (bytes) this.documents.set(id, bytes);
    else this.documents.delete(id);
  }

  /** Returns all currently tracked HTTP requests (including cancelled ones not yet settled). */
  getPendingHttp(): readonly PendingHttpRequest[] {
    return [...this.pendingHttp.values()];
  }

  /** Returns a specific tracked HTTP request by `reqId`. */
  getHttpRequest(reqId: number): PendingHttpRequest | undefined {
    return this.pendingHttp.get(reqId);
  }

  /**
   * Resolves a pending HTTP request — even if its signal was already aborted, allowing tests
   * to verify that late/stale responses arriving after cancellation or `station.exit` are ignored.
   */
  resolveHttp(reqId: number, status: number, body: unknown, headers: Record<string, string> = {}): boolean {
    const pending = this.pendingHttp.get(reqId);
    if (!pending || pending.settled) {
      return false;
    }
    pending.settled = true;
    this.pendingHttp.delete(reqId);
    pending.resolve({ ok: true, status, headers, body });
    return true;
  }

  /** Fails a pending HTTP request with a typed `HttpErrorValue`. */
  failHttp(reqId: number, error: HttpErrorValue): boolean {
    const pending = this.pendingHttp.get(reqId);
    if (!pending || pending.settled) {
      return false;
    }
    pending.settled = true;
    this.pendingHttp.delete(reqId);
    pending.resolve({ ok: false, error });
    return true;
  }

  /** Resolves the oldest pending `dialogOpen` call. */
  resolveDialogOpen(files: readonly FileHandle[] | null): boolean {
    const pending = this.pendingOpens.shift();
    if (!pending || pending.settled) {
      return false;
    }
    pending.settled = true;
    pending.resolve(files);
    return true;
  }

  /** Resolves the oldest pending `dialogSaveAs` call. */
  resolveDialogSaveAs(outcome: SaveOutcome): boolean {
    const pending = this.pendingSaves.shift();
    if (!pending || pending.settled) {
      return false;
    }
    pending.settled = true;
    pending.resolve(outcome);
    return true;
  }

  /** Emits an SSE event on an active stream. Returns `false` if the stream is closed. */
  emitSse(streamId: number, ev: SseEvent): boolean {
    const stream = this.activeSse.get(streamId);
    if (!stream || stream.closed) {
      return false;
    }
    stream.onEvent(ev);
    return true;
  }

  /** Emits a file-watcher event on an active watch. Returns `false` if stopped. */
  emitWatch(watchId: number, ev: WatchEvent): boolean {
    const watch = this.activeWatches.get(watchId);
    if (!watch || watch.stopped) {
      return false;
    }
    watch.onEvent(ev);
    return true;
  }

  /** Count of currently open SSE streams. */
  get activeSseCount(): number {
    let count = 0;
    for (const s of this.activeSse.values()) {
      if (!s.closed) count++;
    }
    return count;
  }

  /** Count of currently active file watchers. */
  get activeWatchCount(): number {
    let count = 0;
    for (const w of this.activeWatches.values()) {
      if (!w.stopped) count++;
    }
    return count;
  }

  httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    this.logEntries.push({ op: "http_request", spec });

    const exactKey = `${spec.api}.${spec.endpoint}`;
    const queued = this.queuedHttp.get(exactKey) ?? this.queuedHttp.get("*");
    if (queued && queued.length > 0) {
      const next = queued.shift()!;
      return Promise.resolve(next);
    }

    return new Promise<HttpResponse>((resolve) => {
      const entry: PendingHttpRequest = {
        spec,
        signal,
        cancelled: signal.aborted,
        settled: false,
        resolve,
      };
      this.pendingHttp.set(spec.reqId, entry);

      const onAbort = () => {
        if (!entry.cancelled) {
          entry.cancelled = true;
          this.logEntries.push({
            op: "http_cancelled",
            reqId: spec.reqId,
            reason: String(signal.reason ?? "aborted"),
          });
        }
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  sseOpen(spec: SseSpec, onEvent: (ev: SseEvent) => void, signal: AbortSignal): SseSubscription {
    this.logEntries.push({ op: "sse_open", spec });
    const entry: ActiveSse = { spec, onEvent, closed: signal.aborted };
    this.activeSse.set(spec.streamId, entry);

    const close = () => {
      if (!entry.closed) {
        entry.closed = true;
        this.logEntries.push({ op: "sse_close", streamId: spec.streamId });
      }
    };
    if (signal.aborted) {
      close();
    } else {
      signal.addEventListener("abort", close, { once: true });
    }

    return { streamId: spec.streamId, close };
  }

  dialogOpen(spec: DialogOpenSpec, signal: AbortSignal): Promise<readonly FileHandle[] | null> {
    this.logEntries.push({ op: "dialog_open", spec });
    if (this.queuedOpens.length > 0) {
      return Promise.resolve(this.queuedOpens.shift()!);
    }
    return new Promise((resolve) => {
      const pending: PendingDialogOpen = { spec, settled: false, resolve };
      this.pendingOpens.push(pending);
      signal.addEventListener(
        "abort",
        () => {
          if (!pending.settled) {
            pending.settled = true;
            resolve(null);
          }
        },
        { once: true },
      );
    });
  }

  dialogSaveAs(spec: DialogSaveAsSpec, signal: AbortSignal): Promise<SaveOutcome> {
    this.logEntries.push({ op: "dialog_save_as", spec });
    if (this.queuedSaves.length > 0) {
      return Promise.resolve(this.queuedSaves.shift()!);
    }
    return new Promise((resolve) => {
      const pending: PendingDialogSaveAs = { spec, settled: false, resolve };
      this.pendingSaves.push(pending);
      signal.addEventListener(
        "abort",
        () => {
          if (!pending.settled) {
            pending.settled = true;
            resolve({ tag: "Cancelled" });
          }
        },
        { once: true },
      );
    });
  }

  fileReadText(fileId: string, maxBytes: number, _signal: AbortSignal): Promise<string> {
    const text = this.fileContents.get(fileId) ?? this.folders.file(fileId)?.text ?? "";
    return Promise.resolve(text.slice(0, maxBytes));
  }

  documentOpen(source: DocumentSource, _signal: AbortSignal): Promise<DocumentInfo> {
    const id = source.kind === "asset" ? `asset:${source.path}` : source.fileId;
    const text = this.folders.file(id)?.text;
    if (text !== undefined) this.documents.set(id, new TextEncoder().encode(text));
    const bytes = this.documents.get(id);
    if (!bytes) return Promise.reject(new Error(`no such document: ${id}`));
    return Promise.resolve({ id, name: id.split(/[/:]/).pop() ?? id, size: bytes.length });
  }

  documentRead(id: string, offset: number, length: number, _signal: AbortSignal): Promise<Uint8Array> {
    return Promise.resolve((this.documents.get(id) ?? new Uint8Array()).slice(offset, offset + length));
  }

  /** Pictures given with {@link setDocument} have an address; others are missing. */
  assetUrl(path: string): Promise<string | null> {
    return Promise.resolve(this.documents.has(`asset:${path}`) ? `fake-asset:${path}` : null);
  }

  watchStart(
    spec: WatchSpec,
    onEvent: (ev: WatchEvent) => void,
    signal: AbortSignal,
  ): WatchSubscription {
    this.logEntries.push({ op: "watch_start", spec });
    const entry: ActiveWatch = { spec, onEvent, stopped: signal.aborted };
    this.activeWatches.set(spec.watchId, entry);

    const stop = () => {
      if (!entry.stopped) {
        entry.stopped = true;
        this.logEntries.push({ op: "watch_stop", watchId: spec.watchId });
      }
    };
    if (signal.aborted) {
      stop();
    } else {
      signal.addEventListener("abort", stop, { once: true });
    }

    return { watchId: spec.watchId, stop };
  }

  audioPlay(cue: string): void {
    this.audioCues.push(cue);
    this.logEntries.push({ op: "audio_play", cue });
  }

  log(level: string, fields: Readonly<Record<string, unknown>>): void {
    this.logEntries.push({ op: "log", level, fields });
  }

  recordsLoad(spec: RecordsLoadSpec, _signal: AbortSignal): Promise<RecordsPage> {
    this.logEntries.push({ op: "records_load", spec });
    return this.records.load(spec);
  }

  recordsAppend(file: string, row: unknown, _signal: AbortSignal): Promise<number> {
    this.logEntries.push({ op: "records_append", file, row });
    return this.records.append(file, row);
  }

  recordsReadAll(file: string, _signal: AbortSignal): Promise<readonly unknown[]> {
    this.logEntries.push({ op: "records_read_all", file });
    return this.records.readAll(file);
  }

  fileCreateText(spec: TextFileSpec, _signal: AbortSignal): Promise<FileHandle> {
    this.logEntries.push({ op: "file_create_text", spec });
    return this.records.createText(spec).then((handle) => {
      this.fileContents.set(handle.id, spec.text);
      return handle;
    });
  }

  folderList(spec: FolderListSpec, _signal: AbortSignal): Promise<FolderPage> {
    this.logEntries.push({ op: "folder_list", spec });
    return Promise.resolve(this.folders.list(spec));
  }

  folderChoose(folder: string, _signal: AbortSignal): Promise<boolean> {
    this.logEntries.push({ op: "folder_choose", folder });
    return Promise.resolve().then(() => this.folders.choose(folder));
  }

  folderDefault(folder: string, _signal: AbortSignal): Promise<void> {
    this.logEntries.push({ op: "folder_default", folder });
    this.folders.useDefault(folder);
    return Promise.resolve();
  }

  folderSave(spec: FolderSaveSpec, _signal: AbortSignal): Promise<FolderSaved> {
    this.logEntries.push({ op: "folder_save", spec });
    const id = spec.fileId;
    const text = id === undefined ? spec.line : (this.fileContents.get(id) ?? this.folders.file(id)?.text);
    if (text === undefined) return Promise.reject(new Error(`unknown file handle \`${id}\``));
    return Promise.resolve().then(() => this.folders.put(spec, text, 0));
  }

  folderMake(folder: string, name: string, _signal: AbortSignal): Promise<string> {
    this.logEntries.push({ op: "folder_make", folder, name });
    return Promise.resolve().then(() => this.folders.make(folder, name));
  }

  folderCheck(folder: string, _signal: AbortSignal): Promise<FolderState> {
    this.logEntries.push({ op: "folder_check", folder });
    return Promise.resolve(this.folders.check(folder));
  }
}
