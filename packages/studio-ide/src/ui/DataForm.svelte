<script lang="ts">
  /**
   * Data that goes to a server or comes back, as a form instead of JSON (A-74): a line for each field,
   * a table for rows, a list for plain values, and the same again for what is inside. The types of the
   * app say what each field is; without them the data itself does. `fixed` only shows it.
   */
  import type { IrApp } from "@gembarq/ir-types";
  import { sampleWireValue } from "@gembarq/runtime-core";
  import { tr } from "../i18n/index.js";
  import { cellText, type Row } from "../model/made-up-server.js";
  import { fieldsIn, shapeOf } from "../model/data-form.js";
  import { baseType, columnType, type RowType } from "../model/server-data.js";
  import BodyText from "./BodyText.svelte";
  import DataForm from "./DataForm.svelte";
  import Icon from "./Icon.svelte";
  import RowsTable from "./RowsTable.svelte";
  import ValueInput from "./ValueInput.svelte";

  interface Props {
    /** Name of the data, also of its table of rows. */
    label: string;
    value: unknown;
    ir?: IrApp | null;
    type?: RowType | null;
    fixed?: boolean;
    onValue?: (value: unknown) => void;
  }

  let { label, value, ir = null, type = null, fixed = false, onValue = () => undefined }: Props = $props();
  const shape = $derived(shapeOf(value, ir, type));
  const fields = $derived(shape === "fields" ? fieldsIn(value, ir, type) : []);
  const item = $derived.by<RowType | null>(() => {
    const base = ir && type ? baseType(type.ty, ir) : null;
    return base?.k === "list" ? { ty: base.of, jsonCase: type!.jsonCase } : null;
  });
  const items = $derived(shape === "list" || shape === "rows" ? ((value ?? []) as readonly unknown[]) : []);

  function setField(name: string, v: unknown): void {
    onValue({ ...((value ?? {}) as Row), [name]: v });
  }
  const setItem = (i: number, v: unknown): void => onValue(items.map((x, n) => (n === i ? v : x)));
  const example = (t: RowType, name: string, row?: number): unknown => sampleWireValue(t.ty, ir!, t.jsonCase, name, row);
</script>

{#snippet plain(v: unknown)}
  {#if v === null || v === undefined || v === ""}<span class="muted">{v === "" ? tr("(empty)") : tr("Nothing")}</span>{:else if typeof v === "boolean"}{v ? tr("Yes") : tr("No")}{:else}{cellText(v)}{/if}
{/snippet}

{#if shape === "rows"}
  <RowsTable {label} rows={items as readonly Row[]} {ir} type={item} {fixed} empty={tr("An empty list: nothing was found.")} onRows={onValue} />
{:else if shape === "list"}
  <ul class="data-list" aria-label={label}>
    {#each items as v, i (i)}
      <li>
        {#if fixed}{@render plain(v)}{:else}
          <ValueInput label={tr("{1}, row {2}", label, i + 1)} value={v} ir={ir!} type={item ? columnType(ir!, "", item.ty) : undefined} onValue={(x) => setItem(i, x)} />
          <button type="button" class="icon-btn small" aria-label={tr("Delete row {1}", i + 1)} title={tr("Delete row {1}", i + 1)} onclick={() => onValue(items.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
        {/if}
      </li>
    {:else}<li class="muted">{tr("Nothing")}</li>{/each}
  </ul>
  {#if !fixed}<button type="button" class="btn small" onclick={() => onValue([...items, item ? example(item, label, items.length + 1) : (items.at(-1) ?? "")])}><Icon name="plus" size={13} />{tr("Add")}</button>{/if}
{:else if shape === "fields"}
  <div class="data-form" class:fixed role="group" aria-label={label}>
    {#each fields as f (f.name)}
      {#if f.inside}
        <section class="data-inside">
          <h5>{f.name}{#if f.unused}<span class="data-unused" title={tr("The app does not use this")}>{tr("not used")}</span>{/if}
            {#if !fixed && f.column?.optional && f.value != null}<button type="button" class="link" onclick={() => setField(f.name, null)}>{tr("Leave empty")}</button>{/if}</h5>
          {#if f.value === null || f.value === undefined}
            <p class="muted">{tr("Nothing")}{#if !fixed && f.type}{" "}<button type="button" class="link" onclick={() => setField(f.name, example({ ...f.type!, ty: f.column!.base }, f.name))}>{tr("Fill in an example")}</button>{/if}</p>
          {:else}
            <DataForm label={f.name} value={f.value} {ir} type={f.type} {fixed} onValue={(v) => setField(f.name, v)} />
          {/if}
        </section>
      {:else if fixed}
        <div class="data-line"><span class="data-name">{f.name}</span><span class="data-value">{@render plain(f.value)}</span></div>
      {:else}
        <div class="data-line"><span class="data-name" class:unused={f.unused} title={f.unused ? tr("The app does not use this") : (f.column?.words ?? undefined)}>{f.name}</span><ValueInput label={f.name} value={f.value} ir={ir!} type={f.column} jsonCase={type?.jsonCase} onValue={(v) => setField(f.name, v)} /></div>
      {/if}
    {:else}<p class="muted">{tr("Nothing")}</p>{/each}
  </div>
{:else if shape === "text" && !fixed}
  <BodyText {label} {value} {onValue} />
{:else if fixed}
  <p class="data-plain">{@render plain(value)}</p>
{:else}
  <div class="data-line alone"><ValueInput {label} {value} ir={ir!} type={ir && type ? columnType(ir, label, type.ty) : undefined} {onValue} /></div>
{/if}
