<script lang="ts">
  /**
   * The made-up servers of the app (A-72): for each request the cases that answer it, ready-made
   * problems to try, scenarios, and rows that stay changed. Every change reaches the running app at
   * once and can be undone. The data in them is the other part (`DataSetup`); both share the bar
   * with undo and Save, and the list of what does not fit the app (A-73). A switch on each request
   * and server changes what it does for now, outside the file, and **Try it** sends a request without
   * the app (A-74). The same file as text (`ScenarioEditor`) is one press away.
   */
  import type { IrApp } from "@gembarq/ir-types";
  import type { MockScenarioFile, ParsedScenarioFile } from "@gembarq/mock-sim";
  import { tr } from "../i18n/index.js";
  import { fileText, hiddenBy, isStream, leavesGaps, madeUp, pathOf, READY_SCENARIOS, readyCases, renamed, resourcesOf, rulesOf, SCENARIO_WORDS, takesAll, targetsOf, whenWords, withCase, withResource, withRules, withScenario, withoutScenario, type ReadyScenario, type Rule, type Target } from "../model/made-up-server.js";
  import { mistakeWords } from "../model/mistake-words.js";
  import type { Finding, Spot } from "../model/server-checks.js";
  import { MOOD_WORDS, moodsOf, reasonsOf, serverSwitch, switchedCount, withServerSwitch, withSwitch, type Switches } from "../model/switches.js";
  import { statusWords, type CallDetail } from "../preview/call-detail.js";
  import type { DataNow } from "../preview/session.js";
  import CallDetails from "./CallDetails.svelte";
  import DataForm from "./DataForm.svelte";
  import DataSetup from "./DataSetup.svelte";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";
  import { MOOD_ICONS } from "./MoodButtons.svelte";
  import MoodPick from "./MoodPick.svelte";
  import PopButton from "./PopButton.svelte";
  import RealServerOffer from "./RealServerOffer.svelte";
  import ScenarioEditor from "./ScenarioEditor.svelte";
  import { historyKeyOf, isTextEntry } from "./keys.js";
  import ServerCase from "./ServerCase.svelte";
  import ServerFindings from "./ServerFindings.svelte";
  import TryRequest from "./TryRequest.svelte";
  import type { ServersFile } from "./servers-file.svelte.js";

  interface Props {
    /** How the servers answer, or what is in them. */
    part?: "servers" | "data";
    /** The app as last built; `null` while it does not build. */
    ir: IrApp | null;
    /** `<app>.mocks.json` as it is edited. */
    file: ServersFile;
    parsed: ParsedScenarioFile;
    fileName: string;
    canSave: boolean;
    /** The app plays. */
    running: boolean;
    /** The scenario in use (bindable through `onScenario`). */
    scenario: string | null;
    /** Calls since the start, newest last. */
    calls: readonly CallDetail[];
    /** What does not fit the app. */
    findings?: readonly Finding[];
    /** The data as the running app has changed it. */
    dataNow?: DataNow | null;
    /** A case, request or part of the data to open, asked for from the Timeline or a finding. */
    focus: Spot | null;
    /** What requests do for now, whatever their cases say (A-74). */
    switches?: Switches;
    onSwitches?: (to: Switches) => void;
    /** Why nothing can be switched now. */
    cannotSwitch?: string | null;
    /** How many tests use a scenario. */
    usedBy?: (scenario: string) => number;
    /** The new text of the file; `typing` letter by letter. */
    onEdit: (text: string, typing?: boolean) => void;
    onUndo: (redo: boolean) => void;
    onScenario: (name: string) => void;
    onNext: (endpoint: string, rule: Rule) => void;
    /** Takes back what the app did to a collection of rows. */
    onReset?: (name: string) => void;
    onShow?: (at: Spot) => void;
    onSave: () => Promise<string | null>;
    /** The file changed on the disk: writes over it, or takes it. */
    onKeepMine?: () => Promise<string | null>;
    onLoadTheirs?: () => void;
  }

  let { part = "servers", ir, file: source, parsed, fileName, canSave, running, scenario, calls, findings = [], dataNow = null, focus, switches = {}, onSwitches = () => undefined, cannotSwitch = null, usedBy = () => 0, onEdit, onUndo, onScenario, onNext, onReset = () => undefined, onShow = () => undefined, onSave, onKeepMine = onSave, onLoadTheirs = () => undefined }: Props = $props();

  let asText = $state(false);
  let openKey = $state<string | null>(null);
  let openCase = $state<number | null>(null);
  /** What shows under the cases of the open request. */
  let below = $state<"try" | "last" | null>(null);
  let note = $state.raw<{ readonly text: string; readonly undo: boolean } | null>(null);
  let root = $state<HTMLElement>();
  let naming = $state(false);
  let addingScenario = $state(false);
  /** Request whose list of ready-made cases is open. */
  let adding = $state<string | null>(null);

  const file = $derived(parsed.ok ? parsed.file : null);
  const names = $derived(file ? Object.keys(file.scenarios) : []);
  const now = $derived(scenario !== null && names.includes(scenario) ? scenario : (names[0] ?? ""));
  const resources = $derived(ir && file ? resourcesOf(ir, file, now) : []);
  const switchedNow = $derived(ir ? switchedCount(ir, switches) : 0);
  const lastCall = $derived(calls.at(-1) ?? null);
  const lastOf = (key: string): CallDetail | undefined => [...calls].reverse().find((c) => c.name === key);

  $effect(() => {
    if (!focus) return;
    if (focus.kind === "case") {
      openKey = focus.key;
      openCase = focus.index;
      // A request that the app no longer has is in the text only.
      asText = ir !== null && file !== null && focus.key !== "" && focus.key !== "*" && !ir.apis.some((a) => focus.key === `${a.name}.*` || a.endpoints.some((e) => `${a.name}.${e.name}` === focus.key));
    } else asText = false;
  });

  // Another scenario has other cases: the open one would be a different one there.
  let shownScenario = "";
  $effect(() => {
    if (now === shownScenario) return;
    if (shownScenario !== "" && !(focus?.kind === "case" && focus.scenario === now)) openCase = null;
    shownScenario = now;
  });

  const say = (text: string, undo = false): void => void (note = { text, undo });

  function put(next: MockScenarioFile, typing = false): void {
    note = null;
    onEdit(fileText(next), typing);
  }

  /** Something is gone: says so, with the way back, and keeps the keys here. */
  function gone(next: MockScenarioFile, text: string): void {
    put(next);
    say(text, true);
    root?.focus();
  }

  function undo(redo: boolean): void {
    note = null;
    onUndo(redo);
  }

  /** Undo here is for the servers; a field being typed in keeps its own. */
  function keys(e: KeyboardEvent): void {
    const which = historyKeyOf(e);
    if (!which || e.defaultPrevented || isTextEntry(e.target)) return;
    e.preventDefault();
    undo(which === "redo");
  }

  function mend(f: Finding): void {
    if (!f.fix) return;
    put(f.fix.apply());
    say(tr("{1}: {2}", f.where, tr("done")), true);
  }

  const findingsOf = (key: string, index: number): readonly Finding[] => findings.filter((f) => f.spot.kind === "case" && f.spot.scenario === now && f.spot.key === key && f.spot.index === index);

  const allOf = (api: string): Target => ({ key: `${api}.*`, api, endpoint: null });

  function setRules(t: Target, rules: readonly Rule[], typing = false): void {
    if (file) put(withRules(file, now, t.key, rules), typing);
  }

  /** The rows that answer a request without cases of its own, or `null` when something else does. */
  function sharedRows(api: string): string | null {
    const rules = [`${api}.*`, "*"].map((k) => rulesOf(file!, now, k)).find((x) => x.length > 0) ?? [];
    return rules.length === 1 && takesAll(rules[0]!) ? (rules[0]!.collection ?? null) : null;
  }

  function add(t: Target, rule: Rule): void {
    if (!file || !ir) return;
    adding = null;
    put(withCase(ir, file, now, t, rule));
    openKey = t.key;
    openCase = 0;
  }

  function move(t: Target, rules: readonly Rule[], i: number, by: -1 | 1): void {
    const next = [...rules];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    setRules(t, next);
    openCase = i + by;
  }

  function addScenario(kind: ReadyScenario): void {
    if (!file || !ir) return;
    addingScenario = false;
    const made = withScenario(ir, file, now, kind);
    put(made.file);
    onScenario(made.name);
  }

  function rename(to: string): void {
    naming = false;
    if (!file || to.trim() === now) return;
    const next = renamed(file, now, to);
    if (!next) {
      say(tr("There is already a scenario with this name."));
      return;
    }
    source.rename(now, to.trim());
    put(next);
    onScenario(to.trim());
  }

  function removeScenario(): void {
    if (!file || names.length < 2) return;
    const next = withoutScenario(file, now);
    const tests = usedBy(now);
    gone(next, tests === 0 ? tr("Deleted the scenario “{1}”.", now) : tests === 1 ? tr("Deleted the scenario “{1}”. 1 test uses it.", now) : tr("Deleted the scenario “{1}”. {2} tests use it.", now, tests));
    onScenario(Object.keys(next.scenarios)[0]!);
  }

  async function save(): Promise<void> {
    say((await onSave()) ?? tr("Saved {1}", fileName));
  }

  function togglesRequest(key: string): void {
    openKey = openKey === key ? null : key;
    // One answer needs no list to pick from.
    openCase = file && rulesOf(file, now, key).length === 1 ? 0 : null;
    below = null;
  }

  /** Opens what answered: its case, its rows or the request itself. */
  function openAnswer(call: CallDetail, key: string): void {
    openKey = call.rule?.key ?? key;
    openCase = call.rule?.index ?? null;
    if (openKey !== key) below = null;
  }
</script>

{#snippet request(t: Target)}
  {@const rules = rulesOf(file!, now, t.key)}
  {@const shared = t.endpoint && rules.length === 0 && [`${t.api}.*`, "*"].some((k) => rulesOf(file!, now, k).length > 0)}
  {@const last = lastOf(t.key)}
  {@const isOpen = openKey === t.key}
  {@const switched = switches[t.key] ?? null}
  <li class="server-request" class:open={isOpen}>
    <div class="request-line">
      <button type="button" class="request-head" aria-expanded={isOpen} onclick={() => togglesRequest(t.key)}>
        <Icon name="chevron-right" size={13} />
        {#if t.endpoint}<span class="method m-{t.endpoint.method.toLowerCase()}">{t.endpoint.method}</span>{/if}
        <strong>{t.endpoint ? t.endpoint.name : tr("Every request")}</strong>
        {#if t.endpoint}<code>{pathOf(t.endpoint)}</code>{/if}
        <span class="spacer"></span>
        {#if rules.length > 1}<span class="request-count" title={tr("{1} answers", rules.length)}>{rules.length}</span>{/if}
        {#if last}<span class="request-last" class:bad={typeof last.status !== "number" || last.status >= 400} title={tr("The last call got this: {1}", statusWords(last.status))}>{last.status}</span>{/if}
      </button>
      {#if t.endpoint}<MoodPick name={t.endpoint.name} moods={moodsOf(ir!, t)} now={switched} reasons={reasonsOf(ir!, t)} cannot={cannotSwitch} onPick={(to) => onSwitches(withSwitch(switches, t.key, to))} />{/if}
    </div>
    {#if isOpen}
      <div class="request-body" transition:fold>
        {#if switched}
          <p class="switched-note"><Icon name={MOOD_ICONS[switched.mood]} size={15} /><span>{tr("For now it does something else: {1}.", switched.mood === "no" ? (reasonsOf(ir!, t).find((x) => x.status === (switched.status ?? 500))?.label ?? "") : MOOD_WORDS[switched.mood].label)} <button type="button" class="link" onclick={() => onSwitches(withSwitch(switches, t.key, null))}>{tr("Back to normal")}</button></span></p>
        {/if}
        {#if rules.length === 0}
          {@const rows = shared ? sharedRows(t.api) : null}
          {#if rows !== null}
            <p class="muted">{tr("It answers from the rows of “{1}”, and keeps what the app changes.", rows)} <button type="button" class="link" onclick={() => onShow({ kind: "rows", name: rows })}>{tr("Show the rows")}</button></p>
          {:else if shared}
            <p class="muted">{tr("It answers like every request of {1}.", t.api)}</p>
          {:else}
            {@const made = madeUp(ir!, t)}
            <p class="muted">{tr("Preview made up this answer for you.")} <button type="button" class="link" onclick={() => add(t, made)}>{tr("Change the made-up answer")}</button></p>
            {#if made.body != null}<div class="made-up"><DataForm label={tr("Made-up answer")} value={made.body} fixed /></div>{/if}
          {/if}
        {:else}
          <ol class="server-cases">
            {#each rules as rule, i (i)}
              {@const above = hiddenBy(rules, i)}
              <ServerCase
                ir={ir!}
                target={t}
                {rule}
                behind={above >= 0 ? rules[above]!.name || whenWords(rules[above]!) : null}
                answered={lastCall?.rule !== undefined && lastCall.rule.scenario === now && lastCall.rule.key === t.key && lastCall.rule.index === i}
                open={openCase === i}
                first={i === 0}
                last={i === rules.length - 1}
                canUseNext={running}
                onToggle={() => (openCase = openCase === i ? null : i)}
                findings={findingsOf(t.key, i)}
                onRule={(r, typing) => setRules(t, rules.map((x, n) => (n === i ? r : x)), typing)}
                onFix={mend}
                onMove={(by) => move(t, rules, i, by)}
                onCopy={() => { setRules(t, [...rules.slice(0, i + 1), structuredClone($state.snapshot(rule)) as Rule, ...rules.slice(i + 1)]); openCase = i + 1; }}
                onDelete={() => { openCase = null; gone(withRules(file!, now, t.key, rules.filter((_, n) => n !== i)), tr("Deleted the case “{1}”.", rule.name || whenWords(rule))); }}
                onNext={() => { onNext(t.key, rule); say(tr("The next call of {1} gets this answer.", t.key)); }}
              />
            {/each}
          </ol>
          {#if t.endpoint && leavesGaps(file!, now, t)}
            <p class="case-gap"><Icon name="warning" size={14} /><span>{tr("Calls that fit none of these get no answer.")} <button type="button" class="link" onclick={() => { openCase = rules.length; setRules(t, [...rules, madeUp(ir!, t)]); }}>{tr("Answer all the others")}</button></span></p>
          {/if}
        {/if}
        <div class="request-tools">
          {#if t.endpoint && !isStream(t)}<button type="button" class="btn small" aria-expanded={below === "try"} onclick={() => (below = below === "try" ? null : "try")}><Icon name="play" size={13} />{tr("Try it")}</button>{/if}
          {#if last}<button type="button" class="btn small" aria-expanded={below === "last"} onclick={() => (below = below === "last" ? null : "last")}><Icon name="clock" size={13} />{tr("Last call")}</button>{/if}
          <PopButton label={tr("Add a case to {1}", t.key)} title={tr("An answer for certain calls, or a problem to try")} kind="btn small" panel="ready-panel" maxHeight={460} bind:open={() => adding === t.key, (on) => (adding = on ? t.key : null)}>
            {#snippet button()}<Icon name="plus" size={13} />{tr("Another answer")}{/snippet}
            <h3 class="pop-h">{tr("What should the server do?")}</h3>
            {#each isStream(t) ? [{ id: "ok", label: tr("Other messages"), help: tr("For certain calls, or all of them"), rule: madeUp(ir!, t) }, ...readyCases(ir!, t).filter((r) => r.rule.fault)] : readyCases(ir!, t) as r (r.id)}
              <button type="button" class="ready" onclick={() => add(t, r.rule)}><strong>{r.label}</strong><span class="muted">{r.help}</span></button>
            {/each}
          </PopButton>
        </div>
        {#if below === "try" && t.endpoint}
          <div transition:fold><TryRequest ir={ir!} file={file!} scenario={now} {switches} target={t} onCase={(r) => openAnswer(r.call, t.key)} /></div>
        {:else if below === "last" && last}
          <div transition:fold><CallDetails call={last} narrow onCase={() => openAnswer(last, t.key)} /></div>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="server-setup" class:text={asText} aria-label={part === "data" ? tr("Data") : tr("Servers")} tabindex="-1" bind:this={root} onkeydown={keys}>
  <div class="servers-bar">
    <span class="servers-file" title={source.unsaved ? tr("{1} has changes that are not saved", fileName) : fileName}><span class="servers-name">{fileName}</span>{#if source.unsaved}<span class="dirty" aria-label={tr("Not saved")}>●</span>{/if}</span>
    <span class="spacer"></span>
    <button type="button" class="icon-btn small" aria-label={tr("Undo in the servers")} title={tr("Undo in the servers")} disabled={!source.canUndo} onclick={() => undo(false)}><Icon name="undo" size={14} /></button>
    <button type="button" class="icon-btn small" aria-label={tr("Redo in the servers")} title={tr("Redo in the servers")} disabled={!source.canRedo} onclick={() => undo(true)}><Icon name="redo" size={14} /></button>
    <button type="button" class="icon-btn small" aria-pressed={asText} aria-label={tr("As text")} title={asText ? tr("Back to the forms") : tr("Show {1} as text", fileName)} onclick={() => (asText = !asText)}><Icon name="code" size={15} /></button>
    <button type="button" class="btn small" disabled={!parsed.ok || !canSave || !source.canSave} title={canSave ? tr("Save {1} next to the app", fileName) : tr("Saving next to the source needs the desktop app")} onclick={() => void save()}>{tr("Save")}</button>
  </div>
  {#if source.conflict !== null}
    <div class="servers-conflict" role="alert">
      <p>{tr("{1} changed on disk since you opened it.", fileName)}</p>
      <button type="button" class="btn small" onclick={() => { note = null; onLoadTheirs(); }}>{tr("Load it")}</button>
      <button type="button" class="btn small" onclick={async () => say((await onKeepMine()) ?? tr("Saved {1}", fileName))}>{tr("Keep mine")}</button>
    </div>
  {/if}
  {#if note}<p class="servers-note" role="status" transition:fold>{note.text}{#if note.undo && source.canUndo}{" "}<button type="button" class="link" onclick={() => undo(false)}>{tr("Undo")}</button>{/if}</p>{/if}
  {#if !asText}<ServerFindings {findings} onShow={(f) => onShow(f.spot)} onFix={mend} />{/if}
{#if asText}
  <ScenarioEditor text={source.text} {parsed} canSave={canSave} onText={(t) => onEdit(t, true)} />
{:else}
    {#if part === "servers"}<header>
      {#if naming}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="scenario-name" autofocus value={now} aria-label={tr("Name of the scenario")} onblur={(e) => naming && rename(e.currentTarget.value)} onkeydown={(e) => { if (e.key === "Enter") rename(e.currentTarget.value); else if (e.key === "Escape") naming = false; }} />
      {:else}
        <select class="scenario-pick" aria-label={tr("Scenario in use")} title={tr("A scenario says how all servers behave")} value={now} disabled={!file} onchange={(e) => onScenario(e.currentTarget.value)}>
          {#each names as n (n)}<option value={n}>{n}</option>{/each}
        </select>
      {/if}
      <PopButton label={tr("Add a scenario")} title={tr("Add a scenario, such as “server is off”")} kind="icon-btn small" panel="ready-panel" disabled={!file || !ir} bind:open={addingScenario}>
        {#snippet button()}<Icon name="plus" size={15} />{/snippet}
        <h3 class="pop-h">{tr("Add a scenario")}</h3>
        {#each READY_SCENARIOS as k (k)}
          <button type="button" class="ready" onclick={() => addScenario(k)}><strong>{SCENARIO_WORDS[k].label}</strong><span class="muted">{SCENARIO_WORDS[k].help}</span></button>
        {/each}
      </PopButton>
      <button type="button" class="icon-btn small" aria-label={tr("Rename the scenario")} title={tr("Rename the scenario")} disabled={!file} onclick={() => (naming = true)}><Icon name="pencil" size={14} /></button>
      <button type="button" class="icon-btn small" aria-label={tr("Delete the scenario")} title={names.length < 2 ? tr("One scenario has to stay") : tr("Delete the scenario")} disabled={names.length < 2} onclick={removeScenario}><Icon name="trash" size={14} /></button>
    </header>{/if}
    {#if !parsed.ok}
      <p class="error" role="alert">{tr("{1} has errors: {2}", fileName, mistakeWords(parsed.mistakes[0]!))} <button type="button" class="link" onclick={() => (asText = true)}>{tr("Show it as text")}</button></p>
    {:else if !ir}
      <p class="muted">{tr("The servers show here once the app has no errors.")}</p>
    {:else if part === "data"}
      <DataSetup {ir} file={file!} scenario={now} {dataNow} {focus} onPut={put} {onReset} onNote={say} />
    {:else if ir.apis.length === 0}
      <p class="muted">{tr("This app does not talk to a server yet. Add a connection in the outline, and its requests show here.")}</p>
    {:else}
      {#if switchedNow > 0}
        <p class="switched-note" role="status" transition:fold><Icon name="sliders" size={15} /><span>{switchedNow === 1 ? tr("1 request does something else for now.") : tr("{1} requests do something else for now.", switchedNow)} <button type="button" class="link" onclick={() => onSwitches({})}>{tr("Put all back")}</button></span></p>
      {/if}
      {#each resources as r (r.keys[0])}
        <RealServerOffer resource={r} onTurnOn={() => { put(withResource(ir!, file!, now, r)); say(tr("The rows of “{1}” are under Data.", r.name), true); }} />
      {/each}
      {#each ir.apis as api (api.name)}
        {@const every = allOf(api.name)}
        {@const all = serverSwitch(ir, switches, api.name)}
        <h4><Icon name="server" size={15} /><span>{api.name}</span><span class="spacer"></span>{#if api.endpoints.length > 1}<MoodPick name={api.name} moods={["works", "no", "slow", "off"]} now={all} reasons={reasonsOf(ir, targetsOf(api)[0]!).filter((x) => [500, 401, 403].includes(x.status))} cannot={cannotSwitch} onPick={(to) => onSwitches(withServerSwitch(ir!, switches, api.name, to))} />{/if}</h4>
        <ul class="server-requests">
          {#if rulesOf(file!, now, every.key).length > 0}{@render request(every)}{/if}
          {#each targetsOf(api) as t (t.key)}{@render request(t)}{/each}
        </ul>
      {/each}
    {/if}
{/if}
</section>
