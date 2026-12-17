import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env["SMOKE_BASE_URL"];
if (baseURL === undefined || baseURL === "") {
  throw new Error(
    "Set SMOKE_BASE_URL to the deployment to test, e.g. https://<preview>.vercel.app",
  );
}

// Previews sit behind Vercel's deployment protection; automation passes it
// with the project's bypass secret. The toolbar Vercel adds to previews is
// skipped, since it isn't part of the app.
const bypass = process.env["VERCEL_AUTOMATION_BYPASS_SECRET"];
const extraHTTPHeaders: Record<string, string> = { "x-vercel-skip-toolbar": "1" };
if (bypass !== undefined && bypass !== "") {
  extraHTTPHeaders["x-vercel-protection-bypass"] = bypass;
  extraHTTPHeaders["x-vercel-set-bypass-cookie"] = "true";
}

export default defineConfig({
  testDir: "smoke",
  forbidOnly: process.env["CI"] !== undefined,
  // A cold start of a new deployment can be slow once.
  retries: 2,
  reporter: process.env["CI"] !== undefined ? [["github"], ["list"]] : "list",
  use: { baseURL, extraHTTPHeaders, trace: "on-first-retry" },
  projects: [{ name: "phone", use: { ...devices["Pixel 7"] } }],
});
