<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount, untrack } from "svelte";
  import type { DiagnosticView, Span, ViewModel } from "@gembarq/ir-types/edit";
  import { isLoopbackUrl } from "../host.js";
  import { eventSource, lineDiff, runHelper, type ChatMessage, type HelperAttempt, type HelperResult, type HelperSettings } from "../model/helper.js";

  /**
   * The small-scope helper (A-36): rewrites one event from a sentence. A model server on this
   * computer writes it, the compiler checks every answer, and errors go back to the model.
   * Nothing changes until Apply, which is one undo step.
   */
  interface Props {
    /** The file as it was when the helper opened. */
    text: string;
    view: ViewModel;
    /** The event to rewrite. */
    span: Span;
    station: string | null;
    /** What the event is, for the heading (`on add.click`). */
    label: string;
    /** A request to start with, e.g. "Fix this problem: …". */
    initialRequest?: string;
    settings: HelperSettings;
    onSettings: (s: HelperSettings) => void;
    chat: (settings: HelperSettings, messages: readonly ChatMessage[]) => Promise<string>;
    /** Compiles a whole candidate file without touching the document. */
    check: (text: string) => Promise<readonly DiagnosticView[]>;
    /** Puts the new text in the document; resolves to an error message or `null`. */
    onApply: (text: string) => Promise<string | null>;
    onClose: () => void;
  }

  let { text, view, span, station, label, initialRequest = "", settings, onSettings, chat, check, onApply, onClose }: Props = $props();
  const uid = $props.id();

  // The dialog starts from these values and keeps its own edits.
  let request = $state(untrack(() => initialRequest));
  let phase = $state<"ask" | "working" | "done">("ask");
  let attempts = $state<HelperAttempt[]>([]);
  let result = $state.raw<HelperResult | null>(null);
  let failure = $state<string | null>(null);
  let applyError = $state<string | null>(null);
  let showSettings = $state(false);
  let url = $state(untrack(() => settings.url));
  let model = $state(untrack(() => settings.model));
  let input = $state<HTMLTextAreaElement | undefined>(undefined);
  const urlOk = $derived(isLoopbackUrl(url));
  // Both sides dedented, as the model sees the event.
  const before = $derived(eventSource(text, span));
  const diff = $derived(result ? lineDiff(before, eventSource(result.text, result.span)) : []);

  onMount(() => input?.focus());

  async function ask(): Promise<void> {
    if (!request.trim() || phase === "working") return;
    phase = "working";
    attempts = [];
    result = null;
    failure = null;
    applyError = null;
    try {
      result = await runHelper({
        text,
        span,
        view,
        station,
        request,
        chat: (m) => chat(settings, m),
        check,
        onAttempt: (a) => (attempts = [...attempts, a]),
      });
    } catch (e) {
      failure = errorText(e);
    }
    phase = "done";
  }

  async function apply(): Promise<void> {
    if (!result?.ok) return;
    applyError = await onApply(result.text);
    if (applyError === null) onClose();
  }

  function saveSettings(): void {
    if (!urlOk || !model.trim()) return;
    onSettings({ url: url.trim(), model: model.trim() });
    closeSettings();
  }

  /** Focus goes back to the request so Escape and Ctrl+Enter keep working. */
  function closeSettings(): void {
    showSettings = false;
    input?.focus();
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && phase !== "working") {
      e.preventDefault();
      if (result?.ok) void apply();
      else void ask();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && phase !== "working" && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal helper" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialog={{ onClose: onClose }} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{tr("Helper: {1}", label)}</h3>
    <p class="muted helper-scope">
      {tr("It changes this event only. A model on this computer writes it, the compiler checks it, and nothing changes until you press Apply.")}
    </p>

    <label class="helper-ask">
      <span>{tr("What should it do?")}</span>
      <textarea
        bind:this={input}
        bind:value={request}
        rows="2"
        placeholder={tr("e.g. go to Done after ten presses")}
        disabled={phase === "working"}
      ></textarea>
    </label>

    {#if attempts.length > 0 || phase === "working"}
      <ol class="helper-attempts" aria-label={tr("Attempts")} aria-live="polite">
        {#each attempts as a, i (i)}
          <li class:ok={a.problems.length === 0}>
            {#if a.problems.length === 0}
              {tr("Answer {1}: the compiler accepts it.", i + 1)}
            {:else}
              {a.problems.length === 1 ? tr("Answer {1}: 1 problem", i + 1) : tr("Answer {1}: {2} problems", i + 1, a.problems.length)}{i + 1 < attempts.length || phase === "working" ? `, ${tr("sent back to the model.")}` : "."}
              <ul>
                {#each a.problems as p, j (j)}<li>{p}</li>{/each}
              </ul>
            {/if}
          </li>
        {/each}
        {#if phase === "working"}<li class="muted">{tr("Waiting for answer {1}…", attempts.length + 1)}</li>{/if}
      </ol>
    {/if}

    {#if failure}
      <p class="helper-failure" role="alert">{failure}</p>
    {:else if result && !result.ok}
      <p class="helper-failure" role="alert">
        {tr("The model could not write an event that compiles. Try saying it differently, or a larger model.")}
      </p>
    {/if}

    {#if result?.ok}
      <div class="helper-diff" aria-label={tr("Changes")}>
        {#each diff as row, i (i)}
          <div class="diff-row {row.kind}"><span class="diff-mark" aria-hidden="true">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}</span><code>{row.text || " "}</code></div>
        {/each}
      </div>
      {#if applyError}<p class="helper-failure" role="alert">{applyError}</p>{/if}
    {/if}

    {#if showSettings}
      <fieldset class="helper-settings">
        <legend>{tr("Model server")}</legend>
        <label>
          <span>{tr("Address")}</span>
          <input type="url" bind:value={url} aria-invalid={!urlOk} />
        </label>
        {#if !urlOk}<p class="field-error">{tr("Use a server on this computer, such as http://localhost:11434/v1.")}</p>{/if}
        <label>
          <span>{tr("Model")}</span>
          <input type="text" bind:value={model} />
        </label>
        <p class="muted">
          <Words text="Any OpenAI-compatible server works: Ollama (`ollama serve`) or llama.cpp (`llama-server`)." />
        </p>
        <div class="row-actions">
          <button class="btn small" onclick={() => ((url = settings.url), (model = settings.model), closeSettings())}>{tr("Cancel")}</button>
          <button class="btn small primary" disabled={!urlOk || !model.trim()} onclick={saveSettings}>{tr("Save")}</button>
        </div>
      </fieldset>
    {/if}

    <div class="actions">
      {#if !showSettings}
        <button class="link-btn helper-model" onclick={() => (showSettings = true)}>{tr("Model: {1} at {2}", settings.model, settings.url)}</button>
      {/if}
      <span class="spacer"></span>
      <button onclick={onClose}>{result?.ok ? tr("Discard") : tr("Close")}</button>
      {#if result?.ok}
        <button onclick={() => void ask()}>{tr("Ask again")}</button>
        <button class="primary" onclick={() => void apply()}>{tr("Apply")}</button>
      {:else}
        <button class="primary" disabled={!request.trim() || phase === "working"} onclick={() => void ask()}>
          {phase === "working" ? tr("Working…") : attempts.length ? tr("Ask again") : tr("Ask")}
        </button>
      {/if}
    </div>
  </div>
</div>
