<script lang="ts">
  /** The switch of a request or a server: a pill that says what it does, and the pictures behind it (A-74). */
  import { tr } from "../i18n/index.js";
  import { MOOD_WORDS, type Mood, type Reason, type Switch } from "../model/switches.js";
  import Icon from "./Icon.svelte";
  import MoodButtons, { MOOD_ICONS } from "./MoodButtons.svelte";
  import PopButton from "./PopButton.svelte";

  interface Props {
    /** The request or the server. */
    name: string;
    moods: readonly Mood[];
    now: Switch | null | "mixed";
    reasons?: readonly Reason[];
    /** Why it cannot be switched now. */
    cannot?: string | null;
    onPick: (to: Switch | null) => void;
  }

  let { name, moods, now, reasons = [], cannot = null, onPick }: Props = $props();
  let open = $state(false);
  const mood = $derived<Mood | null>(now === "mixed" ? null : (now?.mood ?? "works"));
  const status = $derived(now === "mixed" ? undefined : now?.status);
  const word = $derived(mood === null ? tr("Mixed") : mood === "no" && status !== undefined ? (reasons.find((r) => r.status === status)?.label ?? MOOD_WORDS.no.label) : MOOD_WORDS[mood].label);

  function pick(to: Switch | null): void {
    onPick(to);
    // "Says no" has a reason to pick next.
    if (to?.mood !== "no" || to.status !== undefined) open = false;
  }
</script>

<PopButton label={tr("{1}: {2}. Change what it does for now", name, word)} title={cannot ?? tr("What the server does for now. This is not saved.")} kind="mood-pill {mood ?? 'mixed'}" panel="mood-panel" disabled={cannot !== null} bind:open>
  {#snippet button()}<Icon name={mood === null ? "sliders" : MOOD_ICONS[mood]} size={14} /><span>{word}</span><Icon name="chevron-down" size={12} />{/snippet}
  <h3 class="pop-h">{tr("What does {1} do for now?", name)}</h3>
  <MoodButtons label={name} {moods} now={mood} {reasons} {status} onPick={pick} />
</PopButton>
