<script lang="ts">
  /** Rows of made-up data as a table to type in (A-72). */
  import { tr } from "../i18n/index.js";
  import { cellText, cellValue, columnsOf, nextRow, type Row } from "../model/made-up-server.js";
  import Icon from "./Icon.svelte";

  interface Props {
    label: string;
    rows: readonly Row[];
    onRows: (rows: readonly Row[]) => void;
  }

  let { label, rows, onRows }: Props = $props();
  const PAGE = 25;
  let shown = $state(PAGE);
  const columns = $derived(columnsOf(rows));

  function setCell(i: number, col: string, text: string): void {
    const was = rows[i]![col];
    if (cellText(was) === text) return;
    onRows(rows.map((r, n) => (n === i ? { ...r, [col]: cellValue(text, was, rows.map((x) => x[col])) } : r)));
  }

  function add(): void {
    onRows([...rows, nextRow(rows)]);
    shown = Math.max(shown, rows.length + 1);
  }
</script>

<div class="rows-table">
  <div class="rows-scroll">
    <table aria-label={label}>
      <thead><tr>{#each columns as c (c)}<th>{c}</th>{/each}<th><span class="sr-only">{tr("Delete")}</span></th></tr></thead>
      <tbody>
        {#each rows.slice(0, shown) as row, i (i)}
          <tr>
            {#each columns as c (c)}
              {@const v = row[c]}
              <td>
                {#if typeof v === "boolean"}
                  <input type="checkbox" checked={v} aria-label={tr("{1}, row {2}", c, i + 1)} onchange={(e) => onRows(rows.map((r, n) => (n === i ? { ...r, [c]: e.currentTarget.checked } : r)))} />
                {:else}
                  <input class:number={typeof v === "number"} value={cellText(v)} placeholder={v === null || v === undefined ? "–" : ""} size={Math.min(28, Math.max(5, c.length, cellText(v).length))} aria-label={tr("{1}, row {2}", c, i + 1)} onchange={(e) => setCell(i, c, e.currentTarget.value)} />
                {/if}
              </td>
            {/each}
            <td><button type="button" class="icon-btn small" aria-label={tr("Delete row {1}", i + 1)} title={tr("Delete row {1}", i + 1)} disabled={rows.length === 1} onclick={() => onRows(rows.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div class="rows-foot">
    <button type="button" class="btn small" onclick={add}><Icon name="plus" size={13} />{tr("Add a row")}</button>
    <span class="muted">{rows.length === 1 ? tr("1 row") : tr("{1} rows", rows.length)}</span>
    {#if rows.length > shown}<button type="button" class="link" onclick={() => (shown = rows.length)}>{tr("Show all")}</button>{/if}
  </div>
</div>
