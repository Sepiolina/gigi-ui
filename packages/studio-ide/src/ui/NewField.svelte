<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { StateFieldSpec } from "@gembarq/ir-types/edit";
  import { fieldTypeChoices } from "../model/inspector.js";
  import FieldEditor from "./FieldEditor.svelte";
  import type { SheetCtx } from "./sheet-ctx.js";

  /** Makes a state field without leaving a step's panel (A-50). */
  interface Props {
    ctx: SheetCtx;
    /** What the form starts with: the type the blank needs, a name that fits. */
    start: { readonly name?: string; readonly typeSrc?: string };
    /** Called with `local.<name>` or `global.<name>` once the app has the field. */
    onMade: (src: string) => void;
  }

  let { ctx, start, onMade }: Props = $props();
  let shared = $state(false);
  const everywhere = $derived(shared || !ctx.station);

  async function save(field: StateFieldSpec): Promise<string | null> {
    const own = everywhere ? ctx.view.globals : (ctx.station?.locals ?? []);
    if (own.some((f) => f.name === field.name)) return tr("There is a field “{1}” already. Choose another name.", field.name);
    const err = await ctx.run({ kind: "upsert_state_field", scope: everywhere ? "global" : { station: ctx.station!.name }, field });
    if (!err) onMade(`${everywhere ? "global" : "local"}.${field.name}`);
    return err;
  }
</script>

<div class="new-field">
  {#if ctx.station}
    <fieldset class="chips">
      <legend class="muted">{tr("Who needs it?")}</legend>
      <label class:on={!shared}><input type="radio" name="new-field-scope" checked={!shared} onchange={() => (shared = false)} /> {tr("Only this screen")}</label>
      <label class:on={shared}><input type="radio" name="new-field-scope" checked={shared} onchange={() => (shared = true)} /> {tr("The whole app")}</label>
    </fieldset>
  {/if}
  <FieldEditor field={null} {start} writableOptions={null} typeChoices={fieldTypeChoices(ctx.view)} readOnly={ctx.readOnly} onSave={save} />
</div>
