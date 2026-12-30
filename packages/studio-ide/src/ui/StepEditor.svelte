<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { onMount, tick, untrack } from "svelte";
  import type { StateFieldSpec } from "@gembarq/ir-types/edit";
  import { actionChoices, conditionChoices, describeAction, eachWidget, fillTemplate, nameWords, partKind, triggerChoices, type PickItem } from "../model/catalog.js";
  import { blocksAt, scopeAt, suggestIn, usedBefore, type FieldPlace } from "../model/complete.js";
  import { askChoices, BLANK, formFor, givenValues, isComplete, subjectsAt, widgetVisibilityOptions } from "../model/forms.js";
  import { actionLook, triggerLook, type Look } from "../model/look.js";
  import FillForm from "./FillForm.svelte";
  import { snakeName } from "../model/sample-types.js";
  import { requestForm } from "../model/connections.js";
  import { withThen, type SendStep } from "../model/send.js";
  import { floating } from "./floating.js";
  import HelpNote from "./HelpNote.svelte";
  import HelpToggle from "./HelpToggle.svelte";
  import Icon from "./Icon.svelte";
  import NewField from "./NewField.svelte";
  import Picker from "./Picker.svelte";
  import type { SheetCtx } from "./sheet-ctx.js";
  import { setShowCode, sheetPrefs } from "./sheet-prefs.svelte.js";
  import SuggestInput from "./SuggestInput.svelte";

  /**
   * The panel that adds or changes one trigger, condition or action (A-47). It floats over the
   * sheet and has three faces: a list in plain words, a sentence with blanks to fill in, and the
   * code with suggestions. A new step starts in the list, an existing one in the sentence.
   */
  export type StepKind = "trigger" | "condition" | "action";

  interface Props {
    ctx: SheetCtx;
    what: StepKind;
    /** Source being changed; empty for a new step. */
    src?: string;
    title: string;
    /** One line of help and the topic it is hidden under. */
    help: string;
    topic: string;
    /** Where the step stands in the file (not needed for triggers). */
    place?: (() => FieldPlace) | undefined;
    anchor: () => HTMLElement | null | undefined;
    onCommit: (src: string) => Promise<string | null>;
    onClose: () => void;
  }

  let { ctx, what, src = "", title, help, topic, place, anchor, onCommit, onClose }: Props = $props();

  // The panel keeps the view it opened with: its text and names belong together. Only the
  // connection form, which adds a server and its types, makes it read the app again (A-49).
  const read = () => {
    const at: FieldPlace = place?.() ?? { before: ctx.station ? `station ${ctx.station.name} {\n  events {\n    on ` : "events {\n  on " };
    return { view: ctx.view, station: ctx.station, at, scope: scopeAt(ctx.view, at) };
  };
  let known = $state.raw(untrack(read));
  const view = $derived(known.view);
  const station = $derived(known.station);
  const at = $derived(known.at);
  const scope = $derived(known.scope);
  // svelte-ignore state_referenced_locally
  const opened: { src: string; blocks: string | null } = { src, blocks: untrack(() => blocksAt(at)) };
  // svelte-ignore state_referenced_locally
  const kind = what;
  // svelte-ignore state_referenced_locally
  const isNew = src === "";

  const kindOf = (name: string): string | undefined => partKind(view, station, name);

  function choices(): PickItem[] {
    if (kind === "trigger") return triggerChoices(view, station);
    const given = givenValues(scope);
    const used = usedBefore(view, station, kind, [...scope.vars.map((v) => v.name)])
      .slice(0, 6)
      .map((u) => ({ src: u.src, label: kind === "condition" ? tr("If {1}", u.words ?? u.src) : (describeAction(u.src, kindOf) ?? u.src), group: tr("Used before"), needsInput: false }));
    return kind === "condition" ? [...used, ...conditionChoices(view, station, given)] : [
      ...used,
      ...connectChoice(),
      ...askChoices(view, scope),
      ...newFieldChoice(),
      ...actionChoices(view, station),
    ];
  }

  /** Stands for "open the request window" in the list; never written to the file. */
  const CONNECT = "connect";
  function connectChoice(): PickItem[] {
    if (!ctx.connect || !isNew) return [];
    return [{ src: CONNECT, label: tr("Send a request to a server…"), group: tr("Servers"), needsInput: true, also: "rest api http https url get post put patch delete fetch call ask connect" }];
  }
  /** Stands for "make a field, then set it" in the list; never written to the file. */
  const NEW_FIELD = "new field";
  function newFieldChoice(): PickItem[] {
    return ctx.readOnly || !isNew ? [] : [{ src: NEW_FIELD, label: tr("Keep a value in a new field…"), group: station ? tr("This screen's values") : tr("App values"), needsInput: true }];
  }
  const items = $derived(choices());

  const subjects = $derived(new Map(kind === "condition" ? subjectsAt(view, scope).map((s) => [s.src, s.group] as const) : []));
  function lookOf(item: PickItem): Look {
    if (kind === "trigger") return triggerLook(item.src, view, station);
    if (item.src === NEW_FIELD) return { icon: "plus", tone: "value" };
    if (item.src === CONNECT) return { icon: "server", tone: "server" };
    if (kind === "action") return actionLook(item.src);
    const group = [...subjects].find(([s]) => item.src.includes(s))?.[1];
    return { icon: "question", tone: group === tr("Devices and timers") ? "device" : group === tr("From this event") ? "press" : "value" };
  }

  const toForm = (s: string) => (kind === "trigger" || !s ? null : formFor(kind, view, scope, s, undefined, ctx.nameWidget !== undefined));

  // svelte-ignore state_referenced_locally
  let draft = $state(src);
  // svelte-ignore state_referenced_locally
  let mode = $state<"pick" | "fill" | "code" | "field">(isNew || kind === "trigger" ? "pick" : toForm(src) ? "fill" : "code");
  const form = $derived(mode === "fill" ? toForm(draft) : null);
  const oneLine = $derived(!draft.includes("\n"));
  const ready = $derived(draft.trim() !== "" && isComplete(draft));
  let error = $state<string | null>(null);
  let busy = $state(false);
  let codeEl = $state<HTMLInputElement | undefined>(undefined);

  const codeLabel = $derived(isNew ? tr("New {1}", tr(kind)) : tr(kind[0]!.toUpperCase() + kind.slice(1)));
  const EXAMPLE = { trigger: "scanner.scan(code)", condition: "local.count > 3", action: 'set local.message = "Ready"' } as const;

  async function toCode(cursor?: number): Promise<void> {
    mode = "code";
    error = null;
    await tick();
    codeEl?.focus();
    if (cursor !== undefined) codeEl?.setSelectionRange(cursor, cursor);
    else codeEl?.select();
  }

  /** A question's blanks start with the values of the same name (`badge` ← `local.badge`). */
  function withKnown(s: string): string {
    if (!s.startsWith("match await")) return s;
    const values = [...scope.vars.map((v) => ({ src: v.name, ty: v.ty })), ...scope.places()];
    for (const p of toForm(s)?.parts ?? []) {
      if (p.kind !== "value" || p.src !== BLANK) continue;
      const k = values.find((x) => nameWords(x.src.split(".").at(-1)!) === p.label && x.ty === p.ty);
      if (k) s = toForm(s)!.with(p.id, k.src);
    }
    return s;
  }

  /** The connection form is open over this panel. */
  let connecting = $state(false);
  let panel = $state<HTMLElement | undefined>(undefined);

  /** The value that keeps the answer. It is made together with the step, so that Close leaves nothing behind. */
  let keep: StateFieldSpec | null = null;

  /** Describes a request, then goes on with the step that sends it (A-65). */
  async function connect(): Promise<void> {
    connecting = true;
    const made = await ctx.connect?.();
    await ctx.settled();
    known = read();
    connecting = false;
    await tick();
    const ask = made && items.find((i) => i.src.startsWith(`match await ${made.api}.${made.endpoint}(`));
    if (ask && made.step) {
      const params = view.apis.find((a) => a.name === made.api)?.endpoints.find((e) => e.name === made.endpoint)?.params ?? [];
      keep = made.step.keep;
      draft = withExamples(withKnown(withThen(ask.src, made.step)), params.map((p) => p.name), made.step.values);
      // Nothing to fill in: the step is done.
      if (!ask.needsInput) return void commit();
      mode = "fill";
    } else if (ask) pick(ask);
    await tick();
    panel?.querySelector<HTMLElement>("input:not([type='checkbox']), select, button.primary")?.focus();
  }

  /** Blanks that are left start with what stood in the example, so the author sees what belongs there. */
  function withExamples(s: string, params: readonly string[], values: SendStep["values"]): string {
    for (const p of toForm(s)?.parts ?? []) {
      if (p.kind !== "value" || p.src !== BLANK) continue;
      const [i, field] = p.id.split(".");
      const v = values[field === undefined ? params[Number(i)]! : `body.${field}`];
      if (v !== undefined) s = toForm(s)!.with(p.id, v);
    }
    return s;
  }

  /** The request an existing step sends, when the window can show it. */
  const asked = $derived.by(() => {
    const m = kind === "action" && !isNew && ctx.connect ? /^match\s+await\s+(\w+)\.(\w+)\(/.exec(src) : null;
    const ep = m && ctx.view.apis.find((a) => a.name === m[1])?.endpoints.find((e) => e.name === m[2]);
    return m && ep && requestForm(ep) ? { api: m[1]!, endpoint: m[2]! } : null;
  });

  /** Changes the request behind this step. Its blanks follow: new ones are empty, gone ones drop out. */
  async function changeRequest(): Promise<void> {
    if (!asked) return;
    connecting = true;
    const made = await ctx.connect?.(asked);
    await ctx.settled();
    await tick();
    known = read();
    connecting = false;
    if (!made) return;
    // A new name is written into the step itself.
    opened.src = src;
    opened.blocks = place ? blocksAt(place()) : "";
    const f = toForm(src);
    const first = f?.parts.find((p) => p.kind === "value");
    draft = f && first?.kind === "value" ? withKnown(f.with(first.id, first.src)) : src;
  }

  /** The field being made, and what the step says once it is there. */
  let making = $state.raw<{ readonly start: { name?: string; typeSrc?: string }; readonly from: "pick" | "fill"; readonly then: (field: string) => string } | null>(null);

  function makeField(start: { name?: string; typeSrc?: string }, then: (field: string) => string): void {
    making = { start, from: mode === "fill" ? "fill" : "pick", then };
    mode = "field";
    error = null;
    void tick().then(() => panel?.querySelector<HTMLElement>(".field-editor input")?.focus());
  }

  /** A blank asked for a field of its type; a list that names fields for any. */
  function newFor(id: string, ty: string | null, label: string): void {
    const f = form;
    if (!f) return;
    // "New value" and "Words" say nothing about the field; a question's blanks do.
    const name = ty !== null && draft.startsWith("match await") ? snakeName(label) : "";
    const fill = f.with.bind(f);
    makeField({ ...(name ? { name } : {}), ...(ty !== null ? { typeSrc: ty } : {}) }, (field) => (ty !== null ? fill(id, field) : (toForm(draft)?.with(id, field) ?? draft)));
  }

  async function made(field: string): Promise<void> {
    await ctx.settled();
    known = read();
    const next = making?.then(field) ?? draft;
    making = null;
    draft = next;
    if (toForm(next)) {
      mode = "fill";
      await tick();
      panel?.querySelector<HTMLElement>(".fill-value :is(input, button, select), footer .primary")?.focus();
    } else void toCode();
  }

  function pick(item: PickItem): void {
    error = null;
    keep = null;
    if (item.src === NEW_FIELD) {
      makeField({}, (field) => `set ${field} = ${BLANK}`);
      return;
    }
    if (item.src === CONNECT) {
      void connect();
      return;
    }
    if (!item.needsInput) {
      void commit(item.src);
      return;
    }
    const vis = /^…\.(show|hide|toggle)\(\)$/.exec(item.src);
    if (vis) {
      const first = widgetVisibilityOptions(station, ctx.nameWidget !== undefined)[0]?.src;
      if (first) {
        draft = `${first}.${vis[1]!}()`;
        mode = "fill";
        return;
      }
    }
    draft = kind === "action" ? withKnown(item.src) : item.src;
    if (toForm(item.src)) {
      mode = "fill";
      return;
    }
    const t = fillTemplate(item.src);
    draft = t.text;
    void toCode(t.cursor);
  }

  async function commit(source = draft): Promise<void> {
    let next = source.trim();
    if (busy) return;
    if (next === src.trim()) {
      onClose();
      return;
    }
    if (!isComplete(next)) {
      error = tr("Fill in the empty blank first.");
      return;
    }
    busy = true;
    const pickWidget = /^@pick:([^\s.]+)\.(show|hide|toggle)\(\)$/.exec(next);
    if (pickWidget) {
      const target = eachWidget(ctx.station?.widgets ?? []).find((w) => w.node.path === pickWidget[1]);
      if (!target || !ctx.nameWidget) {
        error = tr("Could not find that widget on this screen.");
        busy = false;
        return;
      }
      const named = await ctx.nameWidget(target);
      if (!named) {
        error = tr("Could not name that widget.");
        busy = false;
        return;
      }
      next = `${named}.${pickWidget[2]!}()`;
      opened.blocks = null;
    }
    // Steps are found by their place in the file. An edit still under way may move them, and the
    // engine refuses a place from before it: let it finish, then make sure this is the same step.
    if (keep) {
      error = await ctx.run({ kind: "upsert_state_field", scope: { station: ctx.station!.name }, field: keep });
      if (error) {
        busy = false;
        return;
      }
      keep = null;
      opened.blocks = null;
    }
    await ctx.settled();
    const same = src === opened.src && (!place || opened.blocks === null || blocksAt(place()) === opened.blocks);
    error = same ? await onCommit(next) : tr("This part of the sheet changed meanwhile. Check it, then save again.");
    if (!same) opened.blocks = place ? blocksAt(place()) : "";
    opened.src = src;
    busy = false;
    if (!error) onClose();
  }

  /** A press outside keeps finished work and drops the rest. */
  function away(): void {
    if (connecting) return;
    if (mode !== "pick" && mode !== "field" && ready && draft.trim() !== src.trim() && !error) void commit();
    else onClose();
  }

  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  onMount(() => {
    if (mode === "code") void toCode();
  });

  const suggest = (d: string, cur: number) => suggestIn(view, kind === "condition" ? { before: `${at.before}when ` } : at, d, cur);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="floating picker step-panel mode-{mode}" class:connecting bind:this={panel} role="dialog" aria-label={title} tabindex="-1" use:floating={{ anchor, onAway: away, maxHeight: mode === "fill" ? 640 : 440 }} onkeydown={onKeydown}>
  <header>
    {#if mode !== "pick" && items.length}
      <button type="button" class="icon back" aria-label={making ? tr("Back") : tr("Back to the list")} title={making ? tr("Back") : tr("Back to the list")} onclick={() => { mode = making?.from ?? "pick"; making = null; error = null; }}><Icon name="arrow-left" size={15} /></button>
    {/if}
    <strong>{mode === "field" ? tr("Make a new field") : title}</strong>
    <HelpToggle {topic} />
    <button type="button" class="icon" aria-label={tr("Close")} title={tr("Close (Esc)")} onclick={onClose}><Icon name="close" size={14} /></button>
  </header>
  {#if mode === "field"}<HelpNote topic="new-field" text={tr("A field remembers a value, such as the scanned code or a count. Actions can change it, and widgets can show it.")} />{:else}<HelpNote {topic} text={help} />{/if}

  {#if mode === "pick"}
    <Picker {title} {items} {lookOf} onPick={pick} empty={kind === "condition" ? tr("This screen has no values to check yet. Add a state field first.") : undefined} />
  {:else if mode === "field" && making}
    <NewField {ctx} start={making.start} onMade={(f) => void made(f)} />
  {:else if form}
    <FillForm {form} {view} place={at} {scope} onChange={(s) => { draft = s; error = null; }} onEnter={() => void commit()} onEscape={onClose} onNew={ctx.readOnly ? undefined : newFor} />
    {#if sheetPrefs.showCode}<code class="step-src">{draft.split("\n")[0]}</code>{/if}
  {:else if !oneLine && !asked}
    <p class="muted">{tr("This has several lines. Change it in the Code view.")}</p>
  {:else}
    <SuggestInput bind:value={draft} bind:el={codeEl} label={codeLabel} placeholder={EXAMPLE[kind]} invalid={error !== null} disabled={busy} openOnFocus={isNew} {suggest} onEnter={() => void commit()} onEscape={onClose} />
  {/if}
  {#if asked && mode === "fill"}
    <button type="button" class="link change-request" onclick={() => void changeRequest()}><Icon name="server" size={14} /> {tr("Change the request or its server…")}</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <footer hidden={mode === "field"}>
    {#if mode !== "code" && (oneLine || mode === "pick")}
      <button type="button" class="link" onclick={() => { if (mode === "pick") draft = src.includes("\n") ? "" : src; else draft = fillTemplate(draft).text; void toCode(); }}>{tr("Write it as code")}</button>
    {/if}
    {#if mode !== "code"}
      <label class="show-code"><input type="checkbox" checked={sheetPrefs.showCode} onchange={(e) => setShowCode(e.currentTarget.checked)} /> {tr("Show code")}</label>
    {/if}
    {#if mode !== "pick"}
      <button type="button" class="btn primary" disabled={busy || !ready} onclick={() => void commit()}><Icon name="check" size={14} /> {isNew ? tr("Add") : tr("Done")}</button>
    {/if}
  </footer>
</div>
