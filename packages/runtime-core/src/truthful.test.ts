import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { withoutValues } from "./engine-http.js";
import { decodeWireValue, httpErrorToValue, readTaggedField, sampleWireValue } from "./index.js";

// Amendment A-48: errors an operator can read, and made-up answers that fit their types.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ir = (name: string): IrApp => {
  const raw = fs.readFileSync(path.join(root, "tests/fixtures/ir", `${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
};

const status = (code: number, body: string) => readTaggedField(httpErrorToValue({ tag: "Status", code, body }), "message");

describe("HttpError.message (A-48)", () => {
  it("shows the server's own sentence when it is short and plain", () => {
    expect(status(409, "Already scanned at 08:12")).toBe("Already scanned at 08:12");
    expect(status(422, '{"message":"Wrong line"}')).toBe("Wrong line");
    expect(status(400, '{"title":"Bad request","detail":"Serial is missing"}')).toBe("Serial is missing");
    expect(status(400, '{"error":{"code":7,"message":"Lot is closed"}}')).toBe("Lot is closed");
    expect(status(400, '"Lot is closed"')).toBe("Lot is closed");
  });

  it("says what the status means for anything an operator can't read", () => {
    expect(status(503, "")).toBe("The server answered 503 (server busy)");
    expect(status(500, "<!DOCTYPE html><html><body>Stack trace</body></html>")).toBe("The server answered 500 (server problem)");
    expect(status(500, "Traceback\n  at line 3")).toBe("The server answered 500 (server problem)");
    expect(status(500, "x".repeat(300))).toBe("The server answered 500 (server problem)");
    expect(status(418, '{"code":3}')).toBe("The server answered 418");
    expect(status(500, '{"broken')).toBe("The server answered 500 (server problem)");
    expect(status(404, "null")).toBe("The server answered 404 (not found)");
  });

  it("keeps the details of network and decode problems in the value", () => {
    const net = httpErrorToValue({ tag: "Network", message: "tcp connect error (os error 111)" });
    expect(readTaggedField(net, "message")).toBe("No connection to the server");
    expect(net.args).toEqual(["tcp connect error (os error 111)"]);
    expect(readTaggedField(httpErrorToValue({ tag: "Decode", message: "$: expected object" }), "message")).toBe("The server's answer could not be read");
    expect(readTaggedField(httpErrorToValue({ tag: "Timeout" }), "message")).toBe("The server took too long to answer");
    // A denial names what to fix on this PC.
    const denied = "credential profile `mes` is not available on this PC";
    expect(readTaggedField(httpErrorToValue({ tag: "Denied", message: denied }), "message")).toBe(denied);
  });

  it("takes received values out of decode messages before they are logged", () => {
    expect(withoutValues('$.qty: expected 53-bit safe Int, got "Somchai"')).toBe("$.qty: expected 53-bit safe Int");
    expect(withoutValues('$.verdict: invalid variant "MAYBE" for enum Verdict')).toBe("$.verdict: not a value of enum Verdict");
    expect(withoutValues("$.operatorId: missing required field")).toBe("$.operatorId: missing required field");
  });
});

describe("sampleWireValue (A-48)", () => {
  it.each(["mes_station_rest", "tool_batch_processor"])("makes answers that decode for every endpoint of %s", (name) => {
    const app = ir(name);
    let n = 0;
    for (const api of app.apis) {
      for (const ep of api.endpoints) {
        const res = decodeWireValue(sampleWireValue(ep.response, app, api.json_case, ep.name), ep.response, app, api.json_case);
        expect(res, `${api.name}.${ep.name}`).toMatchObject({ ok: true });
        n++;
      }
    }
    expect(n).toBeGreaterThan(2);
  });

  it("stops at types that refer to themselves", () => {
    const app = {
      ...ir("mes_station_rest"),
      types: [
        {
          id: 0,
          name: "Part",
          ty: {
            k: "record",
            fields: [
              { name: "part_no", wire: "part_no", ty: { k: "string" } },
              { name: "children", wire: "children", ty: { k: "list", of: { k: "type_ref", id: 0 } } },
            ],
          },
        },
      ],
    } as unknown as IrApp;
    const v = sampleWireValue({ k: "type_ref", id: 0 }, app, "camel");
    expect(v).toMatchObject({ partNo: "part no 1", children: [{ partNo: "part no 1" }, { partNo: "part no 2" }] });
    expect(decodeWireValue(v, { k: "type_ref", id: 0 }, app, "camel").ok).toBe(true);
  });
});
