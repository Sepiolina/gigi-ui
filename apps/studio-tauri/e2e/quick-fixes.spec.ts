import { expect, test, type Page } from "@playwright/test";

// Amendment A-32: Studio quick fixes (undo everywhere, named trace with links, field form,
// Event Sheet tabs and plain words, canvas zoom, Design view first, unsaved-changes dialog).

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1366, height: 768 } });

function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("opens in Design view; the canvas zooms; Ctrl+Z undoes a canvas edit", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Code below" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Text view" })).toBeHidden();
  // The file name is not cut off.
  await expect(page.locator(".doc-name")).toHaveText("mes_station_rest");
  if (shots) await page.screenshot({ path: `${shots}/design-view.png` });

  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  const zoom = canvas.getByRole("group", { name: "Zoom" });
  await expect(zoom.getByRole("button", { name: /^Zoom \d+%$/ })).toContainText("Fit");
  await zoom.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom.getByRole("button", { name: /^Zoom \d+%$/ })).not.toContainText("Fit");
  await canvas.getByRole("application", { name: "Canvas" }).focus();
  await page.keyboard.press("ControlOrMeta+0");
  await expect(zoom.getByRole("button", { name: /^Zoom \d+%$/ })).toContainText("Fit");

  // Add a widget from the palette, then undo it from the canvas with the keyboard.
  const before = await docText(page);
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await canvas.getByRole("button", { name: "Widgets" }).click();
  await page.getByRole("navigation", { name: "Widgets" }).getByRole("button", { name: "Text", exact: true }).click();
  await expect.poll(() => docText(page)).not.toBe(before);
  await canvas.getByRole("application", { name: "Canvas" }).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => docText(page)).toBe(before);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => docText(page)).not.toBe(before);
});

test("Event Sheet tabs, plain-language actions and the field form", async ({ page }) => {
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  const tabs = sheet.getByRole("tablist", { name: "Event scope" });
  await expect(tabs.getByRole("tab", { name: /^App/ })).toHaveAttribute("aria-selected", "true");
  // The F12 handler reads in words; the code is one click away.
  await expect(sheet.getByRole("button", { name: "Action: goto Login" })).toHaveText("Go to the Login screen");
  await sheet.getByRole("button", { name: "More for this event" }).click();
  await expect(sheet.getByRole("radio", { name: "Ignore it" })).toBeChecked();
  await page.keyboard.press("Escape");
  await tabs.getByRole("tab", { name: /^ShopFloor/ }).click();
  await expect(tabs.getByRole("tab", { name: /^ShopFloor/ })).toHaveAttribute("aria-selected", "true");
  if (shots) await page.screenshot({ path: `${shots}/event-sheet.png` });

  // The global field form: a type dropdown with a matching starting value.
  await page.getByRole("tab", { name: "Layout" }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  // The + on the Global state heading opens the form in the Inspector (A-39).
  await page.getByRole("tree").getByRole("button", { name: "Add an app value" }).click();
  await inspector.getByLabel("Field name").fill("shift_no");
  await inspector.getByLabel("Field type").selectOption("Int");
  await expect(inspector.getByLabel("Initial value")).toHaveValue("0");
  await inspector.getByLabel("Only some can change it").check();
  await inspector.getByLabel("Login").check();
  if (shots) await inspector.screenshot({ path: `${shots}/field-form.png` });
  await inspector.getByRole("button", { name: "Add field" }).click();
  await expect.poll(() => docText(page)).toContain("shift_no: Int = 0 writable_by [Login]");
});

test("the preview trace shows names and a row jumps to its handler", async ({ page }) => {
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  await page.getByLabel("Show engine details").check();
  const trace = page.getByTestId("timeline");
  await expect(trace).toBeVisible();
  const enter = trace.getByRole("button", { name: "station(Login).enter" });
  await expect(enter).toBeVisible();
  // Typing in the badge field is traced by name, not by number.
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByLabel("Badge").fill("1234");
  await expect(trace.getByText("badge.changed").first()).toBeVisible();
  await expect(trace.getByText(/widget#\d/)).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/trace.png` });

  // A scan from the simulator: its row jumps to the handler that ran, on the Login sheet.
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  const scan = trace.getByRole("button", { name: "badge_scanner.scan" }).first();
  await expect(scan).toBeVisible();
  await scan.click();
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  const tabs = sheet.getByRole("tablist", { name: "Event scope" });
  await expect(tabs.getByRole("tab", { name: /^Login/ })).toHaveAttribute("aria-selected", "true");
  await expect(sheet.getByRole("listitem", { name: /on badge_scanner\.scan/ })).toHaveClass(/selected/);
  // The trace stays open below, so the next row is one click away.
  await expect(trace).toBeVisible();

  // A row with no handler (Login has no station.enter) shows the thing it names.
  await enter.click();
  await expect(page.getByRole("tab", { name: "Layout" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("complementary", { name: "Inspector" }).getByRole("heading", { level: 3 })).toHaveText("station Login");
});

test("leaving unsaved changes asks Save / Don't save / Cancel", async ({ page }) => {
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  const prop = page.getByRole("textbox", { name: "text", exact: true });
  await prop.fill('"Go"');
  await prop.press("Enter");
  await expect(page.getByLabel("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "File" }).click();
  await page.getByRole("menuitem", { name: /^Open…/ }).click();
  const ask = page.getByRole("alertdialog", { name: "Save changes to mes_station_rest.gembarq?" });
  await expect(ask).toBeVisible();
  await expect(ask.getByRole("button", { name: "Save changes", exact: true })).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/unsaved.png` });
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  await expect(page.getByLabel("Unsaved changes")).toBeVisible();
});
