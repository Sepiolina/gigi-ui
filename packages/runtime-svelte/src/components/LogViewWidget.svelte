<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import type { GembarqRuntime, RuntimeValue } from "@gembarq/runtime-core";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import { asBool, asText } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    rule: HeightRule;
  }

  let { widget, runtime, rev, rule }: Props = $props();
  let containerEl: HTMLDivElement | undefined = $state();

  let rows = $derived.by(() => {
    void rev;
    const raw = widget.props["rows"] ? runtime.evalPureExpr(widget.props["rows"]) : [];
    return Array.isArray(raw) ? raw : [];
  });

  let follow = $derived.by(() => {
    void rev;
    return widget.props["follow"]
      ? asBool(runtime.evalPureExpr(widget.props["follow"]), true)
      : true;
  });

  /** A line may use values of the screen, so it is worked out again at every change. */
  function part(prop: string, row: RuntimeValue): string {
    void rev;
    const expr = widget.props[prop];
    return expr ? asText(runtime.evalExprWithRow(expr, row)) : "";
  }

  $effect(() => {
    void rows.length;
    if (follow && containerEl) {
      containerEl.scrollTop = containerEl.scrollHeight;
    }
  });
</script>

<div class="gembarq-fill-slot" use:fillWindow={rule}>
<div
  bind:this={containerEl}
  class="gembarq-logview"
  data-widget-kind="LogView"
  data-widget-name={widget.name ?? undefined}
  role="log"
>
  {#each rows as row, idx (idx)}
    {@const ts = part("time", row)}
    {@const level = part("level", row)}
    {@const text = part("text", row)}
    <div class="gembarq-log-line">
      {#if ts}<span class="gembarq-log-ts">[{ts}]</span>{/if}
      {#if level}<span class="gembarq-log-level">[{level}]</span>{/if}
      <span class="gembarq-log-text">{text}</span>
    </div>
  {/each}
</div>
</div>
