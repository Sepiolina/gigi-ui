<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { untrack } from "svelte";
  import type { FieldView, StateFieldSpec } from "@gembarq/ir-types/edit";
  import {
    BASIC_FIELD_TYPES,
    defaultInitial,
    isIdentifier,
    joinFieldType,
    splitFieldType,
    type FieldTypeChoice,
  } from "../model/inspector.js";

  interface Props {
    /** Field to edit, or `null` to add a new one. */
    field: FieldView | null;
    /** What the form for a new field starts with. */
    start?: { readonly name?: string; readonly typeSrc?: string };
    /** `writable_by` choices (globals only), or `null` for `local` fields. */
    writableOptions: readonly string[] | null;
    /** The app's own enums and record types, offered next to the basic types. */
    typeChoices?: readonly FieldTypeChoice[];
    readOnly: boolean;
    onSave: (spec: StateFieldSpec) => Promise<string | null>;
  }

  let { field, start = {}, writableOptions, typeChoices = [], readOnly, onSave }: Props = $props();
  const OTHER = "__other__";
  let name = $state("");
  /** Dropdown value: a known type name, or OTHER for a type written as text. */
  let pick = $state<string>("String");
  let customType = $state("");
  let optional = $state(false);
  let initSrc = $state("");
  /** Whether the initial value still follows the type (the user has not typed one). */
  let initAuto = $state(true);
  let writable = $state<string[]>([]);
  let restrict = $state(false);
  let error = $state<string | null>(null);

  const base = $derived(pick === OTHER ? customType : pick);
  const typeSrc = $derived(joinFieldType(base, optional));
  const uid = $props.id();

  $effect.pre(() => {
    const parts = splitFieldType(field?.typeSrc ?? start.typeSrc ?? "String");
    name = field?.name ?? start.name ?? "";
    // The app's types are read untracked: a new list on every document change must not reset the form.
    const choices = untrack(() => typeChoices);
    const isKnown = [...BASIC_FIELD_TYPES, ...choices.map((c) => c.name)].includes(parts.base);
    pick = isKnown ? parts.base : OTHER;
    customType = isKnown ? "" : parts.base;
    optional = parts.optional;
    initSrc = field?.initSrc ?? defaultInitial(parts.base, parts.optional, choices);
    initAuto = field === null;
    writable = [...(field?.writableBy ?? [])];
    restrict = field?.writableBy != null;
    error = null;
  });

  // A new field's starting value follows the type until the user types their own.
  $effect(() => {
    const next = defaultInitial(base, optional, typeChoices);
    if (initAuto) initSrc = next;
  });

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!isIdentifier(name)) {
      error = name ? tr("\"{1}\" is not a valid name: use letters, digits and _", name) : tr("Give the field a name");
      return;
    }
    if (!typeSrc) {
      error = tr("Choose a type");
      return;
    }
    if (!initSrc.trim()) {
      error = tr("Give it a starting value");
      return;
    }
    const spec: StateFieldSpec = { name, typeSrc, initSrc: initSrc.trim() };
    if (writableOptions) spec.writableBy = restrict ? writable : null;
    // Saving may close this form, and what it was given is gone then.
    const blank = defaultInitial(base, optional, typeChoices);
    error = await onSave(spec);
    if (!error && field === null) {
      name = "";
      initAuto = true;
      initSrc = blank;
    }
  }

  function toggle(opt: string, on: boolean): void {
    writable = on ? [...writable, opt] : writable.filter((w) => w !== opt);
  }

  const optionLabel = (opt: string): string => (opt === "@app" ? tr("App events") : opt);
</script>

<form class="field-editor" onsubmit={save}>
  <label><span>{tr("Name")}</span><input aria-label={tr("Field name")} bind:value={name} disabled={readOnly || field !== null} spellcheck="false" placeholder={tr("e.g. operator")} /></label>
  <div class="type-row">
    <label class="grow">
      <span>{tr("Type")}</span>
      <select aria-label={tr("Field type")} value={pick} onchange={(e) => (pick = e.currentTarget.value)} disabled={readOnly}>
        <optgroup label={tr("Basic")}>
          {#each BASIC_FIELD_TYPES as t (t)}<option value={t}>{t}</option>{/each}
        </optgroup>
        {#if typeChoices.length}
          <optgroup label={tr("This app")}>
            {#each typeChoices as c (c.name)}<option value={c.name}>{c.name}</option>{/each}
          </optgroup>
        {/if}
        <option value={OTHER}>{tr("Other (write it)…")}</option>
      </select>
    </label>
    <label class="check inline" title={tr("The field may hold no value (written as {1}?)", base || 'T')}>
      <input type="checkbox" aria-label={tr("Can be empty")} bind:checked={optional} disabled={readOnly} />
      <span>{tr("Can be empty")}</span>
    </label>
  </div>
  {#if pick === OTHER}
    <label><span>{tr("Type as text")}</span><input aria-label={tr("Field type as text")} bind:value={customType} disabled={readOnly} spellcheck="false" placeholder={tr("List<String>")} /></label>
  {/if}
  <label>
    <span>{tr("Starting value")}</span>
    <input aria-label={tr("Initial value")} bind:value={initSrc} oninput={() => (initAuto = false)} disabled={readOnly} spellcheck="false" placeholder={optional ? "none" : ""} />
  </label>
  {#if writableOptions}
    <fieldset class="writers" disabled={readOnly} aria-describedby="{uid}-writers">
      <label class="check">
        <input type="checkbox" aria-label={tr("Only some can change it")} bind:checked={restrict} />
        <span>{tr("Only some screens can change it")}</span>
      </label>
      {#if restrict}
        <div class="writer-list">
          {#each writableOptions as opt (opt)}
            <label class="check"><input type="checkbox" checked={writable.includes(opt)} onchange={(e) => toggle(opt, e.currentTarget.checked)} /> <span>{optionLabel(opt)}</span></label>
          {/each}
        </div>
        <p class="hint" id="{uid}-writers"><Words text="Others can read it but not change it (`writable_by`)." /></p>
      {:else}
        <p class="hint" id="{uid}-writers">{tr("Every screen can change this field.")}</p>
      {/if}
    </fieldset>
  {/if}
  <button type="submit" disabled={readOnly}>{field ? tr("Apply") : tr("Add field")}</button>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</form>
