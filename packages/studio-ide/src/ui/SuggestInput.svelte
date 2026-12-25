<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { rankSuggestions, type Suggestion, type SuggestResult } from "../model/complete.js";
  import { floating } from "./floating.js";
  import { pointerMoved } from "./overlays.js";

  /**
   * A one-line field that suggests while typing (A-47), as code editors do: arrow keys choose,
   * Tab or Enter takes the choice, Escape closes the list. With nothing being typed, Enter
   * keeps its usual meaning (save).
   */
  interface Props {
    value: string;
    label: string;
    /** Asks for suggestions with the cursor at `at`. */
    suggest?: ((draft: string, at: number) => SuggestResult | null) | undefined;
    /** Whole sources to offer while the field is empty (used before). */
    recent?: (() => readonly Suggestion[]) | undefined;
    placeholder?: string;
    invalid?: boolean;
    disabled?: boolean;
    /** Opens the list as soon as the field gets the focus. */
    openOnFocus?: boolean;
    onEnter?: () => void;
    onEscape?: () => void;
    onBlur?: () => void;
    el?: HTMLInputElement | undefined;
  }

  let { value = $bindable(), label, suggest, recent, placeholder = "", invalid = false, disabled = false, openOnFocus = false, onEnter, onEscape, onBlur, el = $bindable() }: Props = $props();

  const uid = $props.id();
  let list = $state<Suggestion[]>([]);
  let range = { from: 0, to: 0 };
  let word = $state("");
  let active = $state(0);
  /** The author moved in the list: Enter takes the choice even with nothing typed. */
  let moved = $state(false);
  const open = $derived(list.length > 0);
  const current = $derived(list[active]);

  function refresh(): void {
    const at = el?.selectionStart ?? value.length;
    // One line only: blocks belong in the code view and the pickers.
    const r = suggest?.(value, at);
    const items = (r?.items ?? []).filter((s) => !s.insert.includes("\n"));
    range = r ? { from: r.from, to: r.to } : { from: 0, to: value.length };
    word = r ? value.slice(r.from, r.to) : "";
    const before = value.trim() === "" ? (recent?.() ?? []) : [];
    list = [...before, ...rankSuggestions(items, word, 40)];
    // The word is already complete and nothing longer starts with it: the list would only be in the way.
    if (list.length === 1 && list[0]!.label === word) list = [];
    active = 0;
    moved = false;
  }

  function close(): void {
    list = [];
  }

  function take(s: Suggestion): void {
    const at = s.insert.indexOf("…");
    const text = s.insert.replaceAll("…", "");
    const from = s.kind === "recent" ? 0 : range.from;
    const to = s.kind === "recent" ? value.length : range.to;
    value = value.slice(0, from) + text + value.slice(to);
    const cursor = from + (at < 0 ? text.length : at);
    close();
    queueMicrotask(() => {
      el?.focus();
      el?.setSelectionRange(cursor, cursor);
      if (at >= 0 || text.endsWith(".")) refresh();
    });
  }

  /** The pointer chooses only when it moves, not when the list scrolls under it. */
  function point(e: PointerEvent, i: number): void {
    if (pointerMoved(e)) active = i;
  }

  function onKeydown(e: KeyboardEvent): void {
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      moved = true;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
      queueMicrotask(() => document.getElementById(`${uid}-${active}`)?.scrollIntoView?.({ block: "nearest" }));
    } else if (open && e.key === "Tab" && current) {
      e.preventDefault();
      take(current);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const exact = list.some((s) => s.label === word || s.insert === word);
      if (open && current && (moved || (word !== "" && !exact))) take(current);
      else {
        close();
        onEnter?.();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (open) close();
      else onEscape?.();
    } else if (e.key === " " && e.ctrlKey) {
      e.preventDefault();
      refresh();
    }
  }
</script>

<input
  bind:this={el}
  bind:value
  type="text"
  spellcheck="false"
  autocomplete="off"
  aria-label={label}
  aria-invalid={invalid ? "true" : undefined}
  aria-autocomplete="list"
  aria-controls={open ? `${uid}-list` : undefined}
  aria-activedescendant={open ? `${uid}-${active}` : undefined}
  {placeholder}
  {disabled}
  oninput={refresh}
  onfocus={() => {
    if (openOnFocus) refresh();
  }}
  onclick={() => {
    if (value.trim() === "" && !open) refresh();
  }}
  onkeydown={onKeydown}
  onblur={() => {
    close();
    onBlur?.();
  }}
/>
{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="floating suggest" use:floating={{ anchor: () => el, gap: 4, maxHeight: 280 }} onmousedown={(e) => e.preventDefault()}>
    <ul id="{uid}-list" role="listbox" aria-label={tr("Suggestions for {1}", label)}>
      {#each list as s, i (s.kind + s.label + i)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li id="{uid}-{i}" role="option" aria-selected={i === active} class:active={i === active} onpointermove={(e) => point(e, i)} onclick={() => take(s)}>
          <span class="sg-icon sg-{s.kind}" aria-hidden="true"></span>
          <span class="sg-label">{s.label}</span>
          {#if s.detail}<span class="sg-detail">{s.detail}</span>{/if}
        </li>
      {/each}
    </ul>
    <p class="suggest-foot"><span class="sg-info" title={current?.info}>{current?.info ?? ""}</span><span class="sg-keys"><kbd>↑</kbd><kbd>↓</kbd> {tr("choose")} <kbd>Tab</kbd> {tr("take it")}</span></p>
  </div>
{/if}
