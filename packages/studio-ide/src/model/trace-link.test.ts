import type { ViewModel } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { traceTarget } from "./trace-link.js";

describe.runIf(wasmAvailable)("trace rows point at the source (A-32)", () => {
  async function view(file: string): Promise<ViewModel> {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open(`file:///${file}`, readRepoFile(`examples/${file}`));
    return snap.view;
  }

  it("jumps to the handler that ran, else to the thing the row names", async () => {
    const v = await view("guided_entry.gembarq");
    const signIn = v.stations.find((s) => s.name === "SignIn")!;
    const receive = v.stations.find((s) => s.name === "Receive")!;
    const completed = signIn.events.find((e) => e.triggerSrc.startsWith("sign_in.completed"))!;

    // A behavior trigger with a handler: the handler.
    expect(traceTarget(v, "trigger", "sign_in.completed")).toBe(completed.node.path);
    // A widget trigger without a handler: the widget.
    const po = receive.widgets.flatMap(function all(w): typeof receive.widgets { return [w, ...w.children.flatMap(all)]; }).find((w) => w.id === "po")!;
    expect(traceTarget(v, "trigger", "po.changed")).toBe(po.node.path);
    // A local change without a handler: the field, in the station given first.
    const lot = receive.locals.find((f) => f.name === "lot")!;
    expect(traceTarget(v, "trigger", "change local.lot", "Receive")).toBe(lot.node.path);
    // Station lifecycle without a handler: the station.
    expect(traceTarget(v, "trigger", "station(Receive).enter")).toBe(receive.node.path);
    // App behavior with a handler: the app event.
    const f12 = v.events.find((e) => e.triggerSrc.startsWith("app_keys.hotkey"));
    if (f12) expect(traceTarget(v, "trigger", "app:app_keys.hotkey")).toBe(f12.node.path);

    // Rows that are not triggers, or name nothing, point nowhere.
    expect(traceTarget(v, "host:request#1", "GET /x")).toBeNull();
    expect(traceTarget(v, "trigger", "nothing_here.click")).toBeNull();
  });
});
