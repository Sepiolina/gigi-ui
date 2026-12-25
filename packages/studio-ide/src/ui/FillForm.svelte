<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { onMount } from "svelte";
  import type { ViewModel } from "@gembarq/ir-types/edit";
  import type { FieldPlace, PlaceScope } from "../model/complete.js";
  import type { Form, FormOption } from "../model/forms.js";
  import ValueField from "./ValueField.svelte";

  /** A simple action or condition as a sentence with a control for each blank (A-47). */
  interface Props {
    form: Form;
    view: ViewModel;
    place: FieldPlace;
    scope: PlaceScope;
    onChange: (src: string) => void;
    onEnter: () => void;
    onEscape: () => void;
    /** Makes a state field for a blank (`ty` is the type it needs) or a "which field" list (A-50). */
    onNew?: ((id: string, ty: string | null, label: string) => void) | undefined;
  }

  let { form, view, place, scope, onChange, onEnter, onEscape, onNew }: Props = $props();
  /** Lists that name a state field: they can make a new one. */
  const NEW = "+new";
  const canMake = (id: string): boolean => onNew !== undefined && (id === "place" || id === "subject");

  function choose(id: string, label: string, was: string, el: HTMLSelectElement): void {
    if (el.value !== NEW) return onChange(form.with(id, el.value));
    el.value = was;
    onNew?.(id, null, label);
  }

  const values = $derived(form.parts.filter((x) => x.kind === "value").length);
  let root = $state<HTMLElement | undefined>(undefined);

  // The blank first: that is what the author came to fill in.
  onMount(() => {
    const el = root?.querySelector<HTMLElement>(".value-field :is(input, button, select)") ?? root?.querySelector<HTMLElement>("select, input, button");
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  });

  function grouped(options: readonly FormOption[]): { name: string; list: FormOption[] }[] {
    const out: { name: string; list: FormOption[] }[] = [];
    for (const o of options) {
      const g = out.find((x) => x.name === (o.group ?? ""));
      if (g) g.list.push(o);
      else out.push({ name: o.group ?? "", list: [o] });
    }
    return out;
  }
</script>

<div class="fill-form" class:many={values > 1} bind:this={root}>
  {#each form.parts as p, i (p.kind === "text" ? i : p.id)}
    {#if p.kind === "text"}
      <span class="fill-text">{p.text}</span>
    {:else if p.kind === "choice"}
      <select aria-label={p.label} value={p.src} onchange={(e) => choose(p.id, p.label, p.src, e.currentTarget)}>
        {#each grouped(p.options) as g (g.name)}
          {#if g.name}
            <optgroup label={g.name}>{#each g.list as o (o.src)}<option value={o.src}>{o.label}</option>{/each}</optgroup>
          {:else}
            {#each g.list as o (o.src)}<option value={o.src}>{o.label}</option>{/each}
          {/if}
        {/each}
        {#if canMake(p.id)}<option value={NEW}>{tr("+ Make a new field…")}</option>{/if}
      </select>
    {:else}
      {#key p.ty}
        <span class="fill-value">
          {#if values > 1}<span class="fill-name">{p.label}</span>{/if}
          <ValueField label={p.label} ty={p.ty} src={p.src} {view} {place} {scope} onChange={(x) => onChange(form.with(p.id, x))} {onEnter} {onEscape} fixed={p.fixed ?? false} hint={p.hint} onNew={onNew && !p.fixed ? () => onNew(p.id, p.ty, p.label) : undefined} />
        </span>
      {/key}
    {/if}
  {/each}
</div>
