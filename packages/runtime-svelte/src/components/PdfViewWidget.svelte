<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { DocumentSource } from "@gembarq/host-bridge";
  import type { IrWidget } from "@gembarq/ir-types";
  import type { GembarqRuntime, RuntimeValue } from "@gembarq/runtime-core";
  import { documentSource, sourceKey } from "../pdf/source.js";
  import { fillWindow, windowShare, type HeightRule } from "../fill-window.js";
  import type { Fit, PdfDocumentView, StartFit } from "../pdf/viewer.js";
  import { useScale } from "../scale.js";
  import { asBool, asNumber, asText, speaker } from "../widget-utils.js";

  /**
   * `PdfView` (A-56): a document the operator can zoom, drag, turn pages of and search, made for
   * work instructions. pdf.js does the drawing and is loaded when a document is first shown.
   */
  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    enabled: boolean;
    /** Writes a two-way bound setting. */
    write: (prop: string, value: RuntimeValue) => void;
    /** Value of a two-way bound setting, or of its expression. */
    read: (prop: string) => RuntimeValue;
  }

  let { widget, runtime, rev, designMode, enabled, write, read }: Props = $props();

  const zoom = useScale();

  function prop(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  const say = speaker(() => runtime, () => rev);

  let src = $derived(asText(prop("src"), ""));
  let source = $derived(documentSource(prop("file"), src));
  let key = $derived(sourceKey(source));
  let height = $derived<HeightRule>(widget.props["height"] ? { px: Math.max(160, asNumber(prop("height"), 640)) * zoom() } : { share: windowShare(prop("size")) });
  let toolbar = $derived(asBool(prop("toolbar"), true));
  let startFit = $derived.by<StartFit>(() => {
    const fit = asText(prop("fit"), "auto");
    return fit === "width" || fit === "page" ? fit : "auto";
  });
  let wantedPage = $derived(asNumber(read("page"), 1));

  let phase = $state<"empty" | "loading" | "open" | "failed">("empty");
  let problem = $state("");
  let pages = $state(0);
  let page = $state(1);
  let scale = $state(1);
  let fit = $state<Fit | null>("width");
  /** On Studio's canvas nothing is open, so the buttons show what the author chose. */
  let shownFit = $derived<StartFit | null>(designMode ? startFit : fit);
  let large = $state(false);
  let finding = $state(false);
  let query = $state("");
  let found = $state({ current: 0, total: 0, searching: false });

  let box: HTMLDivElement | undefined = $state();
  let sheet: HTMLDivElement | undefined = $state();
  let findInput: HTMLInputElement | undefined = $state();
  let view: PdfDocumentView | null = null;
  let gone = false;
  /** The page value the app and the viewer last agreed on. */
  let settledPage = 1;
  let openedBefore = false;
  let turn = 0;

  function fail(message: string): void {
    if (gone) return;
    phase = "failed";
    problem = message;
    runtime.emitWidgetEvent(widget.id, "failed", [message]);
  }

  function shownPage(n: number): void {
    page = n;
    if (phase !== "open" || n === settledPage) return;
    settledPage = n;
    write("page", n);
    runtime.emitWidgetEvent(widget.id, "page_changed", [n]);
  }

  async function open(s: DocumentSource, first: number): Promise<void> {
    const mine = ++turn;
    const stale = () => gone || mine !== turn;
    phase = "loading";
    finding = false;
    pages = 0;
    try {
      const [lib, info] = await Promise.all([
        import("../pdf/viewer.js"),
        runtime.host.documentOpen(s, new AbortController().signal).catch(() => null),
      ]);
      if (stale() || !box || !sheet) return;
      if (!info) {
        // Nothing of the previous document may stay under the message.
        void view?.close();
        fail(s.kind === "asset" ? `This app has no document called “${s.path}”.` : "The document is no longer there.");
        return;
      }
      view ??= new lib.PdfDocumentView(
        box,
        sheet,
        {
          opened: (n) => {
            pages = n;
            page = view?.page ?? 1;
            phase = "open";
            if (page !== settledPage) {
              settledPage = page;
              write("page", page);
            }
            runtime.emitWidgetEvent(widget.id, "opened", [n]);
          },
          page: shownPage,
          scale: (s2, f) => {
            scale = s2;
            fit = f;
          },
          found: (r) => (found = r),
          failed: fail,
        },
        new URL("pdfjs/", document.baseURI).href,
      );
      const never = new AbortController().signal;
      await view.open({ size: info.size, read: (at, n) => runtime.host.documentRead(info.id, at, n, never) }, first, untrack(() => startFit));
    } catch {
      if (!stale()) fail("The document could not be read.");
    }
  }

  // Another document: open it. One that changes with every letter typed waits for a pause.
  $effect(() => {
    const k = key;
    if (designMode || !box) return;
    return untrack(() => {
      const s = source;
      const page0 = wantedPage;
      // A page the app set together with the document counts; the old document's page does not.
      const first = !openedBefore || page0 !== settledPage ? page0 : 1;
      const start = (): void => {
        if (k === "" || s === null) {
          turn++;
          phase = "empty";
          void view?.close();
          return;
        }
        if (s.kind === "bad") {
          turn++;
          void view?.close();
          fail(`“${s.src}” is not a file of this app. For a document on a server, get it with a request and use file.`);
          return;
        }
        // Page 1 until it is open, so turning to `first` is not reported as a page change.
        settledPage = page0;
        openedBefore = true;
        void open(s, Math.max(1, Math.round(first)));
      };
      if (!openedBefore) {
        start();
        return;
      }
      const timer = setTimeout(start, 200);
      return () => clearTimeout(timer);
    });
  });

  // The app asked for another page.
  $effect(() => {
    const n = wantedPage;
    untrack(() => {
      if (phase !== "open" || n === settledPage) return;
      settledPage = n;
      view?.goTo(n);
      const now = view?.page ?? n;
      if (now !== n) {
        // Past the end: say which page is really shown.
        settledPage = now;
        write("page", now);
      }
      page = now;
      runtime.emitWidgetEvent(widget.id, "page_changed", [now]);
    });
  });

  onDestroy(() => {
    gone = true;
    view?.destroy();
    view = null;
  });

  function typedPage(ev: Event & { currentTarget: HTMLInputElement }): void {
    const n = Number.parseInt(ev.currentTarget.value, 10);
    if (Number.isFinite(n)) view?.goTo(n);
    ev.currentTarget.value = String(view?.page ?? page);
  }

  function openFind(): void {
    finding = true;
    void tick().then(() => findInput?.select());
  }

  function closeFind(): void {
    finding = false;
    found = { current: 0, total: 0, searching: false };
    view?.endFind();
    box?.focus({ preventScroll: true });
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === "Escape" && (finding || large)) {
      if (finding) closeFind();
      else large = false;
    } else if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && phase === "open") {
      if (ev.key === "+" || ev.key === "=") view?.zoomStep(1);
      else if (ev.key === "-") view?.zoomStep(-1);
      else if (ev.key === "0") view?.resetFit();
      else if (ev.key.toLowerCase() === "f" && toolbar) openFind();
      else return;
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  let ready = $derived(phase === "open" && enabled);
  let designName = $derived(src || (widget.props["file"] ? "Document from the app" : "No document chosen"));
</script>

{#snippet icon(d: string)}
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path {d} /></svg>
{/snippet}

{#snippet button(label: string, d: string, onclick: () => void, disabled: boolean, extra: string = "", pressed: boolean | undefined = undefined)}
  <button type="button" class="gembarq-pdf-button {extra}" title={label} aria-label={label} aria-pressed={pressed} {disabled} {onclick}>{@render icon(d)}</button>
{/snippet}

<!-- The slot keeps its place in the layout while the viewer is shown larger. -->
<div class="gembarq-fill-slot" use:fillWindow={height}>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="gembarq-pdf"
  class:large
  role="group"
  aria-label={src || say("Document")}
  data-phase={designMode ? "design" : phase}
  onkeydown={onKey}
>
  {#if toolbar}
    <div class="gembarq-pdf-bar" role="toolbar" aria-label={say("Document")}>
      <div class="gembarq-pdf-group">
        {@render button(say("Previous page"), "M15 6l-6 6 6 6", () => view?.goTo(page - 1), !ready || page <= 1)}
        <input
          class="gembarq-pdf-page"
          type="text"
          inputmode="numeric"
          aria-label={say("Page")}
          value={phase === "open" ? page : ""}
          disabled={!ready}
          onchange={typedPage}
          onkeydown={(ev) => ev.key === "Enter" && ev.currentTarget.blur()}
          onfocus={(ev) => ev.currentTarget.select()}
        />
        <span class="gembarq-pdf-of">{phase === "open" ? say("of {1}", pages) : say("of {1}", "–")}</span>
        {@render button(say("Next page"), "M9 6l6 6-6 6", () => view?.goTo(page + 1), !ready || page >= pages)}
      </div>
      <div class="gembarq-pdf-group">
        {@render button(say("Zoom out"), "M5 12h14", () => view?.zoomStep(-1), !ready)}
        <button type="button" class="gembarq-pdf-button gembarq-pdf-percent" title={say("Show at real size")} aria-label={say("Zoom {1}%. Show at real size", Math.round(scale * 100))} disabled={!ready} onclick={() => view?.realSize()}
          >{phase === "open" ? `${Math.round(scale * 100)}%` : "–"}</button
        >
        {@render button(say("Zoom in"), "M12 5v14M5 12h14", () => view?.zoomStep(1), !ready)}
        {@render button(say("Fill the width"), "M4 5v14M20 5v14M8 12h8M10 9l-3 3 3 3M14 9l3 3-3 3", () => view?.setFit("width"), !ready, "", shownFit === "width")}
        {@render button(say("Show the whole page"), "M7 3h10v18H7zM10 8h4M10 12h4M10 16h4", () => view?.setFit("page"), !ready, "", shownFit === "page")}
      </div>
      <div class="gembarq-pdf-group gembarq-pdf-end">
        {@render button(say("Turn the page a quarter"), "M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7", () => view?.rotate(), !ready, "gembarq-pdf-extra")}
        {@render button(say("Find text"), "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4", () => (finding ? closeFind() : openFind()), !ready, "", finding)}
        {@render button(
          large ? say("Back to normal size") : say("Show larger"),
          large ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
          () => (large = !large),
          designMode,
        )}
      </div>
    </div>
  {/if}

  {#if finding}
    <div class="gembarq-pdf-find" role="search">
      <input
        bind:this={findInput}
        bind:value={query}
        type="text"
        placeholder={say("Find in this document")}
        aria-label={say("Find in this document")}
        oninput={() => view?.find(query)}
        onkeydown={(ev) => {
          if (ev.key !== "Enter") return;
          ev.preventDefault();
          view?.find(query, ev.shiftKey ? "previous" : "next");
        }}
      />
      <span class="gembarq-pdf-count" role="status"
        >{query === "" ? "" : found.total > 0 ? say("{1} of {2}", found.current, found.total) : found.searching ? say("Searching…") : say("Not found")}</span
      >
      {@render button(say("Previous match"), "M6 15l6-6 6 6", () => view?.find(query, "previous"), found.total === 0)}
      {@render button(say("Next match"), "M6 9l6 6 6-6", () => view?.find(query, "next"), found.total === 0)}
      {@render button(say("Close"), "M6 6l12 12M18 6L6 18", closeFind, false)}
    </div>
  {/if}

  <div class="gembarq-pdf-stage">
    {#if designMode}
      <div class="gembarq-pdf-mock" data-fit={startFit} aria-hidden="true">
        <div class="gembarq-pdf-paper">
          <strong>{designName}</strong>
          {#each [92, 78, 86, 60] as w (w)}<i style={`width:${w}%`}></i>{/each}
        </div>
      </div>
    {:else}
      <!-- A scrolling region must be reachable with the keyboard. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="gembarq-pdf-box" bind:this={box} tabindex="0" role="document" aria-label={src || say("Document")} class:off={phase !== "open"}>
        <div class="pdfViewer" bind:this={sheet}></div>
      </div>
      {#if phase !== "open"}
        <div class="gembarq-pdf-note" data-phase={phase} role={phase === "failed" ? "alert" : "status"}>
          {#if phase === "loading"}
            <span class="gembarq-pdf-spinner" aria-hidden="true"></span>
            <span>{say("Opening the document…")}</span>
          {:else if phase === "failed"}
            {@render icon("M12 8v5M12 16.5v.5M12 3l10 18H2z")}
            <span>{(void rev, runtime.translate(problem))}</span>
          {:else}
            {@render icon("M7 3h7l4 4v14H7zM14 3v4h4")}
            <span>{say("No document to show.")}</span>
          {/if}
        </div>
      {/if}
    {/if}
  </div>
</div>
</div>
