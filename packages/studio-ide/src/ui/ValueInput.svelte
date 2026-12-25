<script lang="ts">
  /** One plain value of made-up data, with the control that suits it (A-74). */
  import type { IrApp } from "@gembarq/ir-types";
  import { tr } from "../i18n/index.js";
  import { misfits } from "../model/fits.js";
  import { cellText } from "../model/made-up-server.js";
  import { typedCell } from "../model/rows-table.js";
  import type { ColumnType } from "../model/server-data.js";

  interface Props {
    label: string;
    value: unknown;
    ir: IrApp;
    /** What the app expects; without it the value itself says. */
    type: ColumnType | undefined;
    jsonCase?: string | null | undefined;
    onValue: (value: unknown) => void;
  }

  let { label, value, ir, type, jsonCase = null, onValue }: Props = $props();
  const empty = $derived(value === null || value === undefined);
  const bad = $derived(type ? misfits(value ?? null, type.ty, ir, jsonCase)[0] : undefined);
  const yesNo = $derived(typeof value === "boolean" || (empty && type?.base.k === "bool"));

  const set = (text: string): void => {
    if (text !== cellText(value)) onValue(typedCell(text, type, value, [value]));
  };
</script>

{#if yesNo && !type?.optional}
  <span class="switch-line"><input type="checkbox" class="switch" checked={value === true} aria-label={label} onchange={(e) => onValue(e.currentTarget.checked)} />{value === true ? tr("Yes") : tr("No")}</span>
{:else if yesNo}
  <select aria-label={label} value={empty ? "" : String(value)} onchange={(e) => onValue(e.currentTarget.value === "" ? null : e.currentTarget.value === "true")}>
    <option value="">{tr("Nothing")}</option><option value="true">{tr("Yes")}</option><option value="false">{tr("No")}</option>
  </select>
{:else if type?.choices && (empty || type.choices.includes(String(value)))}
  <select aria-label={label} aria-invalid={bad !== undefined} value={cellText(value)} onchange={(e) => onValue(e.currentTarget.value === "" ? null : e.currentTarget.value)}>
    {#if type.optional || empty}<option value="">{tr("Nothing")}</option>{/if}
    {#each type.choices as c (c)}<option value={c}>{c}</option>{/each}
  </select>
{:else}
  <input class:number={typeof value === "number"} aria-label={label} aria-invalid={bad !== undefined} title={bad ? tr("This should be {1}.", type?.words ?? "") : (type?.words ?? undefined)} value={cellText(value)} placeholder={type?.optional ? tr("Nothing") : ""} spellcheck="false" onchange={(e) => set(e.currentTarget.value)} />
{/if}
