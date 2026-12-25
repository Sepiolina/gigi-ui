<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { PickItem } from "../model/catalog.js";
  import type { AnswerChoice } from "../model/answers.js";
  import type { Look } from "../model/look.js";
  import { floating } from "./floating.js";
  import HelpNote from "./HelpNote.svelte";
  import HelpToggle from "./HelpToggle.svelte";
  import Icon from "./Icon.svelte";
  import Picker from "./Picker.svelte";

  /**
   * Adds a row for another answer of a question, or copies the steps of one row into another
   * (A-50). Two short lists: which answer, then what to do: nothing yet, or the same as a row
   * that is already there.
   */
  interface Props {
    /** Answers without a row yet; `null` to only choose what `pattern` does. */
    choices: readonly AnswerChoice[] | null;
    /** The row whose steps are chosen when `choices` is `null`. */
    pattern?: string;
    /** Rows with steps that fit `pattern`, in words. */
    sameAs: (pattern: string) => readonly { readonly label: string; readonly body: string }[];
    anchor: () => HTMLElement | null | undefined;
    onPick: (pattern: string, body: string) => Promise<string | null>;
    onClose: () => void;
  }

  let { choices, pattern, sameAs, anchor, onPick, onClose }: Props = $props();
  // svelte-ignore state_referenced_locally
  let chosen = $state<AnswerChoice | null>(choices === null ? { pattern: pattern ?? "", label: "" } : null);
  let error = $state<string | null>(null);
  let busy = $state(false);

  const problem = (p: string): boolean => p.startsWith("Err");
  const answers = $derived((choices ?? []).map((c): PickItem => ({ src: c.pattern, label: c.label, group: c.group ?? (problem(c.pattern) ? tr("Something went wrong") : tr("It worked")), needsInput: true })));
  const rows = $derived(chosen ? sameAs(chosen.pattern) : []);
  const steps = $derived<PickItem[]>([
    ...rows.map((r, i) => ({ src: String(i), label: r.label, group: tr("Do the same as"), needsInput: false })),
    ...(choices === null ? [] : [{ src: "", label: tr("Something else: add the actions next"), group: tr("Or"), needsInput: false }]),
  ]);
  const title = $derived(chosen ? tr("Do the same as…") : tr("What else can happen?"));
  const lookOf = (i: PickItem): Look => (!chosen ? (problem(i.src) ? { icon: "warning", tone: "time" } : { icon: "check", tone: "check" }) : i.src === "" ? { icon: "plus", tone: "press" } : { icon: "copy", tone: "value" });

  function pick(item: PickItem): void {
    if (!chosen) {
      const c = { pattern: item.src, label: item.label };
      if (sameAs(c.pattern).length === 0) void done(c.pattern, "");
      else chosen = c;
      return;
    }
    void done(chosen.pattern, item.src === "" ? "" : rows[Number(item.src)]!.body);
  }

  async function done(p: string, body: string): Promise<void> {
    if (busy) return;
    busy = true;
    error = await onPick(p, body);
    busy = false;
    if (!error) onClose();
  }

  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="floating picker step-panel mode-pick" role="dialog" aria-label={title} tabindex="-1" use:floating={{ anchor, onAway: onClose }} onkeydown={onKeydown}>
  <header>
    {#if chosen && choices !== null}
      <button type="button" class="icon back" aria-label={tr("Back to the list")} title={tr("Back to the list")} onclick={() => { chosen = null; error = null; }}><Icon name="arrow-left" size={15} /></button>
    {/if}
    <strong>{title}</strong>
    <HelpToggle topic="answers" />
    <button type="button" class="icon" aria-label={tr("Close")} title={tr("Close (Esc)")} onclick={onClose}><Icon name="close" size={14} /></button>
  </header>
  {#if chosen?.label}<p class="muted answer-for">{chosen.label}…</p>{/if}
  <HelpNote topic="answers" text={chosen ? tr("The steps are copied, so you can change them here without changing the other row.") : choices?.some((c) => c.group) ? tr("Each row says what to do for one answer.") : tr("Each row says what to do for one answer. “Any other problem” covers everything without a row of its own.")} />
  {#key chosen}
    <Picker {title} items={chosen ? steps : answers} {lookOf} onPick={pick} empty={chosen ? tr("No other answer has steps that fit here.") : tr("Every answer has a row already.")} />
  {/key}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>
