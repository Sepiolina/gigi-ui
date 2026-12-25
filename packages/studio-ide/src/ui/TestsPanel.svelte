<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import type { AppTest } from "@gembarq/ir-types/edit";
  import type { RawTest } from "../apptest/file.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";
  import type { TestBench } from "./test-bench.svelte.js";

  /**
   * The tests of the app next to Preview (A-66): what each one does in plain words, whether it
   * passed, and why not. Recording is in `RecordBar.svelte`.
   */
  interface Props {
    bench: TestBench;
    /** The text of the app now; results of another one are marked as old. */
    version: number;
    /** Why a test cannot be recorded now, or `null`. */
    cannotRecord: string | null;
    onRun: (only?: string) => void;
    onRecord: () => void;
    /** Shows this test's steps, such as the one just saved. */
    open?: string | null;
  }

  let { bench, version, cannotRecord, onRun, onRecord, open = $bindable(null) }: Props = $props();

  let renaming = $state<{ from: string; to: string } | null>(null);
  let problem = $state<string | null>(null);
  let deleted = $state.raw<{ readonly test: RawTest; readonly index: number } | null>(null);

  const done = $derived(bench.tests.filter((t) => bench.results[t.name]));
  const failed = $derived(done.filter((t) => !bench.results[t.name]!.ok).length);
  const old = $derived(done.length > 0 && bench.ranVersion !== version);
  const summary = $derived(
    bench.running ? tr("{1} of {2} done", done.length, bench.tests.length) : failed > 0 ? tr("{1} of {2} failed", failed, done.length) : done.length === 1 ? tr("It passed") : tr("All {1} passed", done.length),
  );

  async function rename(): Promise<void> {
    const r = renaming;
    if (!r) return;
    const to = r.to.trim();
    if (to === r.from || to === "") return void (renaming = null);
    if (bench.taken(to)) return void (problem = tr("Another test is called “{1}”.", to));
    renaming = null;
    problem = await bench.rename(r.from, to);
    if (problem === null && open === r.from) open = to;
  }

  async function remove(t: AppTest): Promise<void> {
    const res = await bench.remove(t.name);
    problem = typeof res === "string" ? res : null;
    deleted = typeof res === "string" ? null : res;
  }

  async function undo(): Promise<void> {
    const d = deleted;
    deleted = null;
    if (d) problem = await bench.put(d.test, d.index);
  }

  const focus = (el: HTMLInputElement): void => el.select();
</script>

<section class="tests-panel" aria-label={tr("Tests")}>
  {#if bench.tests.length === 0 && bench.errors.length === 0}
    {#if bench.loaded}
      <div class="tests-empty">
        <span class="empty-icon" aria-hidden="true"><Icon name="check" size={24} /></span>
        <p class="empty-title">{tr("No tests yet")}</p>
        <p class="muted">{tr("Use your app once while Studio watches. After every change, one press then shows whether it still works.")}</p>
        <button class="btn primary" data-guide="record-test" onclick={onRecord} disabled={cannotRecord !== null} title={cannotRecord ?? undefined}><Icon name="record" size={14} />{tr("Record a test")}</button>
      </div>
    {/if}
  {:else}
    <div class="tests-bar">
      <button class="btn primary" onclick={() => onRun()} disabled={bench.running || bench.tests.length === 0}><Icon name="play" size={14} />{bench.running ? tr("Running…") : tr("Run all tests")}</button>
      <button class="btn" onclick={onRecord} disabled={cannotRecord !== null || bench.broken} title={cannotRecord ?? tr("Use your app while Studio writes down the steps")}><Icon name="record" size={14} />{tr("Record")}</button>
    </div>
    {#if done.length > 0 || bench.running}
      <p class="tests-summary" class:bad={failed > 0} class:good={failed === 0 && !bench.running && !old} role="status">
        {summary}{#if old && !bench.running}<span class="muted"> {tr("· before your last change")}</span>{/if}
      </p>
    {/if}
  {/if}

  {#if bench.errors.length > 0}
    <div class="tests-errors" role="alert">
      <p>{bench.broken ? tr("{1} has a mistake:", bench.fileName) : tr("The tests did not run:")}</p>
      <ul>{#each bench.errors.slice(0, 6) as e, i (i)}<li>{e}</li>{/each}</ul>
      {#if bench.broken}<button class="btn" onclick={() => void bench.load()}>{tr("Read it again")}</button>{/if}
    </div>
  {/if}
  {#if problem}<p class="tests-errors" role="alert">{problem}</p>{/if}
  {#if deleted}
    <p class="tests-undo" role="status" transition:fold>{tr("“{1}” is deleted.", deleted.test.name)} <button class="link" onclick={() => void undo()}>{tr("Undo")}</button></p>
  {/if}

  <ul class="tests-list">
    {#each bench.tests as t (t.name)}
      {@const r = bench.results[t.name]}
      {@const shown = open === t.name}
      <li class="test" class:shown data-state={!r ? "new" : r.ok ? "passed" : "failed"} class:old>
        <div class="test-head">
          {#if renaming?.from === t.name}
            <input aria-label={tr("Name of the test")} bind:value={renaming.to} use:focus onblur={() => void rename()} onkeydown={(e) => { if (e.key === "Enter") void rename(); if (e.key === "Escape") { e.stopPropagation(); renaming = null; } }} />
          {:else}
            <button class="test-name" aria-expanded={shown} onclick={() => (open = shown ? null : t.name)}>
              <span class="test-mark" aria-label={!r ? tr("Not run yet") : r.ok ? tr("Passed") : tr("Failed")} role="img">{#if r}<Icon name={r.ok ? "check" : "close"} size={13} />{/if}</span>
              <span class="test-title">{t.name}</span>
              <Icon name="chevron-right" size={14} />
            </button>
          {/if}
        </div>
        {#if shown}
          <div class="test-body" transition:fold>
            {#if t.about}<p class="muted">{t.about}</p>{/if}
            {#if t.scenario}<p class="muted">{tr("Servers answer as in “{1}”.", t.scenario)}</p>{/if}
            <ol class="steps">
              {#each t.steps as s, i (i)}
                {@const did = r?.steps[i]}
                <li class:check={s.check} data-state={did?.state ?? "new"}>
                  <span class="step-words">{s.words}</span>
                  {#if did?.message}<span class="step-why">{message(did.message)}</span>{/if}
                </li>
              {/each}
            </ol>
            {#if r?.problem}<p class="step-why">{r.problem}</p>{/if}
            {#if r && !r.ok && r.shown?.length}
              <details class="test-shown"><summary>{tr("What was on the screen {1}", r.screen ?? "")}</summary><p>{r.shown.slice(0, 40).join(" · ")}</p></details>
            {/if}
            <div class="test-tools">
              <button class="btn" onclick={() => onRun(t.name)} disabled={bench.running}><Icon name="play" size={13} />{tr("Run")}</button>
              {#if bench.canSave}
                <button class="btn" onclick={() => (renaming = { from: t.name, to: t.name })}>{tr("Rename")}</button>
                <button class="btn" onclick={() => void remove(t)}>{tr("Delete")}</button>
              {/if}
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if bench.tests.length > 0}
    <p class="hint">{tr("Kept in {1}, next to the app.", bench.fileName)}</p>
  {/if}
</section>
