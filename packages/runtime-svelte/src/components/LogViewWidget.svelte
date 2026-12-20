<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { asBool, asNumber, asText } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
  }

  let { widget, runtime, rev }: Props = $props();
  let containerEl: HTMLDivElement | undefined = $state();

  let rows = $derived.by(() => {
    void rev;
    const raw = widget.props["rows"] ? runtime.evalPureExpr(widget.props["rows"]) : [];
    return Array.isArray(raw) ? raw : [];
  });

  let heightPx = $derived.by(() => {
    void rev;
    return widget.props["height"]
      ? asNumber(runtime.evalPureExpr(widget.props["height"]), 240)
      : 240;
  });

  let follow = $derived.by(() => {
    void rev;
    return widget.props["follow"]
      ? asBool(runtime.evalPureExpr(widget.props["follow"]), true)
      : true;
  });

  $effect(() => {
    void rows.length;
    if (follow && containerEl) {
      containerEl.scrollTop = containerEl.scrollHeight;
    }
  });
</script>

<div
  bind:this={containerEl}
  class="gembarq-logview"
  style={`height:${heightPx}px;`}
  data-widget-kind="LogView"
  data-widget-name={widget.name ?? undefined}
  role="log"
>
  {#each rows as row, idx (idx)}
    {@const ts = widget.props["time"] ? asText(runtime.evalExprWithRow(widget.props["time"], row)) : ""}
    {@const level = widget.props["level"] ? asText(runtime.evalExprWithRow(widget.props["level"], row)) : ""}
    {@const text = widget.props["text"] ? asText(runtime.evalExprWithRow(widget.props["text"], row)) : ""}
    <div class="gembarq-log-line">
      {#if ts}<span class="gembarq-log-ts">[{ts}]</span>{/if}
      {#if level}<span class="gembarq-log-level">[{level}]</span>{/if}
      <span class="gembarq-log-text">{text}</span>
    </div>
  {/each}
</div>
