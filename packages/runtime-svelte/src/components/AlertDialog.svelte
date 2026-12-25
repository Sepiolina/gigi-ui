<script lang="ts">
  import { isHardAlert, type AlertView } from "@gembarq/runtime-core";
  import { onMount } from "svelte";
  import type { Say } from "../widget-utils.js";

  /**
   * One popup over the whole screen (A-54). What closes it is decided in `runtime-core`
   * (`alerts.ts`); this draws it and reports presses. A press beside it does nothing, and only a
   * plain popup closes with Escape.
   */
  interface Props {
    alert: AlertView;
    /** Popups behind this one. */
    waiting: number;
    say: Say;
    onPress: (id: number, index: number) => void;
    onHold: (id: number, down: boolean) => void;
    onCode: (id: number, code: string) => boolean;
  }

  let { alert, waiting, say, onPress, onHold, onCode }: Props = $props();

  /** A double tap on the button that opened the popup must not press a button in it. */
  const REST_MS = 350;
  let ready = $state(false);
  let box = $state<HTMLElement | undefined>(undefined);
  let codeEl = $state<HTMLInputElement | undefined>(undefined);
  let code = $state("");
  const hard = $derived(isHardAlert(alert.kind));
  const icon = $derived(({ success: "✓", warn: "!", danger: "!", info: "i" } as Record<string, string>)[alert.tone] ?? "i");
  const seconds = $derived(Math.round(alert.holdMs / 1000));
  const note = $derived(
    alert.note === "wrong_code"
      ? say("That code does not open this alert.")
      : alert.note === "let_go"
        ? say("Keep holding for {1} seconds.", seconds)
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
      if (alert.kind === "show" && ready) onPress(alert.id, 0);
      return;
    }
    if (e.key !== "Tab" || !box) return;
    // Tab stays inside the popup.
    const stops = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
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
    aria-describedby="gembarq-alert-message"
    tabindex="-1"
    bind:this={box}
    onkeydown={onKeydown}
  >
    <div class="gembarq-alert-head">
      <span class="gembarq-alert-icon" aria-hidden="true">{icon}</span>
      <h2 id="gembarq-alert-title">{alert.title}</h2>
    </div>
    <p id="gembarq-alert-message" class="gembarq-alert-message">{alert.message}</p>

    {#if alert.kind === "unlock"}
      <form class="gembarq-alert-code" onsubmit={submit}>
        <label for="gembarq-alert-code">{say("Scan or type the code")}</label>
        <div>
          <!-- Dots, but not a password field: the PC must not offer to remember it. -->
          <input id="gembarq-alert-code" class="gembarq-input" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" bind:this={codeEl} bind:value={code} />
          <button type="submit" class="gembarq-btn" data-variant="primary" disabled={!ready || code.trim() === ""}>{say("Open")}</button>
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
        <span class="gembarq-alert-hold-hint">{say("Hold for {1} seconds", seconds)}</span>
      </button>
    {:else}
      <div class="gembarq-alert-buttons">
        {#each alert.labels as text, i (i)}
          <button type="button" class="gembarq-btn" data-variant={i === 0 ? "primary" : "secondary"} disabled={!ready} onclick={() => onPress(alert.id, i)}>{text}</button>
        {/each}
      </div>
    {/if}

    <p class="gembarq-alert-note" role="status" aria-live="polite">{note}</p>
    {#if waiting > 0}<p class="gembarq-alert-more">{say("{1} more after this", waiting)}</p>{/if}
  </div>
</div>
