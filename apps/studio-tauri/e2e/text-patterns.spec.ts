import { expect, test, type Page } from "@playwright/test";

// Amendment A-62: pulling values out of text, in a running app and in Studio.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/${name}.png` });
};
const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("the report reader pulls values and error codes out of a report", async ({ page }) => {
  await page.goto("/?example=report_reader");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.locator(".gembarq-file", { hasText: "report_0107.txt" }).click();
  await expect(app.getByText("SN-104233 did not pass")).toBeVisible();
  await expect(app.getByRole("cell", { name: "48.1 mOhm" })).toBeVisible();
  await expect(app.getByRole("button", { name: "1 marked" })).toBeVisible();
  if (shots) {
    await page.locator("button[aria-label]", { hasText: "Simulator" }).click();
    await app.locator(".gembarq-file").first().scrollIntoViewIfNeeded();
  }
  await shot(page, "report-reader");
});

test("a pattern is built and tried in its own window", async ({ page }) => {
  await page.goto("/?example=report_reader");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: /Try a text pattern/ }).click();
  const win = page.getByRole("dialog", { name: "Text pattern" });
  const pattern = win.getByLabel("Pattern", { exact: true });

  await win.getByLabel("Ready-made").selectOption({ label: "The number after Torque =" });
  await expect(win.getByText("2 found")).toBeVisible();
  await expect(win.locator(".pattern-parts li")).toHaveText(["12.5", "9.8"]);

  await pattern.fill("(");
  await expect(win.getByRole("alert")).toHaveText("missing ')'");
  await expect(win.locator(".pattern-found")).toHaveCount(0);

  // From a piece of the text, and then from pieces of a pattern.
  await win.getByLabel("Try it on this text").evaluate((el: HTMLTextAreaElement) => {
    const at = el.value.indexOf("SN-104233");
    el.focus();
    el.setSelectionRange(at, at + 9);
  });
  await win.getByRole("button", { name: "Make a pattern from the marked text" }).click();
  await expect(pattern).toHaveValue("SN-[0-9]{6}");
  await expect(win.locator(".pattern-found mark")).toHaveText(["SN-104233", "SN-104234"]);
  await pattern.selectText();
  await win.getByRole("button", { name: /^give me this part/ }).click();
  await expect(pattern).toHaveValue("(SN-[0-9]{6})");
  await expect(win.locator(".pc-setup")).toHaveText('find(text, "(SN-[0-9]{{6}})")');
  await shot(page, "pattern-window");

  await win.getByRole("radio", { name: "Check a whole text" }).click();
  await expect(win.getByRole("list", { name: "What fits" }).locator("li.fits")).toHaveText(["SN-104233 fits"]);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("a condition checks a scanned code against a pattern", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tab", { name: /^Login/ }).click();
  const scan = sheet.getByRole("listitem", { name: /on badge_scanner\.scan/ });
  await scan.getByRole("button", { name: "+ condition" }).first().click();
  await page.getByLabel("Search add a condition").fill("fits a pattern");
  await page.getByRole("option", { name: /code fits a pattern/ }).first().click();
  await page.getByRole("button", { name: "Build and try…" }).click();
  const win = page.getByRole("dialog", { name: "Text pattern" });
  await win.getByLabel(/Try it on these values/).fill("SN-104233\nSN-104234");
  await win.getByRole("button", { name: "Make a pattern from these values" }).click();
  await expect(win.getByRole("list", { name: "What fits" }).locator("li.fits")).toHaveCount(2);
  await shot(page, "condition-pattern");
  await win.getByRole("button", { name: "Use this pattern" }).click();
  await expect(win).toHaveCount(0);
  await expect(page.getByLabel("Compared with")).toHaveValue("SN-[0-9]{6}");
  await shot(page, "condition");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => text(page)).toContain('matches(code, "SN-[0-9]{{6}}")');
  await expect(scan).toContainText('fits the pattern "SN-[0-9]{6}"');
});
