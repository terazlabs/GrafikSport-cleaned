import { defineConfig, devices } from "@playwright/test";

import { e2eAppEnvironment, e2eBaseURL, e2ePort } from "./e2e/e2e-environment";

const isCI = process.env["CI"] !== undefined;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: e2eBaseURL,
    trace: "on-first-retry",
  },
  // Both phone engines: Chrome's (Android) and WebKit (Safari, the only
  // engine on iPhones). Safari draws some controls differently, such as the
  // height of a native select.
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "iphone", use: { ...devices["iPhone SE (3rd gen)"] } },
  ],
  webServer: {
    // CI builds in an earlier step; locally, build first so we test what ships.
    command: isCI
      ? `pnpm start --port ${String(e2ePort)}`
      : `pnpm build && pnpm start --port ${String(e2ePort)}`,
    url: e2eBaseURL,
    env: e2eAppEnvironment(),
    // Always start a fresh server, so a stale one on this port is never tested.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
