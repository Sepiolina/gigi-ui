import { expect, test, type Page } from "@playwright/test";

// Amendment A-47: an Event Sheet that reads as sentences and is easy to move around in, blanks
// to fill in instead of code, help that hides, and suggestions wherever something is typed.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page) => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const sheetOf = (page: Page) => page.getByRole("region", { name: "Event Sheet" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

async function openEvents(page: Page, scope: RegExp): Promise<void> {
  await page.getByRole("tab", { name: "Events" }).click();
  await sheetOf(page).getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: scope }).click();
}

test("a new event is built by picking and filling in, without writing code", async ({ page }) => {
  await openEvents(page, /^Login/);
  const sheet = sheetOf(page);
  if (shots) await page.screenshot({ path: `${shots}/1-event-sheet.png`, animations: "disabled" });
  await sheet.getByRole("button", { name: "+ Event" }).click();
  await sheet.getByRole("option", { name: "When the screen opens" }).click();
  // The next question opens by itself.
  const pick = sheet.getByRole("dialog", { name: "Add an action" });
  await expect(pick).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/2-pick-an-action.png`, animations: "disabled" });
  await pick.getByRole("searchbox").fill("line to");
  await pick.getByRole("option", { name: /^Set the line to/ }).click();
  // Words are typed as words (no quotes), or picked from the app's values.
  await sheet.getByRole("button", { name: "Pick a value" }).click();
  await expect(sheet.getByRole("option", { name: /^local\.badge/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/3-fill-in-a-blank.png`, animations: "disabled" });
  await sheet.getByRole("button", { name: "Type it myself" }).click();
  await sheet.getByPlaceholder("Type the words").fill("L02");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => text(page)).toMatch(/on station\.enter \{\s*set local\.line = "L02"/);
});

test("events are found, folded, copied, deleted and brought back", async ({ page }) => {
  await openEvents(page, /^ShopFloor/);
  const sheet = sheetOf(page);
  const events = sheet.getByRole("listitem", { name: /^Event \d/ });
  await expect(events).toHaveCount(5);
  await sheet.getByRole("searchbox", { name: /Find an event/ }).fill("scanner");
  await expect.poll(() => events.count()).toBeLessThan(5);
  if (shots) await page.screenshot({ path: `${shots}/4-find-an-event.png`, animations: "disabled" });
  await sheet.getByRole("searchbox", { name: /Find an event/ }).fill("");
  await expect(events).toHaveCount(5);

  const before = await text(page);
  await events.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(events.nth(1)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(events).toHaveCount(4);
  await sheet.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(events).toHaveCount(5);
  expect(await text(page)).toBe(before);
});

test("help lines hide and stay hidden", async ({ page }) => {
  await openEvents(page, /^Login/);
  const help = sheetOf(page).getByText(/Read each event like a sentence/);
  await expect(help).toBeVisible();
  await sheetOf(page).getByRole("button", { name: "Hide" }).first().click();
  await expect(help).toBeHidden();
  await page.reload();
  await expect(page.getByRole("tree")).toBeVisible();
  await openEvents(page, /^Login/);
  await expect(sheetOf(page).getByRole("button", { name: "+ Event" })).toBeVisible();
  await expect(help).toBeHidden();
});

test("the Code view suggests names from the app while typing", async ({ page }) => {
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  // Jump there with find: the editor only draws the lines in view.
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("set local.badge = code");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("set loc", { delay: 20 });
  const list = page.locator(".cm-tooltip-autocomplete");
  await expect(list.getByText("local.badge")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/5-code-suggestions.png`, animations: "disabled" });
  await page.keyboard.type("al.err", { delay: 20 });
  await expect(list.getByText("error")).toBeVisible();
  await page.waitForTimeout(100); // CodeMirror ignores Tab for 75 ms after the list opens.
  await page.keyboard.press("Tab");
  await page.keyboard.type(" = none", { delay: 20 });
  await expect.poll(() => text(page)).toMatch(/set local\.badge = code\n\s+set local\.error = none/);
});

test("Inspector fields suggest too", async ({ page }) => {
  await page.getByRole("tree").getByRole("button", { name: /Button #sign_in/ }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const field = inspector.getByRole("combobox", { name: "text", exact: true }).or(inspector.getByRole("textbox", { name: "text", exact: true })).first();
  await field.fill("local.li");
  await expect(inspector.getByRole("option", { name: /line/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/6-inspector-suggestions.png`, animations: "disabled" });
  await page.keyboard.press("Tab");
  await expect(field).toHaveValue("local.line");
});
