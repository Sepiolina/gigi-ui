<script lang="ts">
  /**
   * The made-up servers of the app (A-72): for each request the cases that answer it, ready-made
   * problems to try, scenarios, and rows that stay changed. Every change reaches the running app at
   * once. The same file as text (`ScenarioEditor`) is one press away.
   */
  import type { IrApp } from "@gembarq/ir-types";
  import { parseScenarioFile, type MockRulePlace, type MockScenarioFile } from "@gembarq/mock-sim";
  import { tr } from "../i18n/index.js";
  import { fileText, hiddenBy, isStream, leavesGaps, madeUp, pathOf, READY_SCENARIOS, readyCases, renamed, resourcesOf, rulesOf, SCENARIO_WORDS, targetsOf, whenWords, withCase, withCollection, withResource, withRules, withScenario, withoutScenario, type ReadyScenario, type Rule, type Target } from "../model/made-up-server.js";
  import type { CallDetail } from "../preview/call-detail.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";
  import PopButton from "./PopButton.svelte";
  import RowsTable from "./RowsTable.svelte";
  import ScenarioEditor from "./ScenarioEditor.svelte";
  import ServerCase from "./ServerCase.svelte";

  interface Props {
    /** The app as last built; `null` while it does not build. */
    ir: IrApp | null;
    text: string;
    fileName: string;
    canSave: boolean;
    dirty: boolean;
    /** The app plays. */
    running: boolean;
    /** The scenario in use (bindable through `onScenario`). */
    scenario: string | null;
    /** Calls since the start, newest last. */
    calls: readonly CallDetail[];
    /** A case or request to open, asked for from the Timeline. */
    focus: MockRulePlace | null;
    onText: (text: string) => void;
    onApply: (file: MockScenarioFile) => void;
    onScenario: (name: string) => void;
    onNext: (endpoint: string, rule: Rule) => void;
    onSave: () => Promise<string | null>;
  }

  let { ir, text, fileName, canSave, dirty, running, scenario, calls, focus, onText, onApply, onScenario, onNext, onSave }: Props = $props();

  let asText = $state(false);
  let openKey = $state<string | null>(null);
  let openCase = $state<number | null>(null);
  let note = $state<string | null>(null);
  let naming = $state(false);
  let addingScenario = $state(false);
  /** Request whose list of ready-made cases is open. */
  let adding = $state<string | null>(null);

  const parsed = $derived(parseScenarioFile(text));
  const file = $derived(parsed.ok ? parsed.file : null);
  const names = $derived(file ? Object.keys(file.scenarios) : []);
  const now = $derived(scenario !== null && names.includes(scenario) ? scenario : (names[0] ?? ""));
  const resources = $derived(ir && file ? resourcesOf(ir, file, now) : []);
  const lastCall = $derived(calls.at(-1) ?? null);
  const lastOf = (key: string): CallDetail | undefined => [...calls].reverse().find((c) => c.name === key);

  $effect(() => {
    if (!focus) return;
    asText = false;
    openKey = focus.key;
    openCase = focus.index;
  });

  let soon: ReturnType<typeof setTimeout> | undefined;
  /** Writes the file and gives it to the app, once typing pauses unless `at` once. */
  function put(next: MockScenarioFile, at: "soon" | "now" = "soon"): void {
    note = null;
    onText(fileText(next));
    clearTimeout(soon);
    if (at === "now") onApply(next);
    else soon = setTimeout(() => onApply(next), 250);
  }

  const allOf = (api: string): Target => ({ key: `${api}.*`, api, endpoint: null });

  function setRules(t: Target, rules: readonly Rule[]): void {
    if (file) put(withRules(file, now, t.key, rules));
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
    put(made.file, "now");
    onScenario(made.name);
  }

  function rename(to: string): void {
    naming = false;
    if (!file || to.trim() === now) return;
    const next = renamed(file, now, to);
    if (!next) {
      note = tr("There is already a scenario with this name.");
      return;
    }
    put(next, "now");
    onScenario(to.trim());
  }

  function removeScenario(): void {
    if (!file || names.length < 2) return;
    const next = withoutScenario(file, now);
    put(next, "now");
    onScenario(Object.keys(next.scenarios)[0]!);
  }

  async function save(): Promise<void> {
    note = (await onSave()) ?? tr("Saved {1}", fileName);
  }

  function togglesRequest(key: string): void {
    openKey = openKey === key ? null : key;
    openCase = null;
  }
</script>

{#snippet request(t: Target)}
  {@const rules = rulesOf(file!, now, t.key)}
  {@const shared = t.endpoint && rules.length === 0 && [`${t.api}.*`, "*"].some((k) => rulesOf(file!, now, k).length > 0)}
  {@const last = lastOf(t.key)}
  {@const isOpen = openKey === t.key}
  <li class="server-request" class:open={isOpen}>
    <div class="request-line">
      <button type="button" class="request-head" aria-expanded={isOpen} onclick={() => togglesRequest(t.key)}>
        <Icon name="chevron-right" size={13} />
        {#if t.endpoint}<span class="method m-{t.endpoint.method.toLowerCase()}">{t.endpoint.method}</span>{/if}
        <strong>{t.endpoint ? t.endpoint.name : tr("Every request")}</strong>
        {#if t.endpoint}<code>{pathOf(t.endpoint)}</code>{/if}
        <span class="spacer"></span>
        {#if last}<span class="request-last" class:bad={typeof last.status !== "number" || last.status >= 400} title={tr("The last call got this")}>{last.status}</span>{/if}
        <span class="muted request-count">{rules.length > 0 ? (rules.length === 1 ? tr("1 case") : tr("{1} cases", rules.length)) : shared ? tr("as every request") : tr("made up")}</span>
      </button>
      <PopButton label={tr("Add a case to {1}", t.key)} title={tr("Add a case: an answer or a problem")} kind="icon-btn small" panel="ready-panel" maxHeight={460} bind:open={() => adding === t.key, (on) => (adding = on ? t.key : null)}>
        {#snippet button()}<Icon name="plus" size={15} />{/snippet}
        <h3 class="pop-h">{tr("What should the server do?")}</h3>
        {#each isStream(t) ? [{ id: "ok", label: tr("Other messages"), help: tr("For certain calls, or all of them"), rule: madeUp(ir!, t) }, ...readyCases(ir!, t).filter((r) => r.rule.fault)] : readyCases(ir!, t) as r (r.id)}
          <button type="button" class="ready" onclick={() => add(t, r.rule)}><strong>{r.label}</strong><span class="muted">{r.help}</span></button>
        {/each}
      </PopButton>
    </div>
    {#if isOpen}
      <div class="request-body" transition:fold>
        {#if rules.length === 0}
          <p class="muted">{shared ? tr("Answers like every request of {1}. Press + to give it its own case.", t.api) : tr("Preview makes up an answer that fits. Press + to try a problem, or write the answer yourself:")}
            {#if !shared}<button type="button" class="link" onclick={() => add(t, madeUp(ir!, t))}>{tr("Change the made-up answer")}</button>{/if}</p>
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
                onRule={(r) => setRules(t, rules.map((x, n) => (n === i ? r : x)))}
                onMove={(by) => move(t, rules, i, by)}
                onCopy={() => { setRules(t, [...rules.slice(0, i + 1), structuredClone($state.snapshot(rule)) as Rule, ...rules.slice(i + 1)]); openCase = i + 1; }}
                onDelete={() => { openCase = null; setRules(t, rules.filter((_, n) => n !== i)); }}
                onNext={() => { onNext(t.key, rule); note = tr("The next call of {1} gets this answer.", t.key); }}
              />
            {/each}
          </ol>
          {#if t.endpoint && leavesGaps(file!, now, t)}
            <p class="case-gap"><Icon name="warning" size={14} /><span>{tr("Calls that fit none of these get no answer.")} <button type="button" class="link" onclick={() => { openCase = rules.length; setRules(t, [...rules, madeUp(ir!, t)]); }}>{tr("Answer all the others")}</button></span></p>
          {/if}
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#if asText}
  <div class="server-text">
    <button type="button" class="link back" onclick={() => (asText = false)}><Icon name="arrow-left" size={13} />{tr("Back to the forms")}</button>
    <ScenarioEditor {text} {fileName} {canSave} {dirty} {onText} {onApply} {onSave} />
  </div>
{:else}
  <section class="server-setup" aria-label={tr("Servers")}>
    <header>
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
      <span class="spacer"></span>
      <button type="button" class="icon-btn small" aria-label={tr("As text")} title={tr("Show {1} as text", fileName)} onclick={() => (asText = true)}><Icon name="code" size={15} /></button>
      <button type="button" class="btn small" disabled={!parsed.ok || !canSave || !dirty} title={canSave ? tr("Save {1} next to the app", fileName) : tr("Saving next to the source needs the desktop app")} onclick={() => void save()}>{tr("Save")}</button>
    </header>
    {#if note}<p class="hint" role="status">{note}</p>{/if}
    {#if !parsed.ok}
      <p class="error" role="alert">{tr("{1} has errors: {2}", fileName, parsed.errors[0] ?? "")} <button type="button" class="link" onclick={() => (asText = true)}>{tr("Show it as text")}</button></p>
    {:else if !ir}
      <p class="muted">{tr("The servers show here once the app has no errors.")}</p>
    {:else if ir.apis.length === 0}
      <p class="muted">{tr("This app does not talk to a server yet. Add a connection in the outline, and its requests show here.")}</p>
    {:else}
      {#each resources as r (r.keys[0])}
        <div class="server-offer">
          <Icon name="server" size={18} />
          <p><strong>{tr("Act like a real server")}</strong><span class="muted">{tr("What the app adds, changes or deletes in “{1}” is there when it asks again.", r.name)}</span></p>
          <button type="button" class="btn small" onclick={() => file && put(withResource(file, now, r))}>{tr("Turn on")}</button>
        </div>
      {/each}
      {#each ir.apis as api (api.name)}
        {@const every = allOf(api.name)}
        <h4>{api.name}{#if rulesOf(file!, now, every.key).length === 0 && api.endpoints.length > 1}<button type="button" class="link" onclick={() => { openKey = every.key; adding = null; setRules(every, [{ fault: "network" }]); openCase = 0; }} title={tr("One answer for all requests of this server")}>{tr("Break them all")}</button>{/if}</h4>
        <ul class="server-requests">
          {#if rulesOf(file!, now, every.key).length > 0}{@render request(every)}{/if}
          {#each targetsOf(api) as t (t.key)}{@render request(t)}{/each}
        </ul>
      {/each}
      {#each Object.entries(file!.collections ?? {}) as [name, c] (name)}
        <h4>{tr("Rows of “{1}”", name)}<span class="muted">{c.path}</span></h4>
        {#if (c.rows ?? []).length > 0}
          <RowsTable label={tr("Rows of “{1}”", name)} rows={c.rows ?? []} onRows={(rows) => put(withCollection(file!, name, rows))} />
          <p class="hint">{tr("The app starts with these. What it changes is kept until it starts again.")}</p>
        {/if}
      {/each}
    {/if}
  </section>
{/if}
