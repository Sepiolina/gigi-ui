<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import { isFileValue, wordFinder, type GembarqRuntime, type RuntimeValue } from "@gembarq/runtime-core";
  import { untrack } from "svelte";
  import { afterFirstLine, decodeLog, textList } from "../file-tools.js";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import { useScale } from "../scale.js";
  import { computeVirtualWindow } from "../virtualize.js";
  import { asBool, speaker } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    rule: HeightRule;
  }

  /** `FileView` (A-60): what a text file says, with search and lines that stand out. */
  let { widget, runtime, rev, designMode, rule }: Props = $props();

  /** Of a longer file only the end is read, where a log has its news. */
  const MOST = 2 * 1024 * 1024;
  const FOLLOW_MS = 2000;

  function prop(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  const say = speaker(() => runtime, () => rev);

  let file = $derived.by(() => {
    const v = prop("file");
    return v !== undefined && isFileValue(v) ? v.handle : null;
  });
  let fileId = $derived(file?.id ?? "");
  let follow = $derived(asBool(prop("follow"), false));
  /** Joined, so that a new list with the same words changes nothing. */
  let wordKey = $derived(textList(prop("highlight")).join("\n").toLowerCase());
  let words = $derived(wordKey === "" ? [] : wordKey.split("\n"));

  let lines = $state.raw<readonly string[]>([]);
  let cut = $state(false);
  let phase = $state<"empty" | "loading" | "ready" | "failed">("empty");
  let problem = $state("");
  let search = $state("");
  let hit = $state(0);
  let only = $state(false);
  let wrapEl: HTMLDivElement | undefined = $state();
  let shownHeight = $state(0);
  let scrollTop = $state(0);
  const scale = useScale();
  /** As in themes.css. */
  const lineHeight = $derived(Math.round(20 * scale()));

  /** Reads the end of the file. `size` is what was read last; the same size means no news. */
  async function read(id: string, size: number, signal: AbortSignal): Promise<number> {
    const info = await runtime.host.documentOpen({ kind: "file", fileId: id }, signal);
    if (info.size === size || signal.aborted) return info.size;
    const from = Math.max(0, info.size - MOST);
    // Two bytes a character in UTF-16: an odd start would garble it.
    const start = from - (from % 2);
    const pieces: Uint8Array[] = [];
    let at = start;
    while (at < info.size) {
      const piece = await runtime.host.documentRead(info.id, at, info.size - at, signal);
      if (signal.aborted) return size;
      if (piece.length === 0) break;
      pieces.push(piece);
      at += piece.length;
    }
    const mark = start === 0 ? undefined : await runtime.host.documentRead(info.id, 0, 2, signal);
    if (signal.aborted) return size;
    const all = new Uint8Array(at - start);
    let o = 0;
    for (const p of pieces) {
      all.set(p, o);
      o += p.length;
    }
    const text = decodeLog(all, mark).replace(/^\ufeff/, "");
    const next = (start === 0 ? text : afterFirstLine(text)).split(/\r\n|\n|\r/);
    if (next.at(-1) === "") next.pop();
    lines = next;
    cut = start > 0;
    return info.size;
  }

  $effect(() => {
    const id = fileId;
    const following = follow && !designMode;
    lines = [];
    cut = false;
    hit = 0;
    if (id === "") {
      phase = "empty";
      return;
    }
    phase = "loading";
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let size = -1;
    const turn = async (): Promise<void> => {
      try {
        const atEnd = !wrapEl || wrapEl.scrollTop + wrapEl.clientHeight >= wrapEl.scrollHeight - 2 * lineHeight;
        const first = size < 0;
        const got = await read(id, size, stop.signal);
        if (stop.signal.aborted) return;
        const news = got !== size;
        size = got;
        phase = "ready";
        if (news && (first || (following && atEnd))) scrollTo(following ? "end" : "start");
      } catch (e) {
        if (stop.signal.aborted) return;
        // A file that is being written can be locked for a moment: keep what is shown.
        if (size < 0) {
          phase = "failed";
          problem = e instanceof Error ? e.message : String(e);
        }
      }
      if (following && !stop.signal.aborted) timer = setTimeout(() => void turn(), FOLLOW_MS);
    };
    untrack(() => void turn());
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  });

  function scrollTo(where: "start" | "end"): void {
    requestAnimationFrame(() => {
      if (wrapEl) wrapEl.scrollTop = where === "end" ? wrapEl.scrollHeight : 0;
    });
  }

  /** One pass over a line, however many words there are. */
  let finder = $derived(wordFinder(words));
  const flagged = (line: string): boolean => finder.any(line.toLowerCase());
  let flaggedCount = $derived(words.length === 0 ? 0 : lines.reduce((n, l) => n + (flagged(l) ? 1 : 0), 0));
  /** Lines shown, as their places in `lines`. */
  let shown = $derived.by<readonly number[] | null>(() => (only && flaggedCount > 0 ? lines.flatMap((l, i) => (flagged(l) ? [i] : [])) : null));
  let total = $derived(shown?.length ?? lines.length);
  let needle = $derived(search.trim().toLowerCase());
  let hits = $derived.by(() => {
    if (needle === "") return [];
    const out: number[] = [];
    for (let i = 0; i < total; i++) if (lines[shown ? shown[i]! : i]!.toLowerCase().includes(needle)) out.push(i);
    return out;
  });
  let slice = $derived(computeVirtualWindow(total, lineHeight, shownHeight || 200, scrollTop, 20));
  let digits = $derived(String(lines.length).length);

  function goTo(n: number): void {
    if (hits.length === 0) return;
    hit = (n + hits.length) % hits.length;
    if (wrapEl) wrapEl.scrollTop = Math.max(0, hits[hit]! * lineHeight - wrapEl.clientHeight / 3);
  }

  /** The line in parts, every second one a match of the search. */
  function parts(line: string): string[] {
    if (needle === "") return [line];
    const out: string[] = [];
    const low = line.toLowerCase();
    // Some letters change length in lower case; then the places would not fit.
    if (low.length !== line.length) return [line];
    let at = 0;
    for (let i = low.indexOf(needle); i >= 0; i = low.indexOf(needle, at)) {
      out.push(line.slice(at, i), line.slice(i, i + needle.length));
      at = i + needle.length;
    }
    return [...out, line.slice(at)];
  }
</script>

<div class="gembarq-fill-slot" use:fillWindow={rule}>
  <div class="gembarq-textfile" data-widget-kind="FileView" data-widget-name={widget.name ?? undefined}>
    {#if file}
      <div class="gembarq-textfile-bar">
        <span class="gembarq-textfile-name" title={file.name}>{file.name}</span>
        {#if flaggedCount > 0}
          <button type="button" class="gembarq-mini-btn" data-tone="danger" aria-pressed={only} title={say("Show only the lines that stand out")} onclick={() => { only = !only; hit = 0; scrollTo("start"); }}>{say("{1} marked", flaggedCount)}</button>
        {/if}
        <input
          type="search"
          class="gembarq-input"
          placeholder={say("Search")}
          aria-label={say("Search in the file")}
          value={search}
          oninput={(ev) => { search = ev.currentTarget.value; goTo(0); }}
          onkeydown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); goTo(hit + (ev.shiftKey ? -1 : 1)); } }}
        />
        {#if needle !== ""}<span class="gembarq-textfile-hits" aria-live="polite">{hits.length === 0 ? say("not found") : say("{1} of {2}", hit + 1, hits.length)}</span>{/if}
      </div>
    {/if}
    <!-- Focus lets the arrow keys scroll it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="gembarq-textfile-text" bind:this={wrapEl} bind:clientHeight={shownHeight} onscroll={(ev) => (scrollTop = ev.currentTarget.scrollTop)} role="region" aria-label={file ? file.name : say("File")} tabindex="0">
      {#if phase === "empty"}
        <p class="gembarq-files-note">{say("No file to show yet.")}</p>
      {:else if phase === "failed"}
        <p class="gembarq-files-note" data-tone="danger" role="alert">{say("The file cannot be shown: {1}", problem)}</p>
      {:else if phase === "ready" && lines.length === 0}
        <p class="gembarq-files-note">{say("The file is empty.")}</p>
      {:else}
        <div style:height={`${slice.topSpacerPx}px`}></div>
        {#each { length: slice.endIndex - slice.startIndex } as _, k (slice.startIndex + k)}
          {@const row = slice.startIndex + k}
          {@const n = shown ? shown[row]! : row}
          {@const line = lines[n] ?? ""}
          <div class="gembarq-textline" data-marked={words.length > 0 && flagged(line)} data-hit={hits[hit] === row}>
            <span class="gembarq-textline-no" style:min-width={`${digits}ch`} aria-hidden="true">{cut ? "" : n + 1}</span><span>{#each parts(line) as part, i (i)}{#if i % 2 === 1}<mark>{part}</mark>{:else}{part}{/if}{/each}</span>
          </div>
        {/each}
        <div style:height={`${slice.bottomSpacerPx}px`}></div>
      {/if}
    </div>
    {#if cut}<div class="gembarq-files-foot"><span>{say("Only the last {1} lines of this long file are shown.", lines.length)}</span></div>{/if}
  </div>
</div>
