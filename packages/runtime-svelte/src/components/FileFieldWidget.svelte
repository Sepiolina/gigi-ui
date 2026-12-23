<script lang="ts">
  import type { IrWidget } from "@gembarq/ir-types";
  import { isFileValue, makeFileValue, type GembarqRuntime, type RuntimeValue } from "@gembarq/runtime-core";
  import { dialogFilters, sizeText, textList } from "../file-tools.js";
  import { asText } from "../widget-utils.js";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    enabled: boolean;
  }

  /** `FileField` (A-60): a field with the system's file dialog behind it. */
  let { widget, runtime, rev, designMode, enabled }: Props = $props();

  function prop(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  let own = $state.raw<RuntimeValue>(null);
  let value = $derived.by(() => {
    void rev;
    const place = widget.binds["bind"];
    const v = place ? runtime.readPlaceValue(place) : own;
    return isFileValue(v) ? v.handle : null;
  });
  let label = $derived(asText(prop("label"), ""));
  let placeholder = $derived(asText(prop("placeholder"), "") || "No file picked");
  let asking = $state(false);
  let locked = $derived(designMode || !enabled);

  function keep(v: RuntimeValue): void {
    own = v;
    const place = widget.binds["bind"];
    if (place) runtime.writeTwoWayBind(place, v);
  }

  async function browse(): Promise<void> {
    if (locked || asking) return;
    asking = true;
    try {
      const files = await runtime.pickFiles(dialogFilters(textList(prop("accept"))), false);
      if (!files?.[0]) return;
      const file = makeFileValue(files[0]);
      keep(file);
      runtime.emitWidgetEvent(widget.id, "picked", [file]);
    } finally {
      asking = false;
    }
  }
</script>

<div class="gembarq-field">
  {#if label}<span class="gembarq-field-label">{label}</span>{/if}
  <div class="gembarq-input gembarq-file-field" data-empty={value === null}>
    <button type="button" class="gembarq-file-pick" disabled={locked || asking} aria-label={`${label || "File"}: ${value ? value.name : placeholder}. Browse…`} onclick={() => void browse()}>
      <span>{value ? value.name : placeholder}{#if value}<small> {sizeText(value.size)}</small>{/if}</span>
      <b>Browse…</b>
    </button>
    {#if value && !locked}
      <button type="button" class="gembarq-mini-btn icon" aria-label="Take the file out" title="Take the file out" onclick={() => keep(null)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
      </button>
    {/if}
  </div>
</div>
