import { expect, test, type Locator, type Page } from "@playwright/test";

// Amendment A-45: fixes from trying the first preview release — a top bar that never overlaps,
// conditions picked from a list in words, panning the layout canvas, Row and Column, and visual
// setting controls in the Inspector.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

async function box(l: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await l.boundingBox();
  if (!b) throw new Error("not visible");
  return b;
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

async function longName(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.querySelector(".doc-title .doc-name");
    if (el) el.textContent = "line_7_final_assembly_station_with_a_very_long_project_name_v2";
  });
}

for (const width of [1100, 1366, 1536]) {
  test(`the top bar keeps every control clickable with a long name at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await longName(page);
    const bar = page.getByRole("banner").first();
    const title = bar.locator(".doc-title");
    const controls = [
      bar.getByRole("group", { name: "File" }),
      bar.getByRole("tablist").first(),
      bar.getByRole("button", { name: "Publish…" }),
    ];
    const t = await box(title);
    const barBox = await box(bar);
    for (const c of controls) {
      const b = await box(c);
      expect(overlaps(t, b), "the name runs under a control").toBe(false);
      // Everything stays on the one bar.
      expect(b.y).toBeGreaterThanOrEqual(barBox.y - 1);
      expect(b.y + b.height).toBeLessThanOrEqual(barBox.y + barBox.height + 1);
    }
    await expect(bar.getByRole("button", { name: "Publish…" })).toBeEnabled();
    if (shots && width === 1100) await page.screenshot({ path: `${shots}/1-top-bar-long-name.png`, clip: { x: 0, y: 0, width, height: 120 } });
  });
}

test("+ condition explains itself and offers conditions in words", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^ShopFloor/ }).click();
  const scan = sheet.getByRole("listitem", { name: /on scanner\.scan\(code\)/ });
  await scan.hover();
  await scan.getByRole("button", { name: "+ condition" }).first().click();
  const picker = sheet.getByRole("dialog", { name: "Add a condition" });
  await expect(picker.getByText(/decides whether this row's actions run/)).toBeVisible();
  await expect(picker.getByText("What the trigger gives")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/2-condition-picker.png` });

  // A condition with a blank opens in the text field, cursor on the blank, with examples below.
  await picker.getByRole("searchbox").fill("starts with");
  await picker.getByRole("option", { name: /If the code starts with/ }).click();
  const field = sheet.getByRole("textbox", { name: "New condition" });
  await expect(field).toHaveValue('starts_with(code, "")');
  await expect(sheet.getByText(/Combine with/)).toBeVisible();
  await page.keyboard.type("SN");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toContain('starts_with(code, "SN")');
});

test("the layout canvas pans by dragging, with the pan tool, Space or the empty stage", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  const stage = canvas.getByRole("application", { name: "Canvas" });
  await canvas.getByRole("button", { name: "Zoom in" }).click();
  await canvas.getByRole("button", { name: "Zoom in" }).click();
  await canvas.getByRole("button", { name: "Pan" }).click();
  await expect(canvas.getByRole("button", { name: "Pan" })).toHaveAttribute("aria-pressed", "true");
  const scroll = () => stage.evaluate((el) => ({ x: el.scrollLeft, y: el.scrollTop }));
  const before = await scroll();
  const text = await page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
  const s = await box(stage);
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2 - 150, s.y + s.height / 2 - 120, { steps: 6 });
  await page.mouse.up();
  const after = await scroll();
  expect(after.x).toBeGreaterThan(before.x + 50);
  expect(after.y).toBeGreaterThan(before.y + 50);
  // Panning over widgets did not move any of them.
  expect(await page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toBe(text);
});

test("Row and Column are in the widget list; settings are buttons that preview their value", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  await canvas.getByRole("button", { name: "Widgets" }).click();
  const widgets = page.getByRole("navigation", { name: "Widgets" });
  await expect(widgets.getByRole("button", { name: "Row", exact: true })).toBeVisible();
  await expect(widgets.getByRole("button", { name: "Column", exact: true })).toBeVisible();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const variant = inspector.getByRole("radiogroup", { name: "Choose variant" });
  await expect(variant.getByRole("radio")).toHaveText(["Primary", "Secondary", "Ghost", "Danger"]);
  if (shots) await page.screenshot({ path: `${shots}/3-row-column-and-style-buttons.png` });
  await widgets.getByRole("button", { name: "Row", exact: true }).click();
  await expect(inspector.getByRole("radiogroup", { name: "Choose direction" }).getByRole("radio", { name: "Side by side" })).toHaveAttribute("aria-checked", "true");
  await expect(inspector.getByRole("radiogroup", { name: "Choose gap" }).getByRole("radio", { name: "12" })).toHaveAttribute("aria-checked", "true");
  if (shots) await page.screenshot({ path: `${shots}/4-row-settings.png` });
});
