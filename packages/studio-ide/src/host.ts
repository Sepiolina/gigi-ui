/**
 * File access for the Studio shell (RFC-001 §8.1, D-01). The desktop shell implements it over
 * the `studio-tauri` commands; browser dev mode uses the File System Access API (or a file
 * input and a download); tests and Playwright use {@link MemoryStudioHost}.
 */

/** A file opened in Studio. `hash` identifies the bytes on disk the text came from. */
export interface StudioFile {
  /** Absolute path (desktop), handle name (browser) or key (memory). */
  readonly path: string;
  /** File name for the title bar. */
  readonly name: string;
  readonly text: string;
  /** Content hash of the file on disk (BLAKE3 hex on desktop), or `undefined` if unknown. */
  readonly hash?: string | undefined;
}

/** Result of {@link StudioHost.save}. */
export type SaveResult =
  | { readonly ok: true; readonly hash?: string | undefined }
  /** The file changed on disk since `expectedHash`; nothing was written. */
  | { readonly ok: false; readonly conflict: true; readonly diskText: string; readonly diskHash?: string | undefined }
  | { readonly ok: false; readonly conflict?: false; readonly message: string };

/** A change to the open file made outside Studio (editor, `git pull`). */
export interface ExternalChange {
  readonly text: string;
  readonly hash?: string | undefined;
}

/** Host services used by the Studio shell. */
export interface StudioHost {
  readonly kind: "tauri" | "browser" | "memory";
  /** A file to open at start (command line argument, `?file=` in dev mode), if any. */
  initialFile(): Promise<StudioFile | null>;
  /** Shows an Open dialog. `null` if cancelled. */
  openDialog(): Promise<StudioFile | null>;
  /**
   * Writes `text` to `path`. If `expectedHash` is given and the file on disk no longer has it,
   * nothing is written and the result is a conflict.
   */
  save(path: string, text: string, expectedHash?: string): Promise<SaveResult>;
  /** Shows a Save As dialog and writes the file. `null` if cancelled. */
  saveAs(text: string, suggestedName: string): Promise<StudioFile | null>;
  /**
   * Watches `path` for changes made outside Studio. Writes made through {@link save} are not
   * reported. Returns the function that stops watching.
   */
  watch(path: string, onChange: (change: ExternalChange) => void): () => void;
}

/** Simple non-cryptographic content hash for hosts without a native one (FNV-1a, hex). */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length.toString(16)}-${h.toString(16).padStart(8, "0")}`;
}

/** In-memory files, for tests and the Playwright web-mode suite. */
export class MemoryStudioHost implements StudioHost {
  readonly kind = "memory" as const;
  readonly files = new Map<string, string>();
  private readonly watchers = new Map<string, Set<(c: ExternalChange) => void>>();
  /** Answer of the next Open / Save As dialog (`null` = cancel). */
  nextDialogPath: string | null = null;

  constructor(
    files: Readonly<Record<string, string>> = {},
    private readonly initial: string | null = null,
  ) {
    for (const [k, v] of Object.entries(files)) this.files.set(k, v);
  }

  private file(path: string): StudioFile {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`no such file: ${path}`);
    return { path, name: path.split(/[\\/]/).pop() ?? path, text, hash: textHash(text) };
  }

  async initialFile(): Promise<StudioFile | null> {
    return this.initial === null ? null : this.file(this.initial);
  }

  async openDialog(): Promise<StudioFile | null> {
    return this.nextDialogPath === null ? null : this.file(this.nextDialogPath);
  }

  async save(path: string, text: string, expectedHash?: string): Promise<SaveResult> {
    const disk = this.files.get(path);
    if (expectedHash !== undefined && disk !== undefined && textHash(disk) !== expectedHash) {
      return { ok: false, conflict: true, diskText: disk, diskHash: textHash(disk) };
    }
    this.files.set(path, text);
    return { ok: true, hash: textHash(text) };
  }

  async saveAs(text: string, suggestedName: string): Promise<StudioFile | null> {
    const path = this.nextDialogPath ?? suggestedName;
    this.files.set(path, text);
    return this.file(path);
  }

  watch(path: string, onChange: (c: ExternalChange) => void): () => void {
    let set = this.watchers.get(path);
    if (!set) this.watchers.set(path, (set = new Set()));
    set.add(onChange);
    return () => set.delete(onChange);
  }

  /** Simulates an edit made outside Studio. */
  externalWrite(path: string, text: string): void {
    this.files.set(path, text);
    for (const w of this.watchers.get(path) ?? []) w({ text, hash: textHash(text) });
  }
}

// --- Browser dev mode -------------------------------------------------------------------

interface FsFileHandle {
  readonly name: string;
  getFile(): Promise<{ text(): Promise<string>; lastModified: number }>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

interface FsWindow {
  showOpenFilePicker?(opts: unknown): Promise<FsFileHandle[]>;
  showSaveFilePicker?(opts: unknown): Promise<FsFileHandle>;
}

const PICKER_TYPES = [{ description: "GIGI UI source", accept: { "text/plain": [".gigiui"] } }];

/**
 * Browser dev mode (D-01). Uses the File System Access API where the browser has it (Chromium):
 * real save and polling for external changes. Elsewhere, Open uses a file input and Save
 * downloads the file.
 */
export class BrowserStudioHost implements StudioHost {
  readonly kind = "browser" as const;
  private readonly handles = new Map<string, FsFileHandle>();
  private readonly lastWritten = new Map<string, string>();

  constructor(
    private readonly win: Window & FsWindow = window as Window & FsWindow,
    private readonly pollMs = 1500,
  ) {}

  async initialFile(): Promise<StudioFile | null> {
    return null;
  }

  async openDialog(): Promise<StudioFile | null> {
    if (this.win.showOpenFilePicker) {
      let handles: FsFileHandle[];
      try {
        handles = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
      } catch {
        return null;
      }
      const h = handles[0];
      if (!h) return null;
      const text = await (await h.getFile()).text();
      this.handles.set(h.name, h);
      return { path: h.name, name: h.name, text, hash: textHash(text) };
    }
    return new Promise((resolve) => {
      const input = this.win.document.createElement("input");
      input.type = "file";
      input.accept = ".gigiui";
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        const text = await f.text();
        resolve({ path: f.name, name: f.name, text, hash: textHash(text) });
      };
      input.click();
    });
  }

  async save(path: string, text: string, expectedHash?: string): Promise<SaveResult> {
    const h = this.handles.get(path);
    if (!h) {
      this.download(path, text);
      return { ok: true, hash: textHash(text) };
    }
    const disk = await (await h.getFile()).text();
    if (expectedHash !== undefined && textHash(disk) !== expectedHash) {
      return { ok: false, conflict: true, diskText: disk, diskHash: textHash(disk) };
    }
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    this.lastWritten.set(path, text);
    return { ok: true, hash: textHash(text) };
  }

  async saveAs(text: string, suggestedName: string): Promise<StudioFile | null> {
    if (!this.win.showSaveFilePicker) {
      this.download(suggestedName, text);
      return { path: suggestedName, name: suggestedName, text, hash: textHash(text) };
    }
    let h: FsFileHandle;
    try {
      h = await this.win.showSaveFilePicker({ types: PICKER_TYPES, suggestedName });
    } catch {
      return null;
    }
    this.handles.set(h.name, h);
    const res = await this.save(h.name, text);
    return res.ok ? { path: h.name, name: h.name, text, hash: textHash(text) } : null;
  }

  watch(path: string, onChange: (c: ExternalChange) => void): () => void {
    const h = this.handles.get(path);
    if (!h) return () => {};
    let last: number | undefined;
    let stopped = false;
    const timer = this.win.setInterval(async () => {
      const f = await h.getFile();
      if (stopped) return;
      if (last !== undefined && f.lastModified !== last) {
        const text = await f.text();
        if (text !== this.lastWritten.get(path)) onChange({ text, hash: textHash(text) });
      }
      last = f.lastModified;
    }, this.pollMs);
    return () => {
      stopped = true;
      this.win.clearInterval(timer);
    };
  }

  private download(name: string, text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = this.win.document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
}
