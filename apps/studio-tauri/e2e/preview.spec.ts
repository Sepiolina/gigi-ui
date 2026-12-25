import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";

// RFC-001 §13.6 (PR-16): Live Preview with the REST Mock Simulator, for both reference apps.
// Everything runs in browser dev mode on the in-memory host; the preview makes no requests.

const shots = process.env["PR_SCREENSHOTS"];
// Screenshots for the PR description are taken at 2x.
if (shots) test.use({ deviceScaleFactor: 2 });

async function openPreview(page: Page, example: string): Promise<{ app: FrameLocator; sim: Locator; trace: Locator }> {
  await page.goto(`/?example=${example}`);
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  // The bottom panel starts as a one-line strip (A-39); open it on the Timeline with the
  // engine's trace rows (A-40).
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  await page.getByLabel("Show engine details").check();
  return {
    app: page.frameLocator('iframe[title="Live preview"]'),
    sim: page.getByRole("region", { name: "Mock simulator" }),
    trace: page.getByTestId("timeline"),
  };
}

function station(page: Page): Locator {
  return page.getByTestId("preview-station");
}

function rows(trace: Locator, kind: string): Locator {
  return trace.locator(`[data-kind="${kind}"]`);
}

test("MES station: forced 401, double scan dropped, F12 during submit aborts and ignores the response", async ({ page }) => {
  const { app, sim, trace } = await openPreview(page, "mes_station_rest");
  await expect(station(page)).toHaveText("Login");
  await expect(app.getByText("Operator sign-in")).toBeVisible();
  await expect(app.getByTestId("preview-pill")).toBeVisible();

  // A forced 401 shows the app's own error path.
  await sim.getByLabel("Endpoint").selectOption("Mes.login");
  await sim.getByLabel("Outcome").selectOption("401");
  await sim.getByRole("button", { name: "Force" }).click();
  await expect(sim.getByRole("status")).toHaveText("Next Mes.login → 401");
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("Unknown badge")).toBeVisible();
  await expect(trace.getByText("Mes.login → 401 (forced)", { exact: false })).toBeVisible();

  // The next attempt uses the scenario again.
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(station(page)).toHaveText("ShopFloor");
  await expect(app.getByText("SN-2026-0001")).toBeVisible();

  // Double scan: the second one arrives while the first submit runs and is dropped.
  await sim.getByLabel("Barcode").fill("SN-0001");
  const scan = sim.getByRole("button", { name: "Scan", exact: true });
  await scan.click();
  await scan.click();
  await expect(rows(trace, "policy:dropped")).toHaveCount(1);
  await expect(app.getByText("PASS — Good unit")).toBeVisible();

  // F12 while a slow submit is in flight.
  const latency = sim.getByLabel("Extra latency (ms)");
  await latency.fill("3000");
  await latency.press("Enter");
  await expect(sim.getByRole("status")).toHaveText("Extra latency 3000 ms");
  await sim.getByLabel("Barcode").fill("SN-0003");
  await scan.click();
  await expect(app.getByText("Submitting SN-0003…")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/1-preview-mes-submitting.png` });
  await sim.getByRole("button", { name: "F12", exact: true }).click();
  await expect(station(page)).toHaveText("Login");
  await expect(app.getByText("Operator sign-in")).toBeVisible();
  await expect(rows(trace, "station:exit").filter({ hasText: "ShopFloor" })).toHaveCount(1);
  await expect(rows(trace, "scope:abort").filter({ hasText: "ShopFloor" })).toHaveCount(1);
  await expect(rows(trace, "host:result_ignored")).not.toHaveCount(0);
  await expect(rows(trace, "mock:aborted").filter({ hasText: "Mes.scan" })).toHaveCount(1);

  // The trace filter narrows to the teardown.
  await page.getByLabel("Filter timeline").fill("abort");
  await expect(trace.locator("li.row[data-kind]").first()).toBeVisible();
  for (const kind of await trace.locator("li.row[data-kind]").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind") ?? ""))) {
    expect(["scope:abort", "mock:aborted"]).toContain(kind);
  }
  if (shots) await page.screenshot({ path: `${shots}/2-preview-mes-f12-trace.png` });
});

test("Batch processor: file pick → upload → log stream → results table; drop; mocked Save As", async ({ page }) => {
  const { app, sim, trace } = await openPreview(page, "tool_batch_processor");
  await expect(station(page)).toHaveText("Setup");
  await app.getByLabel("Operator ID").fill("OP-9");
  await app.getByRole("button", { name: "Continue" }).click();
  await expect(station(page)).toHaveText("Processor");

  // The next file dialog answers with a mock file from the scenario file.
  await sim.getByLabel("Mock file").selectOption("batch_ok.csv");
  await sim.getByRole("button", { name: "Next pick", exact: true }).click();
  await app.getByRole("button", { name: "Browse…" }).click();
  await expect(app.getByText("1 file(s) selected", { exact: false })).toBeVisible();
  await app.getByRole("button", { name: "Upload & process" }).click();
  await expect(app.getByText("Done: 3 results, 1 failed", { exact: false })).toBeVisible();
  await expect(app.getByText("V_rail_3v3")).toBeVisible();
  await expect(app.getByText("Leak_kPa", { exact: true })).toBeVisible();
  await expect(app.getByText("Batch JOB-101 done")).toBeVisible();
  await expect(rows(trace, "mock:sse").filter({ hasText: "closed" })).toHaveCount(1);

  // Save As is answered by the simulator.
  await app.getByRole("button", { name: "Save report as…" }).click();
  await expect(app.getByText("Saved report-JOB-101.xlsx")).toBeVisible();
  await expect(trace.getByText("save as → report-JOB-101.xlsx")).toBeVisible();

  // A file dropped on the drop zone (added in the panel first).
  await sim.getByText("Add a file").click();
  await sim.getByLabel("New file name").fill("batch_2.csv");
  await sim.getByLabel("New file content").fill("name,value,unit\nI_sleep,1.40,mA\n");
  await sim.getByRole("button", { name: "Add", exact: true }).click();
  await expect(sim.getByLabel("Mock file")).toHaveValue("batch_2.csv");
  await sim.getByRole("button", { name: "Drop" }).click();
  await expect(trace.getByText("drop batch_2.csv → drop")).toBeVisible();
  await expect(app.getByText("1 file(s) selected", { exact: false })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/3-preview-batch-results.png` });
});

test("scenario editor checks the file, applies it live and saves it next to the source", async ({ page }) => {
  const { app, sim } = await openPreview(page, "mes_station_rest");
  await expect(station(page)).toHaveText("Login");
  await page.getByRole("tab", { name: "Servers" }).click();
  await page.getByRole("region", { name: "Servers" }).getByRole("button", { name: "As text" }).click();
  const editor = page.getByRole("region", { name: "Scenarios" });
  const text = editor.getByLabel("Scenario file");
  const original = await text.inputValue();
  await text.fill(original.replace('"happy_path"', '"happy path"').replace('"status": 401', '"status": 42'));
  await expect(editor.getByRole("alert")).toContainText("must be an HTTP status");
  await expect(editor.getByRole("button", { name: "Apply to preview" })).toBeDisabled();

  // Make every login slow, apply, and save.
  await text.fill(original.replace('"latency_ms": 100', '"latency_ms": 2500'));
  await expect(editor.getByText("Scenarios: happy_path", { exact: false })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/4-scenario-editor.png` });
  await editor.getByRole("button", { name: "Apply to preview" }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor.getByRole("status")).toHaveText("Saved mes_station_rest.mocks.json");
  await page.getByRole("tab", { name: "Simulator" }).click();
  await expect(sim).toBeVisible();
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(page.locator(".busy-chip")).toBeVisible();
  await expect(station(page)).toHaveText("ShopFloor", { timeout: 8000 });

  // An edit reaches the running app by itself, on the same screen (A-41).
  await page.getByRole("tab", { name: "Layout" }).click();
  const retitle = (from: string, to: string) =>
    page.evaluate(
      async ([a, b]) => {
        const s = window.__gembarqStudio!.store!;
        await s.reload(s.text.replace(a!, b!));
      },
      [from, to],
    );
  await retitle('{ label: "Active item"', '{ label: "Item now"');
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(station(page)).toHaveText("ShopFloor");
  await expect(app.getByText("Item now")).toBeVisible();

  // With live apply off, an edit waits for Apply edits.
  await page.getByLabel("Apply edits live").uncheck();
  await retitle('{ label: "Item now"', '{ label: "Item in hand"');
  await expect(page.getByText("Text changed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Apply edits" }).click();
  await expect(page.getByText("Text changed", { exact: true })).toBeHidden();
  await expect(app.getByText("Item in hand")).toBeVisible();
  await expect(station(page)).toHaveText("ShopFloor");
  await page.getByLabel("Apply edits live").check();

  // Restart starts over from the first screen.
  await page.getByRole("button", { name: "Restart" }).click();
  await expect(station(page)).toHaveText("Login");
});

test("Publish writes a signed package to the LAN share (memory host)", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Publish…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish mes_station_rest.gembarq" });
  await expect(dialog.getByLabel("Package name")).toHaveValue("mes_station_rest");
  await dialog.getByLabel("Package name").fill("Line 7");
  await expect(dialog.getByRole("button", { name: "Publish" })).toBeDisabled();
  await dialog.getByLabel("Package name").fill("mes-line7");
  await dialog.getByRole("button", { name: "Browse…" }).click();
  await expect(dialog.getByLabel("Target folder")).toHaveValue("/lan/packages");
  await expect(dialog.getByLabel("Signing key")).toHaveValue("dev");
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(dialog.getByRole("status")).toContainText("Published mes-line7 0.1.0, sequence 1, signed by dev:0123456789abcdef.");
  await expect(dialog.getByText("/lan/packages/mes-line7-1.gembarq.pkg")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/5-publish.png` });
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(dialog.getByRole("status")).toContainText("sequence 2");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});
