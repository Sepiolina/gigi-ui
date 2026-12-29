<script lang="ts">
  import type { FlowStepInfo } from "@gembarq/runtime-core";
  import { onDestroy } from "svelte";
  import WidgetIcon from "./WidgetIcon.svelte";

  /** Accessible custom Listbox/Combobox replacement for native `<select>` (no OS chevron crowding). */
  interface SelectOption {
    readonly value: string;
    readonly label: string;
  }

  interface Props {
    id: number;
    labelId?: string | undefined;
    ariaLabel?: string | undefined;
    options: readonly SelectOption[];
    value: string;
    disabled: boolean;
    motion?: string | undefined;
    flow: FlowStepInfo | null;
    hintId?: string | undefined;
    hasHint: boolean;
    focusEl?: HTMLElement | undefined;
    onFocus?: (() => void) | undefined;
    onSelect: (value: string) => void;
    onConfirm: (ev: KeyboardEvent, value: string) => void;
    onBack: (ev: KeyboardEvent) => void;
  }

  let {
    id,
    labelId,
    ariaLabel,
    options,
    value,
    disabled,
    motion,
    flow,
    hintId,
    hasHint,
    focusEl = $bindable(undefined),
    onFocus,
    onSelect,
    onConfirm,
    onBack,
  }: Props = $props();

  let wrapEl = $state<HTMLDivElement | undefined>(undefined);
  let open = $state(false);
  let activeIndex = $state(-1);
  let typed = "";
  let typeTimer: ReturnType<typeof setTimeout> | undefined;

  const listId = $derived(`gembarq-select-list-${id}`);
  const optionId = (idx: number) => `gembarq-select-opt-${id}-${idx}`;
  const selectedIndex = $derived(options.findIndex((o) => o.value === value));
  const selectedLabel = $derived(options[selectedIndex]?.label ?? value);

  onDestroy(() => {
    if (typeTimer) clearTimeout(typeTimer);
  });

  function openList(): void {
    if (disabled || options.length === 0) return;
    open = true;
    activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
  }

  function closeList(): void {
    open = false;
    activeIndex = -1;
  }

  function toggleList(): void {
    if (open) closeList();
    else openList();
  }

  function choose(next: string): void {
    closeList();
    if (next !== value) onSelect(next);
    focusEl?.focus();
  }

  function moveActive(delta: number): void {
    if (options.length === 0) return;
    const start = activeIndex >= 0 ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;
    activeIndex = (start + delta + options.length) % options.length;
  }

  function handleTypeahead(ch: string): void {
    typed += ch.toLowerCase();
    if (typeTimer) clearTimeout(typeTimer);
    typeTimer = setTimeout(() => (typed = ""), 500);
    const match = options.findIndex((o) => o.label.toLowerCase().startsWith(typed));
    if (match < 0) return;
    if (open) activeIndex = match;
    else {
      const opt = options[match]!;
      if (opt.value !== value) onSelect(opt.value);
    }
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (disabled) return;
    if (!open) {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === " ") {
        ev.preventDefault();
        openList();
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        onConfirm(ev, value);
      } else if (ev.key === "Backspace" && flow) {
        onBack(ev);
      } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        handleTypeahead(ev.key);
      }
      return;
    }

    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeList();
    } else if (ev.key === "ArrowDown") {
      ev.preventDefault();
      moveActive(1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      moveActive(-1);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      activeIndex = options.length > 0 ? 0 : -1;
    } else if (ev.key === "End") {
      ev.preventDefault();
      activeIndex = options.length - 1;
    } else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      const opt = options[activeIndex];
      if (opt) choose(opt.value);
      else closeList();
    } else if (ev.key === "Tab") {
      closeList();
    } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      handleTypeahead(ev.key);
    }
  }

  $effect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent): void => {
      if (!wrapEl?.contains(e.target as Node)) closeList();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  });

  $effect(() => {
    if (disabled && open) closeList();
  });
</script>

<div class="gembarq-select" bind:this={wrapEl} data-motion={motion && motion !== "normal" ? motion : undefined}>
  <button
    bind:this={focusEl}
    type="button"
    role="combobox"
    class="gembarq-input gembarq-select-trigger"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    aria-labelledby={labelId}
    aria-label={labelId ? undefined : ariaLabel}
    aria-describedby={hasHint ? hintId : undefined}
    aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
    data-value={value}
    {disabled}
    onfocus={onFocus}
    onclick={toggleList}
    onkeydown={onKeydown}
  >
    <span class="gembarq-select-value">{selectedLabel}</span>
    <span class="gembarq-select-chevron" data-open={open || undefined} aria-hidden="true">
      <svg
        class="gembarq-select-chevron-svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.85"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
      ><path d="m6 9 6 6 6-6" /></svg>
    </span>
  </button>

  <ul
    id={listId}
    role="listbox"
    class="gembarq-select-list"
    data-open={open || undefined}
    aria-labelledby={labelId}
    aria-hidden={!open || undefined}
    inert={!open}
  >
    {#each options as opt, i (opt.value)}
      {@const selected = opt.value === value}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id={optionId(i)}
        role="option"
        class="gembarq-select-option"
        aria-selected={selected}
        data-active={i === activeIndex || undefined}
        onpointerenter={() => (activeIndex = i)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => choose(opt.value)}
      >
        <span class="gembarq-select-check" aria-hidden="true">
          {#if selected}<WidgetIcon name="check" />{/if}
        </span>
        <span class="gembarq-select-opt-label">{opt.label}</span>
      </li>
    {/each}
  </ul>
</div>
