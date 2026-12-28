import { Channel, invoke } from "@tauri-apps/api/core";
import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import { chatBody, replyText } from "@gembarq/studio-ide";
import type {
  AssetFile,
  ChatRequest,
  CreateProjectRequest,
  DocFile,
  ExternalChange,
  PublishRequest,
  PublishResult,
  KeyTrust,
  PlayWindow,
  PlayWindowRequest,
  SaveResult,
  SigningKey,
  StudioFile,
  StudioHost,
  StudioSize,
  TestServer,
  TestServerInput,
  StudioUpdates,
  TrustFileWrite,
  UpdateOffer,
} from "@gembarq/studio-ide";

const cmd = (name: string) => `plugin:gembarq-studio|${name}`;

/**
 * {@link StudioHost} over the `gembarq-studio` Tauri plugin (`src-tauri/src/commands.rs`): native
 * dialogs, BLAKE3 conflict checks on save, and the external-change watcher (RFC-001 §8.4).
 */
export class TauriStudioHost implements StudioHost {
  readonly kind = "tauri" as const;

  /** Through the `update_…` commands, which decide what is fetched and from where (A-77). */
  readonly updates: StudioUpdates = {
    check: () => invoke<UpdateOffer | null>(cmd("update_check")),
    fetch: (onProgress) => {
      const channel = new Channel<number>();
      channel.onmessage = onProgress;
      return invoke<void>(cmd("update_fetch"), { onProgress: channel });
    },
    stop: () => void invoke(cmd("update_stop")),
    install: () => invoke<void>(cmd("update_install")),
    openPage: () => invoke<void>(cmd("update_page")),
  };

  studioSize(percent?: number): Promise<StudioSize> {
    return invoke<StudioSize>(cmd("studio_size"), { percent: percent ?? null });
  }

  /** Through the `helper_chat` command, which only reaches servers on this computer (A-36). */
  async chat(req: ChatRequest): Promise<string> {
    const body = await invoke<string>(cmd("helper_chat"), { url: req.url, body: chatBody(req, req.messages) });
    return replyText(JSON.parse(body));
  }

  testServers(sourcePath: string): Promise<TestServer[]> {
    return invoke<TestServer[]>(cmd("test_servers"), { sourcePath });
  }

  setTestServer(sourcePath: string, server: TestServerInput): Promise<TestServer> {
    return invoke<TestServer>(cmd("set_test_server"), { sourcePath, server });
  }

  removeTestServer(sourcePath: string, api: string): Promise<void> {
    return invoke<void>(cmd("remove_test_server"), { sourcePath, api });
  }

  private nextLive = 1;

  /** Through the `live_request` command: the address and the key come from the desktop side (A-52). */
  async liveRequest(sourcePath: string, spec: HttpRequestSpec, changes: boolean, signal: AbortSignal): Promise<HttpResponse> {
    // The app numbers its calls from 1 after every restart; cancelling needs a number of its own.
    const reqId = this.nextLive++;
    const cancel = (): void => void invoke(cmd("live_cancel"), { reqId });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await invoke<HttpResponse>(cmd("live_request"), { sourcePath, spec: { ...spec, reqId }, allowChanges: changes });
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  /** A window of the desktop, made on the Rust side: this page may not open any itself (A-71). */
  async openPlayWindow(req: PlayWindowRequest): Promise<PlayWindow | null> {
    let open = true;
    const onClosed = new Channel<null>();
    onClosed.onmessage = () => {
      if (open) req.onClosed();
      open = false;
    };
    const { id, title, width, height, onTop, fullscreen = false } = req;
    await invoke<void>(cmd("play_open"), { req: { id, title, width, height, onTop, fullscreen }, onClosed });
    return {
      focus: () => void invoke(cmd("play_focus"), { id }),
      resize: (w, h) => void invoke(cmd("play_resize"), { id, width: w, height: h }),
      fullscreen: () => void invoke(cmd("play_fullscreen"), { id, on: null }),
      close: () => {
        open = false;
        void invoke(cmd("play_close"), { id, width, height });
      },
    };
  }

  initialFile(): Promise<StudioFile | null> {
    return invoke<StudioFile | null>(cmd("initial_file"));
  }

  openDialog(): Promise<StudioFile | null> {
    return invoke<StudioFile | null>(cmd("open_dialog"));
  }

  openPath(path: string): Promise<StudioFile> {
    return invoke<StudioFile>(cmd("open_path"), { path });
  }

  createProject(req: CreateProjectRequest): Promise<StudioFile | null> {
    return invoke<StudioFile | null>(cmd("create_project"), {
      folder: req.folder,
      files: req.files,
      main: req.main,
    });
  }

  async save(path: string, text: string, expectedHash?: string): Promise<SaveResult> {
    try {
      return await invoke<SaveResult>(cmd("save"), { path, text, expectedHash: expectedHash ?? null });
    } catch (e) {
      return { ok: false, message: String(e) };
    }
  }

  saveAs(text: string, suggestedName: string): Promise<StudioFile | null> {
    return invoke<StudioFile | null>(cmd("save_as"), { text, suggestedName });
  }

  watch(path: string, onChange: (change: ExternalChange) => void): () => void {
    const channel = new Channel<ExternalChange>();
    let active = true;
    channel.onmessage = (c) => {
      if (active) onChange(c);
    };
    const started = invoke(cmd("watch"), { path, onChange: channel }).catch((e: unknown) => {
      console.warn("cannot watch", path, e);
    });
    return () => {
      active = false;
      void started.then(() => invoke(cmd("unwatch")));
    };
  }

  readCompanion(sourcePath: string, fileName: string): Promise<string | null> {
    return invoke<string | null>(cmd("read_companion"), { sourcePath, fileName });
  }

  async writeCompanion(sourcePath: string, fileName: string, text: string): Promise<SaveResult> {
    try {
      return await invoke<SaveResult>(cmd("write_companion"), { sourcePath, fileName, text });
    } catch (e) {
      return { ok: false, message: String(e) };
    }
  }

  listAssets(sourcePath: string): Promise<AssetFile[]> {
    return invoke<AssetFile[]>(cmd("list_assets"), { sourcePath });
  }

  async readAsset(sourcePath: string, path: string): Promise<Uint8Array | null> {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>(cmd("read_asset"), { sourcePath, path }));
    return bytes.length > 0 ? bytes : null;
  }

  /** The file goes over as raw bytes; headers carry only Latin letters, so the names are encoded. */
  addAsset(sourcePath: string, path: string, bytes: Uint8Array): Promise<void> {
    return invoke<void>(cmd("add_asset"), bytes, { headers: { "x-source": encodeURIComponent(sourcePath), "x-path": encodeURIComponent(path) } });
  }

  signingKeys(): Promise<SigningKey[]> {
    return invoke<SigningKey[]>(cmd("signing_keys"));
  }

  keyFolder(): Promise<string | null> {
    return invoke<string | null>(cmd("key_folder"));
  }

  createSigningKey(name: string): Promise<KeyTrust> {
    return invoke<KeyTrust>(cmd("create_signing_key"), { name });
  }

  keyTrust(name: string): Promise<KeyTrust> {
    return invoke<KeyTrust>(cmd("key_trust"), { name });
  }

  saveTrustFile(name: string): Promise<TrustFileWrite | null> {
    return invoke<TrustFileWrite | null>(cmd("save_trust_file"), { name });
  }

  exportFile(suggestedName: string, data: string | Uint8Array): Promise<string | null> {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    return invoke<string | null>(cmd("export_file"), { suggestedName, data: Array.from(bytes) });
  }

  writeDocs(sourcePath: string, files: readonly DocFile[]): Promise<string> {
    return invoke<string>(cmd("write_docs"), { sourcePath, files });
  }

  pickFolder(): Promise<string | null> {
    return invoke<string | null>(cmd("pick_folder"));
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    try {
      return await invoke<PublishResult>(cmd("publish"), { req });
    } catch (e) {
      return { ok: false, message: String(e) };
    }
  }
}

/** `true` inside the Tauri webview. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
