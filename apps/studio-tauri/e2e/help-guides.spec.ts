import { expect, test } from "@playwright/test";

// Amendment A-34: Help menu, step-by-step guides and the signing setup.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1366, height: 768 } });

test("help menu, the signing guide and the signing setup", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.locator(".doc-name")).toHaveText("mes_station_rest");

  await page.keyboard.press("F1");
  const menu = page.getByRole("menu", { name: "Help" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/help-menu.png` });
  await menu.getByRole("menuitem", { name: /Sign and publish a package/ }).click();

  const guide = page.getByRole("complementary", { name: "Sign and publish a package" });
  // The dev host already has a "dev" key, and the app has no errors: two steps are done.
  await expect(guide).toContainText("Guide · 2 of 5");
  await expect(guide.getByRole("button", { name: /Make the stations trust it/ })).toHaveAttribute("aria-current", "step");
  await guide.getByRole("button", { name: "Set up signing…" }).click();


  const setup = page.getByRole("dialog", { name: "Set up signing" });
  await setup.getByLabel("New key name").fill("line7");
  await setup.getByRole("button", { name: "Create key" }).click();
  await expect(setup.getByRole("status")).toContainText("line7");
  if (shots) await setup.screenshot({ path: `${shots}/signing-key.png` });

  await setup.getByRole("button", { name: "Next" }).click();
  await expect(setup.getByLabel("station.toml [trust]")).toContainText('mode     = "dev_key"');
  await setup.getByRole("button", { name: /Save trusted_keys.toml/ }).click();
  await expect(setup.getByText(/Added the key to/)).toBeVisible();
  if (shots) await setup.screenshot({ path: `${shots}/signing-trust.png` });

  await setup.getByRole("button", { name: "Next" }).click();
  await expect(setup.getByRole("region", { name: "Publish and check" })).toContainText("If a station refuses the package");
  await setup.getByRole("button", { name: "Close" }).click();

  // Key and trust file made: the guide ticked both and moved to publishing.
  await expect(guide).toContainText("Guide · 3 of 5");
  await expect(guide.getByRole("button", { name: /Publish signed/ })).toHaveAttribute("aria-current", "step");
  if (shots) await page.screenshot({ path: `${shots}/guide.png` });

  await guide.getByRole("button", { name: "Publish…" }).click();
  const publish = page.getByRole("dialog", { name: /Publish/ });
  await expect(publish.getByLabel("Signing key")).toHaveValue("dev");
  await publish.getByLabel("Target folder").fill("/lan/line7");
  await publish.getByLabel("Signing key").selectOption("line7");
  await publish.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(publish.getByRole("status")).toContainText("signed by");
  await publish.getByRole("button", { name: "Close" }).click();
  await expect(guide).toContainText("Guide · 4 of 5");
});

test("guides from the welcome screen, and About", async ({ page }) => {
  await page.goto("/?example=welcome");
  await page.getByRole("list", { name: "Learn step by step" }).getByRole("button", { name: /Build your first station/ }).click();
  const guide = page.getByRole("complementary", { name: "Build your first station" });
  await expect(guide).toContainText("Guide · 0 of 6");
  if (shots) await page.screenshot({ path: `${shots}/welcome-guide.png` });
  await guide.getByRole("button", { name: "Collapse the guide" }).click();
  await expect(guide.getByRole("button", { name: /Start a project/ })).toBeHidden();
  await guide.getByRole("button", { name: "Expand the guide" }).click();
  await guide.getByRole("button", { name: "Close the guide" }).click();
  await expect(guide).toBeHidden();

  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: /About Gembarq Studio/ }).click();
  await expect(page.getByRole("dialog", { name: "Gembarq Studio" })).toContainText(/version \d+\.\d+\.\d+/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});
