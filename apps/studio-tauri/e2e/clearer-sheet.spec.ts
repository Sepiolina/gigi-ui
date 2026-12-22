import { expect, test, type Page } from "@playwright/test";

// Amendment A-50: the sheet shows what is sent and what ran, folds the problem rows, and a call
// in the Timeline opens to show what went out and what came back.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string): Promise<void> {
  if (shots) await page.screenshot({ path: `${shots}/${name}`, animations: "disabled" });
}

test("shows what ran and what a call sent, and handles other problems the same way", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  const text = () => page.evaluate(() => window.__gembarqStudio!.store!.text);
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tab", { name: /^Login/ }).click();
  const login = sheet.getByRole("listitem", { name: /on sign_in\.click/ });

  await expect(login.locator(".sent")).toContainText("badge: the badge");
  const fold = login.getByRole("button", { name: /^If something goes wrong \(2 rows\)/ });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(login.locator(".ran-mark")).toHaveCount(0);
  await shot(page, "01-folded.png");

  // Any other problem: the same as the 401 row.
  await login.locator(".sent").click();
  await login.getByRole("button", { name: "+ Another answer" }).click();
  await shot(page, "02-answers.png");
  await page.getByRole("option", { name: "If it took too long" }).click();
  await page.getByRole("option", { name: /If the server says 401/ }).click();
  await expect.poll(text).toContain("Err(Timeout) => {");
  await expect(login.getByRole("button", { name: "Pattern: Err(Timeout)" })).toBeVisible();

  // Sign in with a badge in the preview.
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  await app.locator("input").first().fill("B-100");
  await app.getByRole("button", { name: /Start shift/ }).click();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  const line = page.getByTestId("timeline").getByRole("button", { name: /Mes\.login answered 200/ }).first();
  await line.click();
  const box = page.getByRole("group", { name: "What Mes.login sent and got back" });
  await expect(box).toContainText("B-100");
  await expect(box).toContainText("POST /auth/operator");
  await shot(page, "03-call.png");

  // Back in the sheet: what the last run did.
  await page.getByRole("tab", { name: "Events" }).click();
  await sheet.getByRole("tab", { name: /^Login/ }).click();
  await expect(login.getByText("Ran once")).toBeVisible();
  await expect(login.locator(".row.arm.ran")).toHaveCount(1);
  await shot(page, "04-ran.png");

  // A new field without leaving the action list. The edit makes the marks go away.
  await login.getByRole("button", { name: "+ Action" }).last().click();
  await page.getByRole("option", { name: "Keep a value in a new field…" }).click();
  await page.getByLabel("Field name").fill("last_try");
  await shot(page, "05-new-field.png");
  await page.getByRole("button", { name: "Add field" }).click();
  await page.getByRole("textbox", { name: "New value" }).fill("done");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(text).toContain('set local.last_try = "done"');
  await expect(login.getByText("Ran once")).toBeHidden();
});
