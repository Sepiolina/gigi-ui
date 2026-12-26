import type { FileHandle, FolderListSpec, FolderPage, FolderSaved, FolderSaveSpec, FolderState } from "./types.js";

/** What the operator reads when the network is down, as Gembarq Instancer says it. */
const AWAY = "the folder is not there, or the network is not connected";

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
 * saving never replaces a file. A folder can be {@link setAway put away}, as when the network is down;
 * what is kept for it arrives when it is back (A-76).
 */
export class MemoryFolders {
  private readonly folders = new Map<string, MemoryFile[]>();
  private readonly chosen = new Map<string, string>();
  private readonly away = new Set<string>();
  private readonly kept = new Map<string, { readonly spec: FolderSaveSpec; readonly text: string }[]>();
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
    if (chosen === undefined && this.away.has(spec.folder)) return { ...base, total: 0, files: [], problem: AWAY };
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

  /** Whether `folder` is away. */
  isAway(folder: string): boolean {
    return this.away.has(folder);
  }

  /** Takes a folder off the network, or brings it back. Returns the files that arrived with that. */
  setAway(folder: string, away: boolean, now: number): string[] {
    if (away) {
      this.away.add(folder);
      return [];
    }
    this.away.delete(folder);
    const kept = this.kept.get(folder) ?? [];
    this.kept.delete(folder);
    return [...new Set(kept.map((k) => this.store(k.spec, k.text, now)))];
  }

  check(folder: string): FolderState {
    const problem = this.list({ scopeId: "", epoch: 0, folder, subfolders: false, limit: 0 }).problem;
    return { reachable: problem === undefined, waiting: this.waiting(folder), ...(problem === undefined ? {} : { problem }) };
  }

  /** Saves `text` as a file or adds it as a line, now or once the folder is back. Throws when it cannot. */
  put(spec: FolderSaveSpec, text: string, now: number): FolderSaved {
    this.known(spec.folder);
    if (this.away.has(spec.folder) && !this.chosen.has(spec.folder)) {
      if (!spec.keep) throw new Error(`cannot save "${spec.name}": ${AWAY}`);
      this.kept.set(spec.folder, [...(this.kept.get(spec.folder) ?? []), { spec, text }]);
      return { name: [...inside(spec.into), spec.name].join("/"), waiting: this.waiting(spec.folder) };
    }
    return { name: this.store(spec, text, now), waiting: this.waiting(spec.folder) };
  }

  /** Makes a folder inside `folder` and returns its name. Throws when it cannot. */
  make(folder: string, name: string): string {
    const path = inside(name).join("/");
    if (path === "") throw new Error("the new folder has no name");
    this.known(folder);
    if (this.away.has(folder) && !this.chosen.has(folder)) throw new Error(`cannot make the folder "${path}": ${AWAY}`);
    return path;
  }

  private known(folder: string): void {
    if (this.missing.has(folder) && !this.chosen.has(folder)) throw new Error(`this PC has no folder named "${folder}" yet: add it under [folders] in instancer.toml`);
  }

  /** Lines for one file wait together, so they count as one. */
  private waiting(folder: string): number {
    const kept = this.kept.get(folder) ?? [];
    const lines = new Set(kept.filter((k) => k.spec.fileId === undefined).map((k) => [...inside(k.spec.into), k.spec.name].join("/")));
    return lines.size + kept.filter((k) => k.spec.fileId !== undefined).length;
  }

  private store(spec: FolderSaveSpec, text: string, now: number): string {
    const into = inside(spec.into).join("/");
    if (spec.fileId !== undefined) return this.save(spec.folder, spec.name, text, now, into);
    const files = this.folders.get(spec.folder) ?? [];
    const line = `${text.trimEnd().replace(/\r?\n|\r/g, " ")}\n`;
    const at = files.findIndex((f) => (f.handle.folder ?? "") === into && f.handle.name === spec.name);
    const old = files[at];
    if (old) {
      const all = old.text + (old.text === "" || old.text.endsWith("\n") ? "" : "\n") + line;
      files[at] = { handle: { ...old.handle, size: byteLength(all), modified: now }, text: all };
    } else {
      files.push({ handle: { id: `folder-file-${this.nextId++}`, name: spec.name, ...(into ? { folder: into } : {}), size: byteLength(line), modified: now }, text: line });
    }
    this.folders.set(spec.folder, files);
    return into ? `${into}/${spec.name}` : spec.name;
  }

  /** Adds a file under a free name and returns that name, with the folders inside in front. */
  save(folder: string, name: string, text: string, now: number, into = ""): string {
    const files = this.folders.get(folder) ?? [];
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let free = name;
    for (let n = 2; files.some((f) => (f.handle.folder ?? "") === into && f.handle.name.toLowerCase() === free.toLowerCase()); n++) free = `${stem} (${n})${ext}`;
    files.push({ handle: { id: `folder-file-${this.nextId++}`, name: free, ...(into ? { folder: into } : {}), size: byteLength(text), modified: now }, text });
    this.folders.set(folder, files);
    return into ? `${into}/${free}` : free;
  }
}

/** The folders in `2026-12-26/OK`, without what a folder name cannot hold. */
function inside(path: string | undefined): string[] {
  return (path ?? "")
    .split(/[/\\]/)
    .map((p) => p.trim())
    .filter((p) => !/^\.*$/.test(p))
    // eslint-disable-next-line no-control-regex
    .map((p) => p.replace(/[<>:"|?*\u0000-\u001f]/g, "_"));
}

function key(f: { readonly name: string; readonly folder?: string }): string {
  return `${f.folder ?? ""}/${f.name}`;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
