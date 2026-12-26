<script lang="ts" module>
  import type { NetworkName } from "@gembarq/mock-sim";
  import { texts } from "../i18n/index.js";

  const NETWORK_WORDS: Readonly<Record<NetworkName, string>> = texts("all", {
    instant: "Answers at once",
    office: "Factory network (0.1 s)",
    wifi: "Weak Wi-Fi (0.3 to 1.2 s)",
    slow: "Busy server (2 to 4 s)",
    shaky: "Every 4th call gets lost",
    offline: "Cable out: no answers",
  });
</script>

<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { IrApp } from "@gembarq/ir-types";
  import { NETWORKS } from "@gembarq/mock-sim";
  import { madeUp, targetsOf } from "../model/made-up-server.js";
  import { MOOD_WORDS, moodsOf, reasonsOf, switchRule, type Switch } from "../model/switches.js";
  import MoodButtons from "./MoodButtons.svelte";
  import { languageLabel } from "../model/languages.js";
  import { PREVIEW_KEYS, type PreviewCommand, type PreviewStatus } from "../preview/session.js";

  /**
   * Injection panel of the REST Mock Simulator (RFC-001 §8.5): scans, hotkeys, file picks and
   * drops, watcher and SSE events, forced responses, latency, and the live scenario switch.
   */
  interface Props {
    status: PreviewStatus | null;
    /** The app, for the answers its requests can get; `null` while it does not build. */
    ir: IrApp | null;
    run: (cmd: PreviewCommand) => Promise<string | null>;
    /** How the network behaves, also for the next start (A-72). */
    network: NetworkName;
    onNetwork: (name: NetworkName) => Promise<string | null>;
    /** Scenarios of the file and the one in use, also before the app runs. */
    scenarios: readonly string[];
    scenario: string | null;
    onScenario: (name: string) => Promise<string | null>;
  }

  let { status, ir, run, network, onNetwork, scenarios, scenario: inUse, onScenario }: Props = $props();

  let message = $state<{ kind: "ok" | "error"; text: string } | null>(null);
  let scanCode = $state("SN-2026-0099");
  let otherKey = $state("F1");
  let fileName = $state("");
  let newFileName = $state("");
  let newFileText = $state("");
  let sseData = $state('{ "text": "hello" }');
  /** The request whose next answer is picked, and that answer; `null` for a good one. */
  let nextKey = $state("");
  let next = $state.raw<Switch | null>({ mood: "no" });
  let latency = $state(0);

  const targets = $derived(ir ? ir.apis.flatMap(targetsOf) : []);
  const target = $derived(targets.find((t) => t.key === nextKey) ?? targets[0]);
  const disabled = $derived(status === null);
  const files = $derived(status?.files ?? []);

  /** A file just added: the status listing it arrives a moment later. */
  let added = $state("");
  const fileChoices = $derived(added === "" || files.includes(added) ? files : [...files, added]);
  $effect(() => {
    if (!fileChoices.includes(fileName)) fileName = fileChoices[0] ?? "";
  });
  // Follow the preview's latency only when it changes there (not on every status update).
  let shownLatency = -1;
  $effect(() => {
    const ms = status?.latencyMs;
    if (ms !== undefined && ms !== shownLatency) {
      shownLatency = ms;
      latency = ms;
    }
  });

  async function send(cmd: PreviewCommand, ok: string): Promise<void> {
    const err = await run(cmd);
    message = err ? { kind: "error", text: err } : { kind: "ok", text: ok };
  }

  function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
    if (text.trim() === "") return { ok: true, value: undefined };
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: false };
    }
  }

  /** The next call gets this answer, and only that one. A test being recorded has it as a step. */
  function answerNext(): void {
    if (!ir || !target) return;
    const wanted = next && moodsOf(ir, target).includes(next.mood) ? next : null;
    const rule = wanted ? switchRule(ir, target, wanted) : madeUp(ir, target);
    const word = !wanted ? MOOD_WORDS.works.label : wanted.mood === "no" ? (reasonsOf(ir, target).find((x) => x.status === (wanted.status ?? 500))?.label ?? "") : MOOD_WORDS[wanted.mood].label;
    if (rule) void send({ kind: "force", endpoint: target.key, rule }, tr("Next call of {1}: {2}", target.key, word));
  }

  function sse(event: "message" | "error" | "closed"): void {
    if (event === "message") {
      const data = parseJson(sseData);
      if (!data.ok || data.value === undefined) {
        message = { kind: "error", text: tr("The SSE message must be JSON.") };
        return;
      }
      void send({ kind: "sse", event, data: data.value }, tr("SSE message sent"));
    } else if (event === "error") {
      void send({ kind: "sse", event, message: "Injected stream error" }, tr("SSE error sent"));
    } else {
      void send({ kind: "sse", event }, tr("SSE stream closed"));
    }
  }

  function addFile(): void {
    const name = newFileName.trim();
    if (!name) return;
    added = name;
    void send({ kind: "add_file", name, text: newFileText }, tr("Added {1}", name)).then(() => {
      fileName = name;
      newFileName = "";
      newFileText = "";
    });
  }

  /** What this app can react to comes first; the rest is folded away (A-53). */
  const groups = $derived([
    { id: "language", draw: languages, on: (status?.languages.length ?? 0) > 1 },
    { id: "scan", draw: scanner, on: !!status?.scanTargets.length },
    { id: "keys", draw: keys, on: !!status?.hotkeys.length },
    { id: "files", draw: filesGroup, on: !!(status?.dropZones.length || status?.watches.length || files.length) },
    { id: "folders", draw: folders, on: !!status?.folders.length },
    { id: "scenario", draw: scenario, on: targets.length > 0 || scenarios.length > 1 },
    { id: "force", draw: nextAnswer, on: targets.length > 0 },
    { id: "stream", draw: stream, on: !!status?.streams.length },
  ]);
  const used = $derived(groups.filter((g) => g.on));
  const rest = $derived(groups.filter((g) => !g.on));
</script>

<!-- Each group is drawn with the ones the app uses, or under "More". -->
{#snippet scenario()}
  <div class="sim-group">
    <h4>{tr("Answers from servers")}</h4>
    <div class="sim-row">
      <select
        aria-label={tr("Scenario")}
        value={inUse ?? scenarios[0] ?? ""}
        disabled={scenarios.length === 0}
        onchange={(e) => {
          const name = e.currentTarget.value;
          void onScenario(name).then((err) => (message = err === null ? { kind: "ok", text: tr("Scenario {1}", name) } : { kind: "error", text: err }));
        }}
      >
        {#each scenarios as s (s)}<option value={s}>{s}</option>{/each}
      </select>
    </div>
    <div class="sim-row">
      <select
        aria-label={tr("Network")}
        value={network}
        onchange={(e) => {
          const name = e.currentTarget.value as NetworkName;
          void onNetwork(name).then(() => (message = { kind: "ok", text: tr("Network: {1}", NETWORK_WORDS[name]) }));
        }}
      >
        {#each Object.keys(NETWORKS) as NetworkName[] as n (n)}<option value={n}>{NETWORK_WORDS[n]}</option>{/each}
      </select>
      <label class="latency">+<input
          type="number"
          min="0"
          step="100"
          aria-label={tr("Extra latency (ms)")}
          bind:value={latency}
          {disabled}
          onchange={() => void send({ kind: "latency", ms: Number(latency) || 0 }, tr("Extra latency {1} ms", latency))}
        /> {tr("ms")}</label>
    </div>
  </div>
{/snippet}

{#snippet languages()}
  <div class="sim-group">
    <h4>{tr("Language")}</h4>
    <div class="sim-row">
      <select aria-label={tr("Language")} value={status?.language ?? ""} disabled={disabled || (status?.languages.length ?? 0) < 2} onchange={(e) => void send({ kind: "language", code: e.currentTarget.value }, tr("Shown in {1}", languageLabel(e.currentTarget.value)))}>
        {#each status?.languages ?? [] as c (c)}<option value={c}>{languageLabel(c)}</option>{/each}
      </select>
    </div>
  </div>
{/snippet}

{#snippet scanner()}
  <div class="sim-group">
    <h4>{tr("Scan a code")}</h4>
    <form class="sim-row" onsubmit={(e) => { e.preventDefault(); void send({ kind: "scan", code: scanCode }, tr("Scanned {1}", scanCode)); }}>
      <input aria-label={tr("Barcode")} bind:value={scanCode} />
      <button type="submit" disabled={disabled || scanCode === ""}>{tr("Scan")}</button>
    </form>
    <p class="hint">{status?.scanTargets.length ? `→ ${status.scanTargets[0]}` : tr("This screen has no scanner.")}</p>
  </div>
{/snippet}

{#snippet keys()}
  <div class="sim-group">
    <h4>{tr("Press a key")}</h4>
    <div class="sim-row wrap">
      {#each status?.hotkeys ?? [] as k (k)}
        <button onclick={() => void send({ kind: "hotkey", key: k }, tr("Pressed {1}", k))}>{k}</button>
      {:else}
        <span class="hint">{tr("This screen has no shortcut keys.")}</span>
      {/each}
      <select aria-label={tr("Other key")} bind:value={otherKey} {disabled}>
        {#each PREVIEW_KEYS as k (k)}<option value={k}>{k}</option>{/each}
      </select>
      <button {disabled} onclick={() => void send({ kind: "hotkey", key: otherKey }, tr("Pressed {1}", otherKey))}>{tr("Press")}</button>
    </div>
  </div>
{/snippet}

{#snippet filesGroup()}
  <div class="sim-group">
    <h4>{tr("Files")}</h4>
    <div class="sim-row wrap">
      <select aria-label={tr("Mock file")} bind:value={fileName} disabled={disabled || files.length === 0}>
        {#each fileChoices as f (f)}<option value={f}>{f}</option>{/each}
      </select>
      <button disabled={disabled || !fileName} onclick={() => void send({ kind: "next_pick", names: [fileName] }, tr("Next file pick → {1}", fileName))}>{tr("Next pick")}</button>
      <button {disabled} onclick={() => void send({ kind: "next_pick", names: null }, tr("Next file pick → Cancel"))}>{tr("Next pick: cancel")}</button>
      <button disabled={disabled || !fileName || !status?.dropZones.length} onclick={() => void send({ kind: "drop", names: [fileName] }, tr("Dropped {1}", fileName))}>{tr("Drop")}</button>
      <button disabled={disabled || !fileName || !status?.watches.length} onclick={() => void send({ kind: "watch", name: fileName }, tr("Watcher saw {1}", fileName))}>{tr("New file in the folder")}</button>
    </div>
    <details>
      <summary>{tr("Add a file")}</summary>
      <div class="sim-col">
        <input aria-label={tr("New file name")} placeholder={tr("batch_2.csv")} bind:value={newFileName} />
        <textarea aria-label={tr("New file content")} rows="3" bind:value={newFileText}></textarea>
        <button disabled={disabled || newFileName.trim() === ""} onclick={addFile}>{tr("Add")}</button>
      </div>
    </details>
    <div class="sim-row">
      <span class="hint">{tr("Save As:")}</span>
      <button {disabled} onclick={() => void send({ kind: "next_save", outcome: "saved" }, tr("Next Save As → saved"))}>{tr("saves")}</button>
      <button {disabled} onclick={() => void send({ kind: "next_save", outcome: "cancelled" }, tr("Next Save As → cancelled"))}>{tr("is cancelled")}</button>
    </div>
  </div>
{/snippet}

{#snippet folders()}
  <div class="sim-group">
    <h4>{tr("Folders")}</h4>
    {#each status?.folders ?? [] as f (f.name)}
      <div class="sim-row">
        <label class="sim-folder"><input type="checkbox" checked={!f.away} {disabled} onchange={(e) => { const away = !e.currentTarget.checked; void send({ kind: "folder", name: f.name, away }, away ? tr("“{1}” cannot be reached", f.name) : tr("“{1}” can be reached again", f.name)); }} />
          {tr("“{1}” can be reached", f.name)}</label>
        {#if f.waiting > 0}<span class="hint">{f.waiting === 1 ? tr("1 file waits") : tr("{1} files wait", f.waiting)}</span>{/if}
      </div>
    {:else}
      <p class="hint">{tr("This screen uses no folder.")}</p>
    {/each}
  </div>
{/snippet}

{#snippet stream()}
  <div class="sim-group">
    <h4>{tr("Live messages")}</h4>
    <div class="sim-row">
      <input aria-label={tr("SSE message (JSON)")} bind:value={sseData} />
      <button disabled={disabled || !status?.streams.length} onclick={() => sse("message")}>{tr("Send")}</button>
    </div>
    <div class="sim-row">
      <span class="hint">{status?.streams.length ? `→ ${status.streams.at(-1)}` : tr("No live messages are open.")}</span>
      <button disabled={disabled || !status?.streams.length} onclick={() => sse("error")}>{tr("Error")}</button>
      <button disabled={disabled || !status?.streams.length} onclick={() => sse("closed")}>{tr("Close")}</button>
    </div>
  </div>
{/snippet}

{#snippet nextAnswer()}
  <div class="sim-group">
    <h4>{tr("Change the next answer")}</h4>
    {#if ir && target}
      <select aria-label={tr("Request")} value={target.key} {disabled} onchange={(e) => (nextKey = e.currentTarget.value)}>
        {#each targets as t (t.key)}<option value={t.key}>{t.key}</option>{/each}
      </select>
      <MoodButtons label={tr("The next answer")} moods={moodsOf(ir, target)} now={next && moodsOf(ir, target).includes(next.mood) ? next.mood : "works"} reasons={reasonsOf(ir, target)} status={next?.status} {disabled} onPick={(to) => (next = to)} />
      <button class="next-answer" {disabled} onclick={answerNext}>{tr("Use for the next call")}</button>
    {/if}
  </div>
{/snippet}

<section class="simulator" aria-label={tr("Mock simulator")}>
  {#if status && used.length === 0}
    <p class="sim-none">{tr("Press the buttons on the screen to try your app. Scanners, keys, files and server answers show up here when your app uses them.")}</p>
  {/if}
  {#each used as g (g.id)}{@render g.draw()}{/each}
  {#if message}
    <p class="sim-message {message.kind}" role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>
  {/if}
  {#if rest.length}
    <details class="sim-more">
      <summary>{tr("More to try")}</summary>
      {#each rest as g (g.id)}{@render g.draw()}{/each}
    </details>
  {/if}
</section>
