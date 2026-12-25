import { fireEvent, render, screen, within } from "@testing-library/svelte";
import type { IrApp } from "@gembarq/ir-types";
import type { ApiView } from "@gembarq/ir-types/edit";
import { beforeAll, describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import TestRequestDialog from "./TestRequestDialog.svelte";

describe.runIf(wasmAvailable)("trying a request on a test server", () => {
  let ir: IrApp;
  let api: ApiView;
  beforeAll(async () => {
    const engine = new LocalEngineClient(loadWasm());
    const snap = await engine.open("file:///a.gembarq", readRepoFile("examples/rest_orders.gembarq"));
    api = snap.view!.apis[0]!;
    ir = (JSON.parse((await engine.build("file:///a.gembarq", "a.gembarq"))!) as { ir: IrApp }).ir;
  });

  it("has what to send as a form, and its text one press away (A-74)", async () => {
    const host = new MemoryStudioHost();
    await host.setTestServer("/a.gembarq", { api: api.name, address: "http://test.local", signIn: { kind: "none" }, isTest: true });
    host.liveAnswers = { [`${api.name}.create`]: { ok: true, status: 201, headers: {}, body: { id: "WO-9" } } };
    render(TestRequestDialog, { props: { host, filePath: "/a.gembarq", api, endpoint: api.endpoints.find((e) => e.name === "create")!, appAddress: "", ir: async () => ir, onClose: () => undefined } });
    const form = await screen.findByRole("group", { name: "What to send" });
    await fireEvent.change(within(form).getByLabelText("partNo"), { target: { value: "P-77" } });
    await fireEvent.click(screen.getByRole("button", { name: "Show as text" }));
    expect(JSON.parse((screen.getByRole("textbox", { name: "What to send" }) as HTMLTextAreaElement).value)).toMatchObject({ partNo: "P-77" });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const got = await screen.findByRole("group", { name: /sent and got back/ });
    expect(got.textContent).toContain("WO-9");
    expect(host.liveRequests[0]!.body).toMatchObject({ kind: "json", value: { partNo: "P-77" } });
  });
});
