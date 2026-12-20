import { expect, test } from "@playwright/test";

// Amendment A-31: InputFlow guides the operator through inputs in order. Runs the
// `guided_entry` example in Live Preview (browser dev mode, in-memory host).

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

test("InputFlow: steps unlock in order, auto-advance, Backspace goes back, free fields stay editable", async ({ page }) => {
  await page.goto("/?example=guided_entry");
  await expect(page.getByRole("tree")).toBeVisible();

  // The canvas numbers every step of the sign-in flow.
  await expect(page.locator('.layout-canvas[data-live="true"]')).toBeVisible();
  await expect(page.locator(".step-badge")).toHaveCount(4);
  await expect(page.locator(".step-badge").first()).toHaveAttribute("title", "sign_in: step 1 of 4");
  if (shots) await page.screenshot({ path: `${shots}/input-flow-canvas.png` });

  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const badge = app.getByLabel("Badge");
  const line = app.getByLabel("Line");
  const pin = app.getByLabel("PIN");
  const start = app.getByRole("button", { name: "Start shift" });

  // Only the first step is open; it has focus.
  await expect(badge).toBeFocused();
  await expect(line).toBeDisabled();
  await expect(pin).toBeDisabled();
  await expect(start).toBeDisabled();
  await expect(app.getByText("Scan or type the 8-digit badge number")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/input-flow-step1.png` });

  // A complete badge moves on by itself.
  await badge.pressSequentially("12345678");
  await expect(line).toBeFocused();
  await expect(badge).toHaveJSProperty("readOnly", true);

  // The Line dropdown confirms with Enter; Backspace in the empty PIN goes back to Line.
  await line.press("Enter");
  await expect(pin).toBeFocused();
  await pin.press("Backspace");
  await expect(line).toBeFocused();
  await expect(pin).toBeDisabled();
  await line.press("Enter");

  // PIN auto-advances to the Start shift button; Enter presses it.
  await pin.pressSequentially("4321");
  await expect(start).toBeFocused();
  await start.press("Enter");
  await expect(page.getByTestId("preview-station")).toHaveText("Receive");

  // Receiving: the flow starts at PO; the note is a free field outside the flow.
  const po = app.getByLabel("Purchase order");
  const part = app.getByLabel("Part number");
  const qty = app.getByLabel("Quantity");
  const lot = app.getByLabel("Lot");
  const note = app.getByLabel("Note (optional)");
  const save = app.getByRole("button", { name: "Save receipt" });
  await expect(po).toBeFocused();
  await expect(note).toBeEnabled();
  await expect(part).toBeDisabled();

  // An incomplete PO is refused on Enter, with the field's hint as the message.
  await po.pressSequentially("PO-12");
  await po.press("Enter");
  await expect(po).toHaveAttribute("aria-invalid", "true");
  await expect(app.getByText("Like PO-123456")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/input-flow-invalid.png` });
  await po.pressSequentially("3456");
  await expect(part).toBeFocused();

  // The free note can be typed into in the middle of the flow.
  await note.fill("Box dented");
  await part.click();
  await part.pressSequentially("BRK-22");
  await part.press("Enter");
  await expect(qty).toBeFocused();
  await qty.press("Enter");
  await lot.pressSequentially("LOT7A");
  await lot.press("Enter");
  await expect(save).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/input-flow-save.png` });
  await save.press("Enter");

  // Saved: the receipt is listed, the flow restarts at PO, and the kept Lot stays filled.
  await expect(app.getByText("Received BRK-22 × 1")).toBeVisible();
  await expect(app.getByRole("cell", { name: "Box dented" })).toBeVisible();
  await expect(po).toBeFocused();
  await expect(po).toHaveValue("");
  await expect(lot).toHaveValue("LOT7A");
  await expect(note).toHaveValue("");
});
