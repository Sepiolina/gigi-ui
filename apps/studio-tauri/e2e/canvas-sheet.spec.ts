import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// RFC-001 §13.6 (PR-15): build a minimal scan station with the visual panes only, then compare
// the generated text with a golden file. Set UPDATE_GOLDEN=1 to rewrite the golden file.
const golden = new URL("./golden/scan_station.gembarq", import.meta.url);

function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(() => window.__gembarqStudio?.store?.settled());
}

/** Drags with real pointer moves (the canvas uses pointer events, not HTML5 drag and drop). */
async function pointerDrag(page: Page, from: Locator, to: Locator, at: { x: number; y: number } = { x: 0.5, y: 0.5 }): Promise<void> {
  // The canvas edits once it shows the current text (after the worker rebuilt the IR).
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  // The palette scrolls; bring the item into view before pressing on it.
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 2 });
  await page.mouse.move(b.x + b.width * at.x, b.y + b.height * at.y, { steps: 8 });
  await page.mouse.up();
  await settled(page);
}

/** Selects a widget on the canvas once the canvas shows the current text. */
async function pick(page: Page, widget: Locator, heading: string): Promise<void> {
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  await widget.click();
  await expect(page.getByRole("complementary", { name: "Inspector" }).getByRole("heading", { level: 3 })).toHaveText(heading);
}

async function commit(input: Locator, text: string): Promise<void> {
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toBeHidden();
}

test("build a minimal scan station visually: the text equals the golden file", async ({ page }) => {
  await page.goto("/?example=new_app");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Code below" }).click();
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  const frame = canvas.locator(".frame");
  const inspector = page.getByRole("complementary", { name: "Inspector" });

  // State and behavior through the Inspector: picking the station opens it (A-39).
  await page.getByRole("button", { name: /^Main( \d+ warnings?)?$/ }).click();
  await inspector.getByRole("button", { name: "Add a value" }).click();
  await inspector.getByLabel("Field name").fill("message");
  await inspector.getByLabel("Field type").selectOption("String");
  await inspector.getByLabel("Initial value").fill('"Scan a serial number"');
  await inspector.getByRole("button", { name: "Add field" }).click();
  await expect.poll(() => docText(page)).toContain('message: String = "Scan a serial number"');
  await page.getByRole("button", { name: /^Main( \d+ warnings?)?$/ }).click();
  await inspector.getByRole("button", { name: "Add a device or timer" }).click();
  await inspector.getByLabel("Behavior kind").selectOption("KeyInput");
  await inspector.getByLabel("Behavior name").fill("scanner");
  await inspector.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => docText(page)).toContain("KeyInput scanner");

  // Layout: drag a Grid onto the empty station, then widgets into the Grid. The widget list
  // takes the outline's place in the left column (A-39).
  await canvas.getByRole("button", { name: "Widgets" }).click();
  const widgets = page.getByRole("navigation", { name: "Widgets" });
  await expect(widgets.getByRole("button", { name: "Grid", exact: true })).toBeEnabled();
  await pointerDrag(page, widgets.getByRole("button", { name: "Grid", exact: true }), frame, { x: 0.5, y: 0.2 });
  const grid = frame.locator('[data-widget-id][data-widget-kind="Grid"]');
  await expect(grid).toBeVisible();
  await pointerDrag(page, widgets.getByRole("button", { name: "StatusBanner", exact: true }), grid);
  const banner = frame.locator('[data-widget-id][data-widget-kind="StatusBanner"]');
  await expect(banner).toBeVisible();
  // A Button after the banner, then a Heading before it (left half of the banner).
  await pointerDrag(page, widgets.getByRole("button", { name: "Button", exact: true }), banner, { x: 0.9, y: 0.5 });
  await pointerDrag(page, widgets.getByRole("button", { name: "Heading", exact: true }), banner, { x: 0.1, y: 0.5 });
  await expect(grid.locator("[data-widget-id]")).toHaveCount(3);
  await expect.poll(() => grid.locator("[data-widget-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-widget-kind")))).toEqual([
    "Heading",
    "StatusBanner",
    "Button",
  ]);

  // Props through the Inspector (the new widget is selected after each insert).
  // It has a name, so that events can say something in it (A-82).
  await pick(page, banner, "Status banner #banner");
  await inspector.getByRole("textbox", { name: "text", exact: true }).fill("local.message");
  await inspector.getByRole("textbox", { name: "text", exact: true }).press("Enter");
  await expect.poll(() => docText(page)).toContain("StatusBanner#banner(text: local.message");
  await inspector.getByRole("textbox", { name: "size", exact: true }).fill("Size.Giant");
  await inspector.getByRole("textbox", { name: "size", exact: true }).press("Enter");
  await expect.poll(() => docText(page)).toContain("size: Size.Giant");

  // Width at 1366: a new Button takes 4 of 12 columns; make it half the row there.
  await pick(page, frame.locator('[data-widget-id][data-widget-kind="Button"]'), "Button #button");
  for (let i = 0; i < 2; i++) {
    await canvas.getByRole("button", { name: "Wider" }).click();
    await settled(page);
  }
  await expect(canvas.getByLabel("Columns")).toHaveText("6");
  await expect.poll(() => docText(page)).toContain("span: { sm: 4, md: 4, lg: 6 }");

  // Reorder on the canvas: move the Heading after the Button.
  await pointerDrag(page, frame.locator('[data-widget-id][data-widget-kind="Heading"]'), frame.locator('[data-widget-id][data-widget-kind="Button"]'), { x: 0.9, y: 0.5 });
  await expect.poll(() => grid.locator("[data-widget-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-widget-kind")))).toEqual([
    "StatusBanner",
    "Button",
    "Heading",
  ]);
  // …and back to the top.
  await pointerDrag(page, frame.locator('[data-widget-id][data-widget-kind="Heading"]'), banner, { x: 0.05, y: 0.5 });

  // Events: a scan event with a guard, an action, a sub-event with else, and a policy.
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await expect(sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^Main/ })).toHaveAttribute("aria-selected", "true");
  // "+ Event" opens a picker of the triggers in scope, in plain words.
  await sheet.getByRole("button", { name: "+ Event" }).click();
  const triggers = sheet.getByRole("dialog", { name: "When should this happen?" });
  await triggers.getByRole("searchbox").fill("scan");
  await triggers.getByRole("option", { name: /When the scanner reads a code/ }).click();
  const event = sheet.getByRole("listitem", { name: /on scanner\.scan\(code\)/ });
  await expect(event).toBeVisible();

  // A new event asks what should happen; an action with a blank becomes a sentence to fill in (A-47).
  const actions = sheet.getByRole("dialog", { name: "Add an action" });
  await actions.getByRole("option", { name: "Set the message to…" }).click();
  await actions.getByRole("textbox", { name: "New value" }).fill("Scanned {code}");
  await page.keyboard.press("Enter");
  await expect(actions).toBeHidden();
  await event.getByRole("button", { name: "+ Sub-event" }).last().click();
  // A sub-event starts from its condition, picked in words (A-45), then asks for its action.
  await sheet.getByRole("dialog", { name: "Add a sub-event" }).getByRole("option", { name: "If the code is empty" }).click();
  await actions.getByRole("button", { name: "Write it as code" }).click();
  await commit(sheet.getByRole("textbox", { name: "New action" }), 'set local.message = "Empty scan"');
  await event.getByRole("button", { name: "+ Otherwise" }).click();
  // Three blocks once it is drawn: if, otherwise, and the event's own.
  await expect(event.getByRole("group", { name: "Add to block" })).toHaveCount(3);
  // The sub-event's blocks come first; the event's own block is last.
  await event.getByRole("group", { name: "Add to block" }).nth(1).getByRole("button", { name: "+ Action" }).click();
  await actions.getByRole("option", { name: "Play the Pass sound" }).click();

  // Change an action in place, add a guard and choose what happens while the event is busy.
  await event.getByRole("button", { name: 'Action: set local.message = "Scanned {code}"' }).click();
  await sheet.getByRole("dialog", { name: "Change this action" }).getByRole("textbox", { name: "New value" }).fill("Scanned: {code}");
  await page.keyboard.press("Enter");
  await event.getByRole("button", { name: "+ condition" }).first().click();
  await sheet.getByRole("dialog", { name: "Add a condition" }).getByRole("button", { name: "Write it as code" }).click();
  await commit(sheet.getByRole("textbox", { name: "New condition" }), 'code != "IGNORE"');
  await event.getByRole("button", { name: "More for this event" }).click();
  await event.getByRole("radio", { name: "Wait in line" }).click();
  await settled(page);

  // Drag the first action below the sub-event (text order is the run order).
  // Close the code pane: the whole event is in view, so the drag does not have to scroll.
  await page.getByRole("button", { name: "Code below" }).click();
  await event.getByRole("listitem").filter({ hasText: 'Set the message to "Scanned: {code}"' }).dragTo(event.getByRole("group", { name: "Add to block" }).last());
  await settled(page);

  const text = await docText(page);
  if (process.env["UPDATE_GOLDEN"] === "1") fs.writeFileSync(golden, text);
  expect(text).toBe(fs.readFileSync(golden, "utf8").replace(/\r\n/g, "\n"));
  await expect(page.getByRole("button", { name: /^Problems: / })).toHaveAccessibleName("Problems: 0 errors, 0 warnings");

  // One undo stack: undo walks back through the visual edits.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => docText(page)).not.toBe(text);
});

test("the canvas follows breakpoints and the state preview", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Code below" }).click();
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  const frame = canvas.locator(".frame");

  // Login: badge and line share a row from 1366 (`span: { sm: 4, md: 4, lg: 6 }`), stack at 1024.
  const badge = frame.locator('[data-widget-id][data-widget-kind="TextInput"]');
  const line = frame.locator('[data-widget-id][data-widget-kind="Select"]');
  await expect(badge).toBeVisible();
  const row = async () => Math.abs((await badge.boundingBox())!.y - (await line.boundingBox())!.y) < 2;
  await expect.poll(row).toBe(true);
  await canvas.getByRole("radio", { name: "1024 × 768" }).click();
  await expect.poll(row).toBe(false);

  // ShopFloor with local.phase = Phase.Fail shows the red giant banner; the source is unchanged.
  const before = await docText(page);
  await canvas.getByLabel("Station").selectOption("ShopFloor");
  await canvas.getByRole("button", { name: "State preview" }).click();
  const preview = canvas.getByRole("complementary", { name: "State preview" });
  await preview.getByLabel("local.phase", { exact: true }).selectOption("Fail");
  await expect(frame.locator(".gembarq-banner").first()).toHaveAttribute("data-tone", "danger");
  await preview.getByLabel("local.phase", { exact: true }).selectOption("Pass");
  await expect(frame.locator(".gembarq-banner").first()).toHaveAttribute("data-tone", "success");
  expect(await docText(page)).toBe(before);

  // Canvas selection drives the Inspector and the text cursor.
  await pick(page, frame.locator('[data-widget-id][data-widget-kind="DataTable"]'), "Table #queue");
  await expect(page.locator(".cm-activeLine")).toContainText("DataTable#queue");
});
