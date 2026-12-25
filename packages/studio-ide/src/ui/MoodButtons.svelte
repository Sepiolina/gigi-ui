<script lang="ts" module>
  import type { Mood, Reason, Switch } from "../model/switches.js";
  import type { IconName } from "./icons.js";

  export const MOOD_ICONS: Readonly<Record<Mood, IconName>> = { works: "check", empty: "empty", no: "no", slow: "clock", off: "unplugged" };
</script>

<script lang="ts">
  /** What a made-up server does, as pictures to press (A-74). */
  import { tr } from "../i18n/index.js";
  import { MOOD_WORDS } from "../model/switches.js";
  import Icon from "./Icon.svelte";

  interface Props {
    label: string;
    moods: readonly Mood[];
    /** The one that is on; `null` for none. */
    now: Mood | null;
    /** Why it says no. */
    reasons?: readonly Reason[];
    status?: number | undefined;
    disabled?: boolean;
    /** `null`: it works as usual. */
    onPick: (to: Switch | null) => void;
  }

  let { label, moods, now, reasons = [], status, disabled = false, onPick }: Props = $props();
</script>

<div class="moods" role="radiogroup" aria-label={label}>
  {#each moods as m (m)}
    <button type="button" role="radio" class="mood {m}" aria-checked={now === m} title={MOOD_WORDS[m].help} {disabled} onclick={() => onPick(m === "works" ? null : { mood: m })}>
      <span class="mood-picture"><Icon name={MOOD_ICONS[m]} size={20} /></span>{MOOD_WORDS[m].label}
    </button>
  {/each}
</div>
{#if now === "no" && reasons.length > 1}
  <div class="mood-reasons" role="radiogroup" aria-label={tr("Why it says no")}>
    {#each reasons as r (r.status)}
      <button type="button" role="radio" aria-checked={(status ?? 500) === r.status} title={tr("Status {1}", r.status)} {disabled} onclick={() => onPick({ mood: "no", status: r.status })}>{r.label}</button>
    {/each}
  </div>
{/if}
