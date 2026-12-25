<script lang="ts">
  /**
   * What is in the made-up servers and on the made-up client PC (A-73): rows, records, files and
   * settings. Each shows what the app starts with; while it plays, rows also show as they are now.
   */
  import type { IrApp, IrConfigField } from "@gembarq/ir-types";
  import { sampleFolder, type MockScenarioFile } from "@gembarq/mock-sim";
  import { tr } from "../i18n/index.js";
  import { cellText, resourcesOf, withCollection, withResource, type Row } from "../model/made-up-server.js";
  import { typedCell } from "../model/rows-table.js";
  import { misfits } from "../model/fits.js";
  import { without, withoutCollection, type Spot } from "../model/server-checks.js";
  import { appFolders, collectionRowType, columnTypes, picksFiles, recordFiles, settingColumn, type RowType } from "../model/server-data.js";
  import { sampleFile } from "../preview/sample-mocks.js";
  import type { DataNow } from "../preview/session.js";
  import Icon from "./Icon.svelte";
  import MadeUpFiles from "./MadeUpFiles.svelte";
  import RealServerOffer from "./RealServerOffer.svelte";
  import RowsTable from "./RowsTable.svelte";

  interface Props {
    ir: IrApp;
    file: MockScenarioFile;
    scenario: string;
    /** What the running app made of it; `null` while nothing plays. */
    dataNow: DataNow | null;
    focus: Spot | null;
    onPut: (file: MockScenarioFile, typing?: boolean) => void;
    onReset: (name: string) => void;
    /** Says something, with a way back if it was a change. */
    onNote: (text: string, undo?: boolean) => void;
  }

  let { ir, file, scenario, dataNow, focus, onPut, onReset, onNote }: Props = $props();

  /** The tables that show what is there now. */
  let nowOpen = $state<Readonly<Record<string, boolean>>>({});
  let root = $state<HTMLElement>();
  const collections = $derived(Object.keys(file.collections ?? {}));
  const offers = $derived(resourcesOf(ir, file, scenario));
  const stores = $derived(recordFiles(ir));
  const records = $derived([...new Set([...stores.keys(), ...Object.keys(file.records ?? {})])]);
  const wanted = $derived(appFolders(ir));
  const folders = $derived([...new Set([...wanted.keys(), ...Object.keys(file.folders ?? {})])]);
  const picks = $derived(picksFiles(ir) || Object.keys(file.files ?? {}).length > 0);
  const nothing = $derived(collections.length + offers.length + records.length + folders.length + ir.config.length === 0 && !picks);

  $effect(() => {
    if (!focus || !root) return;
    const at = focus.kind === "settings" ? "settings" : "name" in focus ? `${focus.kind}:${focus.name}` : "";
    const el = root.querySelector<HTMLElement>(`[data-part="${CSS.escape(at)}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
  });

  const sameRows = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);

  function setRecords(name: string, rows: readonly Row[]): void {
    onPut(rows.length > 0 ? { ...file, records: { ...file.records, [name]: rows } } : without(file, "records", name));
  }

  function setFolder(name: string, files: Readonly<Record<string, string>>, typing = false): void {
    onPut({ ...file, folders: { ...file.folders, [name]: files } }, typing);
  }

  function setPicks(files: Readonly<Record<string, string>>, typing = false): void {
    const { files: _, ...rest } = file;
    onPut(Object.keys(files).length > 0 ? { ...file, files } : (rest as MockScenarioFile), typing);
  }

  function setSetting(c: IrConfigField, text: string): void {
    if (text.trim() === "") onPut(without(file, "config", c.key));
    else onPut({ ...file, config: { ...file.config, [c.key]: typedCell(text, settingColumn(ir, c), undefined, []) } });
  }

  /** What the setting is when nothing is typed. */
  function usual(c: IrConfigField): string {
    const d = c.default as { readonly value?: unknown; readonly ms?: unknown } | null | undefined;
    const v = d?.value ?? d?.ms;
    return ["string", "number", "boolean"].includes(typeof v) ? String(v) : d ? tr("as the app says") : tr("made up");
  }

  /** The first file of a made-up folder that fits what the app looks for. */
  function freshIn(pattern: string): { name: string; text: string } {
    const [name, text] = Object.entries(sampleFolder(pattern, (n) => sampleFile(ir, n)))[0] ?? ["notes.txt", ""];
    return { name: name.slice(name.lastIndexOf("/") + 1), text: typeof text === "string" ? text : "" };
  }
</script>

{#snippet table(kind: "rows" | "records", name: string, title: string, rows: readonly Row[], type: RowType | null, live: readonly Row[] | undefined, set: (rows: readonly Row[]) => void)}
  {@const id = `${kind}:${name}`}
  {@const showNow = nowOpen[id] === true && live !== undefined}
  {@const changed = live !== undefined && !sameRows(live, rows)}
  <section class="data-part" data-part={id} aria-label={title}>
    <div class="data-head">
      <h4>{title}</h4>
      {#if live !== undefined}
        <div class="segmented" role="radiogroup" aria-label={tr("Which rows")}>
          <button type="button" role="radio" aria-checked={!showNow} class:active={!showNow} onclick={() => (nowOpen = { ...nowOpen, [id]: false })}>{tr("At the start")}</button>
          <button type="button" role="radio" aria-checked={showNow} class:active={showNow} class:changed title={changed ? tr("Your app has changed them") : tr("Your app has not changed them")} onclick={() => (nowOpen = { ...nowOpen, [id]: true })}>{tr("Now")}</button>
        </div>
      {/if}
    </div>
    {#if showNow}
      <RowsTable label={tr("{1}, now", title)} rows={live} {ir} {type} fixed empty={tr("No rows are left.")} />
      {#if changed}
        <div class="rows-foot">
          <button type="button" class="btn small" onclick={() => { set(live); onNote(tr("The app starts with these rows from now on."), true); }}>{tr("Keep as the start")}</button>
          {#if kind === "rows"}<button type="button" class="btn small" onclick={() => { onReset(name); onNote(tr("The rows are as at the start. The app sees it when it asks again.")); }}>{tr("Start again")}</button>{/if}
        </div>
      {/if}
    {:else}
      <RowsTable label={title} {rows} {ir} {type} empty={kind === "rows" ? tr("No rows: the app starts with an empty list.") : tr("No records: the app starts with none.")} onRows={set} />
    {/if}
  </section>
{/snippet}

<div class="data-setup" bind:this={root}>
  {#if nothing}
    <p class="muted">{tr("This app needs no made-up data. Its servers answer with what stands in their cases.")}</p>
  {:else}
    <p class="hint">{tr("Your app starts with this data each time it plays. Only Preview and tests use it.")}</p>
  {/if}
  {#each offers as r (r.keys[0])}
    <RealServerOffer resource={r} onTurnOn={() => { onPut(withResource(ir, file, scenario, r)); onNote(tr("The rows of “{1}” are here now.", r.name), true); }} />
  {/each}
  {#each collections as name (name)}
    {@const c = file.collections![name]!}
    {@const type = collectionRowType(ir, file, name)}
    {@render table("rows", name, tr("Rows of “{1}”", name), c.rows ?? [], type, dataNow?.rows[name], (rows) => onPut(withCollection(file, name, rows)))}
    <div class="data-more">
      <label>{tr("Told apart by")}
        <select value={c.key ?? "id"} onchange={(e) => onPut({ ...file, collections: { ...file.collections, [name]: { ...c, key: e.currentTarget.value } } })}>
          {#each [...new Set([c.key ?? "id", ...(type ? columnTypes(ir, type).map((x) => x.name) : Object.keys(c.rows?.[0] ?? {}))])] as k (k)}<option value={k}>{k}</option>{/each}
        </select></label>
      <code>{c.path}</code>
      <span class="spacer"></span>
      <button type="button" class="link" onclick={() => { onPut(withoutCollection(file, name)); onNote(tr("Deleted the rows of “{1}”.", name), true); }}>{tr("Delete these rows")}</button>
    </div>
  {/each}
  {#each records as name (name)}
    {@render table("records", name, tr("Records “{1}”", name), (file.records?.[name] ?? []) as readonly Row[], stores.get(name) ?? null, dataNow?.records[name] as readonly Row[] | undefined, (rows) => setRecords(name, rows))}
  {/each}
  {#each folders as name (name)}
    <section class="data-part" data-part={`folder:${name}`} aria-label={tr("Folder “{1}”", name)}>
      <div class="data-head"><h4>{tr("Folder “{1}”", name)}</h4>{#if wanted.get(name)}<code>{wanted.get(name)}</code>{/if}</div>
      <MadeUpFiles label={tr("Folder “{1}”", name)} files={file.folders?.[name] ?? {}} fresh={() => freshIn(wanted.get(name) ?? "")} onFiles={(files, typing) => setFolder(name, files, typing)} />
    </section>
  {/each}
  {#if picks}
    <section class="data-part" aria-label={tr("Files to open")}>
      <div class="data-head"><h4>{tr("Files to open")}</h4></div>
      <p class="hint">{tr("What the app finds when it asks for a file.")}</p>
      <MadeUpFiles label={tr("Files to open")} files={file.files ?? {}} fresh={() => freshIn("*.txt")} onFiles={setPicks} />
    </section>
  {/if}
  {#if ir.config.length > 0}
    <section class="data-part" data-part="settings" aria-label={tr("Settings of the client PC")}>
      <div class="data-head"><h4>{tr("Settings of the client PC")}</h4></div>
      <div class="data-settings">
        {#each ir.config as c (c.key)}
          {@const col = settingColumn(ir, c)}
          {@const v = file.config?.[c.key]}
          {@const bad = v === undefined ? undefined : misfits(v, c.ty, ir, null)[0]}
          <label class="data-setting"><span>{c.key}</span>
            {#if col.base.k === "bool" || col.choices}
              <select value={v === undefined ? "" : cellText(v)} aria-label={c.key} onchange={(e) => setSetting(c, e.currentTarget.value)}>
                <option value="">{usual(c)}</option>
                {#each col.choices ?? ["true", "false"] as x (x)}<option value={x}>{x}</option>{/each}
              </select>
            {:else}
              <input value={cellText(v)} aria-label={c.key} placeholder={usual(c)} aria-invalid={bad !== undefined} title={col.words ?? undefined} spellcheck="false" onchange={(e) => setSetting(c, e.currentTarget.value)} />
            {/if}
          </label>
          {#if bad}<p class="error">{tr("This should be {1}.", col.words ?? "")}</p>{/if}
        {/each}
      </div>
    </section>
  {/if}
</div>
