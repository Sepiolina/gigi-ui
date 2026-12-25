<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import type { IrApp } from "@gembarq/ir-types";
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { drawer } from "./motion.js";
  import { fromWire, previewFields, toWire, type PreviewField } from "../model/state-preview.js";

  interface Props {
    ir: IrApp;
    station: string;
    runtime: GembarqRuntime | null;
    /** Wire values set by the author, by field key (`local.phase`). */
    overrides: ReadonlyMap<string, unknown>;
    onChange: (key: string, wire: unknown | undefined) => void;
    /** Bumped whenever the runtime's state changes, to re-read values. */
    rev: number;
  }

  let { ir, station, runtime, overrides, onChange, rev }: Props = $props();

  const fields = $derived(previewFields(ir, station));
  let errors = $state<Record<string, string>>({});

  function current(f: PreviewField): unknown {
    void rev;
    if (overrides.has(f.key)) return overrides.get(f.key);
    if (!runtime) return null;
    return toWire(runtime.readPlaceValue(f.place), f, ir);
  }

  function set(f: PreviewField, raw: unknown): void {
    const res = fromWire(raw, f, ir);
    if (!res.ok) {
      errors = { ...errors, [f.key]: message(res.message) };
      return;
    }
    const { [f.key]: _drop, ...rest } = errors;
    void _drop;
    errors = rest;
    onChange(f.key, raw);
  }

  function setJson(f: PreviewField, text: string): void {
    try {
      set(f, JSON.parse(text));
    } catch {
      errors = { ...errors, [f.key]: tr("Not valid JSON") };
    }
  }
</script>

<aside class="state-preview" aria-label={tr("State preview")} transition:drawer>
  <header>
    <h4>{tr("State preview")}</h4>
    <button class="link" disabled={overrides.size === 0} onclick={() => { for (const k of overrides.keys()) onChange(k, undefined); }}>{tr("Reset all")}</button>
  </header>
  <p class="hint">{tr("Values here only change the canvas. They are never written to the source.")}</p>
  {#each fields as f (f.key)}
    {@const v = current(f)}
    <div class="sp-field" class:overridden={overrides.has(f.key)}>
      <label for={`sp-${f.key}`}><code>{f.key}</code></label>
      <div class="sp-control">
        {#if f.optional}
          <label class="none-toggle" title={tr("none")}>
            <input type="checkbox" aria-label={tr("{1} is none", f.key)} checked={v === null} onchange={(e) => (e.currentTarget.checked ? set(f, null) : set(f, f.control.kind === "bool" ? false : f.control.kind === "number" ? 0 : f.control.kind === "enum" ? f.control.variants[0] : f.control.kind === "string" ? "" : null))} />
            {tr("none")}
          </label>
        {/if}
        {#if !(f.optional && v === null)}
          {#if f.control.kind === "bool"}
            <input id={`sp-${f.key}`} type="checkbox" checked={v === true} onchange={(e) => set(f, e.currentTarget.checked)} />
          {:else if f.control.kind === "enum"}
            <select id={`sp-${f.key}`} value={String(v)} onchange={(e) => set(f, e.currentTarget.value)}>
              {#each f.control.variants as vn (vn)}<option value={vn}>{vn}</option>{/each}
            </select>
          {:else if f.control.kind === "number"}
            <input id={`sp-${f.key}`} type="number" value={typeof v === "number" ? v : 0} onchange={(e) => set(f, Number(e.currentTarget.value))} />
          {:else if f.control.kind === "string"}
            <input id={`sp-${f.key}`} value={typeof v === "string" ? v : ""} onchange={(e) => set(f, e.currentTarget.value)} />
          {:else}
            <input id={`sp-${f.key}`} class="json" value={JSON.stringify(v)} onchange={(e) => setJson(f, e.currentTarget.value)} />
          {/if}
        {/if}
        {#if overrides.has(f.key)}
          <button class="link" aria-label={tr("Reset {1}", f.key)} onclick={() => onChange(f.key, undefined)}>↺</button>
        {/if}
      </div>
      {#if errors[f.key]}<p class="error" role="alert">{errors[f.key]}</p>{/if}
    </div>
  {/each}
</aside>
