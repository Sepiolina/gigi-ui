import { expect, test, type Page } from "@playwright/test";
import { atRest, faults } from "./bars.js";

// Amendment A-69: Studio itself in another language. The app that is open stays as it is written.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

const inThai = async (page: Page): Promise<void> => {
  await page.addInitScript(() => localStorage.setItem("gembarq.studio.language", "th"));
};
const open = async (page: Page, example: string): Promise<void> => {
  await page.goto(`/?example=${example}`);
  await expect(page.getByRole("tree")).toBeVisible();
};
const go = async (page: Page, place: string): Promise<void> => {
  await page.locator(".topbar").getByRole("tab", { name: place, exact: true }).click();
  await atRest(page);
};

test("the welcome screen offers the languages, and Studio keeps the choice", async ({ page }) => {
  await page.goto("/");
  const start = (name: string) => page.getByRole("button", { name });
  await expect(start("Make your first app")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Studio's language" }).getByRole("radio", { name: "ไทย" }).click();
  await expect(start("สร้างแอปแรกของคุณ")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "th");
  await shot(page, "1-welcome");
  await page.reload();
  await expect(start("สร้างแอปแรกของคุณ")).toBeVisible();
  await page.getByRole("radiogroup", { name: "ภาษาของ Studio" }).getByRole("radio", { name: "English" }).click();
  await expect(start("Make your first app")).toBeVisible();
});

test("the language changes around an open app, and its text and undo stay", async ({ page }) => {
  await open(page, "count_boxes");
  await go(page, "Events");
  const sheet = page.locator(".event-sheet");
  await expect(sheet.getByText("When the count good button is pressed")).toBeVisible();
  await page.locator(".project-tree .row .label", { hasText: "good" }).first().click();
  const text = (): Promise<string | undefined> => page.evaluate(() => window.__gembarqStudio?.store?.text);
  const before = await text();

  await page.getByRole("button", { name: "Appearance" }).click();
  const menu = page.getByTestId("studio-language");
  await shot(page, "2-menu-english");
  await menu.getByRole("radio", { name: "ไทย" }).click();
  await expect(sheet.getByText("เมื่อกดปุ่ม count good")).toBeVisible();
  await shot(page, "3-menu-thai");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "เหตุการณ์", exact: true })).toBeVisible();
  expect(await text()).toBe(before);
  await expect(page.getByRole("button", { name: /^เลิกทำ/ })).toBeDisabled();
  await shot(page, "4-events");
});

test("mistakes, the preview and its log are in the language, and the app is not", async ({ page }) => {
  await inThai(page);
  await open(page, "mes_station_rest");
  await go(page, "พรีวิว");
  const app = page.frameLocator("iframe");
  await expect(app.getByRole("button", { name: "Start shift" })).toBeVisible();
  await expect(app.getByTestId("preview-pill")).toHaveText("พรีวิว · เซิร์ฟเวอร์จำลอง");
  await expect(page.getByRole("button", { name: "เปิดหน้าจอ: Login" })).toBeVisible();
  await shot(page, "5-preview");

  await go(page, "โค้ด");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nstation Extra { layout { Text(value: nobody) } }\n");
  await page.getByRole("tab", { name: /^ปัญหา/ }).click();
  const problems = page.locator(".problems");
  await expect(problems.locator(".msg").first()).toHaveText(/[\u0e00-\u0e7f]/);
  await shot(page, "6-problems");
});

test("every bar fits in one row of a small window in Thai", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await inThai(page);
  await open(page, "mes_station_rest");
  expect(await faults(page), "layout").toEqual([]);
  await page.locator(".project-tree .row .label", { hasText: "#sign_in" }).first().click();
  await atRest(page);
  expect(await faults(page), "layout with a picked widget").toEqual([]);
  await shot(page, "7-small-window");
  for (const place of ["เหตุการณ์", "แผนภาพ", "พรีวิว"]) {
    await go(page, place);
    expect(await faults(page), place).toEqual([]);
  }
  await page.getByRole("tab", { name: "ไทม์ไลน์" }).click();
  await atRest(page);
  expect(await faults(page), "timeline").toEqual([]);
});

test("menus and panels have room for their Thai words", async ({ page }) => {
  await inThai(page);
  await open(page, "mes_station_rest");
  for (const name of ["ไฟล์", "วิธีใช้"]) {
    await page.locator(".topbar").getByRole("button", { name, exact: true }).click();
    const menu = page.getByRole("menu").last();
    await expect(menu).toBeVisible();
    const cut = await menu.evaluate((m) => [...m.querySelectorAll('[role="menuitem"]')].filter((r) => r.scrollHeight > r.clientHeight + 1 || r.scrollWidth > r.clientWidth + 1).map((r) => r.textContent));
    expect(cut, name).toEqual([]);
    await page.keyboard.press("Escape");
  }
  await page.locator(".project-tree .row .label", { hasText: "#sign_in" }).first().click();
  await atRest(page);
  await expect(page.locator(".inspector")).toContainText("คุณสมบัติ");
  await shot(page, "8-layout");
  await go(page, "แผนภาพ");
  await page.getByRole("button", { name: /เมื่อกดปุ่ม sign in/ }).last().click();
  await atRest(page);
  await shot(page, "9-diagram");
});
