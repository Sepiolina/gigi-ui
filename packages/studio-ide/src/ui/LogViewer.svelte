<script lang="ts">
  import { tick } from "svelte";
  import type { LogRow } from "../preview/session.js";
  import { logFieldsText, logLevelShown, type LogFloor } from "../model/log-view.js";

  /**
   * The preview's log (A-38): what the app writes with `log.info(…)` and what the runtime logs by
   * itself (screens, events, API calls). On a Station the same lines go to its log files, kept at
   * the levels set in `station.toml` `[log]`.
   */
  interface Props {
    rows: readonly LogRow[];
    onClear: () => void;
  }

  let { rows, onClear }: Props = $props();
  let filter = $state("");
  let floor = $state<LogFloor>("info");
  let category = $state<"all" | LogRow["category"]>("all");
  let follow = $state(true);
  let list = $state<HTMLElement | undefined>(undefined);

  const CATEGORY_WORDS: Record<LogRow["category"], string> = { app: "App", screen: "Screens", event: "Events", api: "API" };

  const shown = $derived.by(() => {
    const f = filter.trim().toLowerCase();
    return rows.filter(
      (r) =>
        logLevelShown(r.level, floor) &&
        (category === "all" || r.category === category) &&
        (f === "" || r.msg.toLowerCase().includes(f) || logFieldsText(r.fields).toLowerCase().includes(f)),
    );
  });

  $effect(() => {
    void shown.length;
    if (!follow) return;
    void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  function copy(): void {
    const text = shown
      .map((r) => `${String(r.t).padStart(6)} ms  ${r.level.toUpperCase().padEnd(5)}  [${r.category}] ${r.msg}${r.fields && Object.keys(r.fields).length ? `  ${logFieldsText(r.fields)}` : ""}`)
      .join("\n");
    void navigator.clipboard?.writeText(text);
  }
</script>

<section class="trace-viewer log-viewer" aria-label="Log">
  <header>
    <strong>Log</strong>
    <input type="search" placeholder="Filter (e.g. Mes.login, failed)" aria-label="Filter log" bind:value={filter} />
    <label>
      Show
      <select aria-label="Lowest level shown" bind:value={floor}>
        <option value="error">Errors</option>
        <option value="warn">Warnings and errors</option>
        <option value="info">Info and above</option>
        <option value="debug">Everything (debug)</option>
      </select>
    </label>
    <label>
      From
      <select aria-label="Category" bind:value={category}>
        <option value="all">Everything</option>
        {#each Object.entries(CATEGORY_WORDS) as [id, words] (id)}
          <option value={id}>{words}</option>
        {/each}
      </select>
    </label>
    <label><input type="checkbox" bind:checked={follow} /> Follow</label>
    <span class="count">{shown.length}/{rows.length}</span>
    <button onclick={copy} disabled={shown.length === 0}>Copy</button>
    <button onclick={onClear} disabled={rows.length === 0}>Clear</button>
  </header>
  <ol bind:this={list} data-testid="log">
    {#each shown as r (r.seq)}
      <li class="row log-row lvl-{r.level}" data-level={r.level} data-category={r.category}>
        <span class="t">{r.t} ms</span>
        <span class="lvl">{r.level}</span>
        <span class="cat">{CATEGORY_WORDS[r.category]}</span>
        <span class="detail">{r.msg}{#if Object.keys(r.fields).length > 0}<span class="fields">{logFieldsText(r.fields)}</span>{/if}</span>
      </li>
    {:else}
      <li class="muted">
        {rows.length === 0
          ? "No log lines yet. Use the app; add log.info(\"…\") to an event to write your own."
          : "Nothing matches. Show more levels or clear the filter."}
      </li>
    {/each}
  </ol>
</section>
