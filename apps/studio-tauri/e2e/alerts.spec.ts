import { expect, test, type Page } from "@playwright/test";

// Amendment A-54: popups with buttons, and alerts that are hard to close by accident. Made in the
// Event Sheet without code, then pressed, held and scanned in Preview.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  for (const f of page.frames()) await f.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
  await page.screenshot({ path: `${shots}/${name}.png` });
}

const SOURCE = `app "Bench" version "0.1.0" start Main {
  lang = 1
}

station Main {
  title = "Main"

  local {
    done: Int = 0
  }

  layout {
    Heading(text: "Done: {local.done}")
    Button#scrap(text: "Scrap")
  }

  events {
    on scrap.click {
      set local.done += 1
    }
  }
}
`;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("a popup with buttons is made by filling in blanks", async ({ page }) => {
  await page.goto("/?example=packing_alerts");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate((t) => window.__gembarqStudio!.open({ path: "bench.gembarq", name: "bench.gembarq", text: t }), SOURCE);
  await expect(page.getByRole("tree")).toContainText("scrap");
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tab", { name: /^Main/ }).click();

  await sheet.getByRole("button", { name: "+ Action" }).first().click();
  const pick = sheet.getByRole("dialog", { name: "Add an action" });
  await pick.getByRole("searchbox").fill("popup");
  await shot(page, "1-pick-a-popup");
  await pick.getByRole("option", { name: "Ask with a popup and buttons" }).click();
  await expect(pick.getByLabel("Title")).toBeFocused();
  await page.keyboard.type("Scrap this part?");
  await pick.getByLabel("Message (can stay empty)").fill("It goes in the red bin.");
  await pick.getByLabel("Button 1").fill("Scrap it");
  await pick.getByLabel("How many buttons").selectOption("3");
  await expect(pick.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await pick.getByLabel("Button 2").fill("Keep it");
  await pick.getByLabel("Button 3").fill("Rework");
  await pick.getByLabel("Colour").selectOption({ label: "yellow (a warning)" });
  // The button that finishes a long form stays in sight.
  await expect(pick.getByRole("button", { name: "Add", exact: true })).toBeInViewport({ ratio: 1 });
  await shot(page, "2-fill-in-the-popup");
  await pick.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => text(page)).toMatch(/\["Scrap it", "Keep it", "Rework"\],\s*Tone\.Warn/);
  await expect(sheet.getByText("Ask “Scrap this part?”")).toBeVisible();
  for (const b of ["Scrap it", "Keep it", "Rework"]) await expect(sheet.getByText(`If “${b}” is pressed`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Problems: 0 errors, 0 warnings" })).toBeVisible();
  await shot(page, "3-a-row-for-each-button");

  // Renaming a button keeps its row.
  await sheet.getByRole("button", { name: /^Question:/ }).click();
  await sheet.getByLabel("Button 3").fill("Repair");
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(() => text(page)).toMatch(/"Repair" =>/);
  expect(await text(page)).not.toContain("Rework");

  // A hard one, by changing how it closes.
  await sheet.getByRole("button", { name: "+ Action" }).last().click();
  await sheet.getByRole("option", { name: "Show a popup with an OK button" }).click();
  await page.keyboard.type("Machine stopped");
  await sheet.getByLabel("How it closes").selectOption({ label: "closes when a button is held for 3 seconds" });
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => text(page)).toContain('await alert.hold("Machine stopped", "", "I have seen this")');
});

test("popups in Preview: buttons answer, hard ones need a hold or a code", async ({ page }) => {
  await page.goto("/?example=packing_alerts");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const sim = page.getByRole("region", { name: "Mock simulator" });
  const popup = app.getByRole("alertdialog");
  const packed = app.getByText("Packed", { exact: true }).locator("xpath=..");

  await app.getByRole("button", { name: "Scan the right part" }).click();
  await expect(packed).toContainText("1");
  await app.getByRole("button", { name: "Clear the box…" }).click();
  await expect(popup).toContainText("1 packed parts go back to zero.");
  await shot(page, "4-popup-with-buttons");
  await popup.getByRole("button", { name: "Keep packing" }).click();
  await expect(popup).toBeHidden();
  await expect(packed).toContainText("1");
  await app.getByRole("button", { name: "Clear the box…" }).click();
  await popup.getByRole("button", { name: "Clear the box" }).click();
  await expect(packed).toContainText("0");

  // A click, Escape, Enter, a press beside it and a scan do not close a hard one.
  const scan = async (code: string): Promise<void> => {
    await sim.getByLabel("Barcode").fill(code);
    await sim.getByRole("button", { name: "Scan", exact: true }).click();
  };
  await scan("B-200");
  const hold = popup.getByRole("button", { name: /^It is in the red bin/ });
  await hold.click();
  await expect(popup).toContainText("Keep holding for 3 seconds.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await app.locator(".gembarq-alert-back").click({ position: { x: 5, y: 5 } });
  await scan("A-100");
  await expect(popup).toContainText("Close this first. The scan was not used.");
  await shot(page, "5-hold-to-close");
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const down = Date.now();
  await page.mouse.down();
  await expect(popup).toBeHidden({ timeout: 6000 });
  expect(Date.now() - down).toBeGreaterThan(2800);
  await page.mouse.up();

  // Two more wrong parts bring in the line leader. The keyboard can hold as well.
  for (let i = 0; i < 2; i++) {
    await scan("B-200");
    await expect(hold).toBeEnabled();
    await hold.focus();
    await page.keyboard.down("Enter");
    await expect(hold).toBeHidden({ timeout: 6000 });
    await page.keyboard.up("Enter");
  }
  const code = popup.getByLabel("Scan or type the code");
  await expect(code).toBeFocused();
  await code.fill("1234");
  // Like every popup it rests for a moment first, and Enter waits for its button.
  await expect(popup.getByRole("button", { name: "Unlock", exact: true })).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(popup).toContainText("That code does not open this alert. Scan or type a valid code.");
  await shot(page, "6-needs-a-code");
  await scan("LEAD-7");
  await expect(popup).toBeHidden();
  await app.getByRole("button", { name: "Scan the right part" }).click();
  await expect(packed).toContainText("1");
});
