<script lang="ts">
  /** The app's own main colour and corners, on top of its look (A-70), and how its window opens (A-80). */
  import { tr } from "../i18n/index.js";
  import type { EditCommand, ViewModel } from "@gembarq/ir-types/edit";
  import { CORNERS, usedColors, WINDOWS } from "../model/own-look.js";
  import ColorPicker from "./ColorPicker.svelte";

  interface Props {
    view: ViewModel;
    disabled?: boolean;
    onSet: (cmd: EditCommand) => void;
  }

  let { view, disabled = false, onSet }: Props = $props();
  const app = $derived(view.app);

  function set(prop: "color" | "corners" | "window", value: string | null): void {
    if (app && (app[prop] ?? null) !== value) onSet({ kind: "set_prop", node: app.node, prop, exprSrc: value === null ? null : JSON.stringify(value) });
  }
</script>

{#if app}
  <div class="own-look">
    <section>
      <h4 class="pop-h">{tr("Main colour")}</h4>
      <ColorPicker value={app.color ?? null} label={tr("Main colour")} none={tr("The colour of the look")} used={usedColors(view)} {disabled} onPick={(c) => set("color", c)} />
    </section>
    <section>
      <h4 class="pop-h">{tr("Corners")}</h4>
      <div class="corner-choices" role="radiogroup" aria-label={tr("Corners")}>
        <button type="button" role="radio" class="corner-choice" aria-checked={!app.corners} {disabled} onclick={() => set("corners", null)}><i aria-hidden="true" class="as-look"></i>{tr("As the look")}</button>
        {#each CORNERS as c (c.id)}
          <button type="button" role="radio" class="corner-choice" aria-checked={app.corners === c.id} {disabled} onclick={() => set("corners", c.id)}><i aria-hidden="true" style:border-top-left-radius="{c.radius}px"></i>{c.label}</button>
        {/each}
      </div>
    </section>
    <section>
      <h4 class="pop-h">{tr("Window on the client PC")}</h4>
      <div class="window-choices" role="radiogroup" aria-label={tr("Window on the client PC")}>
        {#each WINDOWS as w (w.id)}
          <button type="button" role="radio" class="window-choice" aria-checked={(app.window ?? "window") === w.id} title={w.doc} {disabled} onclick={() => set("window", w.id === "window" ? null : w.id)}><i aria-hidden="true" data-window={w.id}></i>{w.label}</button>
        {/each}
      </div>
    </section>
  </div>
{/if}
