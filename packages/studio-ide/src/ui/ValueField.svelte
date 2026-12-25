<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { tick } from "svelte";
  import type { ViewModel } from "@gembarq/ir-types/edit";
  import { nameWords } from "../model/catalog.js";
  import { suggestValue, type FieldPlace, type PlaceScope } from "../model/complete.js";
  import { BLANK, choicesOf, durationOf, givenValues, textOf, textSource, wordsOf, wordsSource, type TimeUnit } from "../model/forms.js";
  import { patternFromSource, patternSource, patternTrouble } from "../model/patterns.js";
  import PatternDialog from "./PatternDialog.svelte";
  import SuggestInput from "./SuggestInput.svelte";

  /**
   * One blank of a fill-in form (A-47): buttons for a fixed set, a text box that needs no
   * quotes, a number, or a time with its unit. "Pick a value" switches to a suggesting field for
   * anything else the language can write there.
   */
  interface Props {
    label: string;
    ty: string;
    src: string;
    view: ViewModel;
    place: FieldPlace;
    scope: PlaceScope;
    onChange: (src: string) => void;
    onEnter: () => void;
    onEscape: () => void;
    /** Only plain words fit: no values to pick or put in. */
    fixed?: boolean;
    /** An example, shown while the field is empty. */
    hint?: string | undefined;
    /** Makes a new state field for this blank. */
    onNew?: (() => void) | undefined;
  }

  let { label, ty, src, view, place, scope, onChange, onEnter, onEscape, fixed = false, hint, onNew }: Props = $props();

  const bare = $derived(ty.trim().replace(/\?$/, ""));
  const choices = $derived(choicesOf(view, bare));
  const blank = $derived(src === BLANK);
  const NUMBER = /^-?\d*(\.\d*)?$/;

  /** Whether the typed control can show `s`. */
  function simple(s: string): boolean {
    if (s === BLANK) return choices !== null || ["String", "Int", "Float", "Duration", "Pattern", "List<String>"].includes(bare);
    if (choices) return choices.some((c) => c.src === s);
    if (bare === "String") return textOf(s) !== null;
    if (bare === "Pattern") return patternFromSource(s) !== null;
    if (bare === "List<String>") return wordsOf(s) !== null;
    if (bare === "Int" || bare === "Float") return NUMBER.test(s);
    return bare === "Duration" && durationOf(s) !== null;
  }

  const canSimple = $derived(simple(BLANK));
  // svelte-ignore state_referenced_locally
  let asCode = $state(!simple(src));
  // svelte-ignore state_referenced_locally
  let draft = $state(blank ? "" : src);
  let unit = $state<TimeUnit>("s");
  const time = $derived(durationOf(src));
  const text = $derived(blank ? "" : (textOf(src) ?? ""));

  /** Values that can stand inside a text, as `{code}`. */
  const inserts = $derived([
    ...givenValues(scope).map((v) => ({ src: v.name, label: nameWords(v.name.replace(".", " ")) })),
    ...scope.places().map((p) => ({ src: p.src, label: nameWords(p.src.split(".")[1]!) })),
  ]);
  let textEl = $state<HTMLInputElement | undefined>(undefined);

  const pattern = $derived(bare === "Pattern" && !blank ? (patternFromSource(src) ?? "") : "");
  let patternOpen = $state(false);
  /** The words as they are typed: a comma at the end must not vanish while typing. */
  // svelte-ignore state_referenced_locally
  let words = $state(bare === "List<String>" && !blank ? (wordsOf(src) ?? "") : "");

  function insertValue(name: string): void {
    const at = textEl?.selectionStart ?? text.length;
    onChange(textSource(`${text.slice(0, at)}{${name}}${text.slice(at)}`));
    queueMicrotask(() => {
      textEl?.focus();
      const c = at + name.length + 2;
      textEl?.setSelectionRange(c, c);
    });
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      onEnter();
    }
  }

  let root = $state<HTMLElement | undefined>(undefined);
  function toggle(): void {
    asCode = !asCode;
    if (asCode) draft = blank ? "" : src;
    else if (!simple(src)) onChange(BLANK);
    // Straight on to the new field, so its list opens or the words can be typed.
    void tick().then(() => root?.querySelector<HTMLElement>("input, select, [role=radio]")?.focus());
  }
</script>

<span class="value-field" class:blank bind:this={root}>
  {#if asCode}
    <SuggestInput
      bind:value={() => draft, (v) => { draft = v; onChange(v.trim() || BLANK); }}
      {label}
      placeholder={tr("Pick or type a value")}
      openOnFocus
      suggest={(d, at) => suggestValue(view, place, bare, d, at)}
      {onEnter}
      {onEscape}
    />
  {:else if choices && choices.length <= 6}
    <span class="chips" role="radiogroup" aria-label={label}>
      {#each choices as c (c.src)}
        <button type="button" role="radio" aria-checked={src === c.src} class:on={src === c.src} onclick={() => onChange(c.src)}>{c.label}</button>
      {/each}
    </span>
  {:else if choices}
    <select aria-label={label} value={blank ? "" : src} onchange={(e) => onChange(e.currentTarget.value)}>
      <option value="" disabled>{tr("Choose…")}</option>
      {#each choices as c (c.src)}<option value={c.src}>{c.label}</option>{/each}
    </select>
  {:else if bare === "String"}
    <input class="text" type="text" bind:this={textEl} aria-label={label} placeholder={hint ?? tr("Type the words")} value={text} oninput={(e) => onChange(textSource(e.currentTarget.value))} onkeydown={onKey} />
  {:else if bare === "Pattern"}
    <input class="text mono-input" type="text" spellcheck="false" aria-label={label} placeholder={hint ?? tr("Type a pattern")} value={pattern} aria-invalid={patternTrouble(pattern, "whole") !== null} oninput={(e) => onChange(e.currentTarget.value === "" ? BLANK : patternSource(e.currentTarget.value))} onkeydown={onKey} />
    <button type="button" class="btn small" onclick={() => (patternOpen = true)}>{tr("Build and try…")}</button>
    {#if patternTrouble(pattern, "whole")}<span class="error" role="alert">{patternTrouble(pattern, "whole")}</span>{/if}
  {:else if bare === "List<String>"}
    <input class="text" type="text" aria-label={label} placeholder={hint ?? tr("Words with commas between them")} value={words} oninput={(e) => { words = e.currentTarget.value; onChange(wordsSource(words)); }} onkeydown={onKey} />
  {:else if bare === "Duration"}
    <input class="num" type="text" inputmode="numeric" aria-label={label} placeholder="2" value={time?.n ?? ""} oninput={(e) => {
      const n = e.currentTarget.value.replace(/\D/g, "");
      e.currentTarget.value = n;
      onChange(n ? `${n}${time?.unit ?? unit}` : BLANK);
    }} onkeydown={onKey} />
    <select aria-label={tr("Unit")} value={time?.unit ?? unit} onchange={(e) => {
      unit = e.currentTarget.value as TimeUnit;
      if (time) onChange(`${time.n}${unit}`);
    }}>
      <option value="ms">{tr("milliseconds")}</option><option value="s">{tr("seconds")}</option><option value="m">{tr("minutes")}</option><option value="h">{tr("hours")}</option>
    </select>
  {:else}
    <input class="num" type="text" inputmode="decimal" aria-label={label} placeholder="0" value={blank ? "" : src} oninput={(e) => {
      const el = e.currentTarget;
      if (!NUMBER.test(el.value)) el.value = blank ? "" : src;
      else onChange(/\d$/.test(el.value) ? el.value : BLANK);
    }} onkeydown={onKey} />
  {/if}
  {#if !fixed && (canSimple || onNew)}
    <span class="value-tools">
      {#if !asCode && bare === "String" && inserts.length}
        <select class="insert" aria-label={tr("Put a value into the words")} value="" onchange={(e) => { insertValue(e.currentTarget.value); e.currentTarget.value = ""; }}>
          <option value="">{tr("+ Add a value…")}</option>
          {#each inserts as v (v.src)}<option value={v.src}>{v.label}</option>{/each}
        </select>
      {/if}
      {#if canSimple}<button type="button" class="link" onclick={toggle}>{asCode ? (choices ? tr("Choose from the list") : tr("Type it myself")) : tr("Pick a value")}</button>{/if}
      {#if asCode && onNew}<button type="button" class="link" onclick={onNew}>{tr("Make a new field…")}</button>{/if}
    </span>
  {/if}
</span>
{#if patternOpen}
  <PatternDialog src={blank ? null : src} use="whole" onUse={(p) => { onChange(p); patternOpen = false; }} onClose={() => (patternOpen = false)} />
{/if}
