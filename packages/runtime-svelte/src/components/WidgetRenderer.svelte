<script lang="ts">
  import type { FileHandle } from "@gembarq/host-bridge";
  import type { IrWidget } from "@gembarq/ir-types";
  import {
    fillIn,
    isRecordValue,
    makeFileValue,
    openTab,
    pressButton,
    pressEnter,
    type FlowStepInfo,
    type GembarqRuntime,
    type RuntimeValue,
  } from "@gembarq/runtime-core";
  import {
    matchesAcceptExtensions,
    type FileDropZoneRegistry,
  } from "../drop-hit-test.js";
  import {
    asBool,
    asNumber,
    asText,
    enumVariantLower,
    IN_POPUP,
    inputModeForPattern,
    speaker,
    spanStyleVars,
  } from "../widget-utils.js";
  import { windowShare, type HeightRule } from "../fill-window.js";
  import { sentence } from "../file-tools.js";
  import { cornerRadius, ownToneStyle, themeNamed } from "../own-look.js";
  import { useScale } from "../scale.js";
  import DataTableWidget from "./DataTableWidget.svelte";
  import FileFieldWidget from "./FileFieldWidget.svelte";
  import FileListWidget from "./FileListWidget.svelte";
  import FileViewWidget from "./FileViewWidget.svelte";
  import FolderBar from "./FolderBar.svelte";
  import LogViewWidget from "./LogViewWidget.svelte";
  import LanguagePickerWidget from "./LanguagePickerWidget.svelte";
  import PdfViewWidget from "./PdfViewWidget.svelte";
  import { getContext } from "svelte";
  import ButtonFace from "./ButtonFace.svelte";
  import PictureWidget from "./PictureWidget.svelte";
  import SelectWidget from "./SelectWidget.svelte";
  import WidgetIcon from "./WidgetIcon.svelte";
  import WidgetRenderer from "./WidgetRenderer.svelte";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    dropRegistry?: FileDropZoneRegistry | undefined;
  }

  let { widget, runtime, rev, designMode, dropRegistry }: Props = $props();

  function evalProp(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  /** A setting that the operator reads, in the language of the screen (A-68). */
  function evalText(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalText(expr) : undefined;
  }

  const say = speaker(() => runtime, () => rev);

  let visible = $derived((void rev, designMode ? asBool(evalProp("visible"), true) : runtime.isVisible(widget.id)));
  /** Its value is locked by the `LockPanel` around it, so it can only be read (A-82). */
  let locked = $derived((void rev, !designMode && runtime.isLocked(widget.id)));
  let enabled = $derived(asBool(evalProp("enabled"), true) && !locked);
  /** The author's own colour, as the four colours of a tone; it wins over `tone` (A-70). */
  let ownColor = $derived(ownToneStyle(asText(evalProp("color"), ""), themeNamed(runtime.ir.app.theme)));
  let tone = $derived(ownColor ? "own" : enumVariantLower(evalProp("tone"), "neutral"));
  /** For widgets that keep their normal colours until a tone is set (A-55). */
  let toneSet = $derived(ownColor || evalProp("tone") != null ? tone : undefined);
  let icon = $derived(asText(evalProp("icon"), ""));
  let radius = $derived(cornerRadius(asText(evalProp("corners"), "")));
  /** A button as wide as its place. */
  let wide = $derived(asBool(evalProp("wide"), false));
  /** Own colour and corners, for `style`. Small pieces with round corners are round all the way. */
  let cornerStyle = $derived(radius === null ? "" : `border-radius:${radius >= 18 && (widget.kind === "Button" || widget.kind === "Badge") ? 999 : radius}px;`);
  let ownStyle = $derived(`${ownColor}${cornerStyle}`);
  let spanStyle = $derived(spanStyleVars(evalProp("span")));
  let hasSpan = $derived(spanStyle.length > 0);
  /** One width for every screen: a narrow window may widen it (A-58). */
  let sameSpan = $derived(typeof evalProp("span") === "number");

  const scale = useScale();
  const inPopup = getContext<boolean | undefined>(IN_POPUP) ?? false;
  let fixedHeight = $derived(Math.max(0, asNumber(evalProp("height"), 0)));
  /** A height that follows the window; a fixed one wins (A-58). */
  let heightRule = $derived.by<HeightRule | null>(() => {
    if (fixedHeight > 0) return null;
    const share = windowShare(evalProp("size")) ?? (inPopup && asBool(evalProp("fill"), false) ? 1 / 2 : null);
    return share !== null || asBool(evalProp("fill"), false) ? { share, lines: widget.kind !== "Image" } : null;
  });

  /** The tab the operator picked, by its widget id: a title such as "Open (5)" may change. */
  let pickedTab = $state<number | null>(null);
  let tabs = $derived.by(() => {
    void rev;
    const value = (tab: IrWidget, prop: string) =>
      tab.props[prop] ? asText(runtime.evalPureExpr(tab.props[prop])) : "";
    return widget.children
      .filter((c) => c.kind === "Tab")
      .map((tab, idx) => {
        const title = tab.props["title"] ? asText(runtime.evalText(tab.props["title"])) : "";
        // The app keeps the title as it is written, whatever language is shown.
        const key = value(tab, "key") || value(tab, "title") || `Tab ${idx + 1}`;
        return { tab, title: title || say("Tab {1}", idx + 1), key, icon: value(tab, "icon") };
      });
  });
  let activeTab = $derived.by(() => {
    const bound = asText(readBound("active"), "");
    return (
      (bound !== "" ? tabs.find((t) => t.key === bound) : undefined) ??
      tabs.find((t) => t.tab.id === pickedTab) ??
      tabs[0]
    );
  });
  let dragOver = $state(false);
  let dropZoneEl: HTMLDivElement | undefined = $state();

  // Register FileDropZone with DPI-aware OS drop hit-test registry (RFC-001 §10.5).
  $effect(() => {
    if (widget.kind !== "FileDropZone" || !dropRegistry || !dropZoneEl) return;
    const acceptRaw = evalProp("accept");
    const accept = Array.isArray(acceptRaw)
      ? acceptRaw.filter((x): x is string => typeof x === "string")
      : [];
    const multiple = asBool(evalProp("multiple"), true);
    const el = dropZoneEl;
    return dropRegistry.register({
      widgetId: widget.id,
      accept,
      multiple,
      getRect: () => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      },
      onDrop: (files) => {
        if (designMode) return;
        runtime.emitWidgetEvent(widget.id, "dropped", [files.map(makeFileValue)]);
      },
    });
  });

  function readBound(propName: string): RuntimeValue {
    void rev;
    const place = widget.binds[propName];
    if (place) return runtime.readPlaceValue(place);
    return evalProp(propName) ?? null;
  }

  function writeBound(propName: string, value: RuntimeValue) {
    if (designMode) return;
    const place = widget.binds[propName];
    if (place) {
      runtime.writeTwoWayBind(place, value);
    }
  }

  // ---- Input flow (A-31) ----
  let flow = $derived.by((): FlowStepInfo | null => {
    void rev;
    return designMode ? null : runtime.inputFlowStep(widget.id);
  });
  let flowState = $derived(flow?.state ?? null);
  let invalid = $state(false);
  let shaking = $state(false);
  let focusEl: HTMLElement | undefined = $state();
  let hintId = $derived(`gembarq-hint-${widget.id}`);

  // Take keyboard focus when the runtime asks for this widget (flow step change, autofocus).
  $effect(() => {
    void rev;
    const el = focusEl;
    if (designMode || !el) return;
    if (runtime.takeFocusRequest(widget.id)) {
      el.focus();
      if (el instanceof HTMLInputElement && el.type === "text") {
        const end = el.value.length;
        // What is scanned or typed next takes the place of the old text (A-82).
        el.setSelectionRange(flow ? end : 0, end);
      }
    }
  });

  function enter(ev: KeyboardEvent, value: string | number | boolean) {
    // The confirming Enter must not travel on: when the focus moves to a Button, the same key
    // press would otherwise click it straight away.
    ev.preventDefault();
    if (pressEnter(runtime, widget, value) === "invalid") {
      invalid = true;
      shaking = true;
    } else if (!flow && ev.currentTarget instanceof HTMLInputElement && ev.currentTarget.type === "text") {
      // The cursor stays here, so the next scan takes the place of this one.
      ev.currentTarget.select();
    }
  }

  /** A held-down Enter must not press a button that has just got the focus, nor press one twice. */
  function noRepeat(ev: KeyboardEvent) {
    if (ev.key === "Enter" && ev.repeat) ev.preventDefault();
  }

  function flowBack(ev: KeyboardEvent) {
    if (flow && runtime.inputFlowBackspace(widget.id)) ev.preventDefault();
  }

  function fill(value: string | number | boolean, partial = false) {
    if (designMode) return;
    invalid = false;
    fillIn(runtime, widget, value, partial);
  }

  /** What the operator typed where `capitals` cleans it, shown for as long as it means the same. */
  let typed = $state("");
  const sameCapitals = (raw: string, value: string): boolean => raw !== value && raw.trim().toUpperCase() === value;

  function flowReopen() {
    if (flow?.reopenable) runtime.inputFlowReopen(widget.id);
  }

  function hintText(hint: string): string {
    if (invalid) return hint || say("This value does not match the expected format");
    if (flow?.state === "active") {
      if (hint) return hint;
      return flow.autoAdvance ? say("Moves on when the value is complete") : say("Press Enter to continue");
    }
    return flow ? "" : hint;
  }

  function enterKeyHint(): "next" | "done" | undefined {
    if (!flow) return undefined;
    return flow.index >= flow.count - 1 ? "done" : "next";
  }

  async function handleHtml5Drop(ev: DragEvent) {
    ev.preventDefault();
    dragOver = false;
    if (designMode || !enabled) return;
    const rawFiles = ev.dataTransfer?.files;
    if (!rawFiles || rawFiles.length === 0) return;

    const acceptRaw = evalProp("accept");
    const accept = Array.isArray(acceptRaw)
      ? acceptRaw.filter((x): x is string => typeof x === "string")
      : [];
    const multiple = asBool(evalProp("multiple"), true);

    // Read here: the browser empties the drop once the handler has returned.
    const dropped = Array.from(rawFiles).filter((f) => matchesAcceptExtensions(f.name, accept));
    const keep = runtime.host.fileKeep?.bind(runtime.host);
    const handles: FileHandle[] = [];
    for (const [i, f] of (multiple ? dropped : dropped.slice(0, 1)).entries()) {
      // With its content, so the app can show and read it (Studio's Preview, A-60).
      if (keep) handles.push(keep(f.name, new Uint8Array(await f.arrayBuffer()), f.type || undefined));
      else handles.push({
        id: `html5-drop-${Date.now()}-${i}`,
        name: f.name,
        size: f.size,
        ...(f.type ? { mime: f.type } : {}),
      });
    }
    if (handles.length > 0) {
      runtime.emitWidgetEvent(widget.id, "dropped", [handles.map(makeFileValue)]);
    }
  }
</script>

{#snippet fieldLabel(label: string)}
  {#if flow}
    <span class="gembarq-field-label">
      <span class="gembarq-flow-chip" data-state={flow.state} aria-hidden="true">
        {#if flow.state === "done"}<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>{:else}{#if flow.state === "locked"}<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>{/if}{flow.index + 1}{/if}
      </span>
      {label}
      <span class="gembarq-sr-only">, {say("step {1} of {2}", flow.index + 1, flow.count)}{flow.state === "locked" ? `, ${say("locked")}` : flow.state === "done" ? `, ${say("done")}` : ""}</span>
    </span>
  {:else if label}
    <span class="gembarq-field-label">{label}</span>
  {/if}
{/snippet}

{#snippet fieldHint(hint: string)}
  {@const text = hintText(hint)}
  {#if text}
    <span id={hintId} class="gembarq-field-hint" data-invalid={invalid ? "true" : undefined}>{text}</span>
  {/if}
{/snippet}

{#if (visible && widget.kind !== "Popup") || designMode}
  <div
    class={hasSpan ? "gembarq-span" : undefined}
    data-design-hidden={designMode && !visible ? "true" : undefined}
    data-span={sameSpan ? "same" : undefined}
    style={hasSpan ? spanStyle : undefined}
    data-wide={wide || undefined}
    data-widget-id={widget.id}
    data-widget-kind={widget.kind}
    data-widget-name={widget.name ?? undefined}
  >
    {#if widget.kind === "Grid"}
      {@const cols = asNumber(evalProp("cols"), 12)}
      {@const gap = asNumber(evalProp("gap"), 12)}
      {@const padding = asNumber(evalProp("padding"), 0)}
      <div
        class="gembarq-grid"
        style={`--gembarq-cols:${cols};--gembarq-gap:${gap}px;--gembarq-padding:${padding}px;`}
      >
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      </div>

    {:else if widget.kind === "Flex"}
      {@const dir = asText(evalProp("direction"), "row")}
      {@const gap = asNumber(evalProp("gap"), 8)}
      {@const padding = asNumber(evalProp("padding"), 0)}
      {@const align = asText(evalProp("align"), "")}
      {@const justify = asText(evalProp("justify"), "")}
      {@const wrap = evalProp("wrap")}
      <div
        class="gembarq-flex"
        data-wrap={typeof wrap === "boolean" ? wrap : dir.startsWith("row") ? "auto" : undefined}
        style={`flex-direction:${dir};--gembarq-gap:${gap}px;--gembarq-padding:${padding}px;${align ? `align-items:${align};` : ""}${justify ? `justify-content:${justify};` : ""}`}
      >
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      </div>

    {:else if widget.kind === "Panel"}
      {@const title = asText(evalText("title"), "")}
      {@const padding = asNumber(evalProp("padding"), 16)}
      {@const frame = asText(evalProp("frame"), "line")}
      <section class="gembarq-panel" data-tone={toneSet} data-frame={frame === "line" ? undefined : frame} style={`--gembarq-padding:${padding}px;${ownStyle}`}>
        {#if title}
          <h2 class="gembarq-panel-title" style={radius === null ? undefined : `border-radius:${Math.max(0, radius - 3)}px ${Math.max(0, radius - 3)}px 0 0;`}><WidgetIcon name={icon} before />{title}</h2>
        {/if}
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      </section>

    {:else if widget.kind === "LockPanel"}
      {@const title = asText(evalText("title"), "")}
      {@const padding = asNumber(evalProp("padding"), 16)}
      {@const frame = asText(evalProp("frame"), "line")}
      {@const lock = (void rev, runtime.lockPanel(widget.id))}
      {@const isLocked = lock?.locked === true}
      {@const label = lock?.missing?.widget.props["label"] ?? lock?.missing?.widget.props["placeholder"]}
      <section class="gembarq-panel" data-tone={toneSet} data-frame={frame === "line" ? undefined : frame} data-locked={isLocked || undefined} style={`--gembarq-padding:${padding}px;${ownStyle}`}>
        {#if title}
          <h2 class="gembarq-panel-title" style={radius === null ? undefined : `border-radius:${Math.max(0, radius - 3)}px ${Math.max(0, radius - 3)}px 0 0;`}><WidgetIcon name={icon} before />{title}</h2>
        {/if}
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
        <button
          bind:this={focusEl}
          type="button"
          class="gembarq-btn gembarq-lock-btn"
          data-variant="secondary"
          data-size="medium"
          data-at="left"
          data-wide="true"
          disabled={!enabled}
          aria-describedby={lock?.refused ? hintId : undefined}
          onclick={(ev) => {
            if (designMode) return;
            runtime.pressLock(widget.id);
            // With no field to go on to, an Enter from the scanner must not open the values again.
            if (runtime.lockPanel(widget.id)?.locked) (ev.currentTarget as HTMLElement).blur();
          }}
          onkeydown={noRepeat}
        ><WidgetIcon name={isLocked ? "edit" : "lock"} />{isLocked ? say("Change") : say("Lock values")}</button>
        {#if lock?.refused && lock.missing}
          <p id={hintId} class="gembarq-lock-note" role="alert">{say(lock.missing.empty ? "Fill in “{1}” first." : "“{1}” is not right yet.", (label ? asText(runtime.evalText(label), "") : "") || (lock.missing.widget.name ?? ""))}</p>
        {/if}
      </section>

    {:else if widget.kind === "Popup"}
      <!-- Only while it is designed: a running app shows it in front of the screen (PopupDialog). -->
      <section class="gembarq-alert gembarq-popup" data-inline data-size={enumVariantLower(evalProp("size"), "medium")} data-tone={toneSet} style={ownStyle || undefined}>
        <div class="gembarq-popup-head">
          <h2><WidgetIcon name={icon} before />{asText(evalText("title"), "")}</h2>
          {#if asBool(evalProp("closable"), true)}<span class="gembarq-btn gembarq-popup-close" data-variant="ghost"><WidgetIcon name="cross" /></span>{/if}
        </div>
        <div class="gembarq-popup-body">
          {#each widget.children as child (child.id)}
            <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
          {/each}
        </div>
      </section>

    {:else if widget.kind === "Tabs"}
      <div class="gembarq-tabs">
        <div role="tablist" class="gembarq-tablist">
          {#each tabs as t (t.tab.id)}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === t}
              class="gembarq-btn"
              data-variant={activeTab === t ? "primary" : "secondary"}
              onclick={() => {
                pickedTab = t.tab.id;
                if (!designMode) openTab(runtime, widget, t.key);
              }}
            >
              <WidgetIcon name={t.icon} />{t.title}
            </button>
          {/each}
        </div>
        {#if activeTab}
          {#key activeTab.tab.id}
            <div role="tabpanel" class="gembarq-tabpanel">
              {#each activeTab.tab.children as child (child.id)}
                <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
              {/each}
            </div>
          {/key}
        {/if}
      </div>

    {:else if widget.kind === "Tab"}
      {#each widget.children as child (child.id)}
        <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
      {/each}

    {:else if widget.kind === "Heading"}
      {@const text = asText(evalText("text"), "")}
      {@const align = asText(evalProp("align"), "") || undefined}
      {@const level = Math.min(6, Math.max(1, Math.round(asNumber(evalProp("level"), 1))))}
      {#if level === 1}
        <h1 class="gembarq-heading" data-tone={toneSet} data-align={align} style={ownColor || undefined}><WidgetIcon name={icon} before />{text}</h1>
      {:else if level === 2}
        <h2 class="gembarq-heading" data-tone={toneSet} data-align={align} style={ownColor || undefined}><WidgetIcon name={icon} before />{text}</h2>
      {:else}
        <h3 class="gembarq-heading" data-tone={toneSet} data-align={align} style={ownColor || undefined}><WidgetIcon name={icon} before />{text}</h3>
      {/if}

    {:else if widget.kind === "Text"}
      {@const text = asText(evalText("text"), "")}
      {@const muted = asBool(evalProp("muted"), false)}
      {@const size = enumVariantLower(evalProp("size"), "md")}
      <p class="gembarq-text" data-tone={toneSet} data-align={asText(evalProp("align"), "") || undefined} data-muted={muted} data-size={size} data-bold={asBool(evalProp("bold"), false) || undefined} style={ownColor || undefined}><WidgetIcon name={icon} before />{text}</p>

    {:else if widget.kind === "StatusBanner"}
      <!-- What an event says stands instead of its own words and colour (A-82). -->
      {@const now = (void rev, designMode ? null : runtime.bannerMessage(widget.id))}
      {@const text = now ? now.text : asText(evalText("text"), "")}
      {@const size = enumVariantLower(evalProp("size"), "md")}
      <div class="gembarq-banner" data-tone={now ? now.tone : tone} data-size={size} role="status" style={(now ? cornerStyle : ownStyle) || undefined}>
        <WidgetIcon name={now ? now.icon : icon} before />{text}
      </div>

    {:else if widget.kind === "Badge"}
      {@const text = asText(evalText("text"), "")}
      <span class="gembarq-badge" data-tone={tone} style={ownStyle || undefined}><WidgetIcon name={icon} before />{text}</span>

    {:else if widget.kind === "Button"}
      {@const text = asText(evalText("text"), "")}
      {@const variant = enumVariantLower(evalProp("variant"), "secondary")}
      {@const busy = asBool(evalProp("busy"), false)}
      {@const picture = asText(evalProp("picture"), "")}
      {@const place = asText(evalProp("picture_at"), "")}
      {@const wanted = picture !== "" || (designMode && widget.props["picture"] !== undefined)}
      {@const at = wanted ? place || "top" : icon !== "" ? (place === "fill" ? "top" : place || "left") : undefined}
      <button
        bind:this={focusEl}
        type="button"
        class="gembarq-btn"
        data-variant={variant}
        data-tone={toneSet}
        data-size={enumVariantLower(evalProp("size"), "medium")}
        data-busy={busy}
        aria-busy={busy || undefined}
        data-at={at}
        data-wide={wide || undefined}
        style={ownStyle || undefined}
        title={at === "only" ? text : undefined}
        data-flow={flowState ?? undefined}
        disabled={!enabled || busy || flowState === "locked" || flowState === "done"}
        onclick={() => {
          if (!designMode && enabled && !busy) pressButton(runtime, widget);
        }}
        onkeydown={(ev) => {
          noRepeat(ev);
          if (!designMode && flow && ev.key === "Backspace") flowBack(ev);
        }}
      >
        {#if busy}<span class="gembarq-btn-spinner" aria-hidden="true"></span>{/if}
        <ButtonFace {text} {picture} {icon} {at} {wanted} size={evalProp("picture_size") == null ? undefined : enumVariantLower(evalProp("picture_size"), "medium")} {runtime} />
      </button>

    {:else if widget.kind === "TextInput"}
      {@const label = asText(evalText("label"), "")}
      {@const placeholder = asText(evalText("placeholder"), "")}
      {@const readonly = asBool(evalProp("readonly"), false)}
      {@const val = asText(readBound("bind"), "")}
      {@const pattern = asText(evalProp("pattern"), "")}
      {@const maxLen = evalProp("max_length")}
      {@const hint = asText(evalText("hint"), "")}
      {@const capitals = asBool(evalProp("capitals"), false)}
      <label class="gembarq-field" data-flow={flowState ?? undefined} data-invalid={invalid ? "true" : undefined}>
        {@render fieldLabel(label)}
        <input
          bind:this={focusEl}
          type="text"
          class="gembarq-input"
          value={capitals && sameCapitals(typed, val) ? typed : val}
          data-capitals={capitals || undefined}
          onblur={() => (typed = "")}
          {placeholder}
          readonly={readonly || flowState === "done"}
          disabled={!enabled || flowState === "locked"}
          maxlength={typeof maxLen === "number" ? maxLen : undefined}
          inputmode={inputModeForPattern(pattern)}
          enterkeyhint={enterKeyHint()}
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={hintText(hint) ? hintId : undefined}
          data-shake={shaking ? "true" : undefined}
          onanimationend={() => (shaking = false)}
          onfocus={flowReopen}
          oninput={(ev) => {
            typed = (ev.currentTarget as HTMLInputElement).value;
            fill(typed, ev instanceof InputEvent && ev.isComposing);
          }}
          oncompositionend={() => {
            if (designMode) return;
            invalid = false;
            runtime.inputFlowInput(widget.id);
          }}
          onkeydown={(ev) => {
            if (designMode || ev.isComposing) return;
            if (ev.key === "Enter") {
              enter(ev, (ev.currentTarget as HTMLInputElement).value);
            } else if (ev.key === "Backspace" && (ev.currentTarget as HTMLInputElement).value === "") {
              flowBack(ev);
            }
          }}
        />
        {@render fieldHint(hint)}
      </label>

    {:else if widget.kind === "NumberInput"}
      {@const label = asText(evalText("label"), "")}
      {@const min = evalProp("min")}
      {@const max = evalProp("max")}
      {@const step = evalProp("step")}
      {@const val = asNumber(readBound("bind"), 0)}
      {@const hint = asText(evalText("hint"), "")}
      <label class="gembarq-field" data-flow={flowState ?? undefined} data-invalid={invalid ? "true" : undefined}>
        {@render fieldLabel(label)}
        <input
          bind:this={focusEl}
          type="number"
          class="gembarq-input"
          value={val}
          min={typeof min === "number" ? min : undefined}
          max={typeof max === "number" ? max : undefined}
          step={typeof step === "number" ? step : undefined}
          readonly={flowState === "done"}
          disabled={!enabled || flowState === "locked"}
          enterkeyhint={enterKeyHint()}
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={hintText(hint) ? hintId : undefined}
          data-shake={shaking ? "true" : undefined}
          onanimationend={() => (shaking = false)}
          onfocus={flowReopen}
          oninput={(ev) => {
            const next = Number((ev.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(next)) fill(next);
          }}
          onkeydown={(ev) => {
            if (designMode) return;
            if (ev.key === "Enter") {
              const next = Number((ev.currentTarget as HTMLInputElement).value);
              if (Number.isFinite(next)) enter(ev, next);
            } else if (ev.key === "Backspace" && (ev.currentTarget as HTMLInputElement).value === "") {
              flowBack(ev);
            }
          }}
        />
        {@render fieldHint(hint)}
      </label>

    {:else if widget.kind === "Select"}
      {@const label = asText(evalText("label"), "")}
      {@const labelId = `gembarq-select-label-${widget.id}`}
      {@const rawOpts = evalProp("options")}
      {@const options = Array.isArray(rawOpts) ? rawOpts.map((o) => {
        const opt = asText(o);
        return { value: opt, label: (void rev, runtime.translate(opt)) };
      }) : []}
      {@const val = asText(readBound("bind"), options[0]?.value ?? "")}
      <div class="gembarq-field" data-flow={flowState ?? undefined}>
        {#if flow || label}
          <span
            id={labelId}
            role="presentation"
            onclick={() => {
              if (enabled && flowState !== "locked") focusEl?.focus();
            }}
          >{@render fieldLabel(label)}</span>
        {/if}
        <SelectWidget
          id={widget.id}
          labelId={flow || label ? labelId : undefined}
          ariaLabel={flow || label ? undefined : (widget.name ?? undefined)}
          {options}
          value={val}
          disabled={!enabled || flowState === "locked" || (flowState === "done" && !flow?.reopenable)}
          motion={asText(evalProp("motion"), "") || undefined}
          {flow}
          {hintId}
          hasHint={Boolean(hintText(""))}
          bind:focusEl
          onFocus={flowReopen}
          onSelect={(next) => fill(next)}
          onConfirm={(ev, current) => enter(ev, current)}
          onBack={flowBack}
        />
        {@render fieldHint("")}
      </div>

    {:else if widget.kind === "Toggle"}
      {@const label = asText(evalText("label"), "")}
      {@const checked = asBool(readBound("bind"), false)}
      <label
        class="gembarq-toggle"
        data-flow={flowState ?? undefined}
      >
        <input
          bind:this={focusEl}
          type="checkbox"
          {checked}
          disabled={!enabled || flowState === "locked" || (flowState === "done" && !flow?.reopenable)}
          aria-describedby={hintText("") ? hintId : undefined}
          onfocus={flowReopen}
          onchange={(ev) => {
            fill((ev.currentTarget as HTMLInputElement).checked);
          }}
          onkeydown={(ev) => {
            if (designMode) return;
            if (ev.key === "Enter") {
              ev.preventDefault();
              enter(ev, checked);
            } else if (ev.key === "Backspace") {
              flowBack(ev);
            }
          }}
        />
        {#if flow}{@render fieldLabel(label)}{:else}<span>{label}</span>{/if}
        {@render fieldHint("")}
      </label>

    {:else if widget.kind === "DataTable"}
      <DataTableWidget {widget} {runtime} {rev} {designMode} rule={heightRule ?? { px: (fixedHeight || 360) * scale() }} />

    {:else if widget.kind === "LogView"}
      <LogViewWidget {widget} {runtime} {rev} rule={heightRule ?? { px: (fixedHeight || 240) * scale() }} />

    {:else if widget.kind === "FileList"}
      <FileListWidget {widget} {runtime} {rev} {designMode} {enabled} rule={heightRule ?? { px: (fixedHeight || 320) * scale() }} />

    {:else if widget.kind === "FileView"}
      <FileViewWidget {widget} {runtime} {rev} {designMode} rule={heightRule ?? { px: (fixedHeight || 320) * scale() }} />

    {:else if widget.kind === "FileField"}
      <FileFieldWidget {widget} {runtime} {rev} {designMode} {enabled} />

    {:else if widget.kind === "FolderField"}
      {@const label = asText(evalText("label"), "")}
      {@const folder = (void rev, runtime.folder(widget.props["folder"]))}
      {@const view = (void rev, folder?.view() ?? null)}
      <div class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <FolderBar {folder} {view} {say} choose {designMode} disabled={designMode || !enabled} />
        {#if view?.problem}<span class="gembarq-field-hint" data-tone="danger">{sentence(view.problem)}</span>{/if}
      </div>

    {:else if widget.kind === "FileDropZone"}
      {@const hint = asText(evalText("hint"), "") || say("Drop files here")}
      <div
        bind:this={dropZoneEl}
        class="gembarq-dropzone"
        data-drag-over={dragOver}
        role="region"
        aria-label={hint}
        ondragover={(ev) => {
          ev.preventDefault();
          dragOver = true;
        }}
        ondragleave={() => {
          dragOver = false;
        }}
        ondrop={handleHtml5Drop}
      >
        {hint}
      </div>

    {:else if widget.kind === "ProgressBar"}
      {@const value = asNumber(evalProp("value"), 0)}
      {@const max = Math.max(1, asNumber(evalProp("max"), 100))}
      {@const label = asText(evalText("label"), "")}
      {@const pct = Math.min(100, Math.max(0, (value / max) * 100))}
      <div class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <div
          class="gembarq-progress-track"
          role="progressbar"
          aria-valuenow={value}
          aria-valuemin={0}
          aria-valuemax={max}
        >
          <div class="gembarq-progress-fill" data-tone={toneSet} style={`width:${pct}%;${ownColor}`}></div>
        </div>
      </div>

    {:else if widget.kind === "KeyValue"}
      {@const rawItems = evalText("items")}
      {@const items = Array.isArray(rawItems) ? rawItems : []}
      <dl class="gembarq-kv" data-tone={toneSet} style={`margin:0;${ownColor}`}>
        {#each items as item, idx (idx)}
          {#if isRecordValue(item)}
            <div>
              <dt class="gembarq-kv-label">{asText(item["label"], "")}</dt>
              <dd class="gembarq-kv-value" style="margin:2px 0 0 0;">{asText(item["value"], "")}</dd>
            </div>
          {/if}
        {/each}
      </dl>

    {:else if widget.kind === "LanguagePicker"}
      <LanguagePickerWidget {runtime} {rev} {designMode} disabled={!enabled} label={asText(evalText("label"), "")} />

    {:else if widget.kind === "Image"}
      {@const src = asText(evalProp("src"), "")}
      {@const alt = asText(evalText("alt"), "")}
      <PictureWidget {src} {alt} height={fixedHeight} rule={heightRule} {runtime} {say} cover={asText(evalProp("fit"), "") === "fill"} {radius} />

    {:else if widget.kind === "PdfView"}
      <PdfViewWidget {widget} {runtime} {rev} {designMode} {enabled} write={writeBound} read={readBound} />

    {:else if widget.kind === "Spacer"}
      {@const size = asNumber(evalProp("size"), 16)}
      <div aria-hidden="true" style={`height:calc(${size}px * var(--gembarq-scale));width:calc(${size}px * var(--gembarq-scale));max-width:100%;flex-shrink:0;`}></div>
    {/if}
  </div>
{/if}
