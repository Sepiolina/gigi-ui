<script lang="ts">
  import type { IrWidget } from "@gigiui/ir-types";
  import type { GigiRuntime } from "@gigiui/runtime-core";
  import { asBool, asNumber, asText } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GigiRuntime;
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
  class="gigi-logview"
  style={`height:${heightPx}px;`}
  data-widget-kind="LogView"
  data-widget-name={widget.name ?? undefined}
  role="log"
>
  {#each rows as row, idx (idx)}
    {@const ts = widget.props["time"] ? asText(runtime.evalExprWithRow(widget.props["time"], row)) : ""}
    {@const level = widget.props["level"] ? asText(runtime.evalExprWithRow(widget.props["level"], row)) : ""}
    {@const text = widget.props["text"] ? asText(runtime.evalExprWithRow(widget.props["text"], row)) : ""}
    <div class="gigi-log-line">
      {#if ts}<span class="gigi-log-ts">[{ts}]</span>{/if}
      {#if level}<span class="gigi-log-level">[{level}]</span>{/if}
      <span class="gigi-log-text">{text}</span>
    </div>
  {/each}
</div>
