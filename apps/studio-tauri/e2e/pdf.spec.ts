import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";

// Amendment A-56: the PDF viewer in a running app. Real pages are drawn here (pdf.js needs a
// browser); the Vitest suites cover what the app hears.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

const viewerOf = (app: FrameLocator): Locator => app.locator(".gembarq-pdf");
const scale = async (viewer: Locator): Promise<number> => parseInt((await viewer.locator(".gembarq-pdf-percent").textContent()) ?? "0", 10);

/** Canvas pixels per screen pixel of the sharpest picture drawn on a page: 1 or more is sharp. */
const sharpness = (viewer: Locator, page: number): Promise<number> =>
  viewer.locator(`.page[data-page-number="${page}"]`).evaluate((el) => {
    const ratios = [...el.querySelectorAll("canvas")].map((c) => c.width / Math.max(1, c.getBoundingClientRect().width));
    return Math.max(0, ...ratios) / window.devicePixelRatio;
  });

async function preview(page: Page): Promise<{ app: FrameLocator; viewer: Locator }> {
  await page.goto("/?example=work_instructions");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const viewer = viewerOf(app);
  await expect(viewer).toHaveAttribute("data-phase", "open", { timeout: 15_000 });
  return { app, viewer };
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("an instruction is zoomed, dragged, searched and read to the end", async ({ page }) => {
  const { app, viewer } = await preview(page);
  await expect(viewer.getByText("of 4", { exact: true })).toBeVisible();
  await expect(viewer.locator(".textLayer").first()).toContainText("Desk lamp");
  await shot(page, "1-preview");

  // The wheel with Ctrl zooms, and what comes into view is drawn again, sharp.
  const box = viewer.locator(".gembarq-pdf-box");
  const at = (await box.boundingBox())!;
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 3];
  const before = await scale(viewer);
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(() => scale(viewer)).toBeGreaterThan(before * 1.8);
  await expect.poll(() => sharpness(viewer, 1)).toBeGreaterThan(0.98);
  await shot(page, "2-zoomed");

  // The page follows the pointer.
  const place = (): Promise<[number, number]> => box.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  const [left, top] = await place();
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 30);
  await page.mouse.move(x - 90, y - 70);
  await page.mouse.up();
  await expect.poll(place).toEqual([left + 90, top + 70]);

  await viewer.getByRole("button", { name: "Show the whole page" }).click();
  await expect.poll(() => scale(viewer)).toBeLessThan(before);

  // Words are found on every page.
  await viewer.getByRole("button", { name: "Find text" }).click();
  await viewer.getByRole("textbox", { name: "Find in this document" }).fill("thread");
  await expect(viewer.getByText("1 of 1")).toBeVisible();
  await expect(viewer.locator(".highlight.selected")).toHaveText(/thread/i);
  await shot(page, "3-find");
  await page.keyboard.press("Escape");

  // The app knows which page is open: the last one unlocks the job.
  const start = app.getByRole("button", { name: "Start the job" });
  await expect(app.getByText("All pages read")).toBeVisible();
  await expect(start).toBeEnabled();
  await app.getByRole("button", { name: "B-200 Tablet stand" }).click();
  await expect(viewer.getByText("of 2", { exact: true })).toBeVisible();
  await expect(start).toBeDisabled();
  await viewer.getByRole("button", { name: "Next page" }).click();
  await expect(start).toBeEnabled();

  // The larger view takes the app's whole window, and Escape puts it back.
  const small = (await viewer.boundingBox())!.width;
  await viewer.getByRole("button", { name: "Show larger" }).click();
  await expect.poll(async () => (await viewer.boundingBox())!.width).toBeGreaterThan(small);
  await shot(page, "4-larger");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await viewer.boundingBox())!.width).toBe(small);
  // Bringing the viewer into view scrolls the app, never Studio around it.
  expect(await page.locator(".visual-pane:visible").evaluate((el) => [el.scrollTop, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
});

test("two fingers zoom and one finger moves the page", async ({ page }) => {
  const { viewer } = await preview(page);
  const box = viewer.locator(".gembarq-pdf-box");
  const at = (await box.boundingBox())!;
  const cx = at.x + at.width / 2;
  const cy = at.y + at.height / 3;
  const before = await scale(viewer);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]): Promise<unknown> =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch("touchStart", [[cx - 40, cy], [cx + 40, cy]]);
  for (let d = 50; d <= 100; d += 10) await touch("touchMove", [[cx - d, cy], [cx + d, cy]]);
  await touch("touchEnd", []);
  // pdf.js counts a pinch from 35 device pixels on, so the start of this one is not zoom yet.
  await expect.poll(() => scale(viewer)).toBeGreaterThan(before * 1.5);
  await expect.poll(() => sharpness(viewer, 1)).toBeGreaterThan(0.98);
});

test("a PDF is added from this computer without typing its name", async ({ page }) => {
  await page.goto("/?example=work_instructions");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tree").getByText("PDF viewer #instruction", { exact: true }).click();
  await page.locator(".prop .asset-btn").click();
  const panel = page.locator(".asset-panel");
  await expect(panel).toContainText("wi/A-100.pdf");
  await shot(page, "5-choose");
  await panel.locator('input[type="file"]').setInputFiles("../../examples/work_instructions/assets/wi/B-200.pdf");
  await expect.poll(() => text(page)).toContain('src: "B-200.pdf"');
  await page.getByRole("tab", { name: "Preview" }).click();
  const viewer = viewerOf(page.frameLocator('iframe[title="Live preview"]'));
  await expect(viewer.getByText("of 2", { exact: true })).toBeVisible({ timeout: 15_000 });
});
