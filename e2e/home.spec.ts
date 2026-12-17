import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 360, height: 780 } });

const languages = [
  {
    locale: "pl",
    intro: "Wkrótce: grafik zajęć, zapisy i zgłaszanie nieobecności — wszystko na telefonie.",
    languageLabel: "Język",
  },
  {
    locale: "en",
    intro: "Coming soon: class schedules, sign-ups and absence notices — all on your phone.",
    languageLabel: "Language",
  },
  {
    locale: "uk",
    intro: "Незабаром: розклад занять, записи та повідомлення про відсутність — усе на телефоні.",
    languageLabel: "Мова",
  },
] as const;

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

for (const { locale, intro, languageLabel } of languages) {
  test(`home page in ${locale} at phone width`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "locale", value: locale, url: baseURL ?? "" }]);
    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("heading", { level: 1, name: "GrafikSport" })).toBeVisible();
    await expect(page.getByText(intro)).toBeVisible();
    await expect(page.getByLabel(languageLabel)).toHaveValue(locale);
    expect(await overflowsSideways(page)).toBe(false);

    const header = page.getByRole("banner");
    for (const control of [
      header.getByRole("link", { name: "GrafikSport" }),
      page.getByLabel(languageLabel),
      header.getByRole("link").last(),
    ]) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
  });
}

test.describe("without a chosen language", () => {
  test.use({ locale: "uk-UA" });

  test("follows the browser's language", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "uk");
  });
});

test.describe("with a browser language the app doesn't have", () => {
  test.use({ locale: "de-DE" });

  test("falls back to Polish", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "pl");
  });
});

test("choosing a language switches the app and is remembered", async ({ browser }) => {
  const context = await browser.newContext({
    locale: "en-GB",
    viewport: { width: 360, height: 780 },
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.getByLabel("Language").selectOption("uk");

  await expect(page.locator("html")).toHaveAttribute("lang", "uk");
  await expect(page.getByLabel("Мова")).toHaveValue("uk");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "uk");
  await expect(page.getByText(languages[2].intro)).toBeVisible();
  await context.close();
});

test("is a plain website that doesn't offer to be installed", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveCount(0);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveCount(0);
  const serviceWorkers = await page.evaluate(
    async () => (await navigator.serviceWorker.getRegistrations()).length,
  );
  expect(serviceWorkers).toBe(0);
});

test("sends the baseline security headers", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response?.headers() ?? {};

  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["strict-transport-security"]).toContain("max-age=");
});
