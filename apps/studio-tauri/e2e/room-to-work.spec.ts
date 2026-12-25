import { expect, test, type Page } from "@playwright/test";

// Amendment A-39: room to work on a small factory monitor. The Inspector opens on demand, the
// widget list shares the left column with the outline, Code is a place of its own, the preview's
// bottom panel starts as a one-line strip, and the file actions live in a File menu.

const shots = process.env["PR_SCREENSHOTS"];
test.use({ viewport: { width: 1366, height: 768 }, ...(shots ? { deviceScaleFactor: 2 } : {}) });

const width = async (page: Page, name: string): Promise<number> =>
  (await page.getByRole("region", { name }).boundingBox())?.width ?? 0;

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("the canvas gets the room until something is picked; the Inspector then stays", async ({ page }) => {
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeHidden();
  // Only the activity bar and the outline sit beside the canvas.
  expect(await width(page, "Layout Canvas")).toBeGreaterThan(1050);
  if (shots) await page.screenshot({ path: `${shots}/1-layout.png` });

  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("Button #sign_in");
  if (shots) await page.screenshot({ path: `${shots}/2-picked.png` });
  // Another pick keeps it open; its header closes it.
  await page.getByRole("button", { name: "Text box #badge" }).click();
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("Text box #badge");
  await page.getByRole("button", { name: "Hide inspector" }).click();
  await expect(inspector).toBeHidden();
});

test("the outline's + buttons open the add forms", async ({ page }) => {
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.getByRole("tree").getByRole("button", { name: "Add a value to ShopFloor" }).click();
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("New value");
  await expect(inspector).toContainText("In ShopFloor");
  if (shots) await page.screenshot({ path: `${shots}/3-add-field.png` });
  await inspector.getByRole("button", { name: "Cancel" }).click();
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("App");
});

test("the widget list takes the outline's place, and Code is a place of its own", async ({ page }) => {
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  const before = await width(page, "Layout Canvas");
  await canvas.getByRole("button", { name: "Widgets" }).click();
  await expect(page.getByRole("navigation", { name: "Widgets" })).toBeVisible();
  await expect(page.getByRole("tree")).toBeHidden();
  // The canvas keeps its width.
  expect(await width(page, "Layout Canvas")).toBe(before);
  if (shots) await page.screenshot({ path: `${shots}/4-widgets.png` });
  // Other places show the outline.
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("tree")).toBeVisible();

  const places = page.getByRole("tablist", { name: "Places" });
  await places.getByRole("tab", { name: "Code" }).click();
  await expect(places.getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Text view" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Code below" })).toBeHidden();
  await places.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("region", { name: "Text view" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Event Sheet" })).toBeVisible();
  // The preview folds the panel, and Code is that panel.
  await places.getByRole("tab", { name: "Preview" }).click();
  await places.getByRole("tab", { name: "Code" }).click();
  await expect(page.getByRole("region", { name: "Text view" })).toBeVisible();
});

test("the preview keeps the height: a one-line strip shows the last log line", async ({ page }) => {
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(page.getByTestId("preview-station")).toHaveText("ShopFloor");
  const strip = page.locator(".preview-strip");
  // The strip shows the newest line at the Log tab's default level (info and up).
  const last = strip.locator(".strip-last");
  await expect(last).toContainText(/Screen opened: ShopFloor|Mes\.items answered 200/);
  await expect(last).not.toContainText("Event finished");
  await expect(page.getByTestId("timeline")).toBeHidden();
  // The mock-API notice is shown once, in the app's frame.
  await expect(app.getByTestId("preview-pill")).toBeVisible();
  await expect(page.locator(".mock-pill")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/5-preview-strip.png` });

  await last.click();
  await expect(page.getByTestId("timeline")).toBeVisible();
  await expect(strip).toHaveCount(0);
  // Leaving the preview puts the panel back as it was (closed).
  await page.getByRole("tab", { name: "Layout" }).click();
  await expect(page.getByRole("region", { name: "Bottom panel" })).toBeHidden();
});

test("on Diagrams the Inspector waits for a click on a box", async ({ page }) => {
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toBeVisible();
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await expect(inspector).toBeHidden();
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  await list.getByRole("combobox").selectOption("all");
  await list.getByRole("button", { name: /App map/ }).click();
  await pane.getByRole("button", { name: /Screen: Shop floor \(ShopFloor\)/ }).click();
  await expect(inspector).toContainText("ShopFloor");
  // Back on Layout it is open as before.
  await page.getByRole("tab", { name: "Layout" }).click();
  await expect(inspector).toBeVisible();
});

test("the File menu holds the file actions; Save, Undo and Redo stay as buttons", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.getByRole("button", { name: "File" }).click();
  const menu = page.getByRole("menu", { name: "File" });
  for (const item of [/^New project…/, /^New app/, /^Open…/, /^Save As…/, /^Format the code/]) {
    await expect(menu.getByRole("menuitem", { name: item })).toBeVisible();
  }
  if (shots) await page.screenshot({ path: `${shots}/6-file-menu.png` });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator(".status-item.mode")).toHaveText("Demo: files stay in this tab");
});
