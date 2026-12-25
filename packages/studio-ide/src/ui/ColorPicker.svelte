<script lang="ts">
  /** Picks a colour of the author's own (A-70): one used before in the app, a ready one, or any. */
  import { tr } from "../i18n/index.js";
  import { READY_COLORS } from "../model/own-look.js";
  import Icon from "./Icon.svelte";

  interface Props {
    /** `#rrggbb`, or `null` when there is none. */
    value: string | null;
    /** Name of the group of buttons. */
    label: string;
    /** What no colour of one's own means. Left out where another control takes the colour away. */
    none?: string;
    /** Leaves out the ready colours that look like a tone, next to the tones themselves. */
    besideTones?: boolean;
    /** Colours the app uses already, so that it keeps to a few. */
    used?: readonly string[];
    disabled?: boolean;
    onPick: (color: string | null) => void;
  }

  let { value, label, none, besideTones = false, used = [], disabled = false, onPick }: Props = $props();

  const now = $derived(value?.toLowerCase() ?? null);
  const offered = $derived(besideTones ? READY_COLORS.filter((c) => !c.tone) : READY_COLORS);
  const ready = $derived(offered.map((c) => c.color));
  const nameOf = (color: string): string => READY_COLORS.find((c) => c.color === color)?.label ?? color;
  /** Those that are not among the ready ones already. */
  const own = $derived([...new Set([...(now ? [now] : []), ...used.map((c) => c.toLowerCase())])].filter((c) => !ready.includes(c)).slice(0, 6));
  const pick = (c: string | null): void => {
    if (c !== now) onPick(c);
  };
</script>

{#snippet dot(color: string, name: string)}
  <button type="button" role="radio" class="swatch" aria-checked={color === now} aria-label={name} title={name} style:--swatch={color} {disabled} onclick={() => pick(color)}>{#if color === now}<Icon name="check" size={13} />{/if}</button>
{/snippet}

<div class="color-picker">
  <div class="swatches" role="radiogroup" aria-label={label}>
    {#if none !== undefined}<button type="button" role="radio" class="swatch none" aria-checked={now === null} aria-label={none} title={none} {disabled} onclick={() => pick(null)}>{#if now === null}<Icon name="check" size={13} />{/if}</button>{/if}
    {#each offered as c (c.color)}{@render dot(c.color, c.label)}{/each}
    {#each own as c (c)}{@render dot(c, nameOf(c))}{/each}
  </div>
  <!-- The colour is written once the picker is closed, so one choice is one step to undo. -->
  <label class="any-color"><input type="color" value={now ?? "#2563eb"} {disabled} onchange={(e) => pick(e.currentTarget.value.toLowerCase())} /><span>{tr("Any colour…")}</span></label>
</div>
