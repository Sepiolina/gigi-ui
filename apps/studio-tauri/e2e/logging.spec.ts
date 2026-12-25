import { expect, test } from "@playwright/test";

// Amendment A-38: the preview's Log tab shows the author's log lines and the runtime's own
// (screens, events, API calls), filtered by level and category.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });

test("the Log tab shows app and runtime lines with levels", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const sim = page.getByRole("region", { name: "Mock simulator" });
  await expect(page.getByTestId("preview-station")).toHaveText("Login");

  // A refused badge, then a good sign-in.
  await sim.getByLabel("Request").selectOption("Mes.login");
  await sim.getByRole("radio", { name: "Not signed in" }).click();
  await sim.getByRole("button", { name: "Use for the next call" }).click();
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("Unknown badge")).toBeVisible();
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(page.getByTestId("preview-station")).toHaveText("ShopFloor");

  // The tab counts the warnings.
  const tab = page.getByRole("tab", { name: /^Timeline/ });
  await expect(tab).toContainText("2");
  await tab.click();
  const log = page.getByTestId("timeline");
  await expect(log.getByText("Screen opened: Login")).toBeVisible();
  await expect(log.getByText("Unknown badge OP-17")).toBeVisible();
  await expect(log.locator('[data-level="warn"][data-category="api"]')).toContainText("Mes.login answered 401");
  await expect(log.locator('[data-level="info"][data-category="app"]')).toContainText(/Signed in .* on line L01/);
  await expect(log.locator('[data-category="app"]').first()).toContainText("event=login");
  // Debug lines (events starting and finishing) are hidden until asked for.
  await expect(log.getByText("Event started: login")).toHaveCount(0);
  const panel = page.getByRole("region", { name: "Timeline" });
  await panel.getByLabel("Lowest level shown").selectOption("debug");
  await expect(log.getByText("Event started: login").first()).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/log-tab.png` });

  // Only warnings and errors, only API calls.
  await panel.getByLabel("Lowest level shown").selectOption("warn");
  await panel.getByLabel("Category").selectOption("api");
  await expect(log.locator("li.log-row")).toHaveCount(1);
  await expect(log.locator("li.log-row")).toContainText("Mes.login answered 401");
});

test("log actions read in plain words in the Event Sheet", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("tab", { name: /^Login/ }).click();
  // The rows for problems are folded at first (A-50).
  await page.getByRole("button", { name: /^If something goes wrong/ }).click();
  await expect(page.getByText('Log a warning "Unknown badge {local.badge}"')).toBeVisible();
});
