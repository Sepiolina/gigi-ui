import { expect, test } from "@playwright/test";

// Amendments A-49 and A-65: requests, their servers, the types and the mock answers, without writing code.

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



test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate((text) => window.__gembarqStudio!.open({ path: "probe.gembarq", name: "probe.gembarq", text }), SOURCE);
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("tab", { name: "Main" }).click();
});

test("sends a request from an event: paste the address, and preview with the pasted answer", async ({ page }) => {
  const text = () => page.evaluate(() => window.__gembarqStudio!.store!.text);
  // It is the first action of the list, also in an app without a server, and other names find it.
  await page.getByRole("button", { name: "+ Action" }).first().click();
  await expect(page.getByRole("option").first()).toHaveText("Send a request to a server…");
  if (shots) await page.screenshot({ path: `${shots}/02-action.png` });
  await page.getByRole("searchbox", { name: /^Search/ }).last().fill("rest");
  await page.getByRole("option", { name: "Send a request to a server…" }).click();

  const request = page.getByRole("dialog", { name: "Send a request" });
  await request.getByRole("button", { name: "Add to the event" }).click();
  await expect(request.getByRole("alert")).toContainText("Paste the address");
  await request.getByLabel("Address").fill("http://erp.local:8080/items/SN-0001?lang=en");
  await request.getByLabel("Address").press("Tab");
  await expect(request.getByLabel("Its name in this app")).toHaveValue("Erp");
  await request.getByRole("button", { name: "Yes, let the event fill it in" }).click();
  await expect(request.getByLabel("Address")).toHaveValue("http://erp.local:8080/items/{item_id}");
  await expect(request.getByLabel("Value 1 name on the server")).toHaveValue("lang");
  await request.getByLabel("Example answer (JSON)").fill(ANSWER);
  await expect(request).toContainText("Answers with Item:");
  await expect(request).toContainText("product name text");
  await request.getByLabel("When it worked").selectOption({ label: "Keep the product name on this screen" });
  if (shots) await page.screenshot({ path: `${shots}/03-request.png` });
  await request.getByRole("button", { name: "Add to the event" }).click();
  await expect(request).toBeHidden();

  // Back in the step panel: what stood in the address is there to start with.
  const step = page.getByRole("dialog", { name: "Add an action" });
  await expect(step).toContainText("Ask Erp for “item”");
  await expect(step.getByLabel("Item id")).toHaveValue("SN-0001");
  if (shots) await page.screenshot({ path: `${shots}/04-fill.png` });
  await step.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(text).toContain('match await Erp.item("SN-0001", "en")');
  const src = await text();
  expect(src).toContain('erp_url: String = "http://erp.local:8080"');
  expect(src).toContain("type Step = { step_no: Int, torque: Float? }");
  expect(src).toContain('json_case = "camel"');
  expect(src).toContain('GET item(item_id: String, lang: String) "/items/{item_id}" -> Item');
  expect(src).toContain('product_name: String = ""');
  expect(src).toContain("Ok(answer) => set local.product_name = answer.product_name");
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();

  // The outline and the Inspector know the server; its longest wait is shown.
  await page.getByRole("tree").getByRole("button", { name: /^Erp/ }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("15.8 seconds");
  await expect(inspector).toContainText('erp_url = "http://erp.local:8080"');
  if (shots) await page.screenshot({ path: `${shots}/05-server-page.png` });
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
    return s.open({ path: "probe.gembarq", name: "probe.gembarq", text: t.replace("text: local.msg", "text: local.product_name") });
  }, await text());
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByRole("button", { name: "Get" }).click();
  await expect(app.getByRole("heading", { name: "Pump housing" })).toBeVisible();
});

test("a second address becomes a second server, and the step leads back to its request", async ({ page }) => {
  const text = () => page.evaluate(() => window.__gembarqStudio!.store!.text);
  const request = page.getByRole("dialog", { name: "Send a request" });
  const add = async (): Promise<void> => {
    // The last window glides away; two at once would be mistaken for each other.
    await expect(request).toHaveCount(0);
    await page.getByRole("button", { name: "+ Action" }).last().click();
    await page.getByRole("option", { name: "Send a request to a server…" }).click();
  };

  // Nothing to fill in: the step is there at once, and it shows that it worked.
  await add();
  await request.getByLabel("Address").fill("http://erp.local:8080/orders");
  await request.getByRole("button", { name: "Add to the event" }).click();
  await expect.poll(text).toContain('match await Erp.orders() {\n        Ok(_) => toast.success("Done")');

  await add();
  await expect(request.getByRole("radio", { name: "Erp" })).toBeChecked();
  await expect(request.getByRole("radio", { name: "A new server" })).not.toBeChecked();
  // The address says which server it is.
  await request.getByLabel("Method").selectOption("POST");
  await request.getByLabel("Address").fill("https://quality.example.com/api/reports");
  await expect(request.getByRole("radio", { name: "A new server" })).toBeChecked();
  await request.getByLabel("The server asks for a key or password").check();
  if (shots) await page.screenshot({ path: `${shots}/06-second-server.png` });
  await request.getByRole("button", { name: "Add to the event" }).click();
  await expect.poll(text).toContain("match await Quality.send_report()");
  expect(await text()).toContain('auth = profile("quality")');

  // A whole address of a server the app has goes to that one.
  await add();
  await request.getByLabel("Address").fill("https://quality.example.com/api/limits");
  await request.getByLabel("Address").press("Tab");
  await expect(request.getByRole("radio", { name: "Quality" })).toBeChecked();
  await expect(request.getByLabel("Address")).toHaveValue("/api/limits");
  await request.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");
  const src = await text();
  expect(src.match(/^api /gm)).toHaveLength(2);
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();

  // From the step to its request, and from there to its server.
  await page.getByRole("button", { name: /^Question: match await Erp\.orders/ }).click();
  const step = page.getByRole("dialog", { name: "Change this question" });
  await step.getByRole("button", { name: "Change the request or its server…" }).click();
  const change = page.getByRole("dialog", { name: "Change the request “orders”" });
  await change.getByRole("button", { name: "Change Erp's address or sign-in…" }).click();
  const server = page.getByRole("dialog", { name: "Change Erp" });
  await server.getByLabel("Address", { exact: true }).fill("http://erp2.local");
  await server.getByRole("button", { name: "Save" }).click();
  await change.getByLabel("Address").fill("/orders?page=1");
  await change.getByLabel("Address").press("Tab");
  if (shots) await page.screenshot({ path: `${shots}/07-change.png` });
  await change.getByRole("button", { name: "Save" }).click();
  // The new value is a blank of the step.
  await expect(step.getByLabel("Page")).toBeVisible();
  await expect(step.getByRole("button", { name: "Done" })).toBeDisabled();
  await step.getByLabel("Page").fill("1");
  await step.getByRole("button", { name: "Done" }).click();
  await expect.poll(text).toContain("match await Erp.orders(1)");
  expect(await text()).toContain('erp_url: String = "http://erp2.local"');
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();
});

test("a server can still come first, with its waiting time", async ({ page }) => {
  await page.getByRole("button", { name: "Connect to a server" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Connect to a server" });
  await dialog.getByLabel("Name in this app").fill("Erp");
  await dialog.getByLabel("Address", { exact: true }).fill("erp.local");
  await dialog.getByRole("button", { name: "Next: a request" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Start with http:// or https://.");
  await dialog.getByLabel("Address", { exact: true }).fill("http://erp.local:8080");
  await expect(dialog).toContainText("An operator waits at most 15.8 seconds.");
  await dialog.getByRole("button", { name: "Next: a request" }).click();
  const request = page.getByRole("dialog", { name: "Send a request" });
  await expect(request.getByRole("radio", { name: "Erp" })).toBeChecked();
  await request.getByLabel("Address").fill("/items/{serial}");
  await request.getByRole("button", { name: "More options" }).click();
  await expect(request.getByLabel("Name of the request")).toHaveValue("item");
  await request.getByRole("button", { name: "Add request" }).click();
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio!.store!.text)).toContain('GET item(serial: String) "/items/{serial}" -> Unit');
});
