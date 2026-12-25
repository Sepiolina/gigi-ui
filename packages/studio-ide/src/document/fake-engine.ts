// A scripted in-memory EngineClient for DocumentStore tests (no WASM needed).
import type {
  CommandResult,
  EditCommand,
  NodeRef,
  Snapshot,
  Span,
  TextEdit,
  TextResult,
} from "@gembarq/ir-types/edit";
import type { EngineClient } from "../engine/client.js";
import { applyEdits } from "./edits.js";

/** Snapshot for `text` at `version` (parses unless the text contains `{{`). */
export function fakeSnapshot(text: string, version: number): Snapshot {
  return {
    version,
    parseOk: !text.includes("{{"),
    viewVersion: version,
    diagnostics: [],
    semanticTokens: [],
    view: {
      apis: [],
      behaviors: [],
      config: [],
      enums: [],
      events: [],
      globals: [],
      stations: [],
      types: [],
    },
  };
}

/**
 * Engine over a plain string. Commands are `insert_stmt` with `stmtSrc` inserted at `index`
 * (an offset), or `delete_node` of the path `"<from>-<to>"` that refuses other versions.
 * `hold()` makes the next responses wait until `release()`, to interleave edits.
 */
export class FakeEngine implements EngineClient {
  text = "";
  version = 0;
  readonly log: string[] = [];
  private gate: Promise<void> | null = null;
  private openGate: (() => void) | null = null;

  hold(): void {
    this.gate = new Promise((r) => (this.openGate = r));
  }

  release(): void {
    this.openGate?.();
    this.gate = null;
  }

  private async wait(): Promise<void> {
    if (this.gate) await this.gate;
  }

  legend() {
    return Promise.resolve({ tokenTypes: ["keyword"], tokenModifiers: [] });
  }

  async open(_uri: string, text: string): Promise<Snapshot> {
    this.log.push("open");
    this.text = text;
    this.version = 0;
    return fakeSnapshot(text, 0);
  }

  async close(): Promise<boolean> {
    return true;
  }

  async applyText(_uri: string, base: number, edits: TextEdit[]): Promise<TextResult> {
    await this.wait();
    if (base !== this.version) {
      this.log.push(`text stale ${base}`);
      return { ok: false, reason: "stale_version", message: "stale" };
    }
    this.text = applyEdits(this.text, edits);
    this.version++;
    this.log.push(`text v${this.version}`);
    return { ok: true, snapshot: fakeSnapshot(this.text, this.version) };
  }

  async applyCommand(_uri: string, base: number, cmd: EditCommand): Promise<CommandResult> {
    await this.wait();
    if (base !== this.version) return { ok: false, reason: "stale_version", message: "stale" };
    if (this.text.includes("{{")) {
      return { ok: false, reason: "text_has_errors", message: "errors" };
    }
    let edits: TextEdit[];
    if (cmd.kind === "insert_stmt") {
      edits = [{ from: cmd.index, to: cmd.index, insert: cmd.stmtSrc }];
    } else if (cmd.kind === "delete_node") {
      if (cmd.node.version !== this.version) {
        return { ok: false, reason: "stale_version", message: "index path at another version" };
      }
      const [from, to] = cmd.node.path.split("-").map(Number) as [number, number];
      edits = [{ from, to, insert: "" }];
    } else {
      return { ok: false, reason: "invalid_target", message: cmd.kind };
    }
    this.text = applyEdits(this.text, edits);
    this.version++;
    this.log.push(`cmd v${this.version}`);
    return {
      ok: true,
      title: cmd.kind,
      edits,
      snapshot: fakeSnapshot(this.text, this.version),
      select: null,
    };
  }

  async format() {
    await this.wait();
    const formatted = this.text.replace(/ {2,}/g, " ");
    if (formatted === this.text) return { ok: true as const, edits: [] };
    return { ok: true as const, edits: [{ from: 0, to: this.text.length, insert: formatted }] };
  }

  async resolve(_uri: string, node: NodeRef): Promise<Span | undefined> {
    const i = this.text.indexOf(node.path);
    return i < 0 ? undefined : { from: i, to: i + node.path.length };
  }

  async nodeAt(): Promise<NodeRef | undefined> {
    return undefined;
  }

  async symbolAt() {
    return undefined;
  }

  async build() {
    return undefined;
  }

  async diagramIndex() {
    return undefined;
  }

  async diagram() {
    return undefined;
  }

  async diagramMermaid() {
    return undefined;
  }

  async readTests() {
    return { tests: [], errors: [] };
  }

  async docs() {
    return undefined;
  }

  async explain() {
    return undefined;
  }

  async setTexts() {}

  dispose(): void {}
}
