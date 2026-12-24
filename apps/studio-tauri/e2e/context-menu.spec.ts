import { expect, test, type Page } from "@playwright/test";

// Amendment A-67: a right-click shows what can be done with a thing, wherever it is shown.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const settled = (page: Page): Promise<void> => page.evaluate(async () => void (await window.__gembarqStudio?.store?.settled()));
/** The canvas shows the text as it is now. */
const live = async (page: Page): Promise<void> => {
  await settled(page);
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
};
const row = (page: Page, name: string) => page.getByRole("menu").getByRole("menuitem", { name });

test("a piece on the canvas is copied, moved and removed from its menu", async ({ page }) => {
  await page.goto("/?example=rest_orders");
  await live(page);
  const frame = page.locator(".frame");
  const wide = (await frame.boundingBox())!.width;
  await frame.getByRole("searchbox").or(frame.getByRole("textbox")).first().click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Text box #search" });
  await expect(menu).toBeVisible();
  await expect(page.locator(".sel-label")).toHaveText("Text box #search");
  await expect(row(page, "When Enter is pressed…")).toBeFocused();
  await shot(page, "canvas");
  // The Inspector stays shut, so the screen does not slide away under the menu.
  expect((await frame.boundingBox())!.width).toBe(wide);

  // The copy has a name and a value of its own, and is the piece picked now.
  await row(page, "Make a copy").click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".sel-label")).toHaveText("Text box #search2");
  await settled(page);
  expect(await text(page)).toMatch(/TextInput#search2\([^)]*bind: local\.search2/);
  expect(await text(page)).toContain('search2: String = ""');

  // The menu key opens it for the picked piece; one Undo takes the whole copy back.
  await live(page);
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "Text box #search2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("application", { name: "Canvas" })).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect.poll(() => text(page)).not.toContain("search2");
  await expect(page.locator(".sel-label")).toHaveCount(0);

  // Ctrl+D does the same, and the menu takes it away again.
  await live(page);
  await page.locator(".frame button").first().click();
  await page.keyboard.press("Control+d");
  await expect(page.locator(".sel-label")).toHaveText("Button #new_order2");
  await live(page);
  await page.keyboard.press("Shift+F10");
  await row(page, "Remove it").click();
  await expect.poll(() => text(page)).not.toContain("new_order2");

  // Where there is no piece, it is about the screen.
  await live(page);
  const stage = (await page.locator(".stage").boundingBox())!;
  await page.mouse.click(stage.x + stage.width - 10, stage.y + stage.height - 20, { button: "right" });
  await expect(page.getByRole("menu", { name: "Orders" })).toBeVisible();
  const box = (await page.getByRole("menu").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  await row(page, "Add a widget…").click();
  await expect(page.getByRole("tab", { name: "Widgets" })).toHaveAttribute("aria-selected", "true");
});

test("the outline renames and deletes from its menu, with a way back", async ({ page }) => {
  await page.goto("/?example=rest_orders");
  await live(page);
  const tree = page.getByRole("tree");
  await tree.getByRole("button", { name: /^search text/ }).click({ button: "right" });
  await shot(page, "outline");
  await row(page, "Rename…").click();
  const name = page.getByRole("textbox", { name: "New name" });
  await expect(name).toBeFocused();
  await page.keyboard.type("look_for");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toContain("bind: local.look_for");

  const before = await text(page);
  await tree.getByRole("button", { name: /^problem/ }).first().click({ button: "right" });
  await row(page, "Delete").click();
  await expect.poll(() => text(page)).not.toBe(before);
  await page.getByRole("status").filter({ hasText: "Deleted problem." }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => text(page)).toBe(before);

  // A text box keeps the browser's own menu, with Paste in it.
  await page.getByRole("searchbox", { name: "Filter outline" }).click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("events and their steps have menus in the Event Sheet", async ({ page }) => {
  await page.goto("/?example=rest_orders");
  await page.getByRole("tab", { name: /^Events/ }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  const event = sheet.getByRole("listitem", { name: /on search\.changed/ });
  const steps = event.locator(".action");
  await expect(steps).toHaveCount(2);

  await steps.first().click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Set the page to 1" })).toBeVisible();
  await expect(row(page, "Move up")).toBeDisabled();
  await shot(page, "step");
  await row(page, "Move down").click();
  await expect(steps.last()).toContainText("Set the page to");
  await steps.last().click({ button: "right" });
  await row(page, "Make a copy").click();
  await expect(steps).toHaveCount(3);
  await steps.last().click({ button: "right" });
  await row(page, "Delete action").click();
  await expect(steps).toHaveCount(2);
  await steps.last().click({ button: "right" });
  await row(page, "Change…").click();
  await expect(sheet.getByRole("dialog", { name: "Change this action" })).toBeVisible();
  await page.keyboard.press("Escape");

  const count = await sheet.locator(".event").count();
  await event.locator(".event-title").click({ button: "right", position: { x: 8, y: 4 } });
  await shot(page, "event");
  await row(page, "Make a copy").click();
  await expect(sheet.locator(".event")).toHaveCount(count + 1);
  await page.keyboard.press("Shift+F10");
  await row(page, "Fold").click();
  await expect(sheet.locator(".event.folded")).toHaveCount(1);
  await page.keyboard.press("Shift+F10");
  await row(page, "Delete event").click();
  await expect(sheet.locator(".event")).toHaveCount(count);
  await sheet.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(sheet.locator(".event")).toHaveCount(count + 1);
});
