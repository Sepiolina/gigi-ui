/**
 * What authors know from other code editors (A-47): suggestions while typing, closing and
 * matching brackets, folding, indenting, find and replace, and going to a declaration.
 */
import { tr } from "../i18n/index.js";
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  snippet,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { bracketMatching, codeFolding, foldGutter, foldKeymap, foldService, indentService, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { DocumentStore } from "../document/store.js";
import { documentWords, rankSuggestions, suggestAt, type Suggestion } from "../model/complete.js";

/** An empty word gets a list only where one helps: after a dot, `=`, `goto ` and the like. */
const OPENS = /(?:\.|(?:=|:|==|!=|[<>]|=>)\s|\b(?:on|goto|set|reset|when|match|await|wait|change|and|or|not)\s)$/;

/** Turns `set … = …` into a snippet with a stop at each blank. */
export function toSnippet(insert: string): string {
  let n = 0;
  return insert.replace(/…/g, () => `\${${++n}}`);
}

/** A suggestion as CodeMirror shows it. */
export function toCompletion(s: Suggestion, rank: number): Completion {
  const again = s.insert.endsWith(".") || s.insert.includes("…");
  const template = s.insert.includes("…") ? snippet(toSnippet(s.insert)) : null;
  return {
    label: s.label,
    type: s.kind,
    boost: -rank,
    ...(s.detail ? { detail: s.detail } : {}),
    ...(s.info ? { info: s.info } : {}),
    apply: (view, completion, from, to) => {
      if (template) template(view, completion, from, to);
      else view.dispatch({ changes: { from, to, insert: s.insert }, selection: { anchor: from + s.insert.length }, userEvent: "input.complete" });
      if (again) setTimeout(() => startCompletion(view), 0);
    },
  };
}

/** The completion source: suggestions from the app, then words already in the file. */
export function completionSource(store: DocumentStore): (cx: CompletionContext) => CompletionResult | null {
  return (cx) => {
    const text = cx.state.doc.toString();
    const word = cx.matchBefore(/\w*/)!;
    if (word.from === word.to && !cx.explicit && !OPENS.test(text.slice(Math.max(0, cx.pos - 24), cx.pos))) return null;
    const r = suggestAt(store.snapshot.view, text, cx.pos);
    if (!r) return null;
    const list = rankSuggestions(r.items, word.text);
    const from = r.from;
    if (word.text.length >= 3 && text[from - 1] !== ".") {
      const have = new Set([...r.items.flatMap((i) => i.label.split(/\W+/)), word.text]);
      for (const w of documentWords(text, have, cx.pos)) {
        if (list.length >= 60) break;
        if (w.toLowerCase().startsWith(word.text.toLowerCase())) list.push({ label: w, insert: w, kind: "word", detail: tr("in this file"), boost: 0 });
      }
    }
    return list.length ? { from, options: list.map(toCompletion), filter: false } : null;
  };
}

/** The offset of the bracket that closes the one at `open`, skipping texts and comments. */
export function closingBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"' && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if ("{([".includes(c)) depth++;
    else if ("})]".includes(c) && --depth === 0) return i;
  }
  return -1;
}

const folding = foldService.of((state, from, to) => {
  const line = state.doc.sliceString(from, to);
  const open = /[{([]\s*(?:\/\/.*)?$/.exec(line);
  if (!open) return null;
  const at = from + open.index;
  const end = closingBracket(state.doc.toString(), at);
  return end > to ? { from: at + 1, to: end } : null;
});

const indenting = indentService.of((cx, pos) => {
  const line = cx.state.doc.lineAt(pos);
  if (line.number === 1) return 0;
  // On Enter the text before the cursor is the "previous line".
  const before = pos > line.from ? line.text.slice(0, pos - line.from) : cx.state.doc.line(line.number - 1).text;
  const base = /^\s*/.exec(before)![0].length;
  const opens = /[{([]\s*(?:\/\/.*)?$/.test(before) ? 2 : 0;
  const after = cx.state.doc.sliceString(pos, line.to).trimStart();
  return Math.max(0, base + opens - (opens && /^[})\]]/.test(after) ? 2 : 0));
});

/** Moves to where the name at `at` is declared; `false` if there is none. */
async function goToDeclaration(view: EditorView, store: DocumentStore, at: number): Promise<boolean> {
  if (store.busy) await store.settled();
  const info = await store.client.symbolAt(store.uri, at);
  const d = info?.occurrences[0];
  if (!d) return false;
  view.dispatch({ selection: { anchor: d.from, head: d.to }, effects: EditorView.scrollIntoView(d.from, { y: "center" }) });
  view.focus();
  return true;
}

/** The whole set, for {@link createTextView}. */
export function ideExtensions(store: DocumentStore): Extension {
  return [
    indentUnit.of("  "),
    indenting,
    EditorState.allowMultipleSelections.of(true),
    bracketMatching(),
    closeBrackets(),
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "[", "{", '"'] }, commentTokens: { line: "//" } }]),
    codeFolding({ placeholderText: "…" }),
    foldGutter({ openText: "▾", closedText: "▸" }),
    folding,
    highlightSelectionMatches({ highlightWordAroundCursor: true, minSelectionLength: 2 }),
    search({ top: true }),
    autocompletion({
      override: [completionSource(store)],
      activateOnTypingDelay: 60,
      maxRenderedOptions: 60,
      tooltipClass: () => "suggest-tip",
    }),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (at === null) return false;
        e.preventDefault();
        void goToDeclaration(view, store, at);
        return true;
      },
    }),
    keymap.of([
      { key: "Tab", run: acceptCompletion },
      { key: "F12", run: (v) => (void goToDeclaration(v, store, v.state.selection.main.head), true) },
      ...closeBracketsKeymap,
      ...completionKeymap,
      ...searchKeymap,
      ...foldKeymap,
    ]),
  ];
}
