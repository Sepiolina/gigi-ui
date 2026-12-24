<script lang="ts">
  import { untrack } from "svelte";
  import { PART_PRESETS, PATTERN_PIECES, PATTERN_PRESETS, patternFromExamples, patternFromSource, patternSource, patternTrouble, tryParts, tryWhole, type PatternUse } from "../model/patterns.js";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import Snippet from "./Snippet.svelte";

  /** Builds a text pattern and shows at once what it fits (A-62). */
  interface Props {
    /** The pattern being changed, as source. */
    src?: string | null;
    /** What the pattern is for; without it the author chooses. */
    use?: PatternUse | undefined;
    /** Takes the finished pattern, as source. Without it the window only shows what to write. */
    onUse?: ((src: string) => void) | undefined;
    onClose: () => void;
  }

  let { src = null, use, onUse, onClose }: Props = $props();
  const uid = $props.id();

  const SAMPLE = {
    whole: "SN-104233\nSN-98\nXX-104233",
    parts: "2026-12-01 08:15:00 SN-104233\nTorque = 12.5 Nm PASS\n2026-12-01 08:15:09 SN-104234\nTorque = 9.8 Nm FAIL",
  } as const;

  let mode = $state<PatternUse>(untrack(() => use ?? "parts"));
  let pattern = $state(untrack(() => patternFromSource(src) ?? ""));
  let sample = $state<string>(untrack(() => SAMPLE[mode]));
  let note = $state<string | null>(null);
  let input = $state<HTMLInputElement | undefined>(undefined);
  let area = $state<HTMLTextAreaElement | undefined>(undefined);

  const trouble = $derived(patternTrouble(pattern, mode));
  const works = $derived(pattern !== "" && trouble === null);
  const found = $derived(works && mode === "parts" ? tryParts(pattern, sample) : null);
  const checked = $derived(works && mode === "whole" ? tryWhole(pattern, sample) : null);
  const groups = $derived(found?.hits[0]?.length ?? 1);
  const code = $derived(mode === "whole" ? `matches(text, ${patternSource(pattern)})` : `${groups > 1 ? "find_parts" : "find"}(text, ${patternSource(pattern)})`);

  /** The window goes above a panel it was opened from. */
  function onTop(node: HTMLElement): void {
    node.setAttribute("popover", "manual");
    node.showPopover?.();
  }

  function setMode(m: PatternUse): void {
    if (sample === SAMPLE[mode]) sample = SAMPLE[m];
    mode = m;
    note = null;
  }

  /** Puts a piece where the cursor is; `…` becomes the new cursor. */
  function put(piece: string): void {
    const from = input?.selectionStart ?? pattern.length;
    const to = input?.selectionEnd ?? from;
    const [before, after] = piece.split("…") as [string, string | undefined];
    // A part to give back goes around what is selected.
    const inside = after === undefined ? "" : pattern.slice(from, to);
    pattern = pattern.slice(0, from) + before + inside + (after ?? "") + pattern.slice(to);
    const cursor = from + before.length + inside.length;
    queueMicrotask(() => {
      input?.focus();
      input?.setSelectionRange(cursor, cursor);
    });
  }

  /** Makes the pattern from the marked text, or from every line as one example. */
  function make(): void {
    const marked = area ? sample.slice(area.selectionStart, area.selectionEnd) : "";
    const examples = (marked !== "" ? marked : mode === "whole" ? sample : "").split(/\r\n|\n|\r/).filter((l) => l !== "");
    if (examples.length === 0) {
      note = "Mark the part you want in the text first, then press the button again.";
      return;
    }
    const made = patternFromExamples(examples);
    note = made === null ? "These lines are not built the same way. Keep only examples of one kind." : null;
    if (made !== null) pattern = made;
  }
</script>

<div class="pattern-layer" use:onTop>
  <Modal title="Text pattern" kind="pattern-dialog" {onClose}>
    <p class="muted pattern-intro">A pattern says what a text looks like. Pick a ready-made one, build your own, or make it from an example.</p>
    {#if !use}
      <div class="segmented wide" role="radiogroup" aria-label="What the pattern is for">
        <button type="button" role="radio" aria-checked={mode === "parts"} class:active={mode === "parts"} onclick={() => setMode("parts")}>Find parts of a text</button>
        <button type="button" role="radio" aria-checked={mode === "whole"} class:active={mode === "whole"} onclick={() => setMode("whole")}>Check a whole text</button>
      </div>
    {/if}
    <div class="pattern-row">
      <label class="grow" for="{uid}-pattern">Pattern
        <input id="{uid}-pattern" class="mono-input" type="text" spellcheck="false" autocomplete="off" bind:this={input} bind:value={pattern} placeholder={mode === "whole" ? "SN-[0-9]{6}" : "SN-[0-9]+"} aria-invalid={trouble !== null} aria-describedby="{uid}-trouble" />
      </label>
      <label for="{uid}-preset">Ready-made
        <select id="{uid}-preset" value="" onchange={(e) => { if (e.currentTarget.value) pattern = e.currentTarget.value; e.currentTarget.value = ""; }}>
          <option value="">Choose…</option>
          {#each mode === "whole" ? PATTERN_PRESETS : PART_PRESETS as p (p.label)}<option value={p.pattern}>{p.label}</option>{/each}
        </select>
      </label>
    </div>
    <div class="pieces" role="group" aria-label="Pieces to add">
      {#each PATTERN_PIECES as p (p.put)}
        <button type="button" title={p.help} aria-label="{p.label}: {p.help}" onclick={() => put(p.put)}><code>{p.put.replace("…", "")}</code>{p.label}</button>
      {/each}
    </div>
    <p class="error" id="{uid}-trouble" role="alert">{trouble ?? ""}</p>
    <label for="{uid}-sample">{mode === "whole" ? "Try it on these values, one on each line" : "Try it on this text"}
      <textarea id="{uid}-sample" class="mono-input" rows="4" spellcheck="false" bind:this={area} bind:value={sample}></textarea>
    </label>
    <div class="make-row">
      <button type="button" class="btn small" onmousedown={(e) => e.preventDefault()} onclick={make}>{mode === "whole" ? "Make a pattern from these values" : "Make a pattern from the marked text"}</button>
      {#if note}<span class="muted" role="status">{note}</span>{/if}
    </div>
    {#if checked}
      <ul class="pattern-checked" aria-label="What fits">
        {#each checked as c, i (i)}
          <li class:fits={c.fits}><Icon name={c.fits ? "check" : "close"} size={12} /><code>{c.value}</code>{" "}<span>{c.fits ? "fits" : "does not fit"}</span></li>
        {/each}
      </ul>
    {:else if found}
      <p class="pattern-count" role="status">{found.hits.length === 0 ? "Nothing fits yet." : `${found.more ? "More than " : ""}${found.hits.length} found`}</p>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="pattern-found" tabindex="0" role="region" aria-label="The text with what was found">{#each found.pieces as p, i (i)}{#if p.hit === null}{p.text}{:else}<mark>{p.text}</mark>{/if}{/each}</div>
      {#if groups > 1 || (found.hits[0] && found.pieces.find((p) => p.hit === 0)?.text !== found.hits[0][0])}
        <ol class="pattern-parts" aria-label="What comes back">
          {#each found.hits.slice(0, 5) as h, i (i)}<li>{#each h as part, k (k)}<code>{part}</code>{/each}</li>{/each}
        </ol>
      {/if}
    {/if}
    {#if works && !onUse}
      <div class="pattern-code"><span class="muted">In your app, write</span><Snippet text={code} /></div>
    {/if}
    <div class="actions">
      <button type="button" class="btn" onclick={onClose}>{onUse ? "Cancel" : "Close"}</button>
      {#if onUse}<button type="button" class="primary" disabled={!works} onclick={() => onUse(patternSource(pattern))}>Use this pattern</button>{/if}
    </div>
  </Modal>
</div>
