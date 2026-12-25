<script lang="ts" module>
  import { texts } from "../i18n/index.js";
  import type { Rule } from "../model/made-up-server.js";
  import type { IconName } from "./icons.js";

  type Kind = "answer" | NonNullable<Rule["fault"]>;
  const KINDS: Readonly<Record<Kind, string>> = texts("all", { answer: "An answer", timeout: "Too slow", network: "No connection", denied: "Not allowed" });
  const KIND_ICONS: Readonly<Record<Kind, IconName>> = { answer: "message", timeout: "clock", network: "unplugged", denied: "lock" };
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
  import { answerWords, COMMON_STATUSES, conditionOf, fieldsOf, fieldWords, HOW_WORDS, isStream, madeUp, matchOf, toneOf, whenWords, type Condition, type How, type Target } from "../model/made-up-server.js";
  import { shapeOf } from "../model/data-form.js";
  import type { RowType } from "../model/server-data.js";
  import type { Finding } from "../model/server-checks.js";
  import { statusWords } from "../preview/call-detail.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";
  import BodyText from "./BodyText.svelte";
  import DataForm from "./DataForm.svelte";

  interface Props {
    ir: IrApp;
    target: Target;
    rule: Rule;
    /** Name of the case that takes every call before this one, or `null`. */
    behind: string | null;
    /** What is wrong with it (A-73). */
    findings?: readonly Finding[];
    /** It answered the last call. */
    answered: boolean;
    open: boolean;
    first: boolean;
    last: boolean;
    /** The app plays: the case can answer the next call. */
    canUseNext: boolean;
    onToggle: () => void;
    /** `typing`: letter by letter, which is one step to undo. */
    onRule: (rule: Rule, typing?: boolean) => void;
    /** Mends what a finding says. */
    onFix: (f: Finding) => void;
    onMove: (by: -1 | 1) => void;
    onCopy: () => void;
    onDelete: () => void;
    onNext: () => void;
  }

  let { ir, target, rule, behind, findings = [], answered, open, first, last, canUseNext, onToggle, onRule, onFix, onMove, onCopy, onDelete, onNext }: Props = $props();

  const kind = $derived<Kind>(rule.fault ?? "answer");
  const fields = $derived(fieldsOf(ir, target));
  const conditions = $derived(Object.entries(rule.match ?? {}).map(([f, v]) => conditionOf(f, v)));
  const wrong = $derived(findings.find((f) => f.level === "wrong"));

  function change(part: { readonly [K in keyof Rule]?: Rule[K] | undefined }, typing = false): void {
    onRule(Object.fromEntries(Object.entries({ ...rule, ...part }).filter(([, v]) => v !== undefined)) as Rule, typing);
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

  // --- The answer's data: a form (A-74), or the text of it ---
  const good = $derived((rule.status ?? 200) < 400);
  const answerType = $derived.by<RowType | null>(() => {
    const ty = target.endpoint?.response;
    return good && ty && ty.k !== "unit" ? { ty, jsonCase: ir.apis.find((a) => a.name === target.api)?.json_case } : null;
  });
  const asForm = $derived(shapeOf(rule.body, ir, answerType) !== "text");
  /** The app only looks at whether it worked. */
  const noBody = $derived(rule.status === 204 || (good && target.endpoint?.response.k === "unit" && rule.body == null));
  /** The time, the name and how often are for later; the line of the case tells them. */
  let more = $state(false);
  let picksOther = $state<number | null>(null);
  let asText = $state(false);
  const events = $derived(rule.events ?? []);
  const setEvent = (i: number, data: unknown): void => change({ events: events.map((e, n) => (n === i ? { ...e, data: data ?? null } : e)) }, true);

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
      {#if wrong}<span class="case-wrong" title={wrong.text}><Icon name="warning" size={14} label={tr("Needs a look")} /></span>{/if}
      {#if answered}<span class="case-last" title={tr("This case answered the last call")}><Icon name="check" size={13} />{tr("Answered")}</span>{/if}
      <Icon name="chevron-down" size={14} />
    </button>
  </div>
  {#if behind !== null && !rule.off}<p class="case-behind muted">{tr("Has no turn: “{1}” above it takes every call.", behind)}</p>{/if}
  {#if open}
    <div class="case-form" transition:fold>
      {#each findings.filter((f) => f.level === "wrong" || f.fix) as f (f.text)}
        <p class="finding-in {f.level}"><Icon name="warning" size={14} /><span>{f.text} {#if f.fix}<button type="button" class="link" onclick={() => onFix(f)}>{f.fix.label}</button>{/if}</span></p>
      {/each}
      {#if conditions.length > 0}
        <fieldset>
          <legend>{tr("When the app sends")}</legend>
          {#each conditions as c, i (i)}
            {@const known = [...new Set([...fields, c.field])].filter(Boolean)}
            <div class="case-when">
              {#if picksOther === i}
                <!-- svelte-ignore a11y_autofocus -->
                <input autofocus value={c.field} aria-label={tr("What to look at")} placeholder={tr("such as body.serial")} spellcheck="false" onchange={(e) => setCondition(i, { field: e.currentTarget.value.trim() })} onblur={() => (picksOther = null)} />
              {:else}
                <select aria-label={tr("What to look at")} value={c.field} onchange={(e) => { if (e.currentTarget.value === "") picksOther = i; else setCondition(i, { field: e.currentTarget.value }); }}>
                  {#each known as f (f)}<option value={f}>{fieldWords(f)}</option>{/each}
                  <option value="">{tr("Something else…")}</option>
                </select>
              {/if}
              <select aria-label={tr("How to compare")} value={c.how} onchange={(e) => setCondition(i, { how: e.currentTarget.value as How })}>
                {#each Object.keys(HOW_WORDS) as How[] as h (h)}<option value={h}>{HOW_WORDS[h]}</option>{/each}
              </select>
              <input value={c.value} aria-label={tr("Value")} placeholder={tr("Value")} spellcheck="false" onchange={(e) => setCondition(i, { value: e.currentTarget.value })} />
              <button type="button" class="icon-btn small" aria-label={tr("Remove this condition")} title={tr("Remove this condition")} onclick={() => setConditions(conditions.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
            </div>
          {/each}
          <button type="button" class="link" onclick={addCondition}>{tr("+ And something else")}</button>
        </fieldset>
      {/if}

      <fieldset>
        <legend>{tr("The server answers")}</legend>
        <div class="case-kinds" role="radiogroup" aria-label={tr("The server answers")}>
          {#each Object.keys(KINDS) as Kind[] as k (k)}<button type="button" role="radio" class={k} aria-checked={kind === k} title={KIND_HELP[k]} onclick={() => setKind(k)}><Icon name={KIND_ICONS[k]} size={16} />{KINDS[k]}</button>{/each}
        </div>
        {#if rule.fault}
          <p class="muted">{KIND_HELP[kind]}.</p>
        {:else if rule.collection}
          <p class="muted">{tr("Answers from the rows of “{1}” and keeps what the app changes. The rows are under Data.", rule.collection)}</p>
        {:else if rule.events && isStream(target)}
          {#each events as ev, i (i)}
            <div class="case-event">
              <label>{tr("After")} <input class="num" inputmode="numeric" value={ev.delay_ms ?? 0} onchange={(e) => { const n = number(e.currentTarget.value); if (n !== undefined) change({ events: events.map((x, k) => (k === i ? { ...x, delay_ms: n } : x)) }); }} /> {tr("ms")}</label>
              <div><BodyText label={tr("Message {1}", i + 1)} value={ev.data ?? null} onValue={(v) => setEvent(i, v)} /></div>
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
          {#if noBody}
            <p class="muted">{tr("Nothing comes along. The app only looks at whether it worked.")}</p>
          {:else}
            <div class="case-body-head">
              <span>{tr("What it sends")}</span>
              {#if asForm}<button type="button" class="link" onclick={() => (asText = !asText)}>{asText ? tr("Show as a form") : tr("Show as text")}</button>{/if}
              <button type="button" class="link" title={tr("Puts in data that fits the request")} onclick={() => change({ body: good ? madeUp(ir, target).body : { message: statusWords(rule.status ?? 200) } })}>{tr("Example")}</button>
            </div>
            {#if asForm && !asText}
              <DataForm label={tr("What it sends")} value={rule.body} {ir} type={answerType} onValue={(body) => change({ body })} />
            {:else}
              <BodyText label={tr("What it sends")} value={rule.body} onValue={(body) => change({ body }, true)} />
            {/if}
          {/if}
        {/if}
      </fieldset>

      <div class="case-links">
        {#if conditions.length === 0}<button type="button" class="link" onclick={addCondition}>{tr("+ Only for certain calls")}</button>{/if}
        <button type="button" class="link" aria-expanded={more} onclick={() => (more = !more)}>{more ? tr("Less") : tr("Time, name and more")}</button>
      </div>
      {#if more}
        <fieldset class="case-more" transition:fold>
          {#if !rule.events}<label>{tr("Takes")} <input class="num" inputmode="decimal" value={(rule.latency_ms ?? 0) / 1000} onchange={(e) => { const s = Number(e.currentTarget.value.replace(",", ".")); if (Number.isFinite(s) && s >= 0) change({ latency_ms: Math.round(s * 1000) || undefined }); }} /> {tr("seconds")}</label>{/if}
          <label>{tr("Answers")} <select value={rule.times ? "some" : "all"} onchange={(e) => change({ times: e.currentTarget.value === "some" ? 1 : undefined })}><option value="all">{tr("every time")}</option><option value="some">{tr("only the first times")}</option></select>{#if rule.times} <input class="num" inputmode="numeric" aria-label={tr("How many times")} value={rule.times} onchange={(e) => { const n = number(e.currentTarget.value); if (n) change({ times: n }); }} />{/if}</label>
          <label>{tr("Name")} <input value={rule.name ?? ""} placeholder={tr("such as Part not found")} onchange={(e) => change({ name: e.currentTarget.value.trim() || undefined })} /></label>
        </fieldset>
      {/if}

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
