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

/** The app's window in the Preview: how much of it the viewer takes, and whether it scrolls. */
const fits = (viewer: Locator): Promise<{ height: number; left: number; scrolls: boolean }> =>
  viewer.evaluate((el) => {
    const page = document.documentElement;
    const root = el.closest(".gembarq-root")!;
    return { height: el.getBoundingClientRect().height, left: page.clientHeight - root.getBoundingClientRect().height, scrolls: page.scrollHeight > page.clientHeight };
  });

test("the viewer fills the window on every screen size, and opens to suit it", async ({ page }) => {
  const { viewer } = await preview(page);
  const pick = async (size: string): Promise<void> => {
    await page.getByRole("button", { name: "Screen to try it on" }).click();
    await page.getByRole("radio", { name: size }).click();
  };
  const heights: number[] = [];
  for (const [size, fit] of [["1366 × 768", "width"], ["1920 × 1080", "page"], ["2560 × 1440", "page"]] as const) {
    await pick(size);
    // The window has its new size before anything in it is read.
    await expect.poll(() => viewer.evaluate(() => `${innerWidth} × ${innerHeight}`)).toBe(size);
    // Not a pixel left over or too many, on any of them.
    await expect.poll(async () => { const f = await fits(viewer); return [f.scrolls, Math.abs(f.left) <= 1]; }, { message: size }).toEqual([false, true]);
    heights.push((await fits(viewer)).height);
    const name = fit === "page" ? "Show the whole page" : "Fill the width";
    await expect(viewer.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    await shot(page, `6-screen-${size.replace(" × ", "x")}`);
  }
  expect(heights[0]!).toBeLessThan(heights[1]!);
  expect(heights[1]!).toBeLessThan(heights[2]!);
  // Stacked on a small screen little is left, so it gets half of the window and the app scrolls.
  await pick("800 × 600");
  await expect.poll(() => viewer.evaluate(() => innerWidth)).toBe(800);
  await expect.poll(async () => (await fits(viewer)).height).toBeGreaterThanOrEqual(300);
  await shot(page, "7-screen-800x600");
  // A size of one's own.
  await page.getByRole("button", { name: "Screen to try it on" }).click();
  await page.getByRole("spinbutton", { name: "Width in pixels" }).fill("1600");
  await page.getByRole("spinbutton", { name: "Height in pixels" }).fill("900");
  await page.getByRole("button", { name: "Use this size" }).click();
  await expect.poll(() => viewer.evaluate(() => [innerWidth, innerHeight])).toEqual([1600, 900]);
});

test("size and view are set in one panel or by dragging, without typing", async ({ page }) => {
  // Other pieces have a size too, so only the viewer's own settings are read.
  const settings = async (): Promise<string> => /PdfView#instruction\([^)]*\)/.exec(await text(page))?.[0] ?? "";
  await page.goto("/?example=work_instructions");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tree").getByText("PDF viewer #instruction", { exact: true }).click();
  const widget = page.locator('.frame [data-widget-id] .gembarq-pdf');
  const share = async (): Promise<number | null> => {
    const [box, frame] = [await widget.boundingBox(), await page.locator(".frame").boundingBox()];
    // Nothing to measure for the moment in which the canvas draws the app anew.
    return box && frame && Math.round((box.height / frame.height) * 100);
  };
  await page.getByRole("button", { name: "Size and view", exact: true }).click();
  const panel = page.locator(".setup-panel");
  await expect(panel.getByRole("radiogroup", { name: "Height" }).getByRole("radio", { name: "Fill" })).toBeChecked();
  await shot(page, "8-size-and-view");

  await panel.getByRole("radiogroup", { name: "Height" }).getByRole("radio", { name: "Half" }).click();
  await expect.poll(settings).toContain("size: Size.Medium");
  await expect.poll(share).toBe(50);
  await panel.getByRole("radio", { name: "Whole page" }).click();
  await expect.poll(settings).toContain('fit: "page"');
  await panel.getByRole("spinbutton").fill("420");
  await page.keyboard.press("Enter");
  await expect.poll(settings).toContain("height: 420");
  await expect.poll(settings).not.toContain("Size.Medium");
  // Both went in one step, so one undo brings the share back.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(settings).toContain("size: Size.Medium");
  await expect.poll(settings).not.toContain("height: 420");

  // The lower edge is dragged like a picture's.
  await expect.poll(share).toBe(50);
  const handle = page.getByRole("slider", { name: "Height" });
  // The canvas draws the handles anew after an undo: take hold of it once it stands still.
  let at = { x: 0, y: 0, width: 0, height: 0 };
  await expect(async () => {
    const before = await handle.boundingBox();
    await page.waitForTimeout(120);
    at = (await handle.boundingBox())!;
    expect(at).not.toBeNull();
    expect(at).toEqual(before);
  }).toPass();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2, at.y - 60, { steps: 4 });
  await shot(page, "9-drag-height");
  await page.mouse.up();
  await expect.poll(settings).toMatch(/height: \d+0\b/);
  await expect.poll(settings).not.toContain("Size.Medium");
});

test("the height follows every press and drag, also while the canvas catches up", async ({ page }) => {
  const height = async (): Promise<number> => Number(/PdfView#instruction\([^)]*\bheight: (\d+)/.exec(await text(page))?.[1] ?? NaN);
  // The app for the canvas takes a second to arrive after each edit, as on a slow computer.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage as (...a: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
      const build = (a[0] as { method?: string }).method === "build";
      setTimeout(() => post.apply(this, a), build ? 1000 : 0);
    } as typeof Worker.prototype.postMessage;
  });
  await page.goto("/?example=work_instructions");
  await page.getByRole("tree").getByText("PDF viewer #instruction", { exact: true }).click();
  const handle = page.getByRole("slider", { name: "Height" });
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(height).toBeGreaterThan(400);
  const first = await height();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowUp");
  await expect.poll(height).toBe(first - 100);

  // The canvas still shows an older height, and the edge can be taken hold of all the same.
  const at = (await handle.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2, at.y - 150, { steps: 4 });
  await page.mouse.up();
  await expect.poll(height).not.toBe(first - 100);
  expect((await height()) % 10).toBe(0);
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
