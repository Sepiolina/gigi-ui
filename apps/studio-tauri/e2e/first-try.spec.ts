import { expect, test, type Page } from "@playwright/test";

// Amendment A-53: somebody who has never seen Studio makes a working app by clicking only where
// the blue ring is.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
// Studio as it is the first time: the app plays in its own window (A-71).
test.use({ viewport: { width: 1366, height: 768 }, storageState: { cookies: [], origins: [] } });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  // The ring looks for its place a few times a second; wait until it stays put.
  const ring = page.locator(".spotlight");
  for (let last = "", now = "-"; last !== now; ) {
    last = now;
    await page.waitForTimeout(400);
    now = (await ring.count()) ? JSON.stringify(await ring.boundingBox()) : "";
  }
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
  await page.screenshot({ path: `${shots}/${name}.png` });
}

/** Clicks the middle of the ring, once it is around `target`. Nothing else tells the test where to click. */
async function clickRing(page: Page, target: string): Promise<void> {
  const ring = page.locator(".spotlight");
  const middle = async (): Promise<{ x: number; y: number }> => {
    const b = await ring.boundingBox();
    return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : { x: -1, y: -1 };
  };
  await expect
    .poll(async () => {
      const at = await middle();
      return page.evaluate(({ x, y, sel }) => !!document.elementFromPoint(x, y)?.closest(sel), { ...at, sel: target });
    })
    .toBe(true);
  const at = await middle();
  await page.mouse.click(at.x, at.y);
}

test("a first app, made by following the ring", async ({ page }) => {
  await page.goto("/?example=welcome");
  await expect(page.getByRole("heading", { name: "Make an app for your factory floor" })).toBeVisible();
  await shot(page, "1-welcome");
  await page.getByRole("button", { name: "Make your first app" }).click();
  const guide = page.getByRole("complementary", { name: "Make your first app" });
  await expect(guide).toBeVisible();
  await expect(page.getByRole("heading", { name: "What goes on this screen?" })).toBeVisible();
  await shot(page, "2-empty-screen");

  await clickRing(page, '[data-tour="piece-Button"]');
  await expect.poll(() => text(page)).toContain('Button#button(text: "Button", span: 4)');

  await clickRing(page, '[data-tour="quick-words"]');
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Say hello");
  await shot(page, "3-quick-bar");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toContain('text: "Say hello"');

  await clickRing(page, '[data-tour="quick-event"]');
  await clickRing(page, '[role="option"][title^="toast.info"]');
  await expect(page.getByPlaceholder("Type the words")).toBeFocused();
  await page.keyboard.type("Hello!");
  await shot(page, "4-what-happens");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toMatch(/on button\.click \{\s*toast\.info\("Hello!"\)/);

  const opened = page.waitForEvent("popup");
  await clickRing(page, '[data-tour="play"]');
  const app = await opened;
  await app.getByRole("button", { name: "Say hello" }).click();
  await expect(app.getByText("Hello!")).toBeVisible();
  if (shots) await app.screenshot({ path: `${shots}/6-its-own-window.png` });

  await clickRing(page, '[data-tour="save"]');
  await expect(guide.getByText(/You made an app!/)).toBeVisible();
  await expect(page.locator(".spotlight")).toHaveCount(0);
  await shot(page, "5-it-works");
  await guide.getByRole("button", { name: "Finish" }).click();
  await expect(guide).toBeHidden();
  await expect(page.getByRole("button", { name: /^Problems: / }).or(page.getByRole("tab", { name: /^Problems/ })).first()).toBeVisible();
});

test("a ready-made screen works right away, and its events are there to read", async ({ page }) => {
  await page.goto("/?example=welcome");
  await page.getByRole("region", { name: "Start from a screen" }).getByRole("button", { name: /^Counter/ }).click();
  await expect(page.locator(".frame").getByText("Count the parts")).toBeVisible();
  // The sheet opens on the screen that has events, not on the empty "App" page.
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("region", { name: "Event Sheet" }).getByRole("listitem", { name: /on add_one\.click/ })).toBeVisible();
  const [app] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Play", exact: true }).click()]);
  await app.getByRole("button", { name: "Add one" }).click();
  await app.getByRole("button", { name: "Add one" }).click();
  await expect(app.getByRole("status").filter({ hasText: /^2$/ })).toBeVisible();
  if (shots) await app.screenshot({ path: `${shots}/7-counter.png` });
});

test("the quick bar never covers another widget", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  const widgets = page.locator(".frame [data-widget-id]:not([data-widget-kind='Grid'])");
  const n = await widgets.count();
  expect(n).toBeGreaterThan(3);
  for (let i = 0; i < n; i++) {
    // A real click: it fails if the bar of the widget picked before lies on top.
    await widgets.nth(i).click({ position: { x: 8, y: 8 }, timeout: 3000 });
    await expect(page.locator(".quick-bar")).toBeVisible();
  }
});
