import { Channel, invoke } from "@tauri-apps/api/core";
import { oldCodePage } from "./code-page.js";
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

/** Prefix of every Instancer host command (RFC-001 §10.3). */
export const GEMBARQ_HOST_PLUGIN = "plugin:gembarq-host|";

/** Trust summary returned by `boot`; `dev_unsigned` shows the persistent pill (§10.2 step 7). */
export interface TrustInfo {
  readonly level: "dev_unsigned" | "dev_signed";
  readonly keyIds: readonly string[];
}

/** Package summary (Instancer "About"). */
export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly sequence: number;
  readonly digest: string;
  readonly sourceKind: string;
  readonly origin: string;
  /** Set when the package source failed and the last-known-good cache was used. */
  readonly cacheReason?: string;
}

/** `boot` result (§10.2 step 5). */
export interface BootInfo {
  readonly ir: unknown;
  readonly trust: TrustInfo;
  readonly configView: Readonly<Record<string, unknown>>;
  readonly assetsBase: string;
  readonly package: PackageInfo;
  readonly instancerId: string;
  readonly kiosk: boolean;
  /** How large the app is drawn on this PC, in percent (`[window] zoom`, A-58). */
  readonly zoom: number;
  /** Language of the operators on this PC (`language` in `instancer.toml`, A-68). */
  readonly language?: string;
  readonly transport: string;
  /** Log level per category from `instancer.toml` `[log]` (A-38); missing means `info`. */
  readonly logLevels?: Readonly<Record<string, string>>;
  /** Folder with the log files (A-75); missing when none can be written. */
  readonly logFolder?: string;
}

/** Boot failure shown on the Instancer error screen. */
export interface BootError {
  readonly stage: "config" | "setup" | "package" | "requirements" | "ipc";
  readonly message: string;
  readonly instancerId?: string;
  readonly configPath?: string;
  /** Folder with the log files (A-75). */
  readonly logFolder?: string;
  /** Why the log is not in the folder that `instancer.toml` names. */
  readonly logProblem?: string;
}

/** Result of {@link TauriHost.boot}. */
export type BootResult =
  | { readonly ok: true; readonly info: BootInfo }
  | { readonly ok: false; readonly error: BootError };

/** Package update notice (D-21: applied at the next safe point). */
export type PkgUpdate =
  | { readonly kind: "update_available"; readonly version: string; readonly sequence: number }
  | { readonly kind: "rejected"; readonly message: string };

/** OS file drop (§10.5). `x`/`y` are physical pixels in the window's client area. */
export interface OsDropEvent {
  readonly x: number;
  readonly y: number;
  readonly files: readonly FileHandle[];
}

/** The two Tauri IPC primitives `TauriHost` needs; tests may pass their own. */
export interface TauriIpc {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  channel<T>(onMessage: (message: T) => void): unknown;
}

/** Default IPC: `@tauri-apps/api/core`. */
export const tauriIpc: TauriIpc = {
  invoke: (cmd, args) => invoke(cmd, args),
  channel: <T>(onMessage: (message: T) => void) => new Channel<T>(onMessage),
};

type WireHttpError = HttpErrorValue | { readonly tag: "Cancelled" };
type WireHttpResponse =
  | { readonly ok: true; readonly status: number; readonly headers: Record<string, string>; readonly body: unknown }
  | { readonly ok: false; readonly error: WireHttpError };

function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function isBootError(e: unknown): e is BootError {
  return typeof e === "object" && e !== null && "stage" in e && "message" in e;
}

/**
 * `HostBridge` over Tauri v2 IPC (`invoke('plugin:gembarq-host|…')` plus `Channel`s), RFC-001 §10.1.
 *
 * Scope operations are fire-and-forget in the `HostBridge` interface, so they are queued and every
 * later command waits for the queue: a request never reaches Rust before the `scope_open` of its
 * scope.
 */
export class TauriHost implements HostBridge {
  readonly kind = "tauri" as const;
  private queue: Promise<void> = Promise.resolve();
  private inflight = 0;
  /** Where the running package's assets are served; known after {@link boot}. */
  private assetsBase: string | null = null;

  constructor(private readonly ipc: TauriIpc = tauriIpc) {}

  /** HTTP requests currently in flight (used to find a safe point for package reload). */
  get inflightRequests(): number {
    return this.inflight;
  }

  private call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    return this.ipc.invoke<T>(GEMBARQ_HOST_PLUGIN + cmd, args);
  }

  private enqueue(cmd: string, args: Record<string, unknown>): void {
    this.queue = this.queue
      .then(() => this.call<void>(cmd, args))
      .catch((e: unknown) => {
        console.warn(`[gembarq-host] ${cmd} failed: ${errorMessage(e)}`);
      });
  }

  /** Resolves once queued scope operations reached the host. */
  settled(): Promise<void> {
    return this.queue;
  }

  /** `boot` → `BootInfo` or a structured error for the error screen. */
  async boot(): Promise<BootResult> {
    try {
      const info = await this.call<BootInfo>("boot");
      this.assetsBase = info.assetsBase;
      return { ok: true, info };
    } catch (e) {
      if (isBootError(e)) return { ok: false, error: e };
      return { ok: false, error: { stage: "ipc", message: errorMessage(e) } };
    }
  }

  /** Package summary; `onUpdate` receives update notices for the running package. */
  pkgStatus(onUpdate: (update: PkgUpdate) => void): Promise<PackageInfo> {
    return this.call<PackageInfo>("pkg_status", { onUpdate: this.ipc.channel(onUpdate) });
  }

  /** Tears the running package down; call {@link boot} afterwards to load the new one. */
  async pkgApply(): Promise<void> {
    await this.settled();
    await this.call<void>("pkg_apply");
    this.queue = Promise.resolve();
  }

  /** Subscribes to OS file drops (handles are registered under the current station scope). */
  onOsDrop(handler: (drop: OsDropEvent) => void): Promise<void> {
    return this.call<void>("drop_subscribe", { onDrop: this.ipc.channel(handler) });
  }

  scopeOpen(scopeId: string, parentScopeId?: string): void {
    this.enqueue("scope_open", { scopeId, parent: parentScopeId ?? null });
  }

  scopeClose(scopeId: string): void {
    this.enqueue("scope_close", { scopeId });
  }

  async httpRequest(spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> {
    await this.queue;
    if (signal.aborted) {
      return { ok: false, error: { tag: "Network", message: "cancelled" } };
    }
    const onAbort = () => {
      this.call<void>("http_cancel", { reqId: spec.reqId }).catch(() => undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    this.inflight += 1;
    try {
      const res = await this.call<WireHttpResponse>("http_request", { spec });
      if (res.ok) return res;
      if (res.error.tag === "Cancelled") {
        // The runtime already dropped the run (A-7); this value is never seen by app code.
        return { ok: false, error: { tag: "Network", message: "cancelled" } };
      }
      return { ok: false, error: res.error };
    } catch (e) {
      return { ok: false, error: { tag: "Network", message: errorMessage(e) } };
    } finally {
      this.inflight -= 1;
      signal.removeEventListener("abort", onAbort);
    }
  }

  sseOpen(spec: SseSpec, onEvent: (ev: SseEvent) => void, signal: AbortSignal): SseSubscription {
    let closed = false;
    const channel = this.ipc.channel<SseEvent>((ev) => {
      if (closed) return;
      if (ev.kind === "closed") closed = true;
      onEvent(ev);
    });
    const close = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", close);
      void this.queue.then(() =>
        this.call<void>("sse_close", { streamId: spec.streamId }).catch(() => undefined),
      );
    };
    signal.addEventListener("abort", close, { once: true });
    void this.queue.then(() => {
      if (closed) return;
      this.call<void>("sse_open", { spec, onEvent: channel }).catch((e: unknown) => {
        if (closed) return;
        onEvent({ kind: "error", error: { tag: "Network", message: errorMessage(e) } });
        closed = true;
        onEvent({ kind: "closed" });
      });
    });
    return { streamId: spec.streamId, close };
  }

  async dialogOpen(spec: DialogOpenSpec, signal: AbortSignal): Promise<readonly FileHandle[] | null> {
    await this.queue;
    if (signal.aborted) return null;
    const files = await this.call<FileHandle[] | null>("dialog_open", { spec });
    return signal.aborted ? null : files;
  }

  async dialogSaveAs(spec: DialogSaveAsSpec, signal: AbortSignal): Promise<SaveOutcome> {
    await this.queue;
    if (signal.aborted) return { tag: "Cancelled" };
    return this.call<SaveOutcome>("dialog_save_as", { spec });
  }

  async fileReadText(fileId: string, maxBytes: number, signal: AbortSignal): Promise<string> {
    await this.queue;
    if (signal.aborted) throw new Error("cancelled");
    return this.call<string>("file_read_text", { fileId, maxBytes, oldPage: oldCodePage() });
  }

  async documentOpen(source: DocumentSource, signal: AbortSignal): Promise<DocumentInfo> {
    await this.queue;
    if (signal.aborted) throw new Error("cancelled");
    return this.call<DocumentInfo>("document_open", { source });
  }

  async documentRead(id: string, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
    if (signal.aborted) throw new Error("cancelled");
    return new Uint8Array(await this.call<ArrayBuffer>("document_read", { id, offset, length }));
  }

  assetUrl(path: string): Promise<string | null> {
    const file = path.split("/").map(encodeURIComponent).join("/");
    return Promise.resolve(this.assetsBase === null ? null : this.assetsBase + file);
  }

  watchStart(
    spec: WatchSpec,
    onEvent: (ev: WatchEvent) => void,
    signal: AbortSignal,
  ): WatchSubscription {
    let stopped = false;
    const channel = this.ipc.channel<WatchEvent>((ev) => {
      if (!stopped) onEvent(ev);
    });
    const stop = () => {
      if (stopped) return;
      stopped = true;
      signal.removeEventListener("abort", stop);
      void this.queue.then(() =>
        this.call<void>("watch_stop", { watchId: spec.watchId }).catch(() => undefined),
      );
    };
    signal.addEventListener("abort", stop, { once: true });
    void this.queue.then(() => {
      if (stopped) return;
      this.call<void>("watch_start", { spec, onEvent: channel }).catch((e: unknown) => {
        if (!stopped) onEvent({ kind: "error", message: errorMessage(e) });
      });
    });
    return { watchId: spec.watchId, stop };
  }

  audioPlay(cue: string): void {
    this.call<void>("audio_play", { cue }).catch((e: unknown) => {
      console.warn(`[gembarq-host] audio_play(${cue}) failed: ${errorMessage(e)}`);
    });
  }

  log(level: string, fields: Readonly<Record<string, unknown>>): void {
    this.call<void>("log", { level, fields }).catch(() => undefined);
  }

  /** Runs a records or folder command; host errors (plain strings over IPC) become `Error`s. */
  private async records<T>(
    cmd: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<T> {
    await this.queue;
    if (signal.aborted) throw new Error("cancelled");
    try {
      return await this.call<T>(cmd, args);
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  }

  recordsLoad(spec: RecordsLoadSpec, signal: AbortSignal): Promise<RecordsPage> {
    return this.records<RecordsPage>("records_load", { spec }, signal);
  }

  recordsAppend(file: string, row: unknown, signal: AbortSignal): Promise<number> {
    return this.records<number>("records_append", { file, row }, signal);
  }

  recordsReadAll(file: string, signal: AbortSignal): Promise<readonly unknown[]> {
    return this.records<unknown[]>("records_read_all", { file }, signal);
  }

  fileCreateText(spec: TextFileSpec, signal: AbortSignal): Promise<FileHandle> {
    return this.records<FileHandle>("file_create_text", { spec }, signal);
  }

  folderList(spec: FolderListSpec, signal: AbortSignal): Promise<FolderPage> {
    return this.records<FolderPage>("folder_list", { spec }, signal);
  }

  folderChoose(folder: string, signal: AbortSignal): Promise<boolean> {
    return this.records<boolean>("folder_choose", { folder }, signal);
  }

  folderDefault(folder: string, signal: AbortSignal): Promise<void> {
    return this.records<void>("folder_default", { folder }, signal);
  }

  folderSave(spec: FolderSaveSpec, signal: AbortSignal): Promise<FolderSaved> {
    return this.records<FolderSaved>("folder_save", { spec }, signal);
  }

  folderMake(folder: string, name: string, signal: AbortSignal): Promise<string> {
    return this.records<string>("folder_make", { folder, name }, signal);
  }

  folderCheck(folder: string, signal: AbortSignal): Promise<FolderState> {
    return this.records<FolderState>("folder_check", { folder }, signal);
  }
}
