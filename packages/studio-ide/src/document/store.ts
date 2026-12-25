import { tr } from "../i18n/index.js";
import type {
  CommandResult,
  EditCommand,
  NodeRef,
  Rejected,
  Snapshot,
  TextEdit,
  TokenLegend,
} from "@gembarq/ir-types/edit";
import type { EngineClient } from "../engine/client.js";
import { applyEdits, diffText, mapEdits, mapPos } from "./edits.js";

/**
 * Where a text change came from. `editor` changes were made by the text view itself and are
 * already in its document; every other origin must be applied to the text view.
 */
export type ChangeOrigin = "editor" | "command" | "undo" | "redo" | "external" | "format";

/** A change to the document text, against the text before it. */
export interface TextChange {
  readonly edits: readonly TextEdit[];
  readonly origin: ChangeOrigin;
  /** Undo-stack label ("Insert Button #run", "Typing", "Reload from disk"). */
  readonly title: string;
  /** Node the visual panes should select after a command. */
  readonly select?: NodeRef | null;
}

/** Events sent to {@link DocumentStore.subscribe} listeners. */
export type StoreEvent =
  | { readonly type: "text"; readonly change: TextChange }
  /** The engine caught up with the text: `snapshot` describes {@link DocumentStore.text}. */
  | { readonly type: "snapshot"; readonly snapshot: Snapshot }
  /** Dirty flag or undo/redo availability changed. */
  | { readonly type: "status" };

/** Result of {@link DocumentStore.format}. */
export type FormatOutcome = { ok: true; changed: boolean } | Rejected;

interface HistoryEntry {
  readonly title: string;
  readonly before: string;
  after: string;
  readonly origin: ChangeOrigin;
  at: number;
}

type Op =
  | { kind: "text"; edits: TextEdit[] }
  | { kind: "command"; cmd: EditCommand; done: (r: CommandResult) => void; fail: (e: Error) => void }
  | { kind: "format"; done: (r: FormatOutcome) => void; fail: (e: Error) => void };

/** Options for {@link DocumentStore.open}. */
export interface DocumentStoreOptions {
  /** Typing within this many ms merges into one undo step (default 500). */
  readonly mergeTypingMs?: number;
  /** Maximum undo depth (default 200). */
  readonly maxHistory?: number;
  /** Clock for typing merges (tests). */
  readonly now?: () => number;
  /** Report the strict checks (`W50xx`) as errors (A-36). */
  readonly strict?: boolean;
}

/** `W50xx` strict-check codes (A-36). */
export function isStrictCode(code: string): boolean {
  return /^W50\d\d$/.test(code);
}

/** The snapshot with strict-check warnings reported as errors. */
export function withStrict(s: Snapshot): Snapshot {
  if (!s.diagnostics.some((d) => isStrictCode(d.code))) return s;
  return { ...s, diagnostics: s.diagnostics.map((d) => (isStrictCode(d.code) ? { ...d, severity: "error" } : d)) };
}

/**
 * The single source of truth for one open `.gembarq` document in Studio (RFC-001 §8.1, §8.3).
 *
 * - The **text** is the truth. The text view changes it directly ({@link editorChange}); the
 *   visual panes send {@link EditCommand}s ({@link command}) whose edits the engine computes.
 * - Every change goes to the engine worker in order, against the engine's current version.
 *   Text-view edits are applied locally at once (typing never waits for the worker); command
 *   and format edits, computed against the engine's text, are rebased over local edits that
 *   were made while the worker was busy, so both sides stay identical.
 * - There is **one undo stack at the text level** for every origin, so visual undo equals text
 *   undo. An undo step is the minimal edit back to the text before the change.
 * - `snapshot` (view model, diagnostics, semantic tokens) is published when the engine has
 *   caught up with the text. While the text has syntax errors, `snapshot.parseOk` is false and
 *   the view is the last good one: visual panes are read-only (§8.4, D-03).
 */
export class DocumentStore {
  private localText: string;
  private engineText: string;
  private engineVersion: number;
  private current: Snapshot;
  private engineSnapshot: Snapshot;
  private strict: boolean;
  private strictFor: Snapshot | null = null;
  private strictView: Snapshot | null = null;
  private saved: string;
  private readonly queue: Op[] = [];
  private pumping = false;
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];
  private readonly listeners = new Set<(e: StoreEvent) => void>();
  private idleWaiters: Array<() => void> = [];
  private readonly mergeTypingMs: number;
  private readonly maxHistory: number;
  private readonly now: () => number;

  private constructor(
    readonly client: EngineClient,
    readonly uri: string,
    text: string,
    snapshot: Snapshot,
    /** Token legend for `snapshot.semanticTokens`. */
    readonly legend: TokenLegend,
    options: DocumentStoreOptions,
  ) {
    this.localText = text;
    this.engineText = text;
    this.saved = text;
    this.engineVersion = snapshot.version;
    this.current = snapshot;
    this.engineSnapshot = snapshot;
    this.mergeTypingMs = options.mergeTypingMs ?? 500;
    this.maxHistory = options.maxHistory ?? 200;
    this.now = options.now ?? Date.now;
    this.strict = options.strict ?? false;
  }

  /** Opens `text` as `uri` in the engine. */
  static async open(
    client: EngineClient,
    uri: string,
    text: string,
    options: DocumentStoreOptions = {},
  ): Promise<DocumentStore> {
    const [snapshot, legend] = await Promise.all([client.open(uri, text), client.legend()]);
    return new DocumentStore(client, uri, text, snapshot, legend, options);
  }

  /** Current text (including edits the engine has not processed yet). */
  get text(): string {
    return this.localText;
  }

  /**
   * Latest snapshot that matches {@link text} (or the newest one while edits are pending).
   * With strict checks on, `W50xx` warnings are reported as errors (A-36).
   */
  get snapshot(): Snapshot {
    if (!this.strict) return this.current;
    if (this.strictFor !== this.current) {
      this.strictFor = this.current;
      this.strictView = withStrict(this.current);
    }
    return this.strictView!;
  }

  /** Whether the strict checks count as errors (A-36). */
  get strictChecks(): boolean {
    return this.strict;
  }

  /** Turns strict checks on or off; listeners get the re-labelled snapshot. */
  setStrict(on: boolean): void {
    if (on === this.strict) return;
    this.strict = on;
    this.emit({ type: "snapshot", snapshot: this.snapshot });
  }

  /** Engine version of the latest processed change. */
  get version(): number {
    return this.engineVersion;
  }

  /** `true` while changes wait for the engine. */
  get busy(): boolean {
    return this.queue.length > 0;
  }

  /** `true` if the text differs from the last saved (or opened) text. */
  get dirty(): boolean {
    return this.localText !== this.saved;
  }

  /** The text last passed to {@link markSaved} (or opened). */
  get savedText(): string {
    return this.saved;
  }

  /** Visual panes must not send commands (the text has syntax errors). */
  get visualReadOnly(): boolean {
    return !this.current.parseOk;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Title of the step {@link undo} would revert. */
  get undoTitle(): string | undefined {
    return this.undoStack.at(-1)?.title;
  }

  /** Title of the step {@link redo} would re-apply. */
  get redoTitle(): string | undefined {
    return this.redoStack.at(-1)?.title;
  }

  /** Adds a listener; returns the function that removes it. */
  subscribe(listener: (e: StoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Resolves when the engine has processed every queued change. */
  settled(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /**
   * Records edits the text view has already applied (CodeMirror `iterChanges` against the old
   * document). Consecutive typing merges into one undo step.
   */
  editorChange(edits: readonly TextEdit[], title = tr("Typing")): void {
    if (edits.length === 0) return;
    const before = this.localText;
    this.localText = applyEdits(before, edits);
    this.record(title, before, "editor");
    this.enqueue({ kind: "text", edits: [...edits] });
    this.emit({ type: "text", change: { edits, origin: "editor", title } });
    this.emitStatus();
  }

  /**
   * Sends a visual-pane command. On success the edits are applied to {@link text} (one undo
   * step titled by the engine) before the promise resolves; rejections leave the text alone.
   */
  command(cmd: EditCommand): Promise<CommandResult> {
    return new Promise((done, fail) => this.enqueue({ kind: "command", cmd, done, fail }));
  }

  /** Applies fix-it `fixIndex` of the diagnostic with `id` from the current snapshot. */
  applyFixit(diagnosticId: string, fixIndex = 0): Promise<CommandResult> {
    return this.command({ kind: "apply_fixit", diagnostic: diagnosticId, fixIndex });
  }

  /**
   * Runs several edits that belong together (naming a button, then adding its event) and makes
   * them one undo step titled `title` (A-53).
   */
  async asOneStep<T>(title: string, work: () => Promise<T>): Promise<T> {
    await this.settled();
    const before = this.localText;
    const last = this.undoStack.at(-1);
    const out = await work();
    await this.settled();
    const from = last ? this.undoStack.lastIndexOf(last) + 1 : 0;
    if (this.undoStack.length - from > 1) {
      this.undoStack.splice(from, Infinity, { title, before, after: this.localText, origin: "command", at: this.now() });
      this.emitStatus();
    }
    return out;
  }

  /** Formats the whole document (`gembarq-c fmt`) as one undo step. */
  format(): Promise<FormatOutcome> {
    return new Promise((done, fail) => this.enqueue({ kind: "format", done, fail }));
  }

  /** Asks the engine for the view again, after it changed its language (A-69). The text stays. */
  reword(): void {
    this.enqueue({ kind: "text", edits: [] });
  }

  /** Reverts the last change of any origin. */
  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack.push(entry);
    this.localChange(entry.before, "undo", tr("Undo {1}", entry.title));
    return true;
  }

  /** Re-applies the last undone change. */
  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push(entry);
    this.localChange(entry.after, "redo", tr("Redo {1}", entry.title));
    return true;
  }

  /**
   * Replaces the text with `text` read from disk (an external edit: VS Code, `git pull`) as one
   * undoable step. If `cursor` is given, returns where it should go in the new text: the same
   * offset inside the same semantic node (`nodeAt` → path → `resolve`), else a mapped offset.
   */
  async reload(text: string, cursor?: number): Promise<number | undefined> {
    if (text === this.localText) return cursor;
    let anchor: { node: NodeRef; delta: number } | undefined;
    if (cursor !== undefined) {
      await this.settled();
      const node = await this.client.nodeAt(this.uri, cursor);
      const span = node && (await this.client.resolve(this.uri, node));
      if (node && span) anchor = { node, delta: cursor - span.from };
    }
    const edits = diffText(this.localText, text);
    this.localChange(text, "external", tr("Reload from disk"));
    await this.settled();
    if (cursor === undefined) return undefined;
    if (anchor) {
      const span = await this.client.resolve(this.uri, {
        path: anchor.node.path,
        version: this.engineVersion,
      });
      if (span) return Math.min(span.from + anchor.delta, span.to);
    }
    return Math.min(mapPos(cursor, edits, 1), this.localText.length);
  }

  /**
   * Replaces the whole text as one undoable step titled `title` (restoring a recovered draft,
   * A-33). The document stays dirty until saved.
   */
  async replaceText(text: string, title: string): Promise<void> {
    this.localChange(text, "external", title);
    await this.settled();
  }

  /** Marks `text` (default: the current text) as saved. */
  markSaved(text: string = this.localText): void {
    this.saved = text;
    this.emitStatus();
  }

  /** Closes the document in the engine. */
  async close(): Promise<void> {
    await this.settled();
    await this.client.close(this.uri);
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------------------

  /** Moves the local text to `target` with one minimal edit (undo, redo, reload). */
  private localChange(target: string, origin: ChangeOrigin, title: string): void {
    const before = this.localText;
    const edits = diffText(before, target);
    if (edits.length === 0) return;
    this.localText = target;
    if (origin === "external") this.record(title, before, origin);
    this.enqueue({ kind: "text", edits });
    this.emit({ type: "text", change: { edits, origin, title } });
    this.emitStatus();
  }

  /** Pushes (or extends, for merged typing) an undo entry ending at the current text. */
  private record(title: string, before: string, origin: ChangeOrigin): void {
    const now = this.now();
    const last = this.undoStack.at(-1);
    if (
      origin === "editor" &&
      last?.origin === "editor" &&
      last.title === title &&
      last.after === before &&
      now - last.at <= this.mergeTypingMs
    ) {
      last.after = this.localText;
      last.at = now;
    } else {
      this.undoStack.push({ title, before, after: this.localText, origin, at: now });
      if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /**
   * Applies edits computed by the engine against its text (a command or format result) to the
   * local text: rebases them over local edits queued behind the current op, and those local
   * edits over them, so the engine and the local text stay equal.
   */
  private applyRemote(edits: readonly TextEdit[], origin: ChangeOrigin, title: string, select?: NodeRef | null): void {
    this.engineText = applyEdits(this.engineText, edits);
    let remote = [...edits];
    for (const op of this.queue.slice(1)) {
      if (op.kind !== "text") continue;
      const local = op.edits;
      op.edits = mapEdits(local, remote, "after");
      remote = mapEdits(remote, local, "before");
    }
    if (remote.length === 0) return;
    const before = this.localText;
    this.localText = applyEdits(before, remote);
    this.record(title, before, origin);
    this.emit({
      type: "text",
      change: select === undefined ? { edits: remote, origin, title } : { edits: remote, origin, title, select },
    });
    this.emitStatus();
  }

  private enqueue(op: Op): void {
    this.queue.push(op);
    if (!this.pumping) void this.pump();
  }

  private async pump(): Promise<void> {
    this.pumping = true;
    try {
      while (this.queue.length > 0) {
        const op = this.queue[0]!;
        let settle: () => void = () => {};
        try {
          settle = await this.process(op);
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          if (op.kind !== "text") settle = () => op.fail(err);
          await this.resync().catch(() => undefined);
        }
        this.queue.shift();
        // Publish before resolving, so a caller awaiting a command sees the new snapshot.
        if (this.queue.length === 0) this.publish();
        settle();
      }
    } finally {
      this.pumping = false;
    }
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const w of waiters) w();
  }

  private publish(): void {
    this.current = this.engineSnapshot;
    this.emit({ type: "snapshot", snapshot: this.snapshot });
  }

  /** Runs one queued op; returns the callback that resolves its promise. */
  private async process(op: Op): Promise<() => void> {
    const none = () => {};
    switch (op.kind) {
      case "text": {
        const res = await this.client.applyText(this.uri, this.engineVersion, op.edits);
        this.engineText = applyEdits(this.engineText, op.edits);
        if (res.ok) this.accept(res.snapshot);
        else await this.resync();
        return none;
      }
      case "command": {
        const res = await this.client.applyCommand(this.uri, this.engineVersion, op.cmd);
        if (res.ok) {
          this.accept(res.snapshot);
          this.applyRemote(res.edits, "command", res.title, res.select ?? null);
        }
        return () => op.done(res);
      }
      case "format": {
        const res = await this.client.format(this.uri);
        if (!res.ok) return () => op.done(res);
        if (res.edits.length === 0) return () => op.done({ ok: true, changed: false });
        const applied = await this.client.applyText(this.uri, this.engineVersion, res.edits);
        if (!applied.ok) {
          await this.resync();
          return () => op.done(applied);
        }
        this.accept(applied.snapshot);
        this.applyRemote(res.edits, "format", tr("Format document"));
        return () => op.done({ ok: true, changed: true });
      }
    }
  }

  private accept(snapshot: Snapshot): void {
    this.engineVersion = snapshot.version;
    this.engineSnapshot = snapshot;
  }

  /**
   * Re-opens the document with the engine's expected text after a refused text change or a
   * worker error (should not happen: changes are sent in order). Later queued edits still apply.
   */
  private async resync(): Promise<void> {
    const snapshot = await this.client.open(this.uri, this.engineText);
    this.accept(snapshot);
  }

  private emit(e: StoreEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  private emitStatus(): void {
    this.emit({ type: "status" });
  }
}
