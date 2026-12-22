import { expect, test, type Page } from "@playwright/test";

/** Text of the open document (the store, not the editor DOM, which is virtualized). */
function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(() => window.__gembarqStudio?.store?.settled());
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  // Studio opens without the code (A-32); these tests work with the code below the canvas.
  await page.getByRole("button", { name: "Code below" }).click();
});

test("editing a prop in the Inspector changes exactly one line of text", async ({ page }) => {
  const before = (await docText(page)).split("\n");
  // Semantic highlighting comes from the engine's tokens.
  await expect(page.locator(".cm-content .tok-keyword").first()).toBeVisible();

  await page.getByRole("button", { name: "Button #sign_in" }).click();
  const prop = page.getByRole("textbox", { name: "text", exact: true });
  await expect(prop).toHaveValue('"Start shift"');
  await prop.fill('"เริ่มกะ"');
  await prop.press("Enter");

  await expect.poll(async () => (await docText(page)).includes('"เริ่มกะ"')).toBe(true);
  await settled(page);
  const after = (await docText(page)).split("\n");
  expect(after).toHaveLength(before.length);
  const changed = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
  expect(changed).toHaveLength(1);
  expect(after[changed[0]!]).toContain('Button#sign_in(text: "เริ่มกะ"');
  // The text view shows the edit, and the title marks the file dirty.
  await expect(page.locator(".cm-content")).toContainText('"เริ่มกะ"');
  await expect(page).toHaveTitle("● mes_station_rest.gembarq — Gembarq Studio");

  // One undo stack: Ctrl+Z in the text view reverts the Inspector edit.
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => docText(page)).toBe(before.join("\n"));
  await expect(page).toHaveTitle("mes_station_rest.gembarq — Gembarq Studio");
});

test("syntax errors make the visual panes read-only until fixed", async ({ page }) => {
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nstation {{");
  await expect(page.getByText("Text has errors — fix to resume visual editing.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "text", exact: true })).toBeDisabled();
  // The status bar opens the Problems tab of the bottom panel.
  await page.getByRole("button", { name: /^Problems: [1-9]\d* errors?,/ }).click();
  await expect(page.getByRole("region", { name: "Problems", exact: true })).toContainText("syntax");
  await page.getByRole("button", { name: "Code below" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("Text has errors — fix to resume visual editing.")).toBeHidden();
  await expect(page.getByRole("textbox", { name: "text", exact: true })).toBeEnabled();
});

test("tree selection moves the text cursor, and the cursor selects in the tree", async ({ page }) => {
  // Tree → text: the cursor goes to the node and it scrolls into view.
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await expect(page.locator(".cm-activeLine")).toContainText("Button#sign_in");

  // Text → tree and Inspector: a click on a nearby line selects that widget.
  await page.locator(".cm-line", { hasText: "TextInput#badge" }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("Text box #badge");
  await expect(page.locator(".project-tree .row.selected")).toContainText("Text box #badge");
});

test("panels hide with the keyboard and the layout survives a reload", async ({ page }) => {
  const tree = page.getByRole("tree");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const code = page.getByRole("region", { name: "Text view" });
  await page.keyboard.press("ControlOrMeta+b");
  await expect(tree).toBeHidden();
  // The Inspector starts closed until something is picked (A-39); Ctrl+Alt+B toggles it.
  await expect(inspector).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Alt+b");
  await expect(inspector).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+b");
  await expect(inspector).toBeHidden();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(code).toBeHidden();
  await expect(page.getByRole("button", { name: "Code below" })).toHaveAttribute("aria-pressed", "false");

  // Wider canvas: the frame grows with the freed space.
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  expect((await canvas.boundingBox())!.width).toBeGreaterThan(1300);

  await page.reload();
  await expect(page.getByRole("region", { name: "Layout Canvas" })).toBeVisible();
  await expect(tree).toBeHidden();
  await expect(inspector).toBeHidden();

  // The activity bar brings the outline back; the Code place fills the centre with the text.
  await page.getByRole("button", { name: "Outline" }).click();
  await expect(tree).toBeVisible();
  await page.getByRole("tablist", { name: "Places" }).getByRole("tab", { name: "Code" }).click();
  await expect(code).toBeVisible();
  await expect(canvas).toBeHidden();
});

test("click a widget in the palette to add it after the selection; pick from quick choices", async ({ page }) => {
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  // The widget list takes the outline's place in the left column (A-39).
  await page.getByRole("region", { name: "Layout Canvas" }).getByRole("button", { name: "Widgets" }).click();
  const widgets = page.getByRole("navigation", { name: "Widgets" });
  await widgets.getByRole("searchbox", { name: "Find a widget" }).fill("title");
  await expect(widgets.getByRole("button", { name: "Badge", exact: true })).toBeHidden();
  await widgets.getByRole("button", { name: "Heading", exact: true }).click();
  // The new Heading lands right after the Button and is selected.
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("Title");
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toMatch(/Button#sign_in\([^)]*\)\s*Heading\(text: "Heading", span: 12\)/);

  // A Column comes ready to stack; its direction is a pair of buttons in words (A-45).
  await widgets.getByRole("searchbox", { name: "Find a widget" }).fill("vertical");
  await widgets.getByRole("button", { name: "Column", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toContain('Flex(direction: "column", gap: 12, span: 12)');
  await inspector.getByRole("radiogroup", { name: "Choose direction" }).getByRole("radio", { name: "Side by side" }).click();
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toContain('Flex(direction: "row", gap: 12, span: 12)');

  // Looks, colours and sizes are buttons that preview their value.
  await page.getByRole("tab", { name: "Outline" }).click();
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await inspector.getByRole("radiogroup", { name: "Choose variant" }).getByRole("radio", { name: "Ghost" }).click();
  await expect.poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "")).toContain("variant: Variant.Ghost");
  await expect(inspector.getByRole("radio", { name: "Ghost" })).toHaveAttribute("aria-checked", "true");
  // Less common props sit under "More settings".
  await expect(inspector.getByRole("textbox", { name: "visible", exact: true })).toBeHidden();
  await inspector.getByText(/^More settings/).click();
  await expect(inspector.getByRole("textbox", { name: "visible", exact: true })).toBeVisible();
});
