<script lang="ts">
  import type { FileHandle } from "@gembarq/host-bridge";
  import type { IrWidget } from "@gembarq/ir-types";
  import { isFileValue, makeFileValue, pickFile, type FolderView, type GembarqRuntime, type RuntimeValue } from "@gembarq/runtime-core";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import { changedText, matchingFiles, sentence, sizeText, type Period } from "../file-tools.js";
  import { useScale } from "../scale.js";
  import { computeVirtualWindow } from "../virtualize.js";
  import { asBool, asText, speaker } from "../widget-utils.js";
  import FolderBar from "./FolderBar.svelte";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    enabled: boolean;
    rule: HeightRule;
  }

  /** `FileList` (A-60): the newest files of a `Folder`, to pick one or tick several. */
  let { widget, runtime, rev, designMode, enabled, rule }: Props = $props();

  function prop(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }
  function bound(name: string): RuntimeValue {
    void rev;
    const place = widget.binds[name];
    return place ? runtime.readPlaceValue(place) : null;
  }

  const say = speaker(() => runtime, () => rev);
  const scale = useScale();
  /** As in themes.css. */
  const rowHeight = $derived(44 * scale());

  let folder = $derived.by(() => {
    void rev;
    return runtime.folder(widget.props["folder"]);
  });
  let view = $derived.by(() => {
    void rev;
    const now = folder?.view() ?? null;
    return designMode && !now?.loaded ? DRAWN : now;
  });
  let choose = $derived(asBool(prop("choose"), false));
  let withSearch = $derived(asBool(prop("search"), true));
  let empty = $derived.by(() => {
    void rev;
    return widget.props["empty"] ? asText(runtime.evalText(widget.props["empty"]), "") : "";
  });
  let ticking = $derived(widget.binds["checked"] !== undefined);

  let search = $state("");
  let period = $state<Period>("all");
  let shownHeight = $state(0);
  let scrollTop = $state(0);
  let list: HTMLDivElement | undefined = $state();
  /** The file picked last when the app does not keep it (`bind` is not set). */
  let own = $state<string | null>(null);
  const id = $props.id();

  let files = $derived.by(() => matchingFiles(view?.files ?? [], withSearch ? search : "", withSearch ? period : "all", Date.now()));
  let pickedId = $derived.by(() => {
    if (!widget.binds["bind"]) return own;
    const v = bound("bind");
    return isFileValue(v) ? v.handle.id : null;
  });
  let ticked = $derived.by(() => {
    const v = bound("checked");
    return new Set(Array.isArray(v) ? v.filter(isFileValue).map((f) => f.handle.id) : []);
  });
  let slice = $derived(computeVirtualWindow(files.length, rowHeight, shownHeight || 300, scrollTop, 6));
  let locked = $derived(designMode || !enabled);
  let allTicked = $derived(files.length > 0 && files.every((f) => ticked.has(f.id)));

  // A new search starts at the newest match.
  $effect(() => {
    void search;
    void period;
    if (list) list.scrollTop = 0;
  });

  function pick(f: FileHandle): void {
    if (locked) return;
    own = f.id;
    pickFile(runtime, widget, makeFileValue(f));
  }

  function open(f: FileHandle): void {
    if (!locked) runtime.emitWidgetEvent(widget.id, "file_opened", [makeFileValue(f)]);
  }

  function setTicked(which: readonly FileHandle[], on: boolean): void {
    const place = widget.binds["checked"];
    if (locked || !place) return;
    const now = runtime.readPlaceValue(place);
    const ids = new Set(which.map((f) => f.id));
    const kept = (Array.isArray(now) ? now : []).filter((v) => !(isFileValue(v) && ids.has(v.handle.id)));
    runtime.writeTwoWayBind(place, on ? [...kept, ...which.map(makeFileValue)] : kept);
  }

  function onKey(ev: KeyboardEvent): void {
    const at = files.findIndex((f) => f.id === pickedId);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -files.length, End: files.length }[ev.key];
    const now = files[at];
    if (step !== undefined && files.length > 0) {
      ev.preventDefault();
      const next = Math.min(files.length - 1, Math.max(0, (at < 0 && step > 0 ? -1 : at) + step));
      pick(files[next]!);
      if (list) {
        const top = next * rowHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
      }
    } else if (ev.key === "Enter" && now) {
      ev.preventDefault();
      open(now);
    } else if (ev.key === " " && now && ticking) {
      ev.preventDefault();
      setTicked([now], !ticked.has(now.id));
    }
  }

  /** Shown on Studio's canvas, where no folder is read. */
  const DRAWN: FolderView = {
    path: "The folder on each PC",
    chosen: false,
    canChoose: true,
    files: ["sample-1.csv", "sample-2.csv", "sample-3.log"].map((name, i) => ({ id: `drawn-${i}`, name, size: 1200 * (i + 1) })),
    count: 3,
    busy: false,
    problem: "",
    loaded: true,
  };

  const PERIODS: readonly (readonly [Period, "All" | "Today" | "7 days"])[] = [["all", "All"], ["today", "Today"], ["week", "7 days"]];
</script>

<div class="gembarq-fill-slot" use:fillWindow={rule}>
  <div class="gembarq-files" data-widget-kind="FileList" data-widget-name={widget.name ?? undefined}>
    <FolderBar {folder} {view} {say} {choose} disabled={locked} />
    {#if withSearch}
      <div class="gembarq-files-search">
        <input
          type="search"
          class="gembarq-input"
          placeholder={say("Search files")}
          aria-label={say("Search files")}
          disabled={locked}
          value={search}
          oninput={(ev) => (search = ev.currentTarget.value)}
        />
        <div class="gembarq-files-periods" role="group" aria-label={say("Changed")}>
          {#each PERIODS as [value, label] (value)}
            <button type="button" class="gembarq-mini-btn" aria-pressed={period === value} disabled={locked} onclick={() => (period = value)}>{say(label)}</button>
          {/each}
        </div>
      </div>
    {/if}

    <div
      bind:this={list}
      bind:clientHeight={shownHeight}
      class="gembarq-files-list"
      role="listbox"
      tabindex={locked ? -1 : 0}
      aria-label={say("Files")}
      aria-disabled={locked}
      aria-multiselectable={ticking}
      aria-activedescendant={pickedId !== null && files.some((f) => f.id === pickedId) ? `${id}-${pickedId}` : undefined}
      onscroll={(ev) => (scrollTop = ev.currentTarget.scrollTop)}
      onkeydown={onKey}
    >
      {#if view?.problem}
        <p class="gembarq-files-note" data-tone="danger" role="alert">{sentence(view.problem)}</p>
      {:else if files.length === 0 && view?.loaded}
        <p class="gembarq-files-note">
          {#if view.count > 0}{say("No file fits.")} <button type="button" class="gembarq-link" onclick={() => { search = ""; period = "all"; }}>{say("Show all")}</button>
          {:else}{empty || say("There are no files here yet.")}{/if}
        </p>
      {:else}
        <div style:height={`${slice.topSpacerPx}px`} aria-hidden="true"></div>
        {#each files.slice(slice.startIndex, slice.endIndex) as f (f.id)}
          <!-- Keys belong to the list, which keeps the focus. -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            class="gembarq-file"
            id={`${id}-${f.id}`}
            role="option"
            tabindex="-1"
            aria-selected={f.id === pickedId}
            onclick={() => pick(f)}
            ondblclick={() => open(f)}
          >
            {#if ticking}
              <input
                type="checkbox"
                tabindex="-1"
                aria-label={say("Tick {1}", f.name)}
                disabled={locked}
                checked={ticked.has(f.id)}
                onclick={(ev) => ev.stopPropagation()}
                ondblclick={(ev) => ev.stopPropagation()}
                onchange={(ev) => setTicked([f], ev.currentTarget.checked)}
              />
            {/if}
            <span class="gembarq-file-name" title={f.folder ? `${f.folder}/${f.name}` : f.name}>
              {#if f.folder}<small>{f.folder}/</small>{/if}{f.name}
            </span>
            <span class="gembarq-file-when">{changedText(f.modified, Date.now(), say("Yesterday"))}</span>
            <span class="gembarq-file-size">{sizeText(f.size)}</span>
          </div>
        {/each}
        <div style:height={`${slice.bottomSpacerPx}px`} aria-hidden="true"></div>
      {/if}
    </div>

    <div class="gembarq-files-foot">
      {#if ticking && files.length > 0}
        <label><input type="checkbox" disabled={locked} checked={allTicked} indeterminate={!allTicked && files.some((f) => ticked.has(f.id))} onchange={(ev) => setTicked(files, ev.currentTarget.checked)} /> {ticked.size === 0 ? say("Tick all") : say("{1} ticked", ticked.size)}</label>
      {/if}
      <span>
        {#if view && view.count > view.files.length}{say("the newest {1} of {2} files", view.files.length, view.count)}{:else if view}{files.length === 1 ? say("1 file") : say("{1} files", files.length)}{/if}
      </span>
    </div>
  </div>
</div>
