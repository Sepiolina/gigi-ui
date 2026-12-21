import { expect, test } from "@playwright/test";

// Amendment A-49: a server, its request, the types and the mock answer, without writing code.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const SOURCE = `app "Probe" version "0.1.0" start Main

station Main {
  title = "Main"

  local {
    serial: String = "SN-7"
    msg: String = "Press Get"
  }

  layout {
    Heading(text: local.msg)
    Button#get(text: "Get")
  }

  events {
    on get.click {
    }
  }
}
`;

const ANSWER = `{
  "serialNo": "SN-7",
  "productName": "Pump housing",
  "madeAt": "2026-01-02T03:04:05Z",
  "steps": [{ "stepNo": 1, "torque": 2.5 }, { "stepNo": 2, "torque": null }]
}`;

test("connects a server from an event and previews with the pasted answer", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate((text) => window.__gembarqStudio!.open({ path: "probe.gembarq", name: "probe.gembarq", text }), SOURCE);
  const text = () => page.evaluate(() => window.__gembarqStudio!.store!.text);
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("tab", { name: "Main" }).click();

  // Looking for "server" finds something in an app that has none yet.
  await page.getByRole("button", { name: "+ Action" }).first().click();
  await page.getByRole("searchbox", { name: /^Search/ }).last().fill("server");
  await page.getByRole("option", { name: "Connect to a server…" }).click();

  const dialog = page.getByRole("dialog", { name: "Connect to a server" });
  await dialog.getByLabel("Name in this app").fill("Erp");
  await dialog.getByLabel("Address", { exact: true }).fill("erp.local");
  await dialog.getByRole("button", { name: "Next: a request" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Start with http:// or https://.");
  await dialog.getByLabel("Address", { exact: true }).fill("http://erp.local:8080");
  await expect(dialog).toContainText("An operator waits at most 15.8 seconds.");
  if (shots) await page.screenshot({ path: `${shots}/01-server.png` });
  await dialog.getByRole("button", { name: "Next: a request" }).click();

  const request = page.getByRole("dialog", { name: "Describe a request" });
  await request.getByLabel("Path", { exact: true }).fill("/items/{serial}");
  await expect(request.getByLabel("Name in this app")).toHaveValue("item");
  await request.getByLabel("Example answer (JSON)").fill(ANSWER);
  await expect(request).toContainText("Answers with Item:");
  await expect(request).toContainText("product name text");
  if (shots) await request.screenshot({ path: `${shots}/02-request.png` });
  await request.getByRole("button", { name: "Add to the event" }).click();
  await expect(request).toBeHidden();

  // Back in the step panel, with the question ready to add.
  const step = page.getByRole("dialog", { name: "Add an action" });
  await expect(step).toContainText("Ask Erp for “item”");
  if (shots) await page.screenshot({ path: `${shots}/03-ask.png` });
  await step.getByLabel(/^serial/).first().fill("local.serial");
  await step.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(text).toContain("match await Erp.item(local.serial)");
  const src = await text();
  expect(src).toContain('erp_url: String = "http://erp.local:8080"');
  expect(src).toContain("type Step = { step_no: Int, torque: Float? }");
  expect(src).toContain('json_case = "camel"');
  expect(src).toContain('GET item(serial: String) "/items/{serial}" -> Item');
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();

  // The outline and the Inspector know the server; its longest wait is shown.
  await page.getByRole("tree").getByRole("button", { name: /^Erp/ }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("15.8 seconds");
  await expect(inspector).toContainText('erp_url = "http://erp.local:8080"');
  if (shots) await page.screenshot({ path: `${shots}/04-inspector.png` });
  await inspector.getByRole("button", { name: "Change server…" }).click();
  const change = page.getByRole("dialog", { name: "Change Erp" });
  await change.getByLabel("Times to try again").fill("0");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  await expect(inspector).toContainText("5 seconds");
  expect(await text()).not.toContain("retry =");

  // Preview answers with what was pasted. (Opening the same file again must not lose it either.)
  await page.evaluate((t) => {
    const s = window.__gembarqStudio!;
    return s.open({ path: "probe.gembarq", name: "probe.gembarq", text: t.replace("Ok(answer) => {}", "Ok(answer) => set local.msg = answer.product_name") });
  }, await text());
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByRole("button", { name: "Get" }).click();
  await expect(app.getByRole("heading", { name: "Pump housing" })).toBeVisible();
});
