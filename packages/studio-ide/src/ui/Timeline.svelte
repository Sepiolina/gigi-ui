<script lang="ts">
  import { tick } from "svelte";
  import type { CallDetail } from "../preview/call-detail.js";
  import type { LogRow, TraceRow } from "../preview/session.js";
  import { logFieldsText, logLevelShown, type LogFloor } from "../model/log-view.js";
  import { mergeTimeline, type TimelineItem } from "../model/timeline.js";
  import CallDetails from "./CallDetails.svelte";
  import { copyText } from "./clipboard.js";
  import Icon from "./Icon.svelte";

  /**
   * The preview's timeline (A-40): one list in time order. By default it shows the log, written
   * for authors: the app's `log.info(…)` lines and the runtime's own lines about screens, events
   * and API calls. **Show engine details** adds the runtime trace (triggers, policy decisions,
   * scopes) and the simulator's activity. A row that points at the source is a link to it.
   */
  interface Props {
    logs: readonly LogRow[];
    trace: readonly TraceRow[];
    /** What calls sent and got back (A-50); an API line opens its own. */
    calls?: readonly CallDetail[];
    onClear: () => void;
    /** Source node a trace row points at, or `null`. */
    traceTarget?: (row: TraceRow) => string | null;
    /** Source node a log line points at, or `null`. */
    logTarget?: (row: LogRow) => string | null;
    /** The line's text in words (a skipped event with its reason); the plain message without it. */
    logText?: (row: LogRow) => string;
    /** Select the node a row points at. */
    onJump?: (path: string) => void;
    /** Keeps a test server's answer as mock data (A-52). */
    onRecord?: ((call: CallDetail) => void) | undefined;
    /** Show the trace rows too (kept by Studio across previews). */
    engine?: boolean;
  }

  let { logs, trace, calls = [], onClear, traceTarget, logTarget, logText = (r) => r.msg, onJump, onRecord, engine = $bindable(false) }: Props = $props();
  let filter = $state("");
  let floor = $state<LogFloor>("info");
  let category = $state<"all" | LogRow["category"]>("all");
  let follow = $state(true);
  let list = $state<HTMLElement | undefined>(undefined);

  const CATEGORY_WORDS: Record<LogRow["category"], string> = { app: "App", screen: "Screens", event: "Events", api: "API" };

  const shown = $derived.by(() => {
    const f = filter.trim().toLowerCase();
    const logShown = logs.filter(
      (r) =>
        logLevelShown(r.level, floor) &&
        (category === "all" || r.category === category) &&
        (f === "" || logText(r).toLowerCase().includes(f) || logFieldsText(r.fields).toLowerCase().includes(f)),
    );
    const traceShown = engine ? trace.filter((r) => f === "" || r.kind.toLowerCase().includes(f) || r.detail.toLowerCase().includes(f)) : [];
    return mergeTimeline(logShown, traceShown);
  });
  const total = $derived(logs.length + (engine ? trace.length : 0));

  /** Trace row tone: what an author looks for first. */
  function tone(kind: string): string {
    if (kind === "fault" || kind === "error") return "bad";
    if (kind.startsWith("policy:")) return "warn";
    if (kind === "scope:abort" || kind === "station:exit" || kind === "host:result_ignored" || kind === "mock:aborted") return "teardown";
    if (kind === "trigger" || kind === "inject") return "trigger";
    if (kind.startsWith("host:") || kind.startsWith("mock:")) return "io";
    return "";
  }

  function targetOf(item: TimelineItem): string | null {
    return item.type === "log" ? (logTarget?.(item.row) ?? null) : (traceTarget?.(item.row) ?? null);
  }

  $effect(() => {
    void shown.length;
    if (!follow) return;
    void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
  });

  function line(item: TimelineItem): string {
    const t = String(item.row.t).padStart(6);
    if (item.type === "trace") return `${t} ms  ${item.row.kind}  ${item.row.detail}`;
    const r = item.row;
    const fields = Object.keys(r.fields).length ? `  ${logFieldsText(r.fields)}` : "";
    return `${t} ms  ${r.level.toUpperCase().padEnd(5)}  [${r.category}] ${logText(r)}${fields}`;
  }

  /** Lines whose call is open, by their key. */
  let opened = $state<ReadonlySet<string>>(new Set());
  const callOf = (r: LogRow): CallDetail | undefined => (r.call === undefined ? undefined : calls.find((c) => c.id === r.call));

  function toggleCall(key: string): void {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    opened = next;
    // Reading an answer: new lines must not pull the list away.
    if (next.size > 0) follow = false;
  }

  // Without the calls' contents: they stay in Preview.
  let copied = $state<"yes" | "no" | null>(null);
  async function copy(): Promise<void> {
    copied = (await copyText(shown.map(line).join("\n"))) ? "yes" : "no";
    setTimeout(() => (copied = null), 1600);
  }
</script>

<section class="trace-viewer timeline" aria-label="Timeline">
  <header>
    <strong class="tl-word">Timeline</strong>
    <input type="search" placeholder="Filter (e.g. Mes.login, failed)" aria-label="Filter timeline" bind:value={filter} />
    <label>
      <span class="tl-word">Show</span>
      <select aria-label="Lowest level shown" value={floor} onchange={(e) => (floor = e.currentTarget.value as LogFloor)}>
        <option value="error">Errors</option>
        <option value="warn">Warnings and errors</option>
        <option value="info">Info and above</option>
        <option value="debug">Everything (debug)</option>
      </select>
    </label>
    <label>
      <span class="tl-word">From</span>
      <select aria-label="Category" value={category} onchange={(e) => (category = e.currentTarget.value as typeof category)}>
        <option value="all">Everything</option>
        {#each Object.entries(CATEGORY_WORDS) as [id, words] (id)}
          <option value={id}>{words}</option>
        {/each}
      </select>
    </label>
    <label title="Add the runtime trace: triggers, busy-policy decisions, scopes and the simulator's activity">
      <input type="checkbox" aria-label="Show engine details" bind:checked={engine} /> <span class="tl-word">Show</span> engine details
    </label>
    <label><input type="checkbox" bind:checked={follow} /> Follow</label>
    <span class="count">{shown.length}/{total}</span>
    <button onclick={() => void copy()} disabled={shown.length === 0}>{copied === "yes" ? "Copied" : copied === "no" ? "Can't copy here" : "Copy"}</button>
    <button onclick={onClear} disabled={logs.length + trace.length === 0}>Clear</button>
  </header>
  <ol bind:this={list} data-testid="timeline">
    {#each shown as item (item.key)}
      {@const target = onJump ? targetOf(item) : null}
      {#if item.type === "log"}
        {@const r = item.row}
        {@const call = callOf(r)}
        <li class="row log-row lvl-{r.level}" data-level={r.level} data-category={r.category}>
          <span class="t">{r.t} ms</span>
          <span class="lvl">{r.level}</span>
          <span class="cat">{CATEGORY_WORDS[r.category]}</span>
          {#if call}
            {@const isOpen = opened.has(item.key)}
            <button class="detail link call-link" title={isOpen ? "Close" : "Show what was sent and what came back"} aria-expanded={isOpen} onclick={() => toggleCall(item.key)}><Icon name={isOpen ? "chevron-down" : "chevron-right"} size={13} />{logText(r)}<span class="fields">{logFieldsText(r.fields)}</span>{#if call.live}<span class="live-tag">test server</span>{/if}</button>
            {#if isOpen}<CallDetails {call} onShow={target && onJump ? () => onJump(target) : undefined} onRecord={onRecord ? () => onRecord(call) : undefined} />{/if}
          {:else if target && onJump}
            <button class="detail link" title="Show in the editor" onclick={() => onJump(target)}>{logText(r)}{#if Object.keys(r.fields).length > 0}<span class="fields">{logFieldsText(r.fields)}</span>{/if}</button>
          {:else}
            <span class="detail">{logText(r)}{#if Object.keys(r.fields).length > 0}<span class="fields">{logFieldsText(r.fields)}</span>{/if}</span>
          {/if}
        </li>
      {:else}
        {@const r = item.row}
        <li class="row engine {tone(r.kind)}" data-kind={r.kind}>
          <span class="t">{r.t} ms</span>
          <span class="lvl engine-tag" title={r.source === "mock" ? "Simulator" : "Runtime trace"}>{r.source === "mock" ? "sim" : "engine"}</span>
          <span class="kind" title={r.kind}>{r.kind}</span>
          {#if target && onJump}
            <button class="detail link" title={`${r.detail}\nClick to show it in the editor`} onclick={() => onJump(target)}>{r.detail}</button>
          {:else}
            <span class="detail" title={r.detail}>{r.detail}</span>
          {/if}
        </li>
      {/if}
    {:else}
      <li class="muted">
        {logs.length + trace.length === 0
          ? "Nothing yet. Use the app or the simulator; add log.info(\"…\") to an event to write your own lines."
          : "Nothing matches. Show more levels, turn on engine details or clear the filter."}
      </li>
    {/each}
  </ol>
</section>
