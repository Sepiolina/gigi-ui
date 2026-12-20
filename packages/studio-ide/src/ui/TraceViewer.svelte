<script lang="ts">
  import { tick } from "svelte";
  import type { TraceRow } from "../preview/session.js";

  /** Runtime trace of the preview (RFC-001 §8.5): triggers, policy decisions, actions, requests, teardown. */
  interface Props {
    rows: readonly TraceRow[];
    onClear: () => void;
    /** Source node a row points at (A-32), or `null` when it points nowhere. */
    targetOf?: (row: TraceRow) => string | null;
    /** Select the node a row points at. */
    onJump?: (path: string) => void;
  }

  let { rows, onClear, targetOf, onJump }: Props = $props();
  let filter = $state("");
  let showMock = $state(true);
  let follow = $state(true);
  let list = $state<HTMLElement | undefined>(undefined);

  const shown = $derived.by(() => {
    const f = filter.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (showMock || r.source !== "mock") &&
        (f === "" || r.kind.toLowerCase().includes(f) || r.detail.toLowerCase().includes(f)),
    );
  });

  /** Row tone: what an author looks for first. */
  function tone(kind: string): string {
    if (kind === "fault" || kind === "error") return "bad";
    if (kind.startsWith("policy:")) return "warn";
    if (kind === "scope:abort" || kind === "station:exit" || kind === "host:result_ignored" || kind === "mock:aborted") return "teardown";
    if (kind === "trigger" || kind === "inject") return "trigger";
    if (kind.startsWith("host:") || kind.startsWith("mock:")) return "io";
    return "";
  }

  $effect(() => {
    void shown.length;
    if (!follow) return;
    void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  function copy(): void {
    const text = shown.map((r) => `${String(r.t).padStart(6)} ms  ${r.kind}  ${r.detail}`).join("\n");
    void navigator.clipboard?.writeText(text);
  }
</script>

<section class="trace-viewer" aria-label="Runtime trace">
  <header>
    <strong>Trace</strong>
    <input type="search" placeholder="Filter (e.g. dropped, Mes.scan)" aria-label="Filter trace" bind:value={filter} />
    <label><input type="checkbox" bind:checked={showMock} /> Simulator</label>
    <label><input type="checkbox" bind:checked={follow} /> Follow</label>
    <span class="count">{shown.length}/{rows.length}</span>
    <button onclick={copy} disabled={shown.length === 0}>Copy</button>
    <button onclick={onClear} disabled={rows.length === 0}>Clear</button>
  </header>
  <ol bind:this={list} data-testid="trace">
    {#each shown as r (r.seq)}
      {@const target = targetOf?.(r) ?? null}
      <li class="row {tone(r.kind)}" data-kind={r.kind}>
        <span class="t">{r.t} ms</span>
        <span class="kind">{r.kind}</span>
        {#if target && onJump}
          <button class="detail link" title="Show in the editor" onclick={() => onJump(target)}>{r.detail}</button>
        {:else}
          <span class="detail">{r.detail}</span>
        {/if}
      </li>
    {:else}
      <li class="muted">No trace yet. Use the app or the simulator.</li>
    {/each}
  </ol>
</section>
