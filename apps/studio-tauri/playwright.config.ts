import { defineConfig, devices } from "@playwright/test";

// Studio in browser dev mode (D-01), served from the production build (`vite build` +
// `vite preview`). Needs `node scripts/build-wasm.mjs` first. Set PW_CHROMIUM_PATH to use a
// preinstalled Chromium instead of `playwright install chromium`.
// Most tests look at the app inside Studio, without a network to wait for. `play.spec.ts` opens the
// real window (A-71) and starts from Studio's own settings.
const settings = {
  cookies: [],
  origins: [{ origin: "http://localhost:1430", localStorage: [{ name: "gembarq.studio.layout.v2", value: JSON.stringify({ playIn: "studio", network: "instant" }) }] }],
};
const executablePath = process.env["PW_CHROMIUM_PATH"];

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["list"], ["github"]] : "list",
  use: {
    baseURL: "http://localhost:1430",
    storageState: settings,
    trace: "off",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: "pnpm exec vite build && pnpm exec vite preview",
    url: "http://localhost:1430",
    reuseExistingServer: !process.env["CI"],
    timeout: 120_000,
  },
});
