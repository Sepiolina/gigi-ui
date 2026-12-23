<script lang="ts">
  import type { FileHandle } from "@gembarq/host-bridge";
  import type { IrWidget } from "@gembarq/ir-types";
  import {
    isRecordValue,
    makeFileValue,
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
    inputModeForPattern,
    spanStyleVars,
  } from "../widget-utils.js";
  import { windowShare, type HeightRule } from "../fill-window.js";
  import { sentence } from "../file-tools.js";
  import { useScale } from "../scale.js";
  import DataTableWidget from "./DataTableWidget.svelte";
  import FileFieldWidget from "./FileFieldWidget.svelte";
  import FileListWidget from "./FileListWidget.svelte";
  import FileViewWidget from "./FileViewWidget.svelte";
  import FolderBar from "./FolderBar.svelte";
  import LogViewWidget from "./LogViewWidget.svelte";
  import PdfViewWidget from "./PdfViewWidget.svelte";
  import PictureWidget from "./PictureWidget.svelte";
  import WidgetRenderer from "./WidgetRenderer.svelte";

  interface Props {
    widget: IrWidget;
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    dropRegistry?: FileDropZoneRegistry;
  }

  let { widget, runtime, rev, designMode, dropRegistry }: Props = $props();

  function evalProp(name: string): RuntimeValue | undefined {
    void rev;
    const expr = widget.props[name];
    return expr ? runtime.evalPureExpr(expr) : undefined;
  }

  let visible = $derived(asBool(evalProp("visible"), true));
  let enabled = $derived(asBool(evalProp("enabled"), true));
  let tone = $derived(enumVariantLower(evalProp("tone"), "neutral"));
  /** For widgets that keep their normal colours until a tone is set (A-55). */
  let toneSet = $derived(evalProp("tone") == null ? undefined : tone);
  let spanStyle = $derived(spanStyleVars(evalProp("span")));
  let hasSpan = $derived(spanStyle.length > 0);
  /** One width for every screen: a narrow window may widen it (A-58). */
  let sameSpan = $derived(typeof evalProp("span") === "number");

  const scale = useScale();
  let fixedHeight = $derived(Math.max(0, asNumber(evalProp("height"), 0)));
  /** A height that follows the window; a fixed one wins (A-58). */
  let heightRule = $derived.by<HeightRule | null>(() => {
    if (fixedHeight > 0) return null;
    const share = windowShare(evalProp("size"));
    return share !== null || asBool(evalProp("fill"), false) ? { share } : null;
  });

  // Tabs local active key fallback when no `active` two-way bind is attached.
  let localActiveTab = $state("");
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
        el.setSelectionRange(end, end);
      }
    }
  });

  function flowConfirm(ev?: KeyboardEvent) {
    if (!flow) return;
    // The confirming Enter must not travel on to the next step: when focus moves to a
    // Button, the same key press would otherwise click it straight away.
    ev?.preventDefault();
    if (runtime.inputFlowConfirm(widget.id) === "invalid") {
      invalid = true;
      shaking = true;
    }
  }

  function flowBack(ev: KeyboardEvent) {
    if (flow && runtime.inputFlowBackspace(widget.id)) ev.preventDefault();
  }

  function flowInput() {
    invalid = false;
    if (flow) runtime.inputFlowInput(widget.id);
  }

  function flowReopen() {
    if (flow?.reopenable) runtime.inputFlowReopen(widget.id);
  }

  function hintText(hint: string): string {
    if (invalid) return hint || "This value does not match the expected format";
    if (flow?.state === "active") {
      if (hint) return hint;
      return flow.autoAdvance ? "Moves on when the value is complete" : "Press Enter to continue";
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
        {#if flow.state === "done"}✓{:else}{#if flow.state === "locked"}<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>{/if}{flow.index + 1}{/if}
      </span>
      {label}
      <span class="gembarq-sr-only">, step {flow.index + 1} of {flow.count}{flow.state === "locked" ? ", locked" : flow.state === "done" ? ", done" : ""}</span>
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

{#if visible || designMode}
  <div
    class={hasSpan ? "gembarq-span" : undefined}
    data-design-hidden={designMode && !visible ? "true" : undefined}
    data-span={sameSpan ? "same" : undefined}
    style={hasSpan ? spanStyle : undefined}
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
      {@const title = asText(evalProp("title"), "")}
      {@const padding = asNumber(evalProp("padding"), 16)}
      <section class="gembarq-panel" data-tone={toneSet} style={`--gembarq-padding:${padding}px;`}>
        {#if title}
          <h2 class="gembarq-panel-title">{title}</h2>
        {/if}
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      </section>

    {:else if widget.kind === "Tabs"}
      {@const tabs = widget.children.filter((c) => c.kind === "Tab")}
      {@const boundKey = asText(readBound("active"), "")}
      {@const firstKey = tabs[0] ? asText(tabs[0].props["key"] ? runtime.evalPureExpr(tabs[0].props["key"]) : tabs[0].props["title"] ? runtime.evalPureExpr(tabs[0].props["title"]) : undefined, "0") : ""}
      {@const currentKey = boundKey || localActiveTab || firstKey}
      <div class="gembarq-tabs">
        <div role="tablist" class="gembarq-tablist">
          {#each tabs as tab, idx (tab.id)}
            {@const tabTitle = tab.props["title"] ? asText(runtime.evalPureExpr(tab.props["title"]), `Tab ${idx + 1}`) : `Tab ${idx + 1}`}
            {@const tabKey = tab.props["key"] ? asText(runtime.evalPureExpr(tab.props["key"]), tabTitle) : tabTitle}
            <button
              type="button"
              role="tab"
              aria-selected={currentKey === tabKey}
              class="gembarq-btn"
              data-variant={currentKey === tabKey ? "primary" : "secondary"}
              onclick={() => {
                localActiveTab = tabKey;
                writeBound("active", tabKey);
                if (!designMode) runtime.emitWidgetEvent(widget.id, "changed", [tabKey]);
              }}
            >
              {tabTitle}
            </button>
          {/each}
        </div>
        {#each tabs as tab, idx (tab.id)}
          {@const tabTitle = tab.props["title"] ? asText(runtime.evalPureExpr(tab.props["title"]), `Tab ${idx + 1}`) : `Tab ${idx + 1}`}
          {@const tabKey = tab.props["key"] ? asText(runtime.evalPureExpr(tab.props["key"]), tabTitle) : tabTitle}
          {#if currentKey === tabKey}
            <div role="tabpanel" class="gembarq-tabpanel">
              {#each tab.children as child (child.id)}
                <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
              {/each}
            </div>
          {/if}
        {/each}
      </div>

    {:else if widget.kind === "Tab"}
      {#each widget.children as child (child.id)}
        <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
      {/each}

    {:else if widget.kind === "Heading"}
      {@const text = asText(evalProp("text"), "")}
      {@const align = asText(evalProp("align"), "") || undefined}
      {@const level = Math.min(6, Math.max(1, Math.round(asNumber(evalProp("level"), 1))))}
      {#if level === 1}
        <h1 class="gembarq-heading" data-tone={toneSet} data-align={align}>{text}</h1>
      {:else if level === 2}
        <h2 class="gembarq-heading" data-tone={toneSet} data-align={align}>{text}</h2>
      {:else}
        <h3 class="gembarq-heading" data-tone={toneSet} data-align={align}>{text}</h3>
      {/if}

    {:else if widget.kind === "Text"}
      {@const text = asText(evalProp("text"), "")}
      {@const muted = asBool(evalProp("muted"), false)}
      {@const size = enumVariantLower(evalProp("size"), "md")}
      <p class="gembarq-text" data-tone={toneSet} data-align={asText(evalProp("align"), "") || undefined} data-muted={muted} data-size={size}>{text}</p>

    {:else if widget.kind === "StatusBanner"}
      {@const text = asText(evalProp("text"), "")}
      {@const size = enumVariantLower(evalProp("size"), "md")}
      <div class="gembarq-banner" data-tone={tone} data-size={size} role="status">
        {text}
      </div>

    {:else if widget.kind === "Badge"}
      {@const text = asText(evalProp("text"), "")}
      <span class="gembarq-badge" data-tone={tone}>{text}</span>

    {:else if widget.kind === "Button"}
      {@const text = asText(evalProp("text"), "")}
      {@const variant = enumVariantLower(evalProp("variant"), "secondary")}
      {@const busy = asBool(evalProp("busy"), false)}
      <button
        bind:this={focusEl}
        type="button"
        class="gembarq-btn"
        data-variant={variant}
        data-tone={toneSet}
        data-size={enumVariantLower(evalProp("size"), "medium")}
        data-busy={busy}
        data-flow={flowState ?? undefined}
        disabled={!enabled || busy || flowState === "locked" || flowState === "done"}
        onclick={() => {
          if (!designMode && enabled && !busy) {
            runtime.emitWidgetEvent(widget.id, "click", []);
            if (flow) runtime.inputFlowConfirm(widget.id);
          }
        }}
        onkeydown={(ev) => {
          if (designMode || !flow) return;
          // A held-down Enter must not run through the last step by key repeat.
          if (ev.key === "Enter" && ev.repeat) ev.preventDefault();
          else if (ev.key === "Backspace") flowBack(ev);
        }}
      >
        {#if busy}<span aria-hidden="true">⏳</span>{/if}
        <span>{text}</span>
      </button>

    {:else if widget.kind === "TextInput"}
      {@const label = asText(evalProp("label"), "")}
      {@const placeholder = asText(evalProp("placeholder"), "")}
      {@const readonly = asBool(evalProp("readonly"), false)}
      {@const val = asText(readBound("bind"), "")}
      {@const pattern = asText(evalProp("pattern"), "")}
      {@const maxLen = evalProp("max_length")}
      {@const hint = asText(evalProp("hint"), "")}
      <label class="gembarq-field" data-flow={flowState ?? undefined} data-invalid={invalid ? "true" : undefined}>
        {@render fieldLabel(label)}
        <input
          bind:this={focusEl}
          type="text"
          class="gembarq-input"
          value={val}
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
            const next = (ev.currentTarget as HTMLInputElement).value;
            writeBound("bind", next);
            if (designMode) return;
            runtime.emitWidgetEvent(widget.id, "changed", [next]);
            if ((ev as InputEvent).isComposing) invalid = false;
            else flowInput();
          }}
          oncompositionend={() => {
            if (!designMode) flowInput();
          }}
          onkeydown={(ev) => {
            if (designMode || ev.isComposing) return;
            if (ev.key === "Enter") {
              runtime.emitWidgetEvent(widget.id, "submit", [(ev.currentTarget as HTMLInputElement).value]);
              flowConfirm(ev);
            } else if (ev.key === "Backspace" && (ev.currentTarget as HTMLInputElement).value === "") {
              flowBack(ev);
            }
          }}
        />
        {@render fieldHint(hint)}
      </label>

    {:else if widget.kind === "NumberInput"}
      {@const label = asText(evalProp("label"), "")}
      {@const min = evalProp("min")}
      {@const max = evalProp("max")}
      {@const step = evalProp("step")}
      {@const val = asNumber(readBound("bind"), 0)}
      {@const hint = asText(evalProp("hint"), "")}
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
            if (Number.isFinite(next)) {
              writeBound("bind", next);
              if (!designMode) {
                runtime.emitWidgetEvent(widget.id, "changed", [next]);
                flowInput();
              }
            }
          }}
          onkeydown={(ev) => {
            if (designMode) return;
            if (ev.key === "Enter") {
              const next = Number((ev.currentTarget as HTMLInputElement).value);
              if (Number.isFinite(next)) runtime.emitWidgetEvent(widget.id, "submit", [next]);
              flowConfirm(ev);
            } else if (ev.key === "Backspace" && (ev.currentTarget as HTMLInputElement).value === "") {
              flowBack(ev);
            }
          }}
        />
        {@render fieldHint(hint)}
      </label>

    {:else if widget.kind === "Select"}
      {@const label = asText(evalProp("label"), "")}
      {@const rawOpts = evalProp("options")}
      {@const options = Array.isArray(rawOpts) ? rawOpts.map((o) => asText(o)) : []}
      {@const val = asText(readBound("bind"), options[0] ?? "")}
      <label class="gembarq-field" data-flow={flowState ?? undefined}>
        {@render fieldLabel(label)}
        <select
          bind:this={focusEl}
          class="gembarq-input"
          value={val}
          disabled={!enabled || flowState === "locked" || (flowState === "done" && !flow?.reopenable)}
          enterkeyhint={enterKeyHint()}
          aria-describedby={hintText("") ? hintId : undefined}
          onfocus={flowReopen}
          onchange={(ev) => {
            const next = (ev.currentTarget as HTMLSelectElement).value;
            writeBound("bind", next);
            if (designMode) return;
            runtime.emitWidgetEvent(widget.id, "changed", [next]);
            flowInput();
          }}
          onkeydown={(ev) => {
            if (designMode) return;
            if (ev.key === "Enter") {
              ev.preventDefault();
              flowConfirm();
            } else if (ev.key === "Backspace") {
              flowBack(ev);
            }
          }}
        >
          {#each options as opt (opt)}
            <option value={opt}>{opt}</option>
          {/each}
        </select>
        {@render fieldHint("")}
      </label>

    {:else if widget.kind === "Toggle"}
      {@const label = asText(evalProp("label"), "")}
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
            const next = (ev.currentTarget as HTMLInputElement).checked;
            writeBound("bind", next);
            if (designMode) return;
            runtime.emitWidgetEvent(widget.id, "changed", [next]);
            flowInput();
          }}
          onkeydown={(ev) => {
            if (designMode) return;
            if (ev.key === "Enter") {
              ev.preventDefault();
              flowConfirm();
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
      {@const label = asText(evalProp("label"), "")}
      {@const folder = (void rev, runtime.folder(widget.props["folder"]))}
      {@const view = (void rev, folder?.view() ?? null)}
      <div class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <FolderBar {folder} {view} choose {designMode} disabled={designMode || !enabled} />
        {#if view?.problem}<span class="gembarq-field-hint" data-tone="danger">{sentence(view.problem)}</span>{/if}
      </div>

    {:else if widget.kind === "FileDropZone"}
      {@const hint = asText(evalProp("hint"), "Drop files here")}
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
      {@const label = asText(evalProp("label"), "")}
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
          <div class="gembarq-progress-fill" data-tone={toneSet} style={`width:${pct}%;`}></div>
        </div>
      </div>

    {:else if widget.kind === "KeyValue"}
      {@const rawItems = evalProp("items")}
      {@const items = Array.isArray(rawItems) ? rawItems : []}
      <dl class="gembarq-kv" data-tone={toneSet} style="margin:0;">
        {#each items as item, idx (idx)}
          {#if isRecordValue(item)}
            <div>
              <dt class="gembarq-kv-label">{asText(item["label"], "")}</dt>
              <dd class="gembarq-kv-value" style="margin:2px 0 0 0;">{asText(item["value"], "")}</dd>
            </div>
          {/if}
        {/each}
      </dl>

    {:else if widget.kind === "Image"}
      {@const src = asText(evalProp("src"), "")}
      {@const alt = asText(evalProp("alt"), "")}
      <PictureWidget {src} {alt} height={fixedHeight} rule={heightRule} {runtime} />

    {:else if widget.kind === "PdfView"}
      <PdfViewWidget {widget} {runtime} {rev} {designMode} {enabled} write={writeBound} read={readBound} />

    {:else if widget.kind === "Spacer"}
      {@const size = asNumber(evalProp("size"), 16)}
      <div aria-hidden="true" style={`height:calc(${size}px * var(--gembarq-scale));width:calc(${size}px * var(--gembarq-scale));max-width:100%;flex-shrink:0;`}></div>
    {/if}
  </div>
{/if}
