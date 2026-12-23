import type { FileHandle, FolderListSpec, FolderPage } from "./types.js";

/** What [`MemoryFolders`] keeps of a file. */
export interface MemoryFile {
  readonly handle: FileHandle;
  readonly text: string;
}

/** Whether `name` fits `pattern` (`*`, `?`, `;` between several), as on the client PC. */
export function matchesPattern(name: string, pattern: string | undefined): boolean {
  const all = (pattern ?? "").split(";").map((p) => p.trim()).filter((p) => p !== "");
  if (all.length === 0) return true;
  return all.some((p) => {
    const re = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${re}$`, "is").test(name);
  });
}

/**
 * In-memory folders for hosts without a disk (`FakeHost` in tests, Studio's Preview, A-60). They
 * behave like those of Gembarq Instancer: newest file first, the same file keeps its handle, and
 * saving never replaces a file.
 */
export class MemoryFolders {
  private readonly folders = new Map<string, MemoryFile[]>();
  private readonly chosen = new Map<string, string>();
  private nextId = 1;
  /** Where the next `choose` ends up; `null` closes the dialog without choosing. */
  nextChoice: string | null = "D:\\Another folder";
  /** Folders this "PC" does not have. */
  readonly missing = new Set<string>();
  /** Whether the "PC" lets the operator choose another folder. */
  canChoose = true;

  /** Whether `folder` was given files. */
  has(folder: string): boolean {
    return this.folders.has(folder);
  }

  /** Replaces the files of `folder`. The first is the newest, unless `modified` says otherwise. */
  seed(folder: string, files: Readonly<Record<string, string>>, newest: number, modified: Readonly<Record<string, number>> = {}): void {
    const old = new Map((this.folders.get(folder) ?? []).map((f) => [key(f.handle), f.handle]));
    const list = Object.entries(files).map(([path, text], i): MemoryFile => {
      const at = path.lastIndexOf("/");
      const place = { name: path.slice(at + 1), ...(at > 0 ? { folder: path.slice(0, at) } : {}) };
      const id = old.get(key(place))?.id ?? `folder-file-${this.nextId++}`;
      return { handle: { id, ...place, size: byteLength(text), modified: modified[path] ?? newest - i * 17 * 60_000 }, text };
    });
    this.folders.set(folder, list);
  }

  /** The kept file behind a handle. */
  file(id: string): MemoryFile | undefined {
    for (const files of this.folders.values()) {
      const f = files.find((x) => x.handle.id === id);
      if (f) return f;
    }
    return undefined;
  }

  /** The first file with this name, whichever folder it is in. */
  named(name: string): FileHandle | undefined {
    return [...this.folders.values()].flat().find((f) => f.handle.name === name)?.handle;
  }

  list(spec: FolderListSpec): FolderPage {
    const chosen = this.chosen.get(spec.folder);
    const base = { path: chosen ?? `D:\\${spec.folder}`, chosen: chosen !== undefined, canChoose: this.canChoose };
    if (chosen === undefined && this.missing.has(spec.folder)) {
      return { ...base, path: "", total: 0, files: [], problem: `this PC has no folder named "${spec.folder}" yet: add it under [folders] in instancer.toml` };
    }
    const files = (this.folders.get(spec.folder) ?? [])
      .map((f) => f.handle)
      .filter((f) => (spec.subfolders || f.folder === undefined) && matchesPattern(f.name, spec.pattern))
      .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
    return { ...base, total: files.length, files: files.slice(0, spec.limit) };
  }

  /** `true` when a folder was chosen. */
  choose(folder: string): boolean {
    if (!this.canChoose) throw new Error("this PC does not allow another folder here");
    if (this.nextChoice === null) return false;
    this.chosen.set(folder, this.nextChoice);
    return true;
  }

  useDefault(folder: string): void {
    this.chosen.delete(folder);
  }

  /** Adds a file under a free name and returns that name. */
  save(folder: string, name: string, text: string, now: number): string {
    const files = this.folders.get(folder) ?? [];
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let free = name;
    for (let n = 2; files.some((f) => f.handle.folder === undefined && f.handle.name.toLowerCase() === free.toLowerCase()); n++) free = `${stem} (${n})${ext}`;
    files.push({ handle: { id: `folder-file-${this.nextId++}`, name: free, size: byteLength(text), modified: now }, text });
    this.folders.set(folder, files);
    return free;
  }
}

function key(f: { readonly name: string; readonly folder?: string }): string {
  return `${f.folder ?? ""}/${f.name}`;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
