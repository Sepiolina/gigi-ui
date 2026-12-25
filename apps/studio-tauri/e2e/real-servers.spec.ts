import { expect, test, type Page } from "@playwright/test";
import type { MemoryStudioHost } from "@gembarq/studio-ide";

// Amendment A-52: trying requests on a test server, Live mode, keeping real answers, and
// requests from an OpenAPI file. The memory host stands in for the desktop side.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const SOURCE = `app "Probe" version "0.1.0" start Main

type Item = { serial_no: String, product: String }

api Mes {
  base_url = "http://mes.local:8080"
  json_case = "camel"

  GET item(serial: String) "/items/{serial}" -> Item
  POST scan(data: Item) "/scans" -> Unit
}

station Main {
  title = "Main"

  local {
    msg: String = "Press Get"
  }

  layout {
    Heading(text: local.msg)
    Button#get(text: "Get")
    Button#send(text: "Send")
  }

  events {
    on get.click {
      match await Mes.item("SN-7") {
        Ok(i) => set local.msg = i.product
        Err(e) => set local.msg = e.message
      }
    }

    on send.click {
      match await Mes.scan({ serial_no: "SN-7", product: "x" }) {
        Ok(_) => set local.msg = "Sent"
        Err(e) => set local.msg = e.message
      }
    }
  }
}
`;

const OPENAPI = {
  openapi: "3.0.1",
  info: { title: "Line MES" },
  servers: [{ url: "https://production.example.com/api/v1" }],
  paths: {
    "/lots/{lotId}": { get: { summary: "One lot with its steps", operationId: "getLot", parameters: [{ name: "lotId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Lot" } } } } } } },
    "/lots": { get: { summary: "Lots of a line", operationId: "listLots", parameters: [{ name: "line", in: "query", schema: { type: "string" } }], responses: { "200": { content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Lot" } } } } } } } },
    "/files": { post: { summary: "Upload a report", requestBody: { content: { "multipart/form-data": {} } }, responses: { "200": {} } } },
  },
  components: { schemas: { Lot: { type: "object", required: ["lotId", "quantity"], properties: { lotId: { type: "string" }, quantity: { type: "integer" }, startedAt: { type: "string", format: "date-time" } } } } },
};

/** A picture once dialogs have stopped moving. */
async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  await page.screenshot({ path: `${shots}/${name}.png` });
}

type Win = typeof window & { __gembarqHost: MemoryStudioHost };

test("tries a request, goes live, keeps the answer and imports requests", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate((text) => {
    const h = (window as Win).__gembarqHost;
    h.files.set("/w/probe.gembarq", text);
    h.liveAnswers = {
      "Mes.item": { ok: true, status: 200, headers: {}, body: { serialNo: "SN-7", product: "Pump housing" } },
      "Mes.scan": { ok: true, status: 204, headers: {}, body: null },
    };
    return window.__gembarqStudio!.open({ path: "/w/probe.gembarq", name: "probe.gembarq", text });
  }, SOURCE);
  const text = () => page.evaluate(() => window.__gembarqStudio!.store!.text);
  const sent = () => page.evaluate(() => (window as Win).__gembarqHost.liveRequests.map((r) => `${r.method} ${r.path}`));

  // --- Try one request: the test server is asked for first ---
  await page.getByRole("tree").getByRole("button", { name: /^Mes/ }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByRole("button", { name: /item Reads/ }).click();
  await inspector.getByRole("button", { name: "Try it on a test server…" }).click();
  const form = page.getByRole("dialog", { name: "Test server for Mes" });
  await form.getByLabel("Address of the test server").fill("http://mes.local:8080");
  await expect(form).toContainText("Your app uses this address too.");
  await form.getByLabel("Address of the test server").fill("http://mes-test.local:8080");
  await expect(form).not.toContainText("Your app uses this address too.");
  await form.getByLabel("Sign-in").selectOption("header");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toContainText("Type the key.");
  await expect(form).toContainText("Confirm this first.");
  await form.getByLabel("Key", { exact: true }).fill("k-123456");
  await form.getByLabel(/This is a test server/).check();
  await shot(page, "01-test-server");
  await form.getByRole("button", { name: "Save" }).click();

  const tryIt = page.getByRole("dialog", { name: "Try “item”" });
  await tryIt.getByLabel(/serial/).fill("SN-7");
  await tryIt.getByRole("button", { name: "Send" }).click();
  await expect(tryIt.getByRole("group", { name: "What Mes.item sent and got back" })).toContainText("Pump housing");
  await shot(page, "02-try-a-request");
  expect(await page.content()).not.toContain("k-123456");
  await tryIt.getByRole("button", { name: "Close" }).click();

  // --- Live mode: off at first, reads only unless the author asks for more ---
  await page.getByRole("tab", { name: "Preview" }).click();
  const frame = page.frameLocator('iframe[title="Live preview"]');
  await frame.getByRole("button", { name: "Get" }).click();
  await expect(frame.getByText("product 1")).toBeVisible();
  expect(await sent()).toEqual(["GET /items/SN-7"]);

  await page.getByRole("button", { name: "Live mode…" }).click();
  const live = page.getByRole("dialog", { name: "Live mode" });
  await expect(live).toContainText("Asks http://mes-test.local:8080");
  await shot(page, "03-live-mode");
  await live.getByRole("button", { name: "Go live" }).click();
  await expect(page.getByText("LIVE · reads only")).toBeVisible();
  await expect(frame.getByTestId("preview-pill")).toHaveText("PREVIEW · TEST SERVER");
  await frame.getByRole("button", { name: "Get" }).click();
  await expect(frame.getByText("Pump housing")).toBeVisible();
  await frame.getByRole("button", { name: "Send" }).click();
  await expect(frame.getByText("Sent")).toBeVisible();
  expect(await sent()).toEqual(["GET /items/SN-7", "GET /items/SN-7"]);

  // --- Keep the real answer as mock data ---
  await page.getByRole("button", { name: "Open the panel on the timeline" }).or(page.getByRole("tab", { name: /^Timeline/ })).first().click();
  const lines = page.getByTestId("timeline");
  await lines.getByRole("button", { name: /Mes\.scan answered/ }).click();
  await expect(lines).toContainText("Answered by the simulator, because it can change data");
  await lines.getByRole("button", { name: /Mes\.scan answered/ }).click();
  await lines.getByRole("button", { name: /Mes\.item answered.*test server/ }).click();
  await shot(page, "04-live-preview");
  await lines.getByRole("button", { name: "Keep as mock answer…" }).click();
  const keep = page.getByRole("dialog", { name: "Keep as mock answer" });
  await expect(keep).toContainText("Replace names, serial numbers and other private data first.");
  await keep.getByLabel(/Answer/).fill('{ "serialNo": "SN-7", "product": "Sample part" }');
  await shot(page, "05-keep-answer");
  await keep.getByRole("button", { name: "Save mock answer" }).click();
  await expect(keep).toBeHidden();
  const saved = await page.evaluate(() => (window as Win).__gembarqHost.files.get("/w/probe.mocks.json"));
  expect(saved).toContain("Sample part");
  expect(saved).not.toContain("Pump housing");

  // Off again: the simulator gives the kept answer.
  await page.getByRole("button", { name: "Turn Live off" }).click();
  await expect(page.getByText("LIVE · reads only")).toBeHidden();
  await expect(frame.getByTestId("preview-pill")).toHaveText("PREVIEW · MOCK API");
  await frame.getByRole("button", { name: "Get" }).click();
  await expect(frame.getByText("Sample part")).toBeVisible();
  expect(await sent()).toHaveLength(2);

  // --- Requests from an OpenAPI file ---
  await page.getByRole("tab", { name: "Layout" }).click();
  await page.getByRole("tree").getByRole("button", { name: /^Mes/ }).click();
  await inspector.getByRole("button", { name: "From an OpenAPI file…" }).click();
  const imp = page.getByRole("dialog", { name: "Add requests from an OpenAPI file" });
  await imp.getByLabel("OpenAPI file (JSON)").setInputFiles({ name: "openapi.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(OPENAPI)) });
  await expect(imp).toContainText("Line MES has 3 requests.");
  await expect(imp.getByRole("checkbox", { name: /files/ })).toBeDisabled();
  await imp.getByRole("checkbox", { name: /One lot/ }).check();
  await imp.getByRole("checkbox", { name: /Lots of a line/ }).check();
  await shot(page, "06-openapi");
  await imp.getByRole("button", { name: "Add 2 requests" }).click();
  await expect(imp).toBeHidden();
  const src = await text();
  expect(src).toContain("type Lot = { lot_id: String, quantity: Int, started_at: Timestamp? }");
  expect(src).toContain('GET get_lot(lotId: String) "/api/v1/lots/{lotId}" -> Lot');
  expect(src).toContain('GET list_lots(line: String?) "/api/v1/lots" -> List<Lot>');
  expect(src).not.toContain("production.example.com");
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();

  // --- A new request described by a real answer ---
  await inspector.getByRole("button", { name: "Add a request" }).click();
  const request = page.getByRole("dialog", { name: "Send a request" });
  await request.getByLabel("Address").fill("/stations");
  await page.evaluate(() => ((window as Win).__gembarqHost.liveAnswers["Mes.stations"] = { ok: true, status: 200, headers: {}, body: [{ stationNo: 4 }] }));
  await request.getByRole("button", { name: "Get one from a test server…" }).click();
  const ask = page.getByRole("dialog", { name: "Try “stations”" });
  await ask.getByRole("button", { name: "Send" }).click();
  await ask.getByRole("button", { name: "Use this as the example" }).click();
  await expect(ask).toBeHidden();
  await expect(request).toContainText("station no whole number");
  await request.getByRole("button", { name: "Cancel" }).click();

  // --- An answer the app can't read becomes the new description of the request ---
  await page.evaluate(() => ((window as Win).__gembarqHost.liveAnswers["Mes.item"] = { ok: true, status: 200, headers: {}, body: { serialNo: "SN-7", weight: 2.5 } }));
  await inspector.getByRole("button", { name: /item Reads/ }).click();
  await inspector.getByRole("button", { name: "Try it on a test server…" }).click();
  await tryIt.getByLabel(/serial/).fill("SN-7");
  await tryIt.getByRole("button", { name: "Send" }).click();
  await expect(tryIt).toContainText("The app could not read this answer");
  await tryIt.getByRole("button", { name: "Use this as the example" }).click();
  const change = page.getByRole("dialog", { name: "Change the request “item”" });
  await expect(change).toContainText("weight number");
  await change.getByRole("button", { name: "Cancel" }).click();

  // Nothing of the test server is in the app.
  expect(await text()).not.toContain("mes-test");
});

test("sends changes only when the author says so, and starts every preview without Live mode", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate(async (text) => {
    const h = (window as Win).__gembarqHost;
    h.liveAnswers = { "Mes.scan": { ok: true, status: 200, headers: {}, body: null } };
    await h.setTestServer("/w/probe.gembarq", { api: "Mes", address: "http://mes-test.local", signIn: { kind: "none" }, isTest: true });
    await window.__gembarqStudio!.open({ path: "/w/probe.gembarq", name: "probe.gembarq", text });
  }, SOURCE);
  const sent = () => page.evaluate(() => (window as Win).__gembarqHost.liveRequests.map((r) => `${r.method} ${r.path}`));
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("button", { name: "Live mode…" }).click();
  const live = page.getByRole("dialog", { name: "Live mode" });
  await live.getByLabel("Also send requests that change data").check();
  await live.getByRole("button", { name: "Go live" }).click();
  await expect(page.getByText("LIVE", { exact: true })).toBeVisible();
  const frame = page.frameLocator('iframe[title="Live preview"]');
  await frame.getByRole("button", { name: "Send" }).click();
  await expect(frame.getByText("Sent")).toBeVisible();
  expect(await sent()).toEqual(["POST /scans"]);
  // Restart keeps it, Stop ends it.
  await page.getByRole("button", { name: "Restart" }).click();
  await expect(page.getByText("LIVE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("LIVE", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(frame.getByText("Press Get")).toBeVisible();
  await frame.getByRole("button", { name: "Send" }).click();
  await expect(frame.getByText("Sent")).toBeVisible();
  expect(await sent()).toHaveLength(1);
});
