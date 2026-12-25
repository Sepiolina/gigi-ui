<script lang="ts" module>
  import { texts } from "../i18n/index.js";
  import type { Rule } from "../model/made-up-server.js";

  type Kind = "answer" | NonNullable<Rule["fault"]>;
  const KINDS: Readonly<Record<Kind, string>> = texts("all", { answer: "Answers", timeout: "Too slow", network: "No connection", denied: "Not allowed" });
  const KIND_HELP: Readonly<Record<Kind, string>> = texts("all", {
    answer: "The server says something, good or bad",
    timeout: "The app waits until it gives up",
    network: "The server is off, or the cable is out",
    denied: "The client PC is not set up for this server",
  });
</script>

<script lang="ts">
  /** One case of a made-up server (A-72): when it answers and what, in a line; press it for the form. */
  import type { IrApp } from "@gembarq/ir-types";
  import { tr } from "../i18n/index.js";
  import { answerWords, COMMON_STATUSES, conditionOf, fieldsOf, HOW_WORDS, isStream, madeUp, matchOf, rowsIn, toneOf, whenWords, withRowsIn, type Condition, type How, type Target } from "../model/made-up-server.js";
  import { statusWords } from "../preview/call-detail.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";
  import RowsTable from "./RowsTable.svelte";

  interface Props {
    ir: IrApp;
    target: Target;
    rule: Rule;
    /** Name of the case that takes every call before this one, or `null`. */
    behind: string | null;
    /** It answered the last call. */
    answered: boolean;
    open: boolean;
    first: boolean;
    last: boolean;
    /** The app plays: the case can answer the next call. */
    canUseNext: boolean;
    onToggle: () => void;
    onRule: (rule: Rule) => void;
    onMove: (by: -1 | 1) => void;
    onCopy: () => void;
    onDelete: () => void;
    onNext: () => void;
  }

  let { ir, target, rule, behind, answered, open, first, last, canUseNext, onToggle, onRule, onMove, onCopy, onDelete, onNext }: Props = $props();

  const kind = $derived<Kind>(rule.fault ?? "answer");
  const fields = $derived(fieldsOf(ir, target));
  const conditions = $derived(Object.entries(rule.match ?? {}).map(([f, v]) => conditionOf(f, v)));
  const listId = $props.id();

  function change(part: { readonly [K in keyof Rule]?: Rule[K] | undefined }): void {
    onRule(Object.fromEntries(Object.entries({ ...rule, ...part }).filter(([, v]) => v !== undefined)) as Rule);
  }

  function setConditions(next: readonly Condition[]): void {
    const match = matchOf(next, rule.match);
    change({ match: Object.keys(match ?? {}).length > 0 ? match : undefined });
  }
  const setCondition = (i: number, part: Partial<Condition>): void => setConditions(conditions.map((c, n) => (n === i ? { ...c, ...part } : c)));

  function addCondition(): void {
    const free = fields.find((f) => !conditions.some((c) => c.field === f)) ?? "path";
    setConditions([...conditions, { field: free, how: "is", value: "" }]);
  }

  function setKind(next: Kind): void {
    if (next === "answer") {
      const good = madeUp(ir, target);
      change({ fault: undefined, fault_message: undefined, ...(rule.status === undefined && rule.body === undefined && !rule.collection && !rule.events ? good : {}) });
    } else change({ fault: next });
  }

  // --- The answer's data: a table for rows, text for the rest ---
  const table = $derived(rowsIn(rule.body));
  let asText = $state(false);
  let typed = $state<string | null>(null);
  let bad = $state<string | null>(null);
  const bodyText = $derived(typeof rule.body === "string" ? rule.body : rule.body === undefined ? "" : JSON.stringify(rule.body, null, 2));

  /** Text that is not JSON is a plain answer, as many servers give for problems. */
  function setBody(text: string): void {
    typed = text;
    const t = text.trim();
    if (t === "") {
      bad = null;
      change({ body: undefined });
      return;
    }
    try {
      const body = JSON.parse(t) as unknown;
      bad = null;
      change({ body });
    } catch (e) {
      if (/^[[{"]/.test(t)) bad = e instanceof Error ? e.message : String(e);
      else {
        bad = null;
        change({ body: text });
      }
    }
  }

  // --- Messages of a stream ---
  const events = $derived(rule.events ?? []);
  let badEvent = $state<number | null>(null);
  function setEvent(i: number, text: string): void {
    try {
      const data = JSON.parse(text) as unknown;
      badEvent = null;
      change({ events: events.map((e, n) => (n === i ? { ...e, data } : e)) });
    } catch {
      badEvent = i;
    }
  }

  const number = (text: string): number | undefined => (/^\d+$/.test(text.trim()) ? Number(text) : undefined);
</script>

<li class="server-case {toneOf(rule)}" class:open class:off={rule.off || behind !== null} class:answered>
  <div class="case-line">
    <input type="checkbox" checked={!rule.off} aria-label={tr("Use this case")} title={rule.off ? tr("Left out now. Tick it to use it") : tr("Untick it to leave it out for now")} onchange={(e) => change({ off: e.currentTarget.checked ? undefined : true })} />
    <button type="button" class="case-head" aria-expanded={open} onclick={onToggle}>
      <span class="case-dot" aria-hidden="true"></span>
      <span class="case-words"
        ><strong>{rule.name || whenWords(rule)}</strong><span class="case-answer">{[...(rule.name ? [whenWords(rule)] : []), answerWords(rule), ...(rule.latency_ms ? [tr("{1} s", rule.latency_ms / 1000)] : [])].join(" · ")}</span
        ></span
      >
      {#if answered}<span class="case-last" title={tr("This case answered the last call")}><Icon name="check" size={13} />{tr("Answered")}</span>{/if}
      <Icon name="chevron-down" size={14} />
    </button>
  </div>
  {#if behind !== null && !rule.off}<p class="case-behind muted">{tr("Has no turn: “{1}” above it takes every call.", behind)}</p>{/if}
  {#if open}
    <div class="case-form" transition:fold>
      <fieldset>
        <legend>{tr("When")}</legend>
        {#if conditions.length === 0}<p class="muted">{tr("For every call that gets here.")}</p>{/if}
        {#each conditions as c, i (i)}
          <div class="case-when">
            <input list={listId} value={c.field} aria-label={tr("What to look at")} placeholder={tr("Type or pick a field")} spellcheck="false" onchange={(e) => setCondition(i, { field: e.currentTarget.value.trim() })} />
            <select aria-label={tr("How to compare")} value={c.how} onchange={(e) => setCondition(i, { how: e.currentTarget.value as How })}>
              {#each Object.keys(HOW_WORDS) as How[] as h (h)}<option value={h}>{HOW_WORDS[h]}</option>{/each}
            </select>
            <input value={c.value} aria-label={tr("Value")} placeholder={tr("Value")} spellcheck="false" onchange={(e) => setCondition(i, { value: e.currentTarget.value })} />
            <button type="button" class="icon-btn small" aria-label={tr("Remove this condition")} title={tr("Remove this condition")} onclick={() => setConditions(conditions.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
          </div>
        {/each}
        <datalist id={listId}>{#each fields as f (f)}<option value={f}></option>{/each}</datalist>
        <button type="button" class="link" onclick={addCondition}>{tr("+ Only for certain calls")}</button>
      </fieldset>

      <fieldset>
        <legend>{tr("The server")}</legend>
        <div class="segmented" role="radiogroup" aria-label={tr("The server")}>
          {#each Object.keys(KINDS) as Kind[] as k (k)}<button type="button" role="radio" aria-checked={kind === k} class:active={kind === k} title={KIND_HELP[k]} onclick={() => setKind(k)}>{KINDS[k]}</button>{/each}
        </div>
        {#if rule.fault}
          <p class="muted">{KIND_HELP[kind]}.</p>
        {:else if rule.collection}
          <p class="muted">{tr("Answers from the rows of “{1}” and keeps what the app changes. The rows are in the list below.", rule.collection)}</p>
        {:else if rule.events && isStream(target)}
          {#each events as ev, i (i)}
            <div class="case-event">
              <label>{tr("After")} <input class="num" inputmode="numeric" value={ev.delay_ms ?? 0} onchange={(e) => { const n = number(e.currentTarget.value); if (n !== undefined) change({ events: events.map((x, k) => (k === i ? { ...x, delay_ms: n } : x)) }); }} /> {tr("ms")}</label>
              <textarea aria-label={tr("Message {1}", i + 1)} aria-invalid={badEvent === i} rows="3" spellcheck="false" value={JSON.stringify(ev.data ?? null, null, 2)} oninput={(e) => setEvent(i, e.currentTarget.value)}></textarea>
              <button type="button" class="icon-btn small" aria-label={tr("Remove message {1}", i + 1)} title={tr("Remove message {1}", i + 1)} onclick={() => change({ events: events.filter((_, n) => n !== i) })}><Icon name="close" size={13} /></button>
            </div>
          {/each}
          <button type="button" class="link" onclick={() => change({ events: [...events, { delay_ms: 1000, data: events.at(-1)?.data ?? madeUp(ir, target).events?.[0]?.data ?? null }] })}>{tr("+ Another message")}</button>
          <label class="check"><input type="checkbox" checked={rule.keep_open === true} onchange={(e) => change({ keep_open: e.currentTarget.checked || undefined })} />{tr("Stays connected afterwards")}</label>
        {:else}
          <label class="field-row"
            >{tr("Status")}
            <select value={String(rule.status ?? 200)} onchange={(e) => change({ status: Number(e.currentTarget.value) })}>
              {#each [...new Set([...COMMON_STATUSES, rule.status ?? 200])].sort((a, b) => a - b) as s (s)}<option value={String(s)}>{s} – {statusWords(s)}</option>{/each}
            </select></label
          >
          {#if (rule.status ?? 200) !== 204}
            <div class="case-body-head">
              <span>{tr("What it sends")}</span>
              {#if table}
                <button type="button" class="link" onclick={() => ((asText = !asText), (typed = null), (bad = null))}>{asText ? tr("As a table") : tr("As text")}</button>
              {/if}
              <button type="button" class="link" title={tr("Puts in data that fits the request")} onclick={() => ((typed = null), (bad = null), change({ body: (rule.status ?? 200) < 400 ? madeUp(ir, target).body : { message: statusWords(rule.status ?? 200) } }))}>{tr("Fill in an example")}</button>
            </div>
            {#if table && !asText}
              <RowsTable label={tr("Rows of the answer")} rows={table.rows} onRows={(rows) => change({ body: withRowsIn(rule.body, table.at, rows) })} />
            {:else}
              <textarea class="case-body" aria-label={tr("What it sends")} aria-invalid={bad !== null} rows={Math.min(12, Math.max(3, (typed ?? bodyText).split("\n").length))} spellcheck="false" value={typed ?? bodyText} oninput={(e) => setBody(e.currentTarget.value)} onblur={() => bad === null && (typed = null)}></textarea>
              {#if bad !== null}<p class="error" role="alert">{tr("This is not right yet: {1}", bad)}</p>{/if}
            {/if}
          {/if}
        {/if}
      </fieldset>

      <fieldset class="case-more">
        <legend>{tr("More")}</legend>
        {#if !rule.events}<label>{tr("Takes")} <input class="num" inputmode="decimal" value={(rule.latency_ms ?? 0) / 1000} onchange={(e) => { const s = Number(e.currentTarget.value.replace(",", ".")); if (Number.isFinite(s) && s >= 0) change({ latency_ms: Math.round(s * 1000) || undefined }); }} /> {tr("seconds")}</label>{/if}
        <label>{tr("Answers")} <select value={rule.times ? "some" : "all"} onchange={(e) => change({ times: e.currentTarget.value === "some" ? 1 : undefined })}><option value="all">{tr("every time")}</option><option value="some">{tr("only the first times")}</option></select>{#if rule.times} <input class="num" inputmode="numeric" aria-label={tr("How many times")} value={rule.times} onchange={(e) => { const n = number(e.currentTarget.value); if (n) change({ times: n }); }} />{/if}</label>
        <label>{tr("Name")} <input value={rule.name ?? ""} placeholder={tr("such as Part not found")} onchange={(e) => change({ name: e.currentTarget.value.trim() || undefined })} /></label>
      </fieldset>

      <div class="case-tools">
        {#if canUseNext && target.endpoint && !rule.collection && !rule.events}<button type="button" class="btn small" title={tr("Answers the next call, whatever it sends")} onclick={onNext}><Icon name="events" size={13} />{tr("Use for the next call")}</button>{/if}
        <span class="spacer"></span>
        <button type="button" class="icon-btn small" aria-label={tr("Move up")} title={tr("Move up: the first case that fits answers")} disabled={first} onclick={() => onMove(-1)}><Icon name="arrow-up" size={14} /></button>
        <button type="button" class="icon-btn small" aria-label={tr("Move down")} title={tr("Move down")} disabled={last} onclick={() => onMove(1)}><Icon name="arrow-down" size={14} /></button>
        <button type="button" class="icon-btn small" aria-label={tr("Make a copy")} title={tr("Make a copy")} onclick={onCopy}><Icon name="copy" size={14} /></button>
        <button type="button" class="icon-btn small danger" aria-label={tr("Delete this case")} title={tr("Delete this case")} onclick={onDelete}><Icon name="trash" size={14} /></button>
      </div>
    </div>
  {/if}
</li>
