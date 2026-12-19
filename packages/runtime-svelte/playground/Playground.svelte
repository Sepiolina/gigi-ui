<script lang="ts">
  import type { IrApp } from "@gembarq/ir-types";
  import { MockHost, type MockScenarioFile } from "@gembarq/mock-sim";
  import { GembarqRuntime } from "@gembarq/runtime-core";
  import mesMocks from "../../../examples/mes_station_rest.mocks.json";
  import toolMocks from "../../../examples/tool_batch_processor.mocks.json";
  import mesSnapRaw from "../../../tests/fixtures/ir/mes_station_rest.snap?raw";
  import toolSnapRaw from "../../../tests/fixtures/ir/tool_batch_processor.snap?raw";
  import { GembarqApp } from "../src/components/index.js";
  import { DomKeyEventSource } from "../src/index.js";

  function parseSnap(raw: string): IrApp {
    const idx = raw.indexOf("\n{");
    return JSON.parse(raw.slice(idx + 1)) as IrApp;
  }

  const APPS = {
    mes: {
      label: "MES Station (REST)",
      ir: parseSnap(mesSnapRaw),
      mocks: mesMocks as MockScenarioFile,
      config: { mes_base_url: "http://mes.local:8080", refresh_every: 5000 },
    },
    batch: {
      label: "Batch Processor",
      ir: parseSnap(toolSnapRaw),
      mocks: toolMocks as MockScenarioFile,
      config: { tools_base_url: "http://tools.local:9000" },
    },
  } as const;

  let selectedApp = $state<keyof typeof APPS>("mes");
  let selectedScenario = $state("happy_path");
  let scanCode = $state("SN-2026-0099");

  let active = $derived.by(() => {
    const cfg = APPS[selectedApp];
    const host = new MockHost({ scenarioFile: cfg.mocks, initialScenario: selectedScenario });
    const runtime = new GembarqRuntime({
      ir: cfg.ir,
      host,
      keySource: new DomKeyEventSource(),
      config: cfg.config,
    });
    runtime.start();
    return { runtime, host, scenarios: host.listScenarios() };
  });

  $effect(() => {
    const rt = active.runtime;
    return () => rt.dispose();
  });
</script>

<div style="display:flex;align-items:center;gap:12px;padding:10px 16px;background:#1e293b;border-bottom:1px solid #334155;">
  <strong>Gembarq Playground</strong>
  <select bind:value={selectedApp} onchange={() => (selectedScenario = "happy_path")}>
    <option value="mes">Reference App 1 — MES Station (REST)</option>
    <option value="batch">Reference App 2 — Batch Processor</option>
  </select>
  <select
    bind:value={selectedScenario}
    onchange={() => active.host.setScenario(selectedScenario)}
  >
    {#each active.scenarios as s (s)}
      <option value={s}>Scenario: {s}</option>
    {/each}
  </select>
  {#if selectedApp === "mes"}
    <input bind:value={scanCode} placeholder="Barcode" style="padding:4px 8px;" />
    <button
      type="button"
      onclick={() =>
        active.runtime.emitBehaviorEvent("station", "scanner", "scan", [scanCode])}
    >
      Inject Scan
    </button>
    <button
      type="button"
      onclick={() =>
        active.runtime.emitBehaviorEvent("app", "app_keys", "hotkey", [
          { $kind: "builtin_enum", enumName: "Key", variant: "F12" },
        ])}
    >
      F12 Logout
    </button>
  {/if}
</div>

<GembarqApp runtime={active.runtime} trustLevel="dev_unsigned" />
