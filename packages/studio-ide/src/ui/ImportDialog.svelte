<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import type { ApiView, EditCommand, ViewModel } from "@gembarq/ir-types/edit";
  import { METHODS } from "../model/connections.js";
  import { alreadyThere, parseOpenApi, pathPrefix, planImport, type ApiDescription, type ApiOperation } from "../model/openapi.js";
  import Modal from "./Modal.svelte";

  /** Adds requests picked from a server's OpenAPI file (A-52). The file is read here; nothing is fetched. */
  interface Props {
    view: ViewModel;
    api: ApiView;
    /** Sends a command; `view` shows the change when it resolves. */
    run: (cmd: EditCommand) => Promise<string | null>;
    onDone: (added: number) => void;
  }

  let { view, api, run, onDone }: Props = $props();
  let found = $state.raw<ApiDescription | null>(null);
  let picked = $state.raw<ReadonlySet<string>>(new Set());
  let search = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  let added = $state(0);

  const prefix = $derived(found ? pathPrefix(found.base, view, api) : "");
  const there = $derived(new Set(found?.operations.filter((o) => alreadyThere(o, api, prefix)).map((o) => o.id)));
  const shown = $derived.by(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return found?.operations.filter((o) => words.every((w) => `${o.path} ${o.name} ${o.summary} ${o.tag} ${o.method}`.toLowerCase().includes(w))) ?? [];
  });
  const MAX_SHOWN = 200;
  const label = (o: ApiOperation): string => METHODS.find((m) => m.id === o.method)!.hint;
  const plural = (n: number): string => n === 1 ? tr("1 request") : tr("{1} requests", n);

  async function choose(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const f = e.currentTarget.files?.[0];
    if (!f) return;
    error = null;
    found = null;
    picked = new Set();
    try {
      const r = parseOpenApi(await f.text());
      if (r.ok) found = r.api;
      else error = message(r.message);
    } catch {
      error = tr("This file can't be read.");
    }
  }

  function toggle(id: string, on: boolean): void {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    picked = next;
  }

  async function add(): Promise<void> {
    if (!found || busy) return;
    busy = true;
    error = null;
    try {
      const ops = found.operations.filter((o) => picked.has(o.id));
      const cmds = planImport(ops, view, api, prefix);
      for (const [i, cmd] of cmds.entries()) {
        error = await run({ ...cmd, api: api.node });
        if (error) {
          error = tr("“{1}” was not added: {2}", ops[i]!.path, error);
          return;
        }
        added++;
        toggle(ops[i]!.id, false);
      }
      onDone(added);
    } finally {
      busy = false;
    }
  }
</script>

<Modal title={tr("Add requests from an OpenAPI file")} kind="connect live-dialog" onClose={() => onDone(added)}>
  <p class="muted"><Words text="Many servers describe their requests in a file called `openapi.json` or `swagger.json`. Save it on this computer, then pick it here." /></p>
  <label>
    {tr("OpenAPI file (JSON)")}
    <input type="file" accept=".json,application/json" onchange={choose} />
  </label>
  {#if found}
    <p><Words text={"**{1}** has {2}. Pick the ones {3} needs."} values={[found.title || tr("This server"), plural(found.operations.length), api.name]} /></p>
    <input type="search" aria-label={tr("Search requests")} placeholder={tr("Search requests")} bind:value={search} />
    <ul class="import-list">
      {#each shown.slice(0, MAX_SHOWN) as o (o.id)}
        {@const why = there.has(o.id) ? tr("Already in the app.") : o.cannot}
        <li>
          <label class:off={why !== null}>
            <input type="checkbox" checked={picked.has(o.id)} disabled={why !== null || busy} onchange={(e) => toggle(o.id, e.currentTarget.checked)} />
            <span><span><b class="method">{label(o)}</b> <code>{prefix}{o.path}</code></span>
              {#if o.summary}<span class="muted small">{o.summary}</span>{/if}
              {#if why}<span class="muted small">{why}</span>{:else}{#each o.notes as n (n)}<span class="muted small">{n}</span>{/each}{/if}</span>
          </label>
        </li>
      {:else}
        <li class="muted">{tr("Nothing fits your search.")}</li>
      {/each}
      {#if shown.length > MAX_SHOWN}<li class="muted small">{tr("{1} more. Search to find them.", shown.length - MAX_SHOWN)}</li>{/if}
    </ul>
  {/if}
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  <div class="actions">
    <button type="button" onclick={() => onDone(added)}>{added ? tr("Close") : tr("Cancel")}</button>
    <button type="button" class="primary" disabled={picked.size === 0 || busy} onclick={() => void add()}>{picked.size ? tr("Add {1}", plural(picked.size)) : tr("Add requests")}</button>
  </div>
</Modal>
