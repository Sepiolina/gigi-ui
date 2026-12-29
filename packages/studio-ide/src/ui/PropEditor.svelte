<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { untrack } from "svelte";
  import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
  import { nameWords } from "../model/catalog.js";
  import { testPattern } from "../model/patterns.js";
  import { typeWords, type SuggestResult } from "../model/complete.js";
  import type { PropRow } from "../model/inspector.js";
  import { styleControl, type StyleControl, type StyleOption } from "../model/style-controls.js";
  import { assetProp } from "../model/assets.js";
  import { propFormat } from "../model/own-look.js";
  import { plainWords } from "../model/starters.js";
  import ColorPicker from "./ColorPicker.svelte";
  import IconPicker from "./IconPicker.svelte";
  import AssetButton from "./AssetButton.svelte";
  import Icon from "./Icon.svelte";
  import HelpTip from "./HelpTip.svelte";
  import PatternDialog from "./PatternDialog.svelte";
  import SuggestInput from "./SuggestInput.svelte";

  interface Props {
    row: PropRow;
    readOnly: boolean;
    /** Sends `set_prop`; resolves to an error message or `null`. */
    onCommit: (name: string, exprSrc: string | null) => Promise<string | null>;
    /** Widget kind the setting belongs to: picks direction, alignment and size controls (A-45). */
    kind?: string;
    /** Names to pick from, for settings that name a part of the app (`folder: logs`, A-60). */
    choices?: readonly StyleOption[] | undefined;
    /** Suggestions for the value while typing (A-47). */
    /** Colours the app uses already (A-70). */
    colors?: readonly string[];
    suggest?: ((name: string, draft: string, at: number) => SuggestResult | null) | undefined;
  }

  let { row, readOnly, onCommit, kind, suggest, choices, colors = [] }: Props = $props();
  let draft = $state("");
  let error = $state<string | null>(null);
  const control = $derived<StyleControl | null>(choices ? { kind: "list", options: choices } : styleControl(row.name, row.ty, kind));
  /** The setting names a PDF or picture of the app (A-56). */
  const asset = $derived(assetProp(kind, row.name));
  /** A colour or an icon (A-70), and its name when it is written in place. */
  const format = $derived(propFormat(kind, row.name));
  const named = $derived(row.exprSrc === null ? null : plainWords(row.exprSrc) || null);
  /** The written value when it is not one of the buttons (an expression, a custom number). */
  const custom = $derived(row.exprSrc !== null && control !== null && !control.options.some((o) => o.src === row.exprSrc));
  let sample = $state("");
  /** The setting is a text pattern; on a folder it is a file name with `*`. */
  const isPattern = $derived(row.name === "pattern" && kind !== "Folder" && kind !== "FileWatcher");
  let patternOpen = $state(false);
  const sampleResult = $derived(row.name === "pattern" && sample !== "" ? testPattern(row.exprSrc, sample) : null);

  let el = $state<HTMLInputElement | undefined>();
  /** The setting shown here. A field that goes away while typing still saves to that one. */
  let shown: Pick<Props, "row" | "onCommit"> | null = null;
  /** The last value sent, and the one on its way. The field stays usable meanwhile (A-63). */
  let sent: string | null = null;
  let onItsWay: string | null = null;
  let last: Promise<void> = Promise.resolve();

  $effect.pre(() => {
    const written = row.exprSrc ?? "";
    shown = { row, onCommit };
    error = null;
    untrack(() => {
      // More was typed while the value before it was being written: keep what is in the field.
      if (written === sent && draft !== sent && el !== undefined && document.activeElement === el) return;
      draft = written;
    });
  });

  /** Writes a value, after the one before it. */
  function send(value: string): Promise<void> {
    const to = shown;
    if (!to || value === (onItsWay ?? to.row.exprSrc ?? "")) return last;
    sent = onItsWay = value;
    last = last
      .then(() => to.onCommit(to.row.name, value === "" ? null : value))
      .then((err) => {
        if (onItsWay === value) onItsWay = null;
        error = err;
      });
    return last;
  }

  function choose(src: string): void {
    draft = src;
    void send(src);
  }

  function commit(): void {
    void send(draft.trim());
  }
</script>

<div class="prop" class:unset={row.exprSrc === null} class:unknown={row.unknown}>
  <label>
    <span class="name" title={row.name}>{tr(nameWords(row.name))}{#if row.required}<span class="req" title={tr("required")}>*</span>{/if}{#if row.doc}<HelpTip text={tr(row.doc)} topic={tr(nameWords(row.name))} />{/if}</span>
    {#if row.ty}<span class="ty" title={row.ty}>{typeWords(row.ty.replace(/^Expr<(.*)>$/, "$1"))}</span>{/if}
    <SuggestInput
      label={row.name}
      invalid={error !== null}
      placeholder={row.placeholder ?? ""}
      disabled={readOnly}
      bind:value={draft}
      suggest={suggest ? (d, at) => suggest(row.name, d, at) : undefined}
      onEnter={commit}
      onEscape={() => {
        draft = row.exprSrc ?? "";
        error = null;
      }}
      onBlur={commit}
      bind:el
    />
  </label>
  {#if asset}<AssetButton kind={asset} src={row.exprSrc} disabled={readOnly} onPick={choose} />{/if}
  {#if format === "color"}
    <ColorPicker value={named} label={tr("Choose {1}", tr(nameWords(row.name)))} none={tr("Normal colours")} used={colors} disabled={readOnly} onPick={(c) => choose(c === null ? "" : `"${c}"`)} />
  {:else if format === "icon"}
    <span class="asset-pick"><IconPicker value={named} disabled={readOnly} onPick={(n) => choose(n === null ? "" : `"${n}"`)} /></span>
  {/if}
  {#if control?.kind === "list"}
    <select
      class="quick"
      aria-label={tr("Choose {1}", tr(nameWords(row.name)))}
      disabled={readOnly}
      value={control.options.some((c) => c.src === row.exprSrc) ? row.exprSrc : ""}
      onchange={(e) => choose(e.currentTarget.value)}
    >
      <option value="">{custom ? tr("custom") : tr("default")}</option>
      {#each control.options as c (c.src)}<option value={c.src}>{c.label}</option>{/each}
    </select>
  {:else if control}
    <div class="choices look-{control.kind === "space" ? "space" : control.look}" role="radiogroup" aria-label={tr("Choose {1}", tr(nameWords(row.name)))}>
      {#each control.options as o (o.src)}
        {@const on = row.exprSrc === o.src}
        <button
          type="button"
          role="radio"
          aria-checked={on}
          class="choice"
          class:on
          title={control.kind === "space" ? `${o.label} px` : o.src}
          data-value={o.label.toLowerCase()}
          style:--tone={control.kind === "choice" && control.look === "tone" ? BUILTIN_DESCRIPTORS.tones.dark[o.label.toLowerCase()]?.border : undefined}
          disabled={readOnly}
          onclick={() => choose(o.src)}
        >
          {#if control.kind === "space"}<span class="space-bar" style:width="{Math.max(2, Number(o.label) / 2)}px" aria-hidden="true"></span>{/if}
          {#if o.glyph}<span class="glyph" aria-hidden="true">{o.glyph}</span>{/if}
          <span class="choice-label">{tr(o.label)}</span>
        </button>
      {/each}
    </div>
    {#if custom}<p class="custom-note muted">{tr("Set by the expression above. Pick a button to replace it.")}</p>{/if}
  {/if}
  {#if row.exprSrc !== null && !readOnly}
    <button class="remove" title={tr("Remove {1}", tr(nameWords(row.name)))} aria-label={tr("Remove {1}", tr(nameWords(row.name)))} onclick={() => choose("")}>×</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if isPattern && !readOnly}<button type="button" class="link pattern-open" onclick={() => (patternOpen = true)}>{tr("Build and try a pattern…")}</button>{/if}
  {#if patternOpen}
    <PatternDialog src={row.exprSrc} use="whole" onUse={(p) => { patternOpen = false; choose(p); }} onClose={() => (patternOpen = false)} />
  {/if}
  {#if isPattern && row.exprSrc !== null}
    <label class="try">
      <span>{tr("Try a value")}</span>
      <input type="text" spellcheck="false" aria-label={tr("Try a value for pattern")} bind:value={sample} />
      {#if sampleResult === true}<span class="try-ok" role="status"><Icon name="check" size={12} /> {tr("matches")}</span>
      {:else if sampleResult === false}<span class="try-bad" role="status"><Icon name="close" size={12} /> {tr("does not match")}</span>{/if}
    </label>
  {/if}
</div>
