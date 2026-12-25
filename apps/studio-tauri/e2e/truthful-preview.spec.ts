import { expect, test } from "@playwright/test";

// Amendment A-48: a new app's server calls work in Preview, and the Timeline explains itself.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const SOURCE = `app "Probe" version "0.1.0" start Main {
  lang = 1
}

config {
  url: String
}

type Item = {
  serial: String,
  qty: Int,
}

api Erp {
  base_url = config.url
  timeout = 500ms

  GET item(serial: String) "/items/{serial}" -> Item
}

station Main {
  title = "Main"

  local {
    msg: String = "Press Get"
    ready: Bool = false
  }

  behaviors {
    KeyInput scanner { wedge: { suffix: Key.Enter } }
  }

  layout {
    Heading(text: local.msg)
    Button#get(text: "Get")
  }

  events {
    on get.click {
      match await Erp.item("A1") {
        Ok(i) => set local.msg = "Got {i.serial}"
        Err(e) => set local.msg = e.message
      }
    }

    on scanner.scan(code) when local.ready {
      set local.msg = code
    }
  }
}
`;

test("a new app's calls work at once, and the Timeline says what went wrong", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.evaluate((text) => window.__gembarqStudio!.open({ path: "probe.gembarq", name: "probe.gembarq", text }), SOURCE);
  await expect(page.getByRole("tree")).toContainText("Erp");
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const sim = page.getByRole("region", { name: "Mock simulator" });
  const log = page.getByTestId("timeline");

  // Nobody wrote a mock answer; the call still gets one that fits.
  await app.getByRole("button", { name: "Get" }).click();
  await expect(app.getByRole("heading", { name: "Got serial 1" })).toBeVisible();

  // The simulator's delay is longer than the API's timeout.
  await sim.getByLabel("Extra latency (ms)").fill("3000");
  await sim.getByLabel("Extra latency (ms)").press("Tab");
  await app.getByRole("button", { name: "Get" }).click();
  await expect(app.getByRole("heading", { name: "The server took too long to answer" })).toBeVisible({ timeout: 2500 });
  await expect(log).toContainText("Erp.item failed: timed out");
  await sim.getByLabel("Extra latency (ms)").fill("0");
  await sim.getByLabel("Extra latency (ms)").press("Tab");

  // An answer that does not fit is a problem in the log, not a plain 200.
  await page.getByRole("tab", { name: "Servers", exact: true }).click();
  const servers = page.getByRole("region", { name: "Servers", exact: true });
  await servers.getByRole("button", { name: /^GET item/ }).click();
  const make = servers.getByRole("button", { name: "Change the made-up answer" });
  if (await make.isVisible()) await make.click();
  await servers.getByRole("button", { name: "Show as text" }).click();
  await servers.getByRole("textbox", { name: "What it sends" }).fill('{"serial":"A1"}');
  await expect(servers.getByText("“qty” is missing.").first()).toBeVisible();
  await page.getByRole("tab", { name: "Simulator", exact: true }).click();
  // The app has the edited answer a moment later.
  await expect(async () => {
    await app.getByRole("button", { name: "Get" }).click();
    await expect(log.locator('[data-level="warn"]').last()).toContainText("answered 200, but the answer does not fit its type: $.qty: missing required field", { timeout: 500 });
  }).toPass({ timeout: 5000 });

  // A scan that nothing reacts to says which condition stopped it, and leads to the event.
  await sim.getByRole("button", { name: "Scan" }).click();
  const skipped = log.getByRole("button", { name: /Skipped, the conditions are not met: scanner\.scan\. Not true: “.*ready.*”/ });
  await expect(skipped).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/1-timeline-says-why.png`, animations: "disabled" });
  await skipped.click();
  await expect(page.getByRole("tree").locator('.row.selected')).toHaveText(/When the scanner reads a code/);
});
