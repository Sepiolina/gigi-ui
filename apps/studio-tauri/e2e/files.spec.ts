import { expect, test, type Page } from "@playwright/test";

// Amendment A-60: files in a folder on the client PC, in a running app and in Studio.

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

test("an operator finds a log, looks inside, points at another folder and copies it", async ({ page }) => {
  await page.goto("/?example=log_files");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await expect(app.locator(".gembarq-file")).toHaveCount(5);

  await app.locator(".gembarq-file", { hasText: "SN-0007.csv" }).click();
  await expect(app.getByText("SN-0007.csv: 4 lines")).toBeVisible();
  await expect(app.getByRole("cell", { name: "48.1 mOhm" })).toBeVisible();
  const viewer = app.locator(".gembarq-textfile");
  await expect(viewer.getByRole("button", { name: "1 marked" })).toBeVisible();
  await viewer.getByLabel("Search in the file").fill("pass");
  await expect(viewer.locator(".gembarq-textfile-hits")).toHaveText("1 of 3");
  if (shots) {
    // Without the side panel the list and the log stand next to each other.
    await page.locator("button[aria-label]", { hasText: "Simulator" }).click();
    await app.locator(".gembarq-file").first().scrollIntoViewIfNeeded();
  }
  await shot(page, "log-files");

  await app.getByRole("button", { name: "Other folder…" }).click();
  await expect(app.locator(".gembarq-folder-bar")).toHaveAttribute("data-chosen", "true");
  await app.getByRole("button", { name: "Usual folder" }).click();
  await expect(app.locator(".gembarq-folder-bar")).toHaveAttribute("data-chosen", "false");

  await app.getByLabel("Tick SN-0006.csv").check();
  await app.getByRole("button", { name: "Copy 1 to the archive" }).click();
  await expect(app.getByText("Copied to the archive: 1")).toBeVisible();
});

test("a file list and a viewer work as soon as they are added", async ({ page }) => {
  await page.goto("/?example=new_app");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Widgets" }).first().click();
  const palette = page.getByRole("navigation", { name: "Widgets" });
  for (const kind of ["FileList", "FileView", "FolderField", "FileField"]) {
    const piece = palette.getByRole("button", { name: kind, exact: true });
    // Grey until the canvas shows the newest text; a key pressed before that goes elsewhere.
    await expect(piece).toBeEnabled();
    await piece.press("Enter");
    await expect(page.locator(`.frame [data-widget-kind="${kind}"]`).first()).toBeVisible();
    // A piece added further down is scrolled into view, also below the edge of the screen.
    await expect(page.locator(".sel-box")).toBeInViewport();
  }
  expect(await text(page)).toContain('Folder logs { folder: "logs" }');
  await expect(page.locator(".frame .gembarq-file")).toHaveCount(3);
  await expect(page.locator(".screen-end")).toHaveText("The 1366 × 768 screen ends here");

  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.locator(".gembarq-file").first().click();
  await expect(app.locator(".gembarq-textline").first()).toBeVisible();
});

test("Studio says what each PC needs for a folder", async ({ page }) => {
  await page.goto("/?example=log_files");
  await page.getByRole("treeitem", { name: /archive/ }).first().click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByText("log_archive = { path =")).toBeVisible();
  await shot(page, "studio-folder");
});
