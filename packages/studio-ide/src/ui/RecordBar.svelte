<script lang="ts">
  import type { TestStep } from "@gembarq/ir-types/edit";
  import type { RawStep, Recording } from "../apptest/recorder.js";
  import Icon from "./Icon.svelte";
  import { fold, still } from "./motion.js";
  import PopButton from "./PopButton.svelte";

  /**
   * A test being recorded (A-66): the steps as they are written down, checks to add from what is
   * on the screen now, and the name to save it under.
   */
  interface Props {
    recording: Recording;
    /** The same steps in words. */
    words: readonly TestStep[];
    fileName: string;
    canSave: boolean;
    taken: (name: string) => boolean;
    onAdd: (step: RawStep) => void;
    onRemove: (index: number) => void;
    onSave: (name: string) => Promise<string | null>;
    onCancel: () => void;
  }

  let { recording, words, fileName, canSave, taken, onAdd, onRemove, onSave, onCancel }: Props = $props();

  let checking = $state(false);
  let find = $state("");
  let name = $state("");
  let naming = $state(false);
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let list = $state<HTMLElement | undefined>(undefined);

  const want = $derived(find.trim().toLowerCase());
  const texts = $derived(recording.texts.filter((t) => t.toLowerCase().includes(want)));
  const buttons = $derived(recording.buttons.filter((b) => b.target.toLowerCase().includes(want)));
  const checks = $derived(words.filter((w) => w.check).length);
  const which = (b: Recording["buttons"][number]): RawStep => ({ [b.can ? "can_press" : "cannot_press"]: b.target, ...(b.nth ? { nth: b.nth } : {}) });

  // The newest step is always in view.
  $effect(() => {
    void words.length;
    list?.scrollTo({ top: list.scrollHeight, behavior: still() ? "auto" : "smooth" });
  });

  function add(step: RawStep): void {
    onAdd(step);
    checking = false;
    find = "";
  }

  async function save(): Promise<void> {
    if (name.trim() === "") return void (problem = "Give the test a name.");
    if (taken(name)) return void (problem = "Another test has this name.");
    busy = true;
    problem = await onSave(name.trim());
    busy = false;
  }

  const focus = (el: HTMLInputElement): void => el.focus();
</script>

<section class="record-bar" aria-label="Recording a test">
  <header>
    <span class="record-dot" aria-hidden="true"></span>
    <strong>Recording</strong>
    <span class="muted">{words.length === 0 ? "" : `${words.length} step${words.length === 1 ? "" : "s"}`}</span>
    <span class="spacer"></span>
    <button class="btn" onclick={onCancel}>Cancel</button>
  </header>

  {#if words.length === 0}
    <p class="record-hint" transition:fold>Use the app as an operator would: press, type, scan. Each step shows up here.</p>
  {:else}
    <ol class="steps recorded" bind:this={list}>
      {#each words as s, i (i)}
        <li class:check={s.check} data-state="new" in:fold>
          <span class="step-words">{s.words}</span>
          <button class="icon-btn small" aria-label="Leave out: {s.words}" title="Leave this step out" onclick={() => onRemove(i)}><Icon name="close" size={12} /></button>
        </li>
      {/each}
    </ol>
  {/if}
  {#if recording.note}<p class="record-hint" role="status">{recording.note}</p>{/if}

  {#if naming}
    <form class="record-name" transition:fold onsubmit={(e) => { e.preventDefault(); void save(); }}>
      <label for="test-name">What does this test show?</label>
      <input id="test-name" placeholder="An order can be saved" bind:value={name} use:focus oninput={() => (problem = null)} aria-invalid={problem !== null} />
      {#if problem}<p class="step-why" role="alert">{problem}</p>{/if}
      {#if checks === 0}<p class="muted">Nothing is checked yet, so it only fails when a step cannot be done. Add a check to say what must be on the screen.</p>{/if}
      <div class="record-actions">
        <button type="submit" class="btn primary" disabled={busy || !canSave} title={canSave ? `Saves it in ${fileName}` : "Saving tests needs the desktop app"}>Save test</button>
        <button type="button" class="btn" onclick={() => (naming = false)}>Go on recording</button>
      </div>
    </form>
  {:else}
    <div class="record-actions">
      <PopButton label="Check something" kind="btn" panel="check-panel" bind:open={checking} title="Say what must be on the screen now">
        {#snippet button()}<Icon name="check" size={14} />Check something…{/snippet}
        <div class="check-find"><input aria-label="Find a text on the screen" placeholder="A text on the screen" bind:value={find} /></div>
        <div class="check-list">
          {#if texts.length > 0}<h4>This is on the screen</h4>{/if}
          {#each texts as t (t)}<button onclick={() => add({ see: t })}>{t}</button>{/each}
          {#if buttons.length > 0}<h4>Buttons</h4>{/if}
          {#each buttons as b, i (i)}<button onclick={() => add(which(b))}>“{b.target.replace(/^#/, "")}”{b.nth && b.nth > 1 ? ` (number ${b.nth})` : ""} {b.can ? "can be pressed" : "cannot be pressed"}</button>{/each}
          {#if find.trim() !== "" && !recording.texts.some((t) => t.toLowerCase().includes(want))}
            <h4>Not on the screen</h4>
            <button onclick={() => add({ not_see: find.trim() })}>“{find.trim()}” is not there</button>
          {/if}
          <h4>Let time pass</h4>
          <div class="check-waits">{#each [["1 second", "1s"], ["10 seconds", "10s"], ["1 minute", "1m"]] as [label, ms] (ms)}<button onclick={() => add({ wait: ms })}>{label}</button>{/each}</div>
        </div>
      </PopButton>
      <button class="btn primary" disabled={words.length === 0} onclick={() => (naming = true)}>Done</button>
    </div>
  {/if}
</section>
