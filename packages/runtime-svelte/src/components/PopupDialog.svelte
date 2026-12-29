<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { onMount, setContext } from "svelte";
  import type { FileDropZoneRegistry } from "../drop-hit-test.js";
  import { cornerRadius, ownToneStyle, themeNamed } from "../own-look.js";
  import { asBool, asText, enumVariantLower, IN_POPUP, type Say } from "../widget-utils.js";
  import WidgetIcon from "./WidgetIcon.svelte";
  import WidgetRenderer from "./WidgetRenderer.svelte";

  /**
   * An open `Popup`: widgets of the app in front of its screen (A-81). Which ones are open is
   * decided in `runtime-core` (`screen-parts.ts`). A press beside it does nothing, because gloves
   * and a full form go badly together; × and Escape close it unless `closable: false`.
   */
  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    /** Something else stands in front of it. */
    covered: boolean;
    say: Say;
    dropRegistry?: FileDropZoneRegistry | undefined;
  }

  let { widget, runtime, rev, covered, say, dropRegistry }: Props = $props();
  setContext(IN_POPUP, true);

  const prop = (name: string) => {
    void rev;
    return widget.props[name] ? runtime.evalPureExpr(widget.props[name]) : undefined;
  };
  const title = $derived.by(() => {
    void rev;
    return widget.props["title"] ? asText(runtime.evalText(widget.props["title"]), "") : "";
  });
  const closable = $derived(asBool(prop("closable"), true));
  const color = $derived(ownToneStyle(asText(prop("color"), ""), themeNamed(runtime.ir.app.theme)));
  const tone = $derived(color ? "own" : prop("tone") != null ? enumVariantLower(prop("tone"), "neutral") : undefined);
  const radius = $derived(cornerRadius(asText(prop("corners"), "")));
  const titleId = $derived(`gembarq-popup-title-${widget.id}`);

  // Before the fields in it take the cursor.
  const before = document.activeElement as HTMLElement | null;
  let box = $state<HTMLElement | undefined>(undefined);

  onMount(() => {
    if (!box?.contains(document.activeElement)) box?.focus();
    return () => {
      // Back to where the operator was, unless the app put the cursor somewhere.
      setTimeout(() => {
        const now = document.activeElement;
        if (before?.isConnected && before !== document.body && (!now || now === document.body)) before.focus();
      });
    };
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape" && closable) {
      e.preventDefault();
      runtime.dismissPopup(widget.id);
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
    if (at >= 0 && (e.shiftKey ? at > 0 : at < stops.length - 1)) return;
    e.preventDefault();
    stops[e.shiftKey ? stops.length - 1 : 0]!.focus();
  }
</script>

<div class="gembarq-alert-back" inert={covered}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="gembarq-alert gembarq-popup"
    data-size={enumVariantLower(prop("size"), "medium")}
    data-tone={tone}
    data-widget-id={widget.id}
    data-widget-kind="Popup"
    data-widget-name={widget.name ?? undefined}
    style={`${color}${radius === null ? "" : `border-radius:${radius}px;`}` || undefined}
    role="dialog"
    aria-modal="true"
    aria-labelledby={title ? titleId : undefined}
    aria-label={title ? undefined : (widget.name || say("Window"))}
    tabindex="-1"
    bind:this={box}
    onkeydown={onKeydown}
  >
    {#if title || closable}
      <div class="gembarq-popup-head">
        <h2 id={title ? titleId : undefined}><WidgetIcon name={asText(prop("icon"), "")} before />{title}</h2>
        {#if closable}
          <button type="button" class="gembarq-btn gembarq-popup-close" data-variant="ghost" aria-label={say("Close")} title={say("Close")} onclick={() => runtime.dismissPopup(widget.id)}><WidgetIcon name="cross" /></button>
        {/if}
      </div>
    {/if}
    <div class="gembarq-popup-body">
      {#each widget.children as child (child.id)}
        <WidgetRenderer widget={child} {runtime} {rev} designMode={false} {dropRegistry} />
      {/each}
    </div>
  </div>
</div>
