<script lang="ts">
  import type { FileHandle } from "@gembarq/host-bridge";
  import type { IrWidget } from "@gembarq/ir-types";
  import {
    isRecordValue,
    makeFileValue,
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
    spanStyleVars,
  } from "../widget-utils.js";
  import DataTableWidget from "./DataTableWidget.svelte";
  import LogViewWidget from "./LogViewWidget.svelte";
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
  let spanStyle = $derived(spanStyleVars(evalProp("span")));
  let hasSpan = $derived(spanStyle.length > 0);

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

  function handleHtml5Drop(ev: DragEvent) {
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

    const handles: FileHandle[] = [];
    for (let i = 0; i < rawFiles.length; i++) {
      const f = rawFiles.item(i);
      if (!f || !matchesAcceptExtensions(f.name, accept)) continue;
      handles.push({
        id: `html5-drop-${Date.now()}-${i}`,
        name: f.name,
        size: f.size,
        ...(f.type ? { mime: f.type } : {}),
      });
      if (!multiple) break;
    }
    if (handles.length > 0) {
      runtime.emitWidgetEvent(widget.id, "dropped", [handles.map(makeFileValue)]);
    }
  }
</script>

{#if visible || designMode}
  <div
    class={hasSpan ? "gembarq-span" : undefined}
    data-design-hidden={designMode && !visible ? "true" : undefined}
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
      {@const wrap = asBool(evalProp("wrap"), false)}
      <div
        class="gembarq-flex"
        style={`flex-direction:${dir};gap:${gap}px;padding:${padding}px;${align ? `align-items:${align};` : ""}${justify ? `justify-content:${justify};` : ""}${wrap ? "flex-wrap:wrap;" : ""}`}
      >
        {#each widget.children as child (child.id)}
          <WidgetRenderer widget={child} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      </div>

    {:else if widget.kind === "Panel"}
      {@const title = asText(evalProp("title"), "")}
      {@const padding = asNumber(evalProp("padding"), 16)}
      <section class="gembarq-panel" style={`padding:${padding}px;`}>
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
        <div role="tablist" style="display:flex;gap:8px;margin-bottom:10px;">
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
            <div role="tabpanel">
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
      {@const level = Math.min(6, Math.max(1, Math.round(asNumber(evalProp("level"), 1))))}
      {#if level === 1}
        <h1 class="gembarq-heading" style="font-size:28px;">{text}</h1>
      {:else if level === 2}
        <h2 class="gembarq-heading" style="font-size:22px;">{text}</h2>
      {:else}
        <h3 class="gembarq-heading" style="font-size:18px;">{text}</h3>
      {/if}

    {:else if widget.kind === "Text"}
      {@const text = asText(evalProp("text"), "")}
      {@const muted = asBool(evalProp("muted"), false)}
      {@const size = enumVariantLower(evalProp("size"), "md")}
      <p class="gembarq-text" data-muted={muted} data-size={size}>{text}</p>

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
        type="button"
        class="gembarq-btn"
        data-variant={variant}
        data-busy={busy}
        disabled={!enabled || busy}
        onclick={() => {
          if (!designMode && enabled && !busy) {
            runtime.emitWidgetEvent(widget.id, "click", []);
          }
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
      <label class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <input
          type="text"
          class="gembarq-input"
          value={val}
          {placeholder}
          {readonly}
          disabled={!enabled}
          oninput={(ev) => {
            const next = (ev.currentTarget as HTMLInputElement).value;
            writeBound("bind", next);
            if (!designMode) runtime.emitWidgetEvent(widget.id, "changed", [next]);
          }}
          onkeydown={(ev) => {
            if (ev.key === "Enter" && !designMode) {
              runtime.emitWidgetEvent(widget.id, "submit", [(ev.currentTarget as HTMLInputElement).value]);
            }
          }}
        />
      </label>

    {:else if widget.kind === "NumberInput"}
      {@const label = asText(evalProp("label"), "")}
      {@const min = evalProp("min")}
      {@const max = evalProp("max")}
      {@const step = evalProp("step")}
      {@const val = asNumber(readBound("bind"), 0)}
      <label class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <input
          type="number"
          class="gembarq-input"
          value={val}
          min={typeof min === "number" ? min : undefined}
          max={typeof max === "number" ? max : undefined}
          step={typeof step === "number" ? step : undefined}
          disabled={!enabled}
          oninput={(ev) => {
            const next = Number((ev.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(next)) {
              writeBound("bind", next);
              if (!designMode) runtime.emitWidgetEvent(widget.id, "changed", [next]);
            }
          }}
          onkeydown={(ev) => {
            if (ev.key === "Enter" && !designMode) {
              const next = Number((ev.currentTarget as HTMLInputElement).value);
              if (Number.isFinite(next)) runtime.emitWidgetEvent(widget.id, "submit", [next]);
            }
          }}
        />
      </label>

    {:else if widget.kind === "Select"}
      {@const label = asText(evalProp("label"), "")}
      {@const rawOpts = evalProp("options")}
      {@const options = Array.isArray(rawOpts) ? rawOpts.map((o) => asText(o)) : []}
      {@const val = asText(readBound("bind"), options[0] ?? "")}
      <label class="gembarq-field">
        {#if label}<span class="gembarq-field-label">{label}</span>{/if}
        <select
          class="gembarq-input"
          value={val}
          disabled={!enabled}
          onchange={(ev) => {
            const next = (ev.currentTarget as HTMLSelectElement).value;
            writeBound("bind", next);
            if (!designMode) runtime.emitWidgetEvent(widget.id, "changed", [next]);
          }}
        >
          {#each options as opt (opt)}
            <option value={opt}>{opt}</option>
          {/each}
        </select>
      </label>

    {:else if widget.kind === "Toggle"}
      {@const label = asText(evalProp("label"), "")}
      {@const checked = asBool(readBound("bind"), false)}
      <label style="display:inline-flex;align-items:center;gap:10px;cursor:pointer;min-height:42px;">
        <input
          type="checkbox"
          {checked}
          disabled={!enabled}
          onchange={(ev) => {
            const next = (ev.currentTarget as HTMLInputElement).checked;
            writeBound("bind", next);
            if (!designMode) runtime.emitWidgetEvent(widget.id, "changed", [next]);
          }}
        />
        <span>{label}</span>
      </label>

    {:else if widget.kind === "DataTable"}
      <DataTableWidget {widget} {runtime} {rev} {designMode} />

    {:else if widget.kind === "LogView"}
      <LogViewWidget {widget} {runtime} {rev} />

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
          <div class="gembarq-progress-fill" style={`width:${pct}%;`}></div>
        </div>
      </div>

    {:else if widget.kind === "KeyValue"}
      {@const rawItems = evalProp("items")}
      {@const items = Array.isArray(rawItems) ? rawItems : []}
      <dl class="gembarq-kv" style="margin:0;">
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
      {@const height = asNumber(evalProp("height"), 0)}
      <img
        {src}
        {alt}
        style={height > 0 ? `height:${height}px;object-fit:contain;` : "max-width:100%;"}
      />

    {:else if widget.kind === "Spacer"}
      {@const size = asNumber(evalProp("size"), 16)}
      <div aria-hidden="true" style={`height:${size}px;width:${size}px;flex-shrink:0;`}></div>
    {/if}
  </div>
{/if}
