import { expect, test, type Page } from "@playwright/test";

// Amendment A-64: a normal REST server, in the example app and in the request form.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const flat = async (page: Page): Promise<string> => (await text(page)).replace(/\s+/g, " ");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?example=rest_orders");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("an operator finds, adds, changes and deletes orders on a made-up server that remembers", async ({ page }) => {
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await expect(app.getByRole("cell", { name: "WO-1019" })).toBeVisible();
  await expect(app.getByText("Page 1 · 14 orders")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/01-list.png` });
  await app.getByLabel("Search").fill("label");
  await expect(app.getByText("Page 1 · 1 orders")).toBeVisible();

  await app.getByRole("button", { name: "New order" }).click();
  await app.getByLabel("Part number").fill("BAD-7");
  await app.getByRole("button", { name: "Create order" }).click();
  await expect(app.getByText("Not created: There is no part with this number")).toBeVisible();
  await app.getByLabel("Part number").fill("PCB-777");
  await app.getByRole("button", { name: "Create order" }).click();
  await app.getByRole("cell", { name: "WO-1020" }).click();

  await expect(app.getByRole("heading", { name: "Order WO-1020" })).toBeVisible();
  await app.getByLabel("Note").fill("Second shift");
  if (shots) await page.screenshot({ path: `${shots}/02-order.png` });
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("cell", { name: "Second shift" })).toBeVisible();

  await app.getByRole("cell", { name: "WO-1020" }).click();
  await app.getByRole("button", { name: "Delete order" }).click();
  await app.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(app.getByText("Page 1 · 14 orders")).toBeVisible();
  await expect(app.getByRole("cell", { name: "WO-1020" })).toBeHidden();
});

test("the request form takes the names of the server", async ({ page }) => {
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.getByRole("tree").getByRole("button", { name: /^OrderServer/ }).click();
  await inspector.getByRole("button", { name: /^orders Reads/ }).click();
  await inspector.getByRole("button", { name: "Change request…" }).click();
  const change = page.getByRole("dialog", { name: "Change the request “orders”" });
  await expect(change.getByLabel("Value 4 name on the server")).toHaveValue("pageSize");
  await change.getByLabel("Value 4 name on the server").fill("per_page");
  await change.getByRole("button", { name: "More options" }).click();
  await change.getByRole("button", { name: "Add a header" }).click();
  await change.getByLabel("Header 1 name on the server").fill("Authorization");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change.getByRole("alert")).toContainText("The key is part of the server's sign-in");
  await change.getByRole("button", { name: "Remove header 1" }).click();
  if (shots) await change.screenshot({ path: `${shots}/03-names.png` });
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change).toBeHidden();
  expect(await flat(page)).toContain('page_size as "per_page": Int');

  await page.getByRole("tree").getByRole("button", { name: /^OrderServer/ }).click();
  await inspector.getByRole("button", { name: "Add a request" }).click();
  const add = page.getByRole("dialog", { name: "Send a request" });
  await add.getByLabel("Method").selectOption("PATCH");
  await add.getByLabel("Address").fill("/orders/{id}/notes");
  await add.getByRole("button", { name: "More options" }).click();
  await add.getByRole("button", { name: "Add a header" }).click();
  await add.getByLabel("Header 1 name on the server").fill("If-Match");
  await add.getByLabel("Header 1 kind").selectOption({ label: "Whole number" });
  await add.getByLabel("Example of what is sent (JSON)").fill('{ "note": "x", "printLabel": true }');
  await expect(add.getByLabel("Leave out empty fields")).toBeChecked();
  if (shots) await add.screenshot({ path: `${shots}/04-change-part.png` });
  await add.getByRole("button", { name: "Add request" }).click();
  await expect(add).toBeHidden();
  const src = await flat(page);
  expect(src).toContain("Request = { note: String?, print_label: Bool? }");
  expect(src).toContain('header if_match as "If-Match": Int');
  expect(src).toContain('"/orders/{id}/notes" -> Unit { omit_none = true }');
  await expect(page.getByRole("button", { name: /^Problems: 0 errors/ })).toBeVisible();
});
