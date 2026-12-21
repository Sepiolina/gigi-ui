import { expect, test, type Page } from "@playwright/test";

// Amendment A-41: a smoother authoring loop. Edits reach the running preview on the same
// screen, ▶ runs one event from the Event Sheet, and diagrams fit the window and open the
// Event Sheet row of a box.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
test.use({ viewport: { width: 1366, height: 768 } });

const station = (page: Page) => page.getByTestId("preview-station");

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("an edit in the sheet reaches the running app, and ▶ runs one event there", async ({ page }) => {
  // Sign in so the preview is on the second screen.
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(station(page)).toHaveText("ShopFloor");

  // Change what a scan shows, in the Event Sheet.
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^ShopFloor/ }).click();
  const scan = sheet.getByRole("listitem", { name: /on scanner\.scan\(code\)/ });
  await scan.getByRole("button", { name: "Action: set local.message = r.message" }).click();
  await scan.getByRole("button", { name: "Write it as code" }).click();
  await scan.getByRole("textbox", { name: "Action" }).fill('set local.message = "Checked: {r.message}"');
  await page.keyboard.press("Enter");
  await expect(scan.getByRole("button", { name: 'Action: set local.message = "Checked: {r.message}"' })).toBeVisible();

  // ▶ asks for the scanned code, then runs the event in the preview.
  await scan.getByRole("button", { name: "Run this event in the preview" }).click();
  const form = scan.getByRole("form", { name: "Run this event" });
  await form.getByRole("textbox").fill("SN-001");
  if (shots) await page.screenshot({ path: `${shots}/1-run-event.png` });
  await form.getByRole("button", { name: "Run" }).click();

  // The preview shows, still on the same screen, with the edit in place.
  await expect(page.getByRole("tab", { name: "Preview" })).toHaveAttribute("aria-selected", "true");
  await expect(station(page)).toHaveText("ShopFloor");
  await expect(app.getByText("Checked: PASS — Good unit")).toBeVisible();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  const timeline = page.getByTestId("timeline");
  await expect(timeline.getByText("Edits applied")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/2-edit-applied.png` });
});

test("▶ explains why an event did not run", async ({ page }) => {
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^App/ }).click();
  const keys = sheet.getByRole("listitem", { name: /on app_keys\.hotkey/ });
  await keys.getByRole("button", { name: "Run this event in the preview" }).click();
  // The key comes from the event's condition.
  const form = keys.getByRole("form", { name: "Run this event" });
  await expect(form.getByRole("textbox")).toHaveValue("F12");
  await form.getByRole("textbox").fill("F1");
  await form.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText("It did not run: its conditions are not met.")).toBeVisible();
  await expect(station(page)).toHaveText("Login");
});

test("a diagram opens fitted to the window, and a box opens its Event Sheet row", async ({ page }) => {
  await page.getByRole("tab", { name: "Diagrams" }).click();
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  await list.getByRole("combobox").selectOption("ShopFloor");
  await list.getByRole("button", { name: /When the scanner reads a code/ }).click();
  const viewport = pane.locator(".dg-viewport");
  const svg = pane.locator("svg.dg-svg");
  await expect(svg).toBeVisible();
  // The whole flowchart is in view: no scrolling needed.
  await expect
    .poll(async () => {
      const v = await viewport.boundingBox();
      const s = await svg.boundingBox();
      return !!v && !!s && s.height <= v.height && s.width <= v.width;
    })
    .toBe(true);
  if (shots) await page.screenshot({ path: `${shots}/3-diagram-fit.png` });

  // Select a box: the details bar offers its Event Sheet row; double-click opens it.
  const step = pane.getByRole("button", { name: 'Action: Set message to "Submitting {code}…"' });
  await step.click();
  await expect(pane.getByRole("button", { name: "Open in Event Sheet" })).toBeVisible();
  await step.dblclick();
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await expect(sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^ShopFloor/ })).toHaveAttribute("aria-selected", "true");
  await expect(sheet.getByRole("listitem", { name: /on scanner\.scan\(code\)/ })).toHaveClass(/selected/);
});
