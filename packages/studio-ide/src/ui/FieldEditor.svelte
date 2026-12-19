<script lang="ts">
  import type { FieldView, StateFieldSpec } from "@gembarq/ir-types/edit";
  import { isIdentifier } from "../model/inspector.js";

  interface Props {
    /** Field to edit, or `null` to add a new one. */
    field: FieldView | null;
    /** `writable_by` choices (globals only), or `null` for `local` fields. */
    writableOptions: readonly string[] | null;
    readOnly: boolean;
    onSave: (spec: StateFieldSpec) => Promise<string | null>;
  }

  let { field, writableOptions, readOnly, onSave }: Props = $props();
  let name = $state("");
  let typeSrc = $state("");
  let initSrc = $state("");
  let writable = $state<string[]>([]);
  let restrict = $state(false);
  let error = $state<string | null>(null);

  $effect.pre(() => {
    name = field?.name ?? "";
    typeSrc = field?.typeSrc ?? "";
    initSrc = field?.initSrc ?? "";
    writable = [...(field?.writableBy ?? [])];
    restrict = field?.writableBy != null;
    error = null;
  });

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!isIdentifier(name)) {
      error = `"${name}" is not a valid name`;
      return;
    }
    if (!typeSrc.trim() || !initSrc.trim()) {
      error = "Type and initial value are required";
      return;
    }
    const spec: StateFieldSpec = { name, typeSrc: typeSrc.trim(), initSrc: initSrc.trim() };
    if (writableOptions) spec.writableBy = restrict ? writable : null;
    error = await onSave(spec);
    if (!error && field === null) {
      name = "";
      typeSrc = "";
      initSrc = "";
    }
  }

  function toggle(opt: string, on: boolean): void {
    writable = on ? [...writable, opt] : writable.filter((w) => w !== opt);
  }
</script>

<form class="field-editor" onsubmit={save}>
  <label><span>Name</span><input aria-label="Field name" bind:value={name} disabled={readOnly || field !== null} spellcheck="false" /></label>
  <label><span>Type</span><input aria-label="Field type" bind:value={typeSrc} disabled={readOnly} spellcheck="false" placeholder="String?" /></label>
  <label><span>Initial</span><input aria-label="Initial value" bind:value={initSrc} disabled={readOnly} spellcheck="false" placeholder="none" /></label>
  {#if writableOptions}
    <fieldset disabled={readOnly}>
      <legend><label><input type="checkbox" bind:checked={restrict} /> writable_by</label></legend>
      {#if restrict}
        {#each writableOptions as opt (opt)}
          <label class="check"><input type="checkbox" checked={writable.includes(opt)} onchange={(e) => toggle(opt, e.currentTarget.checked)} /> {opt}</label>
        {/each}
      {:else}
        <p class="hint">Any station may write this field.</p>
      {/if}
    </fieldset>
  {/if}
  <button type="submit" disabled={readOnly}>{field ? "Apply" : "Add field"}</button>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</form>
