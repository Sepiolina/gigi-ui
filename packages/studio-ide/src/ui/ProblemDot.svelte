<script lang="ts">
  import { countLabel, countOf } from "../model/problems.js";
  import HelpLine from "./HelpLine.svelte";
  import Icon from "./Icon.svelte";
  import { getProblemsCtx } from "./problems-ctx.js";

  interface Props {
    /** Node path the problems were placed on. */
    path: string;
    /** What the node is, for the label (`Button #sign_in`). */
    what?: string;
  }

  let { path, what = "this" }: Props = $props();
  const ctx = getProblemsCtx();
  const uid = $props.id();
  const list = $derived(ctx?.placed.byPath.get(path) ?? []);
  const count = $derived(countOf(list));
  let open = $state(false);
  let root = $state<HTMLElement | undefined>(undefined);

  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  });

  /** Fixed position, so scrolling panes and the canvas edge never clip the messages. */
  let at = $state<{ left: number; top: number } | null>(null);

  function toggle(e: MouseEvent): void {
    e.stopPropagation();
    open = !open;
    if (open) {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const width = 340;
      const left = Math.max(8, Math.min(r.left - 8, window.innerWidth - width - 8));
      at = { left, top: r.bottom + 6 };
    }
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      open = false;
      root?.querySelector<HTMLElement>(".problem-dot")?.focus();
    }
  }
</script>

{#if list.length > 0}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <span class="problem-anchor" bind:this={root} onkeydown={onKeydown} onclick={(e) => e.stopPropagation()} onpointerdown={(e) => e.stopPropagation()}>
    <button
      class="problem-dot"
      class:warn={count.errors === 0}
      aria-label="{countLabel(count)} in {what}"
      aria-expanded={open}
      aria-controls="{uid}-pop"
      title={list[0]?.message}
      onclick={toggle}
    >{list.length > 1 ? list.length : ""}</button>
    {#if open}
      <div id="{uid}-pop" class="problem-pop" style:left={at ? `${at.left}px` : undefined} style:top={at ? `${at.top}px` : undefined} role="group" aria-label="Problems in {what}">
        {#each list as d (d.id)}
          <div class="problem-entry sev-{d.severity}">
            <p class="problem-msg"><Icon name={d.severity === "warning" ? "warning" : "error"} size={13} /> <span>{d.message}</span> <span class="code">{d.code}</span></p>
            {#if d.help}<p class="problem-help"><HelpLine text={d.help} /></p>{/if}
            <div class="problem-actions">
              {#each d.fixits ?? [] as fix, i (i)}
                <button class="btn small primary" onclick={() => { open = false; ctx?.fix(d, i); }}><Icon name="sparkle" size={12} /> {fix}</button>
              {/each}
              <button class="btn small" onclick={() => { open = false; ctx?.reveal(d); }}>Show in code</button>
              {#if ctx?.canAskHelper?.(d)}
                <button class="btn small" onclick={() => { open = false; ctx?.askHelper?.(d); }}><Icon name="sparkle" size={12} /> Fix with helper</button>
              {/if}
              {#if d.code !== "syntax" && ctx?.explain}
                <button class="btn small" onclick={() => { open = false; ctx?.explain?.(d); }}>What does this mean?</button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </span>
{/if}
