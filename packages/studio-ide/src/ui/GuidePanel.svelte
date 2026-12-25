<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { untrack } from "svelte";
  import {
    currentStep,
    guideById,
    loadTicked,
    saveTicked,
    stepsDone,
    type Guide,
    type GuideAction,
    type GuideContext,
  } from "../model/guides.js";
  import Icon from "./Icon.svelte";
  import Spotlight from "./Spotlight.svelte";

  /**
   * A step-by-step guide beside the work (A-34): not modal, so the author follows along in the
   * real panes. Steps tick themselves off when the app shows they are done, or by hand.
   */
  interface Props {
    guide: Guide;
    ctx: GuideContext;
    onAction: (a: GuideAction) => void;
    onClose: () => void;
    /** Opens another guide, offered at the end. */
    onGuide?: (id: string) => void;
  }

  let { guide, ctx, onAction, onClose, onGuide }: Props = $props();
  const uid = $props.id();

  let ticked = $state.raw<Set<string>>(untrack(() => loadTicked(guide.id)));
  let collapsed = $state(false);
  const done = $derived(stepsDone(guide, ctx, ticked));
  const doneCount = $derived(done.filter(Boolean).length);
  const allDone = $derived(doneCount === guide.steps.length);
  let viewing = $state(untrack(() => currentStep(stepsDone(guide, ctx, ticked))));

  // Move on by itself when the step being read gets done (by the app or by hand).
  let wasDone = untrack(() => done[viewing] ?? false);
  $effect(() => {
    const now = done[viewing] ?? false;
    if (now && !wasDone) {
      const next = done.findIndex((d, i) => !d && i > viewing);
      if (next !== -1) viewing = next;
    }
    wasDone = done[viewing] ?? false;
  });

  function setTick(id: string, on: boolean): void {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    ticked = next;
    saveTicked(guide.id, next);
  }

  function restart(): void {
    ticked = new Set();
    saveTicked(guide.id, ticked);
    viewing = 0;
  }

  const step = $derived(guide.steps[viewing]!);
  /** Where to click next; nothing once the step is done or while the author folds the guide. */
  const point = $derived(!collapsed && !done[viewing] ? (step.point ?? []) : []);
  const nextGuide = $derived(guide.after ? guideById(guide.after.next) : undefined);
  const autoDone = $derived(!ticked.has(step.id) && done[viewing]);
</script>

<aside class="guide-panel" class:collapsed class:easy={guide.easy} aria-labelledby="{uid}-title">
  <header class="guide-head">
    <span class="guide-kicker">{tr("Guide · {1} of {2}", doneCount, guide.steps.length)}</span>
    <h3 id="{uid}-title">{guide.title}</h3>
    <div class="guide-tools">
      <button class="icon-btn small" aria-label={collapsed ? tr("Expand the guide") : tr("Collapse the guide")} aria-expanded={!collapsed} onclick={() => (collapsed = !collapsed)}>
        <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={14} />
      </button>
      <button class="icon-btn small" aria-label={tr("Close the guide")} title={tr("Close the guide (progress is kept)")} onclick={onClose}><Icon name="close" size={14} /></button>
    </div>
    <div class="guide-progress" role="progressbar" aria-label={tr("Guide progress")} aria-valuemin={0} aria-valuemax={guide.steps.length} aria-valuenow={doneCount}>
      <span style:width="{(doneCount / guide.steps.length) * 100}%"></span>
    </div>
  </header>
  {#if !collapsed}
    <ol class="guide-steps">
      {#each guide.steps as s, i (s.id)}
        <li class:current={i === viewing} class:done={done[i]}>
          <button class="guide-step-btn" aria-current={i === viewing ? "step" : undefined} onclick={() => (viewing = i)}>
            <span class="guide-check" aria-hidden="true">{#if done[i]}<Icon name="check" size={11} />{:else}{i + 1}{/if}</span>
            <span>{s.title}</span>
            {#if done[i]}<span class="visually-hidden">{tr("(done)")}</span>{/if}
          </button>
          {#if i === viewing}
            <div class="guide-body">
              {#each s.body as para, j (j)}<p>{para}</p>{/each}
              <div class="guide-actions">
                {#if s.action}
                  <button class="btn small primary" onclick={() => s.action && onAction(s.action.run)}>{s.action.label}</button>
                {/if}
                {#if autoDone}
                  <span class="hint guide-auto"><Icon name="check" size={12} /> {tr("Done")}</span>
                {:else if guide.easy}
                  <button class="link-btn" onclick={() => setTick(s.id, true)}>{tr("Skip this step")}</button>
                {:else}
                  <button class="btn small" aria-pressed={ticked.has(s.id)} onclick={() => setTick(s.id, !ticked.has(s.id))}>
                    {ticked.has(s.id) ? tr("Mark as not done") : tr("Mark as done")}
                  </button>
                {/if}
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ol>
    {#if !guide.easy || allDone}<footer class="guide-foot">
      {#if allDone && guide.after}
        <div class="guide-after" role="status">
          <span class="guide-cheer" aria-hidden="true"><Icon name="check" size={18} /></span>
          <p>{guide.after.text}</p>
          <div class="guide-actions">
            <button class="btn small primary" onclick={onClose}>{tr("Finish")}</button>
            {#if nextGuide && onGuide}<button class="btn small" onclick={() => onGuide(nextGuide.id)}>{nextGuide.title}</button>{/if}
          </div>
        </div>
      {:else if allDone}
        <span class="guide-finished" role="status"><Icon name="check" size={14} /> {tr("All steps done")}</span>
        <button class="link-btn" onclick={restart}>{tr("Start over")}</button>
      {:else}
        <button class="btn small" disabled={viewing === 0} onclick={() => viewing--}>{tr("Back")}</button>
        <span class="spacer"></span>
        <button class="btn small" disabled={viewing === guide.steps.length - 1} onclick={() => viewing++}>{tr("Next step")}</button>
      {/if}
    </footer>{/if}
  {/if}
</aside>

{#if point.length}<Spotlight {point} />{/if}

<span class="visually-hidden" aria-live="polite">{step.title}{done[viewing] ? ` ${tr("(done)")}` : ""}</span>
