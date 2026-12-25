import { expect, test, type Page } from "@playwright/test";
import { atRest } from "./bars.js";

/** Picture buttons, icons, own colours and corners (A-70). `PR_SCREENSHOTS=<dir>` keeps the screens. */
const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  await atRest(page);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

test("parts are taken by pressing their pictures", async ({ page }) => {
  await page.goto("/?example=part_picker");
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const bolt = app.getByRole("button", { name: "Bolt M8" });
  await expect(bolt.locator("img")).toBeVisible();
  expect(await bolt.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  // Two next to each other: a width left out is not taken from the box around them.
  const [a, b] = [(await bolt.boundingBox())!, (await app.getByRole("button", { name: "Nut M8" }).boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(Math.abs(a.width - b.width)).toBeLessThan(2);

  await bolt.click();
  await app.getByRole("button", { name: "Washer" }).click();
  await expect(app.getByRole("img", { name: "The last part" })).toBeVisible();
  await shot(page, "1-running-app");
  await app.getByRole("button", { name: "Start again" }).click();
  await expect(app.getByText("Nothing yet")).toBeVisible();
});

test("a picture button, from the list of widgets to the running app", async ({ page }) => {
  await page.goto("/?example=torque_log");
  await expect(page.locator(".frame .gembarq-root")).toBeVisible();
  await page.getByRole("button", { name: "Widgets" }).first().click();
  await page.getByRole("navigation", { name: "Widgets" }).getByRole("button", { name: /^Picture button/ }).click();
  await expect.poll(() => text(page)).toContain('picture: ""');

  const bar = page.getByRole("toolbar", { name: /Change this button/ });
  await bar.getByRole("button", { name: /Choose a picture/ }).click();
  await page.locator('.asset-panel input[type="file"]').setInputFiles("../../examples/part_picker/assets/parts/bolt.svg");
  await expect.poll(() => text(page)).toContain('picture: "bolt.svg"');
  await expect(page.locator(".frame .gembarq-btn img")).toBeVisible();
  await shot(page, "2-picture-chosen");

  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.getByText(/^Style \(/).click();
  await inspector.getByRole("radio", { name: "Whole button" }).click();
  await expect(page.locator('.frame .gembarq-btn[data-at="fill"]')).toBeVisible();

  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(page.frameLocator('iframe[title="Live preview"]').locator(".gembarq-btn img")).toBeVisible();
});

test("an icon, a colour of one's own, and the look of the whole app", async ({ page }) => {
  await page.goto("/?example=part_picker");
  await page.locator(".frame").getByText("Tap a part").click();
  const bar = page.getByRole("toolbar", { name: /Change this box/ });
  await bar.getByRole("button", { name: "Choose an icon" }).click();
  await page.getByLabel("Find an icon").fill("tru");
  await page.getByRole("radio", { name: "Truck" }).click();
  await expect.poll(() => text(page)).toContain('icon: "truck"');
  await bar.getByRole("button", { name: "Choose an icon" }).click();
  await shot(page, "3-icons");
  await page.keyboard.press("Escape");
  await bar.getByRole("button", { name: "Colour" }).click();
  await shot(page, "4-own-colour");
  await page.getByRole("radiogroup", { name: "Your own colour" }).getByRole("radio", { name: "Sky blue" }).click();
  await expect(page.locator('.frame .gembarq-panel[data-tone="own"]').first()).toContainText("Tap a part");

  await page.getByRole("button", { name: "Look", exact: true }).click();
  const look = page.locator(".look-panel");
  await look.getByRole("radiogroup", { name: "Main colour" }).getByRole("radio", { name: "Pink" }).click();
  await expect.poll(() => text(page)).toContain('color = "#db2777"');
  await look.getByRole("radio", { name: "Square" }).click();
  await expect.poll(() => text(page)).toContain('corners = "square"');
  await expect.poll(() => page.locator(".frame .gembarq-root").evaluate((e) => getComputedStyle(e).getPropertyValue("--gembarq-radius").trim())).toBe("0px");
  await shot(page, "5-look-of-the-app");
});
