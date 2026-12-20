import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { TokenLegend } from "@gembarq/ir-types/edit";

/** One highlighted range: CSS classes `tok-<type>` plus `tok-mod-<modifier>`. */
export interface TokenRange {
  readonly from: number;
  readonly to: number;
  readonly className: string;
}

/**
 * Decodes the engine's flat `[from, length, type, modifiers]` semantic tokens (RFC-001 §8.3,
 * A-14) into class ranges. Tokens outside the document or with unknown types are skipped.
 * This is the only highlighter: Studio has no second grammar (§3.1).
 */
export function tokenRanges(
  tokens: readonly number[],
  legend: TokenLegend,
  docLength: number,
): TokenRange[] {
  const out: TokenRange[] = [];
  for (let i = 0; i + 3 < tokens.length; i += 4) {
    const from = tokens[i]!;
    const to = from + tokens[i + 1]!;
    const type = legend.tokenTypes[tokens[i + 2]!];
    const mods = tokens[i + 3]!;
    if (type === undefined || to <= from || to > docLength) continue;
    let className = `tok-${type}`;
    legend.tokenModifiers.forEach((m, bit) => {
      if (mods & (1 << bit)) className += ` tok-mod-${m}`;
    });
    out.push({ from, to, className });
  }
  return out;
}

/** Replaces the semantic tokens (the snapshot must match the current document). */
export const setSemanticTokens = StateEffect.define<readonly TokenRange[]>();

const marks = new Map<string, Decoration>();
function mark(className: string): Decoration {
  let m = marks.get(className);
  if (!m) {
    m = Decoration.mark({ class: className });
    marks.set(className, m);
  }
  return m;
}

/** Semantic highlighting field; decorations are mapped through edits until the next snapshot. */
export const semanticHighlighting: Extension = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setSemanticTokens)) {
        next = Decoration.set(
          e.value.map((r) => mark(r.className).range(r.from, r.to)),
          true,
        );
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});
