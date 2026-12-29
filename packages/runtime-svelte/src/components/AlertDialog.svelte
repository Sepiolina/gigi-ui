<script lang="ts">
  import { isHardAlert, type AlertView } from "@gembarq/runtime-core";
  import { onMount } from "svelte";
  import type { Say } from "../widget-utils.js";
  import WidgetIcon from "./WidgetIcon.svelte";

  /**
   * One popup over the whole screen (A-54). What closes it is decided in `runtime-core`
   * (`alerts.ts`); this draws it and reports presses. A press beside it does nothing, and only a
   * plain popup and a list to choose from (A-81) close with Escape.
   */
  interface Props {
    alert: AlertView;
    /** Popups behind this one. */
    waiting: number;
    say: Say;
    onPress: (id: number, index: number) => void;
    onDismiss: (id: number) => void;
    onHold: (id: number, down: boolean) => void;
    onCode: (id: number, code: string) => boolean;
  }

  let { alert, waiting, say, onPress, onDismiss, onHold, onCode }: Props = $props();

  /** A double tap on the button that opened the popup must not press a button in it. */
  const REST_MS = 350;
  let ready = $state(false);
  let box = $state<HTMLElement | undefined>(undefined);
  let codeEl = $state<HTMLInputElement | undefined>(undefined);
  let code = $state("");
  /** From this many options on there is a field to look for one. */
  const MANY = 9;
  let wanted = $state("");
  const options = $derived(
    alert.labels.map((text, i) => ({ text, i, now: alert.buttons[i] === alert.current })).filter((o) => o.text.toLowerCase().includes(wanted.trim().toLowerCase())),
  );
  const hard = $derived(isHardAlert(alert.kind));
  const iconName = $derived(({ success: "check", warn: "alert", danger: "alert", info: "info" } as Record<string, string>)[alert.tone] ?? "info");
  const seconds = $derived(Math.round(alert.holdMs / 1000));
  const note = $derived(
    alert.note === "wrong_code"
      ? say("That code does not open this alert. Scan or type a valid code.")
      : alert.note === "let_go"
        ? seconds === 1
          ? say("Keep holding for 1 second.")
          : say("Keep holding for {1} seconds.", seconds)
        : alert.note === "ignored_scan"
          ? say("Close this first. The scan was not used.")
          : "",
  );

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    // The box, not a button: a scanner that types Enter must not press one.
    (codeEl ?? box)?.focus();
    const t = setTimeout(() => (ready = true), REST_MS);
    return () => {
      clearTimeout(t);
      onHold(alert.id, false);
      // Back to the field the operator was in, once the screen takes input again.
      setTimeout(() => {
        const now = document.activeElement;
        if (before?.isConnected && before !== document.body && (!now || now === document.body)) before.focus();
      });
    };
  });

  $effect(() => {
    if (alert.nudges === 0 || matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    box?.animate?.([0, -10, 10, -6, 6, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 320 });
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      if (alert.kind === "choose") onDismiss(alert.id);
      else if (alert.kind === "show" && ready) onPress(alert.id, 0);
      return;
    }
    if (e.key !== "Tab" || !box) return;
    // Tab stays inside the popup.
    const stops = [
      ...box.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => !el.hasAttribute("hidden") && el.closest("[hidden], [inert]") === null);
    if (stops.length === 0) return e.preventDefault();
    const at = stops.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    stops[(at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + stops.length) % stops.length]!.focus();
  }

  function hold(down: boolean): void {
    if (ready || !down) onHold(alert.id, down);
  }

  function holdKey(e: KeyboardEvent, down: boolean): void {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (!e.repeat) hold(down);
  }

  /** Enter in the search field picks what is left, or the one that is written out. */
  function pickFound(e: KeyboardEvent): void {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const same = options.filter((o) => o.text.toLowerCase() === wanted.trim().toLowerCase());
    const hit = same.length === 1 ? same[0] : options.length === 1 ? options[0] : undefined;
    if (hit && ready && !e.repeat) onPress(alert.id, hit.i);
  }

  function submit(e: SubmitEvent): void {
    e.preventDefault();
    if (!onCode(alert.id, code)) {
      code = "";
      codeEl?.focus();
    }
  }
</script>

<div class="gembarq-alert-back" class:hard data-tone={alert.tone}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="gembarq-alert"
    class:hard
    data-tone={alert.tone}
    data-kind={alert.kind}
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="gembarq-alert-title"
    aria-describedby={alert.message ? "gembarq-alert-message" : undefined}
    tabindex="-1"
    bind:this={box}
    onkeydown={onKeydown}
  >
    <div class="gembarq-alert-head">
      <span class="gembarq-alert-icon" aria-hidden="true"><WidgetIcon name={iconName} /></span>
      <h2 id="gembarq-alert-title">{alert.title}</h2>
      {#if alert.kind === "choose"}
        <button type="button" class="gembarq-btn gembarq-popup-close" data-variant="ghost" aria-label={say("Close")} title={say("Close")} onclick={() => onDismiss(alert.id)}><WidgetIcon name="cross" /></button>
      {/if}
    </div>
    <p id="gembarq-alert-message" class="gembarq-alert-message">{alert.message}</p>

    {#if alert.kind === "unlock"}
      <form class="gembarq-alert-code" onsubmit={submit}>
        <label for="gembarq-alert-code">{say("Scan or type the code")}</label>
        <div>
          <!-- Dots, but not a password field: the PC must not offer to remember it. -->
          <input
            id="gembarq-alert-code"
            class="gembarq-input"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            aria-invalid={alert.note === "wrong_code" ? "true" : undefined}
            aria-describedby={alert.note === "wrong_code" ? "gembarq-alert-note" : undefined}
            bind:this={codeEl}
            bind:value={code}
          />
          <button type="submit" class="gembarq-btn" data-variant="primary" disabled={!ready || code.trim() === ""}>{say("Unlock")}</button>
        </div>
      </form>
    {:else if alert.kind === "hold"}
      <button
        type="button"
        class="gembarq-btn gembarq-alert-hold"
        class:holding={alert.holding}
        style:--gembarq-hold="{alert.holdMs}ms"
        disabled={!ready}
        onpointerdown={() => hold(true)}
        onpointerup={() => hold(false)}
        onpointerleave={() => hold(false)}
        onpointercancel={() => hold(false)}
        onblur={() => hold(false)}
        oncontextmenu={(e) => e.preventDefault()}
        onkeydown={(e) => holdKey(e, true)}
        onkeyup={(e) => holdKey(e, false)}
      >
        <span class="gembarq-alert-fill" aria-hidden="true"></span>
        <span class="gembarq-alert-hold-text">{alert.labels[0]}</span>
        <span class="gembarq-alert-hold-hint">{seconds === 1 ? say("Hold for 1 second") : say("Hold for {1} seconds", seconds)}</span>
      </button>
    {:else if alert.kind === "choose"}
      {#if alert.labels.length >= MANY}
        <input class="gembarq-input gembarq-choose-find" type="text" placeholder={say("Search")} aria-label={say("Search")} bind:value={wanted} onkeydown={pickFound} />
      {/if}
      <div class="gembarq-choose" data-many={alert.labels.length > 5 || undefined}>
        {#each options as o (o.i)}
          <button type="button" class="gembarq-btn" data-variant={o.now ? "primary" : "secondary"} aria-pressed={o.now} disabled={!ready} onclick={() => onPress(alert.id, o.i)}>
            {#if o.now}<WidgetIcon name="check" before />{/if}{o.text}
          </button>
        {:else}
          <p class="gembarq-alert-message">{say("No choice fits.")}</p>
        {/each}
      </div>
    {:else}
      <div class="gembarq-alert-buttons">
        {#each alert.labels as text, i (i)}
          <button type="button" class="gembarq-btn" data-variant={i === 0 ? "primary" : "secondary"} disabled={!ready} onclick={() => onPress(alert.id, i)}>{text}</button>
        {/each}
      </div>
    {/if}

    <p id="gembarq-alert-note" class="gembarq-alert-note" role="status" aria-live="polite">{note}</p>
    {#if waiting > 0}<p class="gembarq-alert-more">{say("{1} more after this", waiting)}</p>{/if}
  </div>
</div>
