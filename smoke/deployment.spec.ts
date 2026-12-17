import { expect, test, type APIResponse } from "@playwright/test";

function expectSecurityHeaders(response: APIResponse): void {
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  // Deployments are HTTPS-only, so they also upgrade any stray http:// request
  // (sent only when VERCEL=1 at build time, see next.config.ts).
  expect(headers["content-security-policy"]).toContain("upgrade-insecure-requests");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  // Every deployment is a production build served over HTTPS.
  expect(headers["strict-transport-security"]).toMatch(/max-age=\d+/);
}

test("the home page loads, with the security headers", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  expectSecurityHeaders(response);
});

test("the app reaches its database as the application's role", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(await response.json()).toEqual({ status: "ok" });
  expect(response.status()).toBe(200);
  expectSecurityHeaders(response);
});

test("the sign-in page loads", async ({ request }) => {
  const response = await request.get("/sign-in");
  expect(response.status()).toBe(200);
  expectSecurityHeaders(response);
});

test("the page renders without breaking its own Content-Security-Policy", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content.Security.Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1, name: "GrafikSport" })).toBeVisible();
  // Hydrated, so the inline bootstrap scripts ran: the language switcher is interactive.
  await expect(page.locator("html")).toHaveAttribute("lang", /^(pl|en|uk)$/);
  expect(violations).toEqual([]);
});

test("the sign-in page renders without breaking the Content-Security-Policy", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content.Security.Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });

  await page.goto("/sign-in");

  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", /^(pl|en|uk)$/);
  expect(violations).toEqual([]);
});
