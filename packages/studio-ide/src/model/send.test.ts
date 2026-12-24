import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import type { EditCommand } from "@gembarq/ir-types/edit";
import { GembarqRuntime, VirtualClock } from "@gembarq/runtime-core";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { newRequest, newServer, planRequest, serverCommand } from "./connections.js";
import type { SampleTypes } from "./sample-types.js";
import { changingPart, exampleValues, keptField, nameForServer, readAddress, sendProblem, serverAt, thenChoices, withThen } from "./send.js";

// "Send a request" from a pasted address (A-65).

const URI = "file:///a.gembarq";

async function open(text: string) {
  const c = new LocalEngineClient(loadWasm());
  let snap = await c.open(URI, text);
  return {
    get view() { return snap.view; },
    async run(cmd: EditCommand) {
      const res = await c.applyCommand(URI, snap.version, cmd);
      if (!("snapshot" in res)) throw new Error(res.message);
      snap = res.snapshot;
    },
    ir: async (): Promise<IrApp> => (JSON.parse((await c.build(URI, "a.gembarq"))!) as { ir: IrApp }).ir,
  };
}

describe("a pasted address", () => {
  it("falls apart into the server, the path and the values after ?", () => {
    expect(readAddress(" https://ERP.local:8080/api/orders/:id?page=2&state=open&all=true&tag=a&tag=b%20c&q#top ")).toEqual({
      server: "https://ERP.local:8080",
      path: "/api/orders/{id}",
      query: [
        { name: "page", type: "Int", optional: false, example: "2" },
        { name: "state", type: "String", optional: false, example: '"open"' },
        { name: "all", type: "Bool", optional: false, example: "true" },
        { name: "tag", type: "List<String>", optional: false, example: '["a", "b c"]' },
        { name: "q", type: "String", optional: false },
      ],
    });
    expect(readAddress("/orders")).toEqual({ server: null, path: "/orders", query: [] });
    expect(readAddress("erp.local/orders").server).toBe("http://erp.local");
    expect(readAddress("http://10.0.0.7").path).toBe("/");
    // Braces in a value are text, not a template.
    expect(readAddress("/a?x=1{2}3").query[0]!.example).toBe('"1{{2}}3"');
  });

  it("says what is missing", () => {
    expect(sendProblem("", false)).toContain("Paste the address");
    expect(sendProblem("/orders", false)).toContain("Start with the server's address");
    expect(sendProblem("/orders", true)).toBeNull();
    expect(sendProblem("http://ann:secret@erp.local/orders", false)).toContain("Leave the user name and password out");
    expect(sendProblem("http://", false)).not.toBeNull();
    expect(sendProblem("http://erp.local/orders", false)).toBeNull();
  });

  it("finds the part that is different each time", () => {
    expect(changingPart("/api/v2/orders/WO-1001")).toEqual({ text: "WO-1001", name: "order_id", path: "/api/v2/orders/{order_id}" });
    expect(changingPart("/orders/7/notes")).toEqual({ text: "7", name: "order_id", path: "/orders/{order_id}/notes" });
    expect(changingPart("/api/v2/orders")).toBeNull();
    expect(changingPart("/orders/{id}")).toBeNull();
  });
});

describe("the step", () => {
  const answer: SampleTypes = { typeSrc: "Order", decls: [], notes: [], fields: [{ name: "order_no", ty: "String" }, { name: "due", ty: "Timestamp" }] };
  const src = 'match await Erp.order() {\n  Ok(answer) => {}\n  Err(_) => toast.error("x")\n}';

  it("shows something, or keeps what the author picks", () => {
    expect(thenChoices(answer, true).map((t) => t.id)).toEqual(["say", "keep:order_no", "keep:due", "keep"]);
    expect(thenChoices(answer, false).map((t) => t.id)).toEqual(["say"]);
    expect(thenChoices(null, true).map((t) => t.id)).toEqual(["say"]);
    expect(withThen(src, { then: { kind: "say" }, keep: null, values: {} })).toContain('Ok(_) => toast.success("Done")');

    const one = { kind: "keep", field: "order_no" } as const;
    const keep = keptField(one, "order", answer, new Set(["order_no"]));
    expect(keep).toEqual({ name: "order_no_2", typeSrc: "String", initSrc: '""' });
    expect(withThen(src, { then: one, keep, values: {} })).toContain("Ok(answer) => set local.order_no_2 = answer.order_no");
    // What has no natural start is empty until the answer comes.
    expect(keptField({ kind: "keep", field: "due" }, "order", answer, new Set())).toEqual({ name: "due", typeSrc: "Timestamp?", initSrc: "none" });
    expect(keptField({ kind: "keep" }, "get_orders", { ...answer, typeSrc: "List<Order>" }, new Set())).toEqual({ name: "orders", typeSrc: "List<Order>", initSrc: "[]" });
  });

  it("starts its blanks with the example, unless the kind was changed meanwhile", () => {
    const f = { ...newRequest(), method: "POST" as const, path: "/orders/{order_id}", pathTypes: { order_id: "Int" }, query: [...readAddress("/?page=2&size=big").query], body: { kind: "sample" as const, text: '{ "partNo": "P-1", "qty": 3, "tags": [] }' } };
    f.query[1]!.type = "Int";
    expect(exampleValues(f, [{ name: "order_id" }, { name: "page" }, { name: "size" }], { order_id: "7", gone: "1" })).toEqual({ order_id: "7", page: "2", "body.part_no": '"P-1"', "body.qty": "3" });
  });
});

describe.runIf(wasmAvailable)("several servers", () => {
  const START = `app "A" version "0.1.0" start Main

station Main {
  local {
    left: String = ""
    right: String = ""
  }
  layout {
    Button#one(text: "One")
    Button#two(text: "Two")
  }
  events {
    on one.click {
      match await Erp.orders() {
        Ok(_) => set local.left = "erp"
        Err(_) => set local.left = "failed"
      }
    }
    on two.click {
      match await Quality.reports() {
        Ok(_) => set local.right = "quality"
        Err(_) => set local.right = "failed"
      }
    }
  }
}
`;

  it("come from their addresses, and are asked at the same time", async () => {
    const d = await open(START);
    for (const [address, path] of [["http://erp.local:8080", "/orders"], ["https://quality.example.com", "/reports"]] as const) {
      const a = readAddress(address + path);
      expect(serverAt(d.view, a)).toBeNull();
      const name = nameForServer(a.server!, d.view);
      await d.run(serverCommand({ ...newServer(d.view), name, address: a.server! }, d.view)!);
      const api = d.view.apis.find((x) => x.name === name)!;
      await d.run(planRequest({ ...newRequest(), name: path.slice(1), path: a.path }, d.view, api).command);
    }
    expect(d.view.apis.map((a) => a.name)).toEqual(["Erp", "Quality"]);
    expect(serverAt(d.view, readAddress("http://ERP.local:8080/orders/7"))).toMatchObject({ api: { name: "Erp" }, path: "/orders/7" });
    // Another port is another server.
    expect(serverAt(d.view, readAddress("http://erp.local:9090/orders"))).toBeNull();
    expect(nameForServer("http://erp.local:9090", d.view)).toBe("Erp_2");

    const host = new FakeHost();
    const rt = new GembarqRuntime({ ir: await d.ir(), host, clock: new VirtualClock(0), config: { erp_url: "http://erp.local:8080", quality_url: "https://quality.example.com" } });
    rt.start();
    await rt.settle();
    rt.emitWidgetEvent("one", "click");
    rt.emitWidgetEvent("two", "click");
    // Both are on their way before either has answered, each to its own server.
    expect([1, 2].map((id) => host.getHttpRequest(id)?.spec.api)).toEqual(["Erp", "Quality"]);
    host.resolveHttp(2, 200, null);
    await rt.settle();
    expect([rt.getLocal("left"), rt.getLocal("right")]).toEqual(["", "quality"]);
    host.resolveHttp(1, 200, null);
    await rt.settle();
    expect(rt.getLocal("left")).toBe("erp");
    rt.dispose();
  });

  it("prefers the longest address when one server stands below another", async () => {
    const d = await open('app "A" version "0.1.0" start Main\n\nstation Main {\n  layout {}\n}\n');
    for (const [name, address] of [["Gate", "http://gate.local"], ["Mes", "http://gate.local/mes"]] as const) await d.run(serverCommand({ ...newServer(d.view), name, address }, d.view)!);
    expect(serverAt(d.view, readAddress("http://gate.local/mes/lots"))).toMatchObject({ api: { name: "Mes" }, path: "/lots" });
    expect(serverAt(d.view, readAddress("http://gate.local/mess/lots"))).toMatchObject({ api: { name: "Gate" }, path: "/mess/lots" });
  });
});
