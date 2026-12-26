import { expect, test, type Page } from "@playwright/test";
import { faults } from "./bars.js";

// Amendment A-77: a newer Studio is told once, read about, fetched and installed from one window.

const shots = process.env["PR_SCREENSHOTS"];
test.use({ viewport: { width: 1024, height: 640 }, ...(shots ? { deviceScaleFactor: 2 } : {}) });

const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test("a newer Studio is told, fetched and installed", async ({ page }) => {
  await page.goto("/?example=count_boxes&update=1.1.0");
  await expect(page.getByRole("tree")).toBeVisible();
  const told = page.locator(".messages .message", { hasText: "Gembarq Studio 1.1.0 is here." });
  await expect(told).toBeVisible({ timeout: 10_000 });
  expect(await faults(page)).toEqual([]);
  await shot(page, "1-told");

  await told.getByRole("button", { name: "What is new" }).click();
  const box = page.getByRole("dialog", { name: "Gembarq Studio 1.1.0 is here" });
  await expect(box.getByRole("region", { name: "What is new" })).toContainText("Pages open twice as fast");
  await expect(box).not.toContainText("**");
  await expect(told).toBeHidden();
  await shot(page, "2-what-is-new");

  await box.getByRole("button", { name: /^Get the update/ }).click();
  await expect(box.getByRole("progressbar")).toBeVisible();
  await shot(page, "3-fetching");
  // The window may be closed meanwhile; a message leads back once it is there.
  await box.getByRole("button", { name: "Close" }).click();
  await expect(box).toBeHidden();
  const ready = page.locator(".messages .message", { hasText: "is ready to install" });
  await expect(ready).toBeVisible();
  await ready.getByRole("button", { name: "Continue…" }).click();
  await expect(box).toContainText("opens again with your app");
  await shot(page, "4-ready");
  await box.getByRole("button", { name: "Restart and update" }).click();
  await expect(box).toContainText("Installing");
  const installs = await page.evaluate(() => (window.__gembarqHost as unknown as { updates: { installs: number } }).updates.installs);
  expect(installs).toBe(1);
});

test("the Help button keeps the mark, and the author can turn the looking off", async ({ page }) => {
  await page.goto("/?example=count_boxes&update=1.1.0");
  await page.locator(".messages .message", { hasText: "is here" }).getByRole("button", { name: "Dismiss" }).click({ timeout: 10_000 });
  await page.getByRole("button", { name: "Help: Gembarq Studio 1.1.0 is here" }).click();
  await shot(page, "5-help-menu");
  await page.getByRole("menuitem", { name: /^Update to 1\.1\.0/ }).click();
  const auto = page.getByLabel("Look for updates when Studio starts");
  await expect(auto).toBeChecked();
  await auto.uncheck();
  await page.reload();
  await expect(page.getByRole("tree")).toBeVisible();
  await page.waitForTimeout(3_500);
  await expect(page.getByRole("button", { name: "Help", exact: true })).toBeVisible();
});
