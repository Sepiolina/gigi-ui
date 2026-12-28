import { expect, test, type FrameLocator, type Page } from "@playwright/test";

// RFC-001 A-66: the tests of an app in Preview. They are recorded by using the app, run with one
// press, and kept in `<app>.tests.json` next to it.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

async function openTests(page: Page, example: string): Promise<FrameLocator> {
  await page.goto(`/?example=${example}`);
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: "Tests", exact: true }).click();
  return page.frameLocator('iframe[title="Live preview"]');
}

const panel = (page: Page) => page.getByRole("region", { name: "Tests" });
const recordBar = (page: Page) => page.getByRole("region", { name: "Recording a test" });
const shot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

const editCode = (page: Page, from: string, to: string): Promise<void> =>
  page.evaluate(([a, b]) => {
    const store = window.__gembarqStudio!.store!;
    return store.replaceText(store.text.replace(a!, b!), "Change");
  }, [from, to]);

test("runs all tests of an app and says why one fails", async ({ page }) => {
  const app = await openTests(page, "rest_orders");
  const p = panel(page);
  await p.getByRole("button", { name: "Run all tests" }).click();
  await expect(p.getByText(/^All \d+ passed$/)).toBeVisible();
  await shot(page, "all-passed");

  // A test finds a button by its text, as an operator does.
  await editCode(page, 'Button#new_order(text: "New order"', 'Button#new_order(text: "Add an order"');
  await expect(p.getByText("before your last change", { exact: false })).toBeVisible();
  await p.getByRole("button", { name: "Run all tests" }).click();
  await expect(p.getByText(/^\d of \d failed$/)).toBeVisible();
  const first = p.locator(".test").first();
  await first.getByRole("button", { name: "A new order is sent" }).click();
  await expect(first.locator('.steps [data-state="failed"]')).toContainText("New order");
  await expect(first.locator(".step-why").first()).toContainText("Add an order");
  // The reason stands under its step, and both have the width of the panel to be read in.
  const step = first.locator('.steps [data-state="failed"]');
  const [row, words, why] = await Promise.all([step, step.locator(".step-words"), step.locator(".step-why")].map((l) => l.boundingBox()));
  expect(words!.width).toBeGreaterThan(row!.width * 0.8);
  expect(why!.width).toBeGreaterThan(row!.width * 0.8);
  expect(why!.y).toBeGreaterThanOrEqual(words!.y + words!.height - 1);
  await expect(app.getByRole("button", { name: "Add an order" })).toBeVisible();
  await expect(first).toBeInViewport();
  await page.waitForTimeout(shots ? 400 : 0);
  await shot(page, "one-failed");
});

test("records a test: steps, a check, a name, and it passes", async ({ page }) => {
  const app = await openTests(page, "rest_orders");
  const p = panel(page);
  await p.getByRole("button", { name: "Record" }).click();
  const bar = recordBar(page);
  await expect(bar.getByText("Use the app as an operator would", { exact: false })).toBeVisible();
  await expect(app.getByText("WO-1018")).toBeVisible();
  await app.getByRole("button", { name: "New order" }).click();
  await app.getByLabel("Part number").fill("PCB-900");
  await app.getByLabel("Quantity").fill("12");
  await app.getByRole("button", { name: "Create order" }).click();
  await expect(app.getByText("WO-1020 created")).toBeVisible();
  await expect(bar.getByRole("listitem")).toHaveCount(7);
  await expect(app.getByText("PCB-900")).toBeVisible();
  await shot(page, "recording");

  await bar.getByRole("button", { name: "Check something" }).click();
  await page.getByLabel("Find a text on the screen").fill("PCB-9");
  await shot(page, "check-something");
  await page.getByRole("dialog", { name: "Check something" }).getByRole("button", { name: "PCB-900", exact: true }).click();
  await expect(bar.getByRole("listitem")).toHaveCount(8);

  await bar.getByRole("button", { name: "Done" }).click();
  await bar.getByLabel("What does this test show?").fill("An order for PCB-900 can be added");
  await page.waitForTimeout(shots ? 400 : 0);
  await shot(page, "name-it");
  await bar.getByRole("button", { name: "Save test" }).click();
  await expect(bar).toBeHidden();
  const mine = p.getByRole("listitem").filter({ hasText: "An order for PCB-900 can be added" }).first();
  await expect(mine).toHaveAttribute("data-state", "passed");

  // Deleting can be taken back.
  await mine.getByRole("button", { name: "Delete" }).click();
  await expect(p.getByText("is deleted.", { exact: false })).toBeVisible();
  await p.getByRole("button", { name: "Undo" }).click();
  await expect(mine).toBeVisible();
});

test("the tests of every example app pass in Studio", async ({ page }) => {
  for (const name of ["mes_station_rest", "guided_entry", "packing_alerts", "tool_batch_processor", "log_files", "report_reader", "torque_log", "batch_record"]) {
    await openTests(page, name);
    await panel(page).getByRole("button", { name: "Run all tests" }).click();
    await expect(panel(page).getByText(/^(All \d+|It) passed$/), name).toBeVisible();
  }
});

test("an app without tests explains what one is", async ({ page }) => {
  await openTests(page, "work_instructions");
  await expect(panel(page).getByText("No tests yet")).toBeVisible();
  await shot(page, "no-tests");
});
