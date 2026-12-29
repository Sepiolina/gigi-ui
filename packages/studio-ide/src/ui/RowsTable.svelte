<script lang="ts">
  /** Rows of made-up data as a table to type in, or to paste a piece of a spreadsheet into (A-72, A-73). */
  import type { IrApp } from "@gembarq/ir-types";
  import { tr } from "../i18n/index.js";
  import type { Misfit } from "../model/fits.js";
  import { cellText, nextRow, type Row } from "../model/made-up-server.js";
  import { isTable, pastedRows, tableColumns, typedCell } from "../model/rows-table.js";
  import { rowMisfits } from "../model/server-checks.js";
  import { columnTypes, sampleRow, type RowType } from "../model/server-data.js";
  import Icon from "./Icon.svelte";

  interface Props {
    label: string;
    rows: readonly Row[];
    /** What the app expects in a row; without it the rows themselves say. */
    ir?: IrApp | null;
    type?: RowType | null;
    /** Only to look at. */
    fixed?: boolean;
    /** What it means that there are no rows. */
    empty?: string;
    onRows?: (rows: readonly Row[]) => void;
  }

  let { label, rows, ir = null, type = null, fixed = false, empty = tr("No rows."), onRows = () => undefined }: Props = $props();
  const PAGE = 25;
  let shown = $state(PAGE);
  let table = $state<HTMLTableElement>();
  const types = $derived(ir && type ? columnTypes(ir, type) : null);
  const columns = $derived(tableColumns(rows, types));
  const bad = $derived<ReadonlyMap<string, Misfit>>(ir && type && !fixed ? new Map(rowMisfits(ir, type, rows).map((m) => [`${String(m.at[0])}/${String(m.at[1] ?? "")}`, m])) : new Map());
  const typeOf = (c: string) => types?.find((t) => t.name === c);
  const numeric = (c: string): boolean => (types ? ["int", "float", "duration"].includes(typeOf(c)?.base.k ?? "") : typeof rows[0]?.[c] === "number");

  function set(i: number, col: string, value: unknown): void {
    onRows(rows.map((r, n) => (n === i ? { ...r, [col]: value } : r)));
  }

  function setCell(i: number, col: string, text: string): void {
    const was = rows[i]![col];
    if (cellText(was) !== text) set(i, col, typedCell(text, typeOf(col), was, rows.map((x) => x[col])));
  }

  const fresh = (all: readonly Row[]): Row => {
    const made = ir && type ? sampleRow(ir, type, all.length + 1) : {};
    return all.length > 0 ? { ...made, ...nextRow(all) } : made;
  };

  function add(): void {
    onRows([...rows, fresh(rows)]);
    shown = Math.max(shown, rows.length + 1);
  }

  function paste(e: ClipboardEvent, row: number, column: number): void {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!isTable(text)) return;
    e.preventDefault();
    const next = pastedRows(rows, types, { row, column }, text, fresh);
    shown = Math.max(shown, next.length);
    onRows(next);
  }

  /** Enter and the arrows go to the cell above or below, as in a spreadsheet. */
  function walk(e: KeyboardEvent, row: number, column: number): void {
    const by = e.key === "Enter" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (by === 0 || e.isComposing || (e.target instanceof HTMLSelectElement && e.key !== "Enter")) return;
    const next = table?.querySelector<HTMLElement>(`[data-cell="${row + by}/${column}"]`);
    e.preventDefault();
    if (next) next.focus();
    else (e.target as HTMLElement).blur();
  }
</script>

<div class="rows-table">
  {#if rows.length > 0 && columns.length > 0}
    <div class="rows-scroll">
      <table aria-label={label} bind:this={table}>
        <thead><tr>{#each columns as c (c)}<th class:number={numeric(c)} title={typeOf(c)?.words ?? undefined}>{c}</th>{/each}{#if !fixed}<th><span class="sr-only">{tr("Delete")}</span></th>{/if}</tr></thead>
        <tbody>
          {#each rows.slice(0, shown) as row, i (i)}
            <tr class:bad={bad.has(`${i}/`)}>
              {#each columns as c, n (c)}
                {@const v = row[c]}
                {@const t = typeOf(c)}
                {@const m = bad.get(`${i}/${c}`)}
                {@const name = tr("{1}, row {2}", c, i + 1)}
                <td class:bad={m !== undefined} title={m?.text}>
                  {#if fixed}
                    <span class="rows-fixed" class:number={typeof v === "number"}>{#if typeof v === "boolean"}{#if v}<Icon name="check" size={12} />{:else}-{/if}{:else}{cellText(v) || "-"}{/if}</span>
                  {:else if typeof v === "boolean" && !m}
                    <input data-cell="{i}/{n}" type="checkbox" checked={v} aria-label={name} onkeydown={(e) => walk(e, i, n)} onchange={(e) => set(i, c, e.currentTarget.checked)} />
                  {:else if t?.choices && (v == null || t.choices.includes(String(v)))}
                    <select data-cell="{i}/{n}" aria-label={name} aria-invalid={m !== undefined} value={cellText(v)} onkeydown={(e) => walk(e, i, n)} onchange={(e) => set(i, c, e.currentTarget.value === "" ? null : e.currentTarget.value)}>
                      {#if t.optional || v == null}<option value="">-</option>{/if}
                      {#each t.choices as x (x)}<option value={x}>{x}</option>{/each}
                    </select>
                  {:else}
                    <input data-cell="{i}/{n}" class:number={typeof v === "number"} value={cellText(v)} placeholder={v === null || v === undefined ? "-" : ""} size={Math.min(28, Math.max(5, c.length, cellText(v).length))} aria-label={name} aria-invalid={m !== undefined} spellcheck="false" onpaste={(e) => paste(e, i, n)} onkeydown={(e) => walk(e, i, n)} onchange={(e) => setCell(i, c, e.currentTarget.value)} />
                  {/if}
                </td>
              {/each}
              {#if !fixed}<td><button type="button" class="icon-btn small" aria-label={tr("Delete row {1}", i + 1)} title={tr("Delete row {1}", i + 1)} onclick={() => onRows(rows.filter((_, k) => k !== i))}><Icon name="close" size={13} /></button></td>{/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <p class="muted rows-empty">{empty}</p>
  {/if}
  <div class="rows-foot">
    {#if !fixed && (types || columns.length > 0)}<button type="button" class="btn small" title={tr("Rows copied from a spreadsheet can be pasted into a cell")} onclick={add}><Icon name="plus" size={13} />{tr("Add a row")}</button>{/if}
    {#if rows.length > 0}<span class="muted">{rows.length === 1 ? tr("1 row") : tr("{1} rows", rows.length)}</span>{/if}
    {#if rows.length > shown}<button type="button" class="link" onclick={() => (shown = rows.length)}>{tr("Show all")}</button>{/if}
  </div>
</div>
