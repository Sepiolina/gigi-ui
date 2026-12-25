<script lang="ts">
  /** Sends a request to its made-up server by hand, without playing the app (A-74). */
  import type { IrApp } from "@gembarq/ir-types";
  import type { MockScenarioFile } from "@gembarq/mock-sim";
  import { errorText, tr } from "../i18n/index.js";
  import type { Target } from "../model/made-up-server.js";
  import { baseType, columnType } from "../model/server-data.js";
  import { switchRules, type Switches } from "../model/switches.js";
  import { tryFields, tryRequest, trySpec, tryStart, type TryResult } from "../model/try-request.js";
  import CallDetails from "./CallDetails.svelte";
  import DataForm from "./DataForm.svelte";
  import Icon from "./Icon.svelte";
  import ValueInput from "./ValueInput.svelte";

  interface Props {
    ir: IrApp;
    file: MockScenarioFile;
    scenario: string;
    switches: Switches;
    target: Target;
    /** Opens the case that answered. */
    onCase: (result: TryResult) => void;
  }

  let { ir, file, scenario, switches, target, onCase }: Props = $props();
  const fields = $derived(tryFields(target));
  const jsonCase = $derived(ir.apis.find((a) => a.name === target.api)?.json_case);
  /** What was changed; the rest is as it starts. */
  let typed = $state.raw<Readonly<Record<string, unknown>>>({});
  const values = $derived({ ...tryStart(ir, file, target), ...typed });
  let problem = $state<string | null>(null);
  let result = $state.raw<TryResult | null>(null);
  /** Number of the newest try: an older answer that comes late does not count. */
  let sent = 0;

  const WHERE = $derived({ path: tr("in the address"), query: tr("after the ?"), header: tr("as a header"), body: "" } as const);

  async function send(): Promise<void> {
    const n = ++sent;
    problem = null;
    const spec = trySpec(ir, target, values);
    if (typeof spec === "string") {
      result = null;
      problem = spec;
      return;
    }
    try {
      const got = await tryRequest(ir, file, scenario, switchRules(ir, switches), target, spec);
      if (n === sent) result = got;
    } catch (e) {
      problem = errorText(e);
    }
  }

  // An answer from before a change would tell something that is not so any more.
  $effect(() => {
    void [file, scenario, switches, values];
    sent++;
    result = null;
    problem = null;
  });
</script>

<form class="try" aria-label={tr("Try {1}", target.key)} onsubmit={(e) => { e.preventDefault(); void send(); }}>
  {#if typeof fields === "string"}
    <p class="muted">{fields}</p>
  {:else}
    {#each fields as f (f.name)}
      {#if f.kind === "body"}
        <DataForm label={f.name} value={values[f.name]} {ir} type={{ ty: f.ty, jsonCase }} onValue={(v) => (typed = { ...typed, [f.name]: v })} />
      {:else if baseType(f.ty, ir).k === "list"}
        <section class="data-inside"><h5 title={WHERE[f.kind]}>{f.name}</h5><DataForm label={f.name} value={values[f.name]} {ir} type={{ ty: f.ty, jsonCase }} onValue={(v) => (typed = { ...typed, [f.name]: v })} /></section>
      {:else}
        <div class="data-line"><span class="data-name" title={WHERE[f.kind]}>{f.name}</span><ValueInput label={f.name} value={values[f.name]} {ir} type={columnType(ir, f.name, f.ty)} {jsonCase} onValue={(v) => (typed = { ...typed, [f.name]: v })} /></div>
      {/if}
    {/each}
    <div class="try-bar">
      <button type="submit" class="btn primary small"><Icon name="play" size={13} />{tr("Send")}</button>
      <span class="muted">{tr("Only a try: your app and its rows do not notice.")}</span>
    </div>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {#if result}
      {@const r = result}
      <div role="status">
        {#if r.misfits.length > 0}<p class="finding-in wrong"><Icon name="warning" size={14} /><span>{tr("The app could not read this answer. {1}", r.misfits[0]!)}</span></p>{/if}
        <CallDetails call={r.call} ms={r.ms} narrow onCase={() => onCase(r)} />
      </div>
    {/if}
  {/if}
</form>
