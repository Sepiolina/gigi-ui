import { expect, test } from "@playwright/test";

// Amendment A-40: triggers and conditions in plain words (Event Sheet, diagrams), and one
// Timeline for the preview's log and trace, where every row jumps to its source.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
test.use({ viewport: { width: 1366, height: 768 } });

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("the Event Sheet reads triggers and conditions as sentences, with the code on hover", async ({ page }) => {
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  const tabs = sheet.getByRole("tablist", { name: "Event scope" });

  await tabs.getByRole("tab", { name: /^Login/ }).click();
  const login = sheet.getByRole("listitem", { name: /on sign_in\.click/ });
  const trigger = login.getByRole("button", { name: "Trigger: sign_in.click" });
  await expect(trigger).toHaveText("When the sign in button is pressed");
  await expect(trigger).toHaveAttribute("title", /^sign_in\.click/);
  // A sub-event reads "If …" (A-47).
  await expect(login.getByRole("button", { name: 'Condition: local.badge == ""' })).toHaveText("If the badge is empty");

  await tabs.getByRole("tab", { name: /^ShopFloor/ }).click();
  const scan = sheet.getByRole("listitem", { name: /on scanner\.scan\(code\)/ });
  await expect(scan.getByRole("button", { name: /^Trigger:/ })).toHaveText("When the scanner reads a code");
  await expect(scan.getByRole("button", { name: "Condition: global.operator_id is Some(op)" })).toHaveText("if the operator id is set");
  await expect(scan.getByRole("button", { name: "Condition: global.line_id is Some(line)" })).toHaveText("and the line id is set");
  const tick = sheet.getByRole("listitem", { name: /on refresh\.tick/ });
  await expect(tick.getByRole("button", { name: /^Trigger:/ })).toHaveText("Every time the refresh timer ticks");
  if (shots) await page.screenshot({ path: `${shots}/1-sheet-words.png` });

  // Clicking offers the other triggers; the code is one more click away.
  await scan.getByRole("button", { name: /^Trigger:/ }).click();
  await sheet.getByRole("dialog", { name: "When should this happen?" }).getByRole("button", { name: "Write it as code" }).click();
  await expect(sheet.getByRole("textbox", { name: "Trigger" })).toHaveValue("scanner.scan(code)");
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("dialog")).toHaveCount(0);

  await tabs.getByRole("tab", { name: /^App/ }).click();
  const keys = sheet.getByRole("listitem", { name: /on app_keys\.hotkey/ });
  await expect(keys.getByRole("button", { name: /^Trigger:/ })).toHaveText("When a key is pressed");
  await expect(keys.getByRole("button", { name: "Condition: key == Key.F12" })).toHaveText("if the key is F12");
});

test("diagrams name a key press by its key", async ({ page }) => {
  await page.getByRole("tab", { name: "Diagrams" }).click();
  // The app map: the F12 event's box takes its key from the event's condition.
  const pane = page.getByRole("region", { name: "Diagrams" });
  await expect(pane.getByRole("button", { name: "Trigger: When F12 is pressed" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Diagram list" }).getByRole("button", { name: /When the sign in button is pressed/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/4-diagram-words.png` });
});

test("the Timeline shows the log, adds the engine's rows on request, and a row jumps to its event", async ({ page }) => {
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  const timeline = page.getByTestId("timeline");
  // Log lines only: no engine rows until asked for.
  await expect(timeline.locator('[data-category="app"]').first()).toBeVisible();
  await expect(timeline.locator("li.row.engine")).toHaveCount(0);
  await page.getByLabel("Show engine details").check();
  await expect(timeline.locator('li.row.engine[data-kind="trigger"]').first()).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/2-timeline-engine.png` });
  await page.getByLabel("Show engine details").uncheck();
  if (shots) await page.screenshot({ path: `${shots}/3-timeline.png` });

  // The app's own line was written by the sign-in event; its row opens that event.
  await timeline.locator('[data-category="app"]').first().getByRole("button").click();
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await expect(sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^Login/ })).toHaveAttribute("aria-selected", "true");
  await expect(sheet.getByRole("listitem", { name: /on sign_in\.click/ })).toHaveClass(/selected/);
});
