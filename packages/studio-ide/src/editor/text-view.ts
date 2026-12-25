import { listTexts, tr } from "../i18n/index.js";
import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { Annotation, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import type { Span, Symbol as GembarqSymbol, TextEdit } from "@gembarq/ir-types/edit";
import type { DocumentStore } from "../document/store.js";
import { toLintDiagnostics } from "./diagnostics.js";
import { ideExtensions } from "./ide.js";
import { semanticHighlighting, setSemanticTokens, tokenRanges } from "./semantic.js";

/** Marks transactions that apply store changes (they must not be sent back to the store). */
const fromStore = Annotation.define<boolean>();

/** Options for {@link createTextView}. */
export interface TextViewOptions {
  readonly parent: HTMLElement;
  readonly store: DocumentStore;
  /** Called (debounced) with the cursor offset after the user moves it. */
  readonly onCursor?: (offset: number) => void;
  /** Called after a quick fix or format was refused. */
  readonly onError?: (message: string) => void;
  readonly extraExtensions?: Extension;
}

/** The Studio text view (RFC-001 §8.1): CodeMirror 6 bound to a {@link DocumentStore}. */
export interface TextView {
  readonly view: EditorView;
  /** Selects `span` and scrolls it into view. */
  reveal(span: Span, focus?: boolean): void;
  /** Moves the cursor to `offset`. */
  setCursor(offset: number): void;
  destroy(): void;
}

/** Short hover text for a symbol. */
export function describeSymbol(symbol: GembarqSymbol, occurrences: number): string {
  const s = symbol as { kind: string; name: string; station?: string; enum?: string; api?: string };
  const owner = s.station ?? s.enum ?? s.api;
  const what = `${tr(s.kind.replace(/_/g, " "))} ${s.name}`;
  const used = occurrences === 1 ? tr("1 occurrence") : tr("{1} occurrences", occurrences);
  return `${owner ? tr("{1} in {2}", what, owner) : what} · ${used}`;
}

/** The words of CodeMirror's own search box and folds; their English is their name there too. */
const EDITOR_WORDS = listTexts(["Find", "Replace", "next", "previous", "all", "match case", "regexp", "by word", "replace", "replace all", "close", "unfold", "folded code"]);

/** Creates the text view. The store must stay open while the view lives. */
export function createTextView(opts: TextViewOptions): TextView {
  const { store } = opts;
  let cursorTimer: ReturnType<typeof setTimeout> | undefined;

  const applyFix = (id: string, index: number) => {
    void store.applyFixit(id, index).then((r) => {
      if (!r.ok) opts.onError?.(r.message);
    });
  };

  const syncToStore = EditorView.updateListener.of((update) => {
    for (const tr of update.transactions) {
      if (!tr.docChanged || tr.annotation(fromStore)) continue;
      const edits: TextEdit[] = [];
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        edits.push({ from: fromA, to: toA, insert: inserted.toString() });
      });
      store.editorChange(edits);
    }
    if (update.selectionSet && opts.onCursor && !update.transactions.some((t) => t.annotation(fromStore))) {
      clearTimeout(cursorTimer);
      const at = update.state.selection.main.head;
      cursorTimer = setTimeout(() => opts.onCursor?.(at), 120);
    }
  });

  const hover = hoverTooltip(async (_view, pos) => {
    if (store.busy) return null;
    const info = await store.client.symbolAt(store.uri, pos);
    if (!info) return null;
    const occ = info.occurrences.find((o) => o.from <= pos && pos <= o.to);
    return {
      pos: occ?.from ?? pos,
      end: occ?.to ?? pos,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "gembarq-hover";
        dom.textContent = describeSymbol(info.symbol, info.occurrences.length);
        return { dom };
      },
    };
  });

  const studioKeys = keymap.of([
    { key: "Mod-z", run: () => store.undo(), preventDefault: true },
    { key: "Mod-y", run: () => store.redo(), preventDefault: true },
    { key: "Mod-Shift-z", run: () => store.redo(), preventDefault: true },
    {
      key: "Shift-Alt-f",
      run: () => {
        void store.format().then((r) => {
          if (!r.ok) opts.onError?.(r.message);
        });
        return true;
      },
    },
  ]);

  const view = new EditorView({
    parent: opts.parent,
    state: EditorState.create({
      doc: store.text,
      extensions: [
        // Keep `\r` as text so offsets match the engine (files are LF, D-02).
        EditorState.lineSeparator.of("\n"),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        lintGutter(),
        semanticHighlighting,
        hover,
        studioKeys,
        ideExtensions(store),
        EditorState.phrases.of(Object.fromEntries(EDITOR_WORDS.map((w) => [w, tr(w)]))),
        keymap.of([...defaultKeymap, indentWithTab]),
        syncToStore,
        EditorView.contentAttributes.of({ "aria-label": tr("Gembarq source"), spellcheck: "false" }),
        opts.extraExtensions ?? [],
      ],
    }),
  });

  const applySnapshot = () => {
    const snap = store.snapshot;
    const len = view.state.doc.length;
    view.dispatch(
      setDiagnostics(view.state, toLintDiagnostics(snap.diagnostics, len, applyFix)),
      { effects: setSemanticTokens.of(tokenRanges(snap.semanticTokens, store.legend, len)) },
    );
  };

  const unsubscribe = store.subscribe((e) => {
    if (e.type === "text" && e.change.origin !== "editor") {
      view.dispatch({
        changes: e.change.edits.map((x) => ({ from: x.from, to: x.to, insert: x.insert })),
        annotations: fromStore.of(true),
        userEvent: `gembarq.${e.change.origin}`,
      });
    } else if (e.type === "snapshot") {
      applySnapshot();
    }
  });
  if (!store.busy) applySnapshot();

  return {
    view,
    reveal(span, focus = true) {
      const len = view.state.doc.length;
      view.dispatch({
        selection: { anchor: Math.min(span.to, len), head: Math.min(span.from, len) },
        effects: EditorView.scrollIntoView(Math.min(span.from, len), { y: "center" }),
        annotations: fromStore.of(true),
      });
      if (focus) view.focus();
    },
    setCursor(offset) {
      const at = Math.min(offset, view.state.doc.length);
      view.dispatch({ selection: { anchor: at }, annotations: fromStore.of(true) });
    },
    destroy() {
      clearTimeout(cursorTimer);
      unsubscribe();
      view.destroy();
    },
  };
}
