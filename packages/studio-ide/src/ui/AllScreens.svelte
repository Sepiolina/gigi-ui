<script lang="ts">
  /**
   * The layout on every screen size at once (A-58), each with what does not fit there and a fix.
   * A click on a screen goes on with that one.
   */
  import { tr } from "../i18n/index.js";
  import type { StationView, WidgetView } from "@gembarq/ir-types/edit";
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { checkFit, type FitReport } from "@gembarq/runtime-svelte";
  import { GembarqApp } from "@gembarq/runtime-svelte/svelte";
  import { tick } from "svelte";
  import { ALL_SCREENS, type Breakpoint } from "../model/canvas.js";
  import { fitNotes, fitVerdict, type FitNote } from "../model/fit.js";
  import Icon from "./Icon.svelte";

  interface Props {
    runtime: GembarqRuntime;
    /** Counts the changes of the runtime's values. */
    rev: number;
    station: StationView;
    widgets: ReadonlyMap<number, WidgetView>;
    readOnly: boolean;
    onPick: (screen: Breakpoint) => void;
    onSelect: (screen: Breakpoint, w: WidgetView) => void;
    onFix: (fix: NonNullable<FitNote["fix"]>) => void;
  }

  let { runtime, rev, station, widgets, readOnly, onPick, onSelect, onFix }: Props = $props();

  /** Box each screen is drawn in; all to the same scale would make small ones tiny. */
  const BOX = { width: 340, height: 250 };
  const scaleOf = (s: Breakpoint): number => Math.min(BOX.width / s.width, BOX.height / s.height);

  let frames = $state<Record<string, HTMLElement | undefined>>({});
  let reports = $state.raw<Readonly<Record<string, FitReport>>>({});
  const shown = $derived(
    ALL_SCREENS.map((screen) => {
      const report = reports[screen.id];
      const notes = report ? fitNotes(report, station, widgets, screen) : [];
      return { screen, notes, verdict: report ? fitVerdict(notes, report) : null };
    }),
  );
  const bad = $derived(shown.filter((s) => s.verdict?.ok === false).length);

  $effect(() => {
    void [runtime, rev, widgets];
    let on = true;
    // Two frames: heights that follow the window settle in the first.
    void tick().then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!on) return;
      const next: Record<string, FitReport> = {};
      for (const s of ALL_SCREENS) {
        const root = frames[s.id]?.querySelector<HTMLElement>(".gembarq-root");
        if (root) next[s.id] = checkFit(root);
      }
      reports = next;
    })));
    return () => (on = false);
  });
</script>

<div class="all-screens" role="region" aria-label={tr("All screens")}>
  <p class="as-head" role="status">
    {#if Object.keys(reports).length === 0}{tr("Checking…")}{:else if bad === 0}<Icon name="check" size={14} /> {tr("Everything fits on all {1} screens.", ALL_SCREENS.length)}{:else}<Icon name="warning" size={14} /> {tr("Something does not fit on {1} of {2} screens.", bad, ALL_SCREENS.length)}{/if}
    <span class="muted">{tr("Checked with the texts shown here. Longer ones may need more room.")}</span>
  </p>
  <div class="as-grid">
    {#each shown as { screen: s, notes, verdict } (s.id)}
      {@const k = scaleOf(s)}
      <article class="as-card" class:bad={verdict?.ok === false} aria-label={s.label}>
        <div class="as-shot">
          <div class="as-box" style:width="{s.width * k}px" style:height="{s.height * k}px">
            <div class="frame" inert style:width="{s.width}px" style:height="{s.height}px" style:transform="scale({k})" data-gembarq-window bind:this={frames[s.id]}>
              {#key runtime}<GembarqApp {runtime} designMode={true} />{/key}
            </div>
          </div>
          <button title={tr("Go on with this screen")} aria-label={tr("Go on with {1}", s.label)} onclick={() => onPick(s)}></button>
        </div>
        <h3>{s.label}{#if s.note}<small>{s.note}</small>{/if}</h3>
        {#if verdict}<p class="as-verdict" class:ok={verdict.ok}>{verdict.text}</p>{/if}
        {#if notes.length}
          <ul>
            {#each notes.slice(0, 4) as n (n.widget.node.path)}
              <li>
                <button class="link" onclick={() => onSelect(s, n.widget)}>{n.text}</button>
                {#if n.fix && !readOnly}{@const fix = n.fix}<button class="btn small" onclick={() => onFix(fix)}>{n.fix.label}</button>{/if}
              </li>
            {/each}
            {#if notes.length > 4}<li class="muted">{tr("and {1} more", notes.length - 4)}</li>{/if}
          </ul>
        {/if}
      </article>
    {/each}
  </div>
</div>
