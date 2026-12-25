import { expect, test, type Page } from "@playwright/test";
import { atRest, faults } from "./bars.js";

// Amendment A-73: the data of the made-up servers, what does not fit the app, and the way back.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

async function preview(page: Page, example: string, tab: string) {
  await page.goto(`/?example=${example}`);
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: tab, exact: true }).click();
  return { panel: page.getByRole("region", { name: tab, exact: true }), app: page.frameLocator('iframe[title="Live preview"]') };
}

test("rows as the app changed them, kept as the start or taken back", async ({ page }) => {
  const { panel, app } = await preview(page, "rest_orders", "Data");
  await app.getByRole("button", { name: "New order" }).click();
  await app.getByLabel("Part number").fill("PCB-900");
  await app.getByLabel("Quantity").fill("12");
  await app.getByRole("button", { name: "Create order" }).click();
  await expect(app.getByRole("cell", { name: "PCB-900" })).toBeVisible();
  await expect(panel.getByRole("table")).not.toContainText("PCB-900");
  await panel.getByRole("radio", { name: "Now" }).click();
  await expect(panel.getByRole("table")).toContainText("PCB-900");
  await shot(page, "1-rows-now");
  await panel.getByRole("button", { name: "Start again" }).click();
  await expect(panel.getByRole("table")).not.toContainText("PCB-900");
});

test("a wrong value is found, shown in its place, and mended or undone", async ({ page }) => {
  const { panel, app } = await preview(page, "rest_orders", "Data");
  const cell = panel.getByLabel("quantity, row 1", { exact: true });
  await cell.fill("many");
  await cell.press("Enter");
  // Enter goes down, as in a spreadsheet.
  await expect(panel.getByLabel("quantity, row 2", { exact: true })).toBeFocused();
  await expect(panel.getByText("“quantity” in row 1 should be a whole number.")).toBeVisible();
  await expect(cell).toHaveAttribute("aria-invalid", "true");
  await shot(page, "2-what-does-not-fit");
  await panel.getByRole("button", { name: "Make it fit" }).click();
  await expect(panel.getByText(/does not fit the app/)).toHaveCount(0);
  await panel.getByRole("button", { name: "Undo in the servers" }).click();
  await panel.getByRole("button", { name: "Undo in the servers" }).click();
  await expect(cell).toHaveValue("18");
  await expect(app.getByRole("cell", { name: "WO-1019" })).toBeVisible();
});

test("a mistake in the text has a line to go to", async ({ page }) => {
  const { panel } = await preview(page, "rest_orders", "Servers");
  await panel.getByRole("button", { name: "As text" }).click();
  const text = panel.getByLabel("Scenario file");
  const good = await text.inputValue();
  await text.fill(good.replace('"path": "/orders",', '"path": "/orders"'));
  const mistake = panel.getByRole("button", { name: /^Line \d+: A comma is missing here/ });
  await shot(page, "3-mistake-in-the-text");
  await mistake.click();
  expect(await text.evaluate((t: HTMLTextAreaElement) => t.value.slice(0, t.selectionStart).endsWith('"path": "/orders"'))).toBe(true);
  await expect(panel.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("files of a made-up folder, in a small window too", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  const { panel, app } = await preview(page, "log_files", "Data");
  const folder = panel.getByRole("region", { name: "Folder “tester_logs”" });
  await folder.getByRole("button", { name: "Add a file" }).click();
  await folder.getByLabel("Name", { exact: true }).fill("SN-9999.csv");
  await folder.getByLabel("Name", { exact: true }).press("Enter");
  await folder.getByLabel("Name", { exact: true }).blur();
  await expect(app.getByText("SN-9999.csv")).toBeVisible();
  await atRest(page);
  expect(await faults(page)).toEqual([]);
  await shot(page, "4-files-of-a-folder");
});
