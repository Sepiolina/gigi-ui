/**
 * The text of `<app>.mocks.json` while it is edited beside the app (A-73): what is on the disk,
 * what is not saved yet, and the way back.
 */

/** Steps that can be taken back. */
const KEEP = 100;
/** Typing that pauses for longer is another step. */
const PAUSE_MS = 1200;

export class ServersFile {
  text = $state("");
  /** The text on the disk; `null` while there is no file. */
  saved = $state<string | null>(null);
  loaded = $state(false);
  /** The text on the disk, when somebody else changed it: the author picks one. */
  conflict = $state<string | null>(null);
  /** What the author started from: the file, or the answers that Studio made up. */
  private base = $state("");
  private past = $state.raw<readonly string[]>([]);
  private future = $state.raw<readonly string[]>([]);
  private typedAt = -Infinity;
  /** Scenarios with another name since the last save; the tests that name them follow then. */
  private renames: (readonly [from: string, to: string])[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  /** The author changed something that is not saved. What Studio made up alone is not worth a file. */
  get unsaved(): boolean {
    return this.text !== this.base;
  }

  /** There is a text that is not on the disk, be it only made up. */
  get canSave(): boolean {
    return this.text !== (this.saved ?? "");
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** The file as it is on the disk. */
  load(text: string | null): void {
    this.saved = text;
    this.text = text ?? "";
    this.base = this.text;
    this.past = [];
    this.future = [];
    this.renames = [];
    this.conflict = null;
    this.loaded = true;
  }

  /** Whether Studio may make the answers up anew: there is no file, and the author wrote nothing. */
  get madeUp(): boolean {
    return this.saved === null && !this.unsaved && !this.canUndo && !this.canRedo;
  }

  /** Answers that Studio made up. */
  fill(text: string): void {
    this.text = text;
    this.base = text;
  }

  /** A change by the author; letters typed one after the other are one step. */
  edit(text: string, typing = false): void {
    if (text === this.text) return;
    const at = this.now();
    if (!typing || at - this.typedAt > PAUSE_MS || this.future.length > 0) this.past = [...this.past, this.text].slice(-KEEP);
    this.typedAt = typing ? at : -Infinity;
    this.future = [];
    this.text = text;
  }

  /** Takes the last step back; `false` when there is none. */
  undo(): boolean {
    const before = this.past.at(-1);
    if (before === undefined) return false;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, this.text];
    this.text = before;
    this.typedAt = -Infinity;
    return true;
  }

  redo(): boolean {
    const after = this.future.at(-1);
    if (after === undefined) return false;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, this.text];
    this.text = after;
    this.typedAt = -Infinity;
    return true;
  }

  /** Something else in Studio wrote `text` to the file. */
  markSaved(text: string): void {
    this.saved = text;
    this.base = text;
    this.conflict = null;
  }

  rename(from: string, to: string): void {
    this.renames.push([from, to]);
  }

  /** The name a scenario has now, given the ones there are (a rename may be undone). */
  nameNow(name: string, there: readonly string[]): string {
    if (there.includes(name)) return name;
    let now = name;
    for (const [from, to] of this.renames) if (from === now) now = to;
    return there.includes(now) ? now : name;
  }

  get hasRenames(): boolean {
    return this.renames.length > 0;
  }

  /** The tests follow the new names now. */
  renamesDone(): void {
    this.renames = [];
  }
}
