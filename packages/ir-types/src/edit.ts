/**
 * `@gembarq/ir-types/edit` — the Gembarq Studio edit-engine contract (RFC-001 §8.3).
 *
 * The data types are generated from `crates/gembarq-edit` (`edit.generated.ts`). This module adds
 * a typed facade over the `gembarq-wasm` `Engine` class, whose methods exchange JSON strings.
 * All offsets are UTF-16 code units, the same as JavaScript strings and CodeMirror.
 */

import type {
  CommandResult,
  EditCommand,
  NodeRef,
  Rejected,
  Snapshot,
  Span,
  SymbolInfo,
  TextEdit,
  TextResult,
  TokenLegend,
} from "./edit.generated.js";

export type * from "./edit.generated.js";

/** The raw `gembarq-wasm` `Engine` instance (JSON strings in and out). */
export interface WasmEditEngine {
  open(uri: string, text: string): string;
  close(uri: string): boolean;
  text(uri: string): string | undefined;
  snapshot(uri: string): string | undefined;
  apply_text(uri: string, baseVersion: number, editsJson: string): string;
  apply_command(uri: string, baseVersion: number, commandJson: string): string;
  format(uri: string, rangeJson: string): string;
  build(uri: string, sourceFile: string): string | undefined;
  resolve(uri: string, nodeJson: string): string | undefined;
  node_at(uri: string, at: number): string | undefined;
  symbol_at(uri: string, at: number): string | undefined;
}

/** Result of {@link EditEngine.format}. */
export type FormatResult = { ok: true; edits: TextEdit[] } | Rejected;

/** Typed wrapper over {@link WasmEditEngine}. */
export class EditEngine {
  constructor(private readonly raw: WasmEditEngine) {}

  /** Opens (or re-opens) a document. */
  open(uri: string, text: string): Snapshot {
    return JSON.parse(this.raw.open(uri, text)) as Snapshot;
  }

  /** Closes a document. */
  close(uri: string): boolean {
    return this.raw.close(uri);
  }

  /** Current text of a document. */
  text(uri: string): string | undefined {
    return this.raw.text(uri);
  }

  /** Current snapshot of a document. */
  snapshot(uri: string): Snapshot | undefined {
    const s = this.raw.snapshot(uri);
    return s === undefined ? undefined : (JSON.parse(s) as Snapshot);
  }

  /** Applies text-view edits made against `baseVersion`. */
  applyText(uri: string, baseVersion: number, edits: TextEdit[]): TextResult {
    return JSON.parse(this.raw.apply_text(uri, baseVersion, JSON.stringify(edits))) as TextResult;
  }

  /** Applies a visual-pane command made against `baseVersion`. */
  applyCommand(uri: string, baseVersion: number, cmd: EditCommand): CommandResult {
    return JSON.parse(
      this.raw.apply_command(uri, baseVersion, JSON.stringify(cmd)),
    ) as CommandResult;
  }

  /** Formatting edits for the whole document or a range (the document is not changed). */
  format(uri: string, range?: Span): FormatResult {
    return JSON.parse(this.raw.format(uri, range ? JSON.stringify(range) : "")) as FormatResult;
  }

  /** Span of a node reference, if it still resolves. */
  resolve(uri: string, node: NodeRef): Span | undefined {
    const s = this.raw.resolve(uri, JSON.stringify(node));
    return s === undefined ? undefined : (JSON.parse(s) as Span);
  }

  /** Innermost addressable node at an offset. */
  nodeAt(uri: string, at: number): NodeRef | undefined {
    const s = this.raw.node_at(uri, at);
    return s === undefined ? undefined : (JSON.parse(s) as NodeRef);
  }

  /** Symbol at an offset with all its occurrences. */
  symbolAt(uri: string, at: number): SymbolInfo | undefined {
    const s = this.raw.symbol_at(uri, at);
    return s === undefined ? undefined : (JSON.parse(s) as SymbolInfo);
  }
}

/** Parses the legend returned by the WASM `Engine.legend()`. */
export function parseLegend(json: string): TokenLegend {
  return JSON.parse(json) as TokenLegend;
}
