import { expect, test, type Page } from "@playwright/test";
import { faults } from "./bars.js";

// A folder on the network that goes away and comes back (A-76), tried in Studio.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test("results wait on the PC while the folder is away, and go there once it is back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?example=shared_results");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await expect(app.getByText("Results go to the shared folder")).toBeVisible();
  const reach = page.getByRole("checkbox", { name: "“line_results” can be reached" });
  await expect(reach).toBeChecked();

  await reach.uncheck();
  await expect(app.getByText(/The shared folder is away/)).toBeVisible({ timeout: 10_000 });
  await app.getByLabel("Serial").fill("SN-1");
  await app.getByLabel("Weight (g)").fill("50");
  await app.getByRole("button", { name: "Save result" }).click();
  await expect(app.getByText("Files that wait on this PC: 1")).toBeVisible();
  await expect(page.getByText("1 file waits")).toBeVisible();
  await expect(app.getByRole("button", { name: "Send the shift report" })).toBeDisabled();
  await expect.poll(() => faults(page)).toEqual([]);
  await shot(page, "1-away");

  await reach.check();
  await expect(app.getByText("Results go to the shared folder")).toBeVisible({ timeout: 10_000 });
  await expect(app.getByText("The shared folder is back. What waited is sent now.")).toBeVisible();
  await expect(page.getByText("1 file waits")).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Send the shift report" })).toBeEnabled();
});

test("what a folder does while it is away is picked, not typed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?example=shared_results");
  await page.getByRole("treeitem", { name: /results/ }).first().click();
  const away = page.getByRole("radiogroup", { name: "Choose when away" });
  await expect(away.getByRole("radio", { name: "Keep it and send it later" })).toBeChecked();
  await expect(page.locator(".folder-example")).toContainText("line_results\\2026-12-26\\scale1_result.csv");
  await shot(page, "2-settings");
  await page.getByRole("tab", { name: "Events", exact: false }).first().click();
  await expect(page.getByRole("treeitem", { name: "When the results folder cannot be reached" })).toBeVisible();
  await shot(page, "3-events");
});
