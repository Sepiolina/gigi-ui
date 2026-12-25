import { expect, test, type Page } from "@playwright/test";
import { atRest, faults } from "./bars.js";

// Amendment A-74: made-up servers with pictures and forms instead of JSON, and requests to try.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

async function servers(page: Page, example: string) {
  await page.goto(`/?example=${example}`);
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: "Servers", exact: true }).click();
  return { panel: page.getByRole("region", { name: "Servers", exact: true }), app: page.frameLocator('iframe[title="Live preview"]') };
}

test("one press makes a request say no, one more puts it back, and nothing is changed in the file", async ({ page }) => {
  const { panel, app } = await servers(page, "mes_station_rest");
  await expect(app.getByText("Operator sign-in")).toBeVisible();
  await panel.getByRole("button", { name: /^login: Works/ }).click();
  await page.getByRole("radio", { name: "Says no" }).click();
  await shot(page, "1-what-the-server-does");
  await page.getByRole("radio", { name: "Not signed in" }).click();
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("Unknown badge")).toBeVisible();

  // The Simulator tab and a restart know it too.
  await expect(panel.getByRole("status")).toContainText("1 request does something else for now.");
  await page.getByRole("button", { name: "Restart" }).click();
  // What is typed before the app has started again would be gone.
  await expect(app.getByLabel("Badge")).toHaveValue("");
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("Unknown badge")).toBeVisible();

  await panel.getByRole("button", { name: "Put all back" }).click();
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("SN-2026-0001").first()).toBeVisible();
  await expect(panel.getByRole("button", { name: "Undo in the servers" })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("the whole server goes off and comes back", async ({ page }) => {
  const { panel, app } = await servers(page, "rest_orders");
  await expect(app.getByRole("cell", { name: "WO-1019" })).toBeVisible();
  await panel.getByRole("button", { name: /^OrderServer: Works/ }).click();
  await page.getByRole("radio", { name: "Off" }).click();
  await expect(panel.getByRole("button", { name: /^orders: Off/ })).toBeVisible();
  await app.getByLabel("Search").fill("PCB");
  await expect(app.getByText(/could not be loaded/)).toBeVisible();
  await shot(page, "2-server-off");
  await panel.getByRole("button", { name: /^OrderServer: Off/ }).click();
  await page.getByRole("radio", { name: "Works" }).click();
  await app.getByLabel("Search").fill("");
  await expect(app.getByRole("cell", { name: "WO-1019" })).toBeVisible();
});

test("an answer is a form, and the app gets what is typed", async ({ page }) => {
  const { panel, app } = await servers(page, "mes_station_rest");
  await panel.getByRole("button", { name: /^POST login/ }).click();
  await panel.getByRole("button", { name: /^Every call/ }).click();
  const form = panel.getByRole("group", { name: "What it sends" });
  await form.getByLabel("displayName").fill("Malee");
  await form.getByLabel("displayName").press("Enter");
  await expect(panel.getByRole("button", { name: "Undo in the servers" })).toBeEnabled();
  await shot(page, "3-answer-as-a-form");
  await page.waitForTimeout(400);
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText(/Malee/).first()).toBeVisible();
});

test("a request is tried without the app, and the answer reads like a page", async ({ page }) => {
  const { panel, app } = await servers(page, "rest_orders");
  await panel.getByRole("button", { name: /^DELETE remove/ }).click();
  await panel.getByRole("button", { name: "Try it" }).click();
  const form = panel.getByRole("form", { name: "Try OrderServer.remove" });
  await expect(form.getByLabel("id", { exact: true })).toHaveValue("WO-1019");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(form.getByRole("group", { name: /sent and got back/ })).toContainText("DELETE /orders/WO-1019");
  // Only a try: the app still has the order.
  await expect(app.getByRole("cell", { name: "WO-1019" })).toBeVisible();

  await panel.getByRole("button", { name: /^DELETE remove/ }).click();
  await panel.getByRole("button", { name: /^GET orders/ }).click();
  await expect(panel.getByRole("button", { name: "Try it" })).toHaveCount(1);
  await panel.getByRole("button", { name: "Try it" }).click();
  // Enter takes the value and sends.
  await panel.getByLabel("page_size").fill("5");
  await panel.getByLabel("page_size").press("Enter");
  const got = panel.getByRole("group", { name: "What OrderServer.orders sent and got back" });
  await expect(got.getByRole("table", { name: "items" })).toContainText("WO-1019");
  await expect(got.getByRole("table", { name: "items" }).getByRole("row")).toHaveCount(6);
  await shot(page, "4-try-a-request");
  await got.getByRole("button", { name: "Show as text" }).click();
  await expect(got.locator("pre")).toContainText('"id": "WO-1019"');
});

test("everything fits in a small window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const { panel } = await servers(page, "rest_orders");
  await panel.getByRole("button", { name: /^POST create/ }).click();
  await panel.getByRole("button", { name: "Try it" }).click();
  await atRest(page);
  expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await panel.getByRole("button", { name: /^create: Works/ }).click();
  const box = (await page.getByRole("dialog", { name: /^create: Works/ }).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1024);
  expect(box.y + box.height).toBeLessThanOrEqual(640);
  expect(await faults(page)).toEqual([]);
});
