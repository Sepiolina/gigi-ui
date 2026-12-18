import { expect, test, type Page } from "@playwright/test";

/** Text of the open document (the store, not the editor DOM, which is virtualized). */
function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gigiStudio?.store?.text ?? "");
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(() => window.__gigiStudio?.store?.settled());
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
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
  await expect(page).toHaveTitle("● mes_station_rest.gigiui — GIGI Studio");

  // One undo stack: Ctrl+Z in the text view reverts the Inspector edit.
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => docText(page)).toBe(before.join("\n"));
  await expect(page).toHaveTitle("mes_station_rest.gigiui — GIGI Studio");
});

test("syntax errors make the visual panes read-only until fixed", async ({ page }) => {
  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nstation {{");
  await expect(page.getByText("Text has errors — fix to resume visual editing.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "text", exact: true })).toBeDisabled();
  await expect(page.getByLabel("Problems")).toContainText("syntax");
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
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("TextInput #badge");
  await expect(page.locator(".project-tree .row.selected")).toContainText("TextInput #badge");
});
