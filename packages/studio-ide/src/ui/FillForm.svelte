<script lang="ts">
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
  }

  let { form, view, place, scope, onChange, onEnter, onEscape }: Props = $props();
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
      <select aria-label={p.label} value={p.src} onchange={(e) => onChange(form.with(p.id, e.currentTarget.value))}>
        {#each grouped(p.options) as g (g.name)}
          {#if g.name}
            <optgroup label={g.name}>{#each g.list as o (o.src)}<option value={o.src}>{o.label}</option>{/each}</optgroup>
          {:else}
            {#each g.list as o (o.src)}<option value={o.src}>{o.label}</option>{/each}
          {/if}
        {/each}
      </select>
    {:else}
      {#key p.ty}
        <span class="fill-value">
          {#if values > 1}<span class="fill-name">{p.label}</span>{/if}
          <ValueField label={p.label} ty={p.ty} src={p.src} {view} {place} {scope} onChange={(x) => onChange(form.with(p.id, x))} {onEnter} {onEscape} />
        </span>
      {/key}
    {/if}
  {/each}
</div>
