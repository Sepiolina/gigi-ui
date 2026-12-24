<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import type { GembarqRuntime, RuntimeValue } from "@gembarq/runtime-core";
  import { isRecordValue } from "@gembarq/runtime-core";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import { useScale } from "../scale.js";
  import { computeVirtualWindow } from "../virtualize.js";
  import { asNumber, asText, enumVariantLower } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    rule: HeightRule;
  }

  let { widget, runtime, rev, designMode, rule }: Props = $props();

  const scale = useScale();
  /** As in themes.css. */
  const rowHeight = $derived(38 * scale());
  let shownHeight = $state(0);
  let scrollTop = $state(0);

  let rows = $derived.by(() => {
    void rev;
    const raw = widget.props["rows"] ? runtime.evalPureExpr(widget.props["rows"]) : [];
    return Array.isArray(raw) ? raw : [];
  });

  let heightPx = $derived(shownHeight || ("px" in rule ? rule.px : 360));

  let rowKeyField = $derived.by(() => {
    void rev;
    return widget.props["row_key"] ? asText(runtime.evalPureExpr(widget.props["row_key"])) : "";
  });

  let columns = $derived(widget.children.filter((c) => c.kind === "Column"));

  let windowSlice = $derived(
    computeVirtualWindow(rows.length, rowHeight, heightPx, scrollTop, 6),
  );

  let visibleRows = $derived(rows.slice(windowSlice.startIndex, windowSlice.endIndex));

  function getRowKey(row: RuntimeValue, idx: number): string {
    if (rowKeyField && isRecordValue(row) && row[rowKeyField] !== undefined) {
      return `${asText(row[rowKeyField])}-${idx}`;
    }
    return String(idx);
  }

  /** Settings and cells may use values of the screen, so they are worked out again at every change. */
  function shown(col: IrWidget, prop: string): RuntimeValue | undefined {
    void rev;
    const expr = col.props[prop];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  function title(col: IrWidget): string {
    void rev;
    const expr = col.props["title"];
    return expr ? asText(runtime.evalText(expr)) : "";
  }

  function cell(col: IrWidget, prop: string, row: RuntimeValue): RuntimeValue | undefined {
    void rev;
    const expr = col.props[prop];
    return expr ? (prop === "value" ? runtime.evalTextWithRow(expr, row) : runtime.evalExprWithRow(expr, row)) : undefined;
  }

  function alignStyle(col: IrWidget): string {
    const align = asText(shown(col, "align"));
    return align ? `text-align:${align};` : "";
  }

  function handleScroll(ev: Event) {
    const el = ev.currentTarget as HTMLElement;
    scrollTop = el.scrollTop;
  }

  function handleRowClick(row: RuntimeValue) {
    if (designMode) return;
    runtime.emitWidgetEvent(widget.id, "row_selected", [row]);
  }
</script>

<div class="gembarq-fill-slot" use:fillWindow={rule}>
<div
  class="gembarq-table-wrap"
  bind:clientHeight={shownHeight}
  data-widget-kind="DataTable"
  data-widget-name={widget.name ?? undefined}
  onscroll={handleScroll}
>
  <table class="gembarq-table">
    <thead>
      <tr>
        {#each columns as col (col.id)}
          {@const width = asNumber(shown(col, "width"), 0)}
          <th style={`${alignStyle(col)}${width > 0 ? `width:calc(${width}px * var(--gembarq-scale));` : ""}` || undefined}>{title(col)}</th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#if windowSlice.topSpacerPx > 0}
        <tr aria-hidden="true" data-virtual-spacer="top">
          <td colspan={Math.max(1, columns.length)} style={`height:${windowSlice.topSpacerPx}px;padding:0;border:0;`}></td>
        </tr>
      {/if}

      {#each visibleRows as row, localIdx (getRowKey(row, windowSlice.startIndex + localIdx))}
        <tr
          data-clickable={!designMode}
          data-row-index={windowSlice.startIndex + localIdx}
          onclick={() => handleRowClick(row)}
        >
          {#each columns as col (col.id)}
            {@const cellVal = asText(cell(col, "value", row))}
            {@const cellTone = enumVariantLower(cell(col, "tone", row), "neutral")}
            <td style={alignStyle(col) || undefined}>
              <span class="gembarq-cell-tone" data-tone={cellTone}>{cellVal}</span>
            </td>
          {/each}
        </tr>
      {/each}

      {#if windowSlice.bottomSpacerPx > 0}
        <tr aria-hidden="true" data-virtual-spacer="bottom">
          <td colspan={Math.max(1, columns.length)} style={`height:${windowSlice.bottomSpacerPx}px;padding:0;border:0;`}></td>
        </tr>
      {/if}
    </tbody>
  </table>
</div>
</div>
