import { expect, test, type Page } from "@playwright/test";

// Amendment A-68: one app in several languages, translated in Studio and tried in Preview.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");

test("translates the texts of an app next to each other", async ({ page }) => {
  await page.goto("/?example=count_boxes");
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /Languages…/ }).click();
  const box = page.getByRole("dialog", { name: "Languages" });
  await expect(box.getByRole("button", { name: /ไทย/ }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(box.getByRole("textbox", { name: "Hold this box", exact: true })).toHaveValue("กักกล่องนี้");
  await expect(box).toContainText("Every text is translated.");
  await shot(page, "translations");

  // Another language starts empty. Enter saves and goes to the next text.
  await box.getByRole("combobox", { name: "Translate it into" }).selectOption("de");
  await expect(box.getByRole("button", { name: /Deutsch/ }).first()).toHaveAttribute("aria-pressed", "true");
  const first = box.getByRole("textbox", { name: "Count boxes", exact: true });
  await first.fill("Kartons zählen");
  await first.press("Enter");
  await expect(box.getByRole("textbox", { name: "Ready for the first box" })).toBeFocused();
  await expect.poll(() => text(page)).toContain('language de {\n  "Count boxes" = "Kartons zählen"\n}');
  // A value the text does not have is refused before it reaches the file.
  await box.getByRole("textbox", { name: "Line {1}", exact: true }).fill("Linie {2}");
  await box.getByRole("textbox", { name: "Line {1}", exact: true }).press("Enter");
  await expect(box.getByRole("alert")).toContainText("There is no {2} in this text");
  await box.getByRole("textbox", { name: "Line {1}", exact: true }).fill("Linie {1}");
  await box.getByRole("textbox", { name: "Line {1}", exact: true }).press("Enter");
  await expect(box.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => text(page)).toContain('"Line {1}" = "Linie {1}"');

  // Words of a server, which the app cannot know.
  await box.getByText(/Words from a server or a file/).click();
  await box.getByRole("textbox", { name: "Word", exact: true }).fill("RELEASED");
  await box.getByRole("textbox", { name: "Its translation" }).fill("freigegeben");
  await box.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => text(page)).toContain('"RELEASED" = "freigegeben"');
  await box.getByRole("checkbox", { name: "Only what is missing" }).check();
  await expect(box.getByRole("textbox", { name: "Count boxes", exact: true })).toHaveCount(0);
  await shot(page, "missing");

  await box.getByRole("button", { name: "Remove Deutsch" }).click();
  await box.getByRole("button", { name: /Remove all 3 translations/ }).click();
  await expect.poll(() => text(page)).not.toContain("language de");
  await box.getByRole("button", { name: "Done" }).click();
  await expect(box).toHaveCount(0);
  // The Inspector of the app says which ones there are.
  await page.getByRole("tree").getByText("Count Boxes", { exact: true }).click();
  await expect(page.locator(".inspector").getByRole("button", { name: "Languages: English, ไทย" })).toBeVisible();
});

test("opens the translations of one piece from its menu", async ({ page }) => {
  await page.goto("/?example=count_boxes");
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  await page.locator('[data-widget-name="hold"]').click({ button: "right" });
  await shot(page, "menu");
  await page.getByRole("menuitem", { name: "Translate…" }).click();
  const box = page.getByRole("dialog", { name: "Languages" });
  await expect(box.getByRole("searchbox", { name: "Find a text" })).toHaveValue("Hold this box");
  // The button, and the popup it opens.
  await expect(box.getByRole("list", { name: "Texts and their translations" }).getByRole("listitem")).toHaveCount(2);
});

test("shows the app in the language the operator picks", async ({ page }) => {
  await page.goto("/?example=count_boxes");
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByRole("button", { name: "Count a good box" }).click();
  await shot(page, "preview-english");
  await app.getByRole("button", { name: "ไทย" }).click();
  await expect(app.getByText("นับกล่องแล้ว")).toBeVisible();
  await expect(app.getByText("1 จาก 40 กล่อง")).toBeVisible();
  // The option is read in Thai and kept in English.
  const pick = app.getByRole("combobox");
  await pick.click();
  await app.getByRole("option", { name: "ฉลากผิด" }).click();
  await expect(pick).toHaveText("ฉลากผิด");
  await expect(pick).toHaveAttribute("data-value", "Wrong label");
  await shot(page, "preview-thai");
  await app.getByRole("button", { name: "กักกล่องนี้" }).click();
  await expect(app.getByRole("alertdialog")).toContainText("ฉลากผิด วางกล่องบนพาเลทสีแดง");
  await shot(page, "popup-thai");
  await app.getByRole("button", { name: "กักไว้", exact: true }).click();
  await expect(app.getByText("กักกล่องไว้หนึ่งกล่อง")).toBeVisible();

  // The simulator changes it too, for an app without the buttons.
  await page.getByRole("combobox", { name: "Language" }).selectOption("en");
  await expect(app.getByText("A box is on hold")).toBeVisible();
});

test("the window fits a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto("/?example=count_boxes");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /Languages…/ }).click();
  const box = page.getByRole("dialog", { name: "Languages" });
  await expect(box.getByRole("button", { name: "Done" })).toBeInViewport();
  const list = (await box.getByRole("list", { name: "Texts and their translations" }).boundingBox())!;
  expect(list.height).toBeGreaterThan(140);
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
});
