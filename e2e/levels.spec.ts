import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";

import { e2eInboxDirectory } from "./e2e-environment";

test.use({ viewport: { width: 360, height: 780 } });

/** Each test presents its own client address, as sign-in.spec.ts explains. */
async function useOwnAddress(context: BrowserContext): Promise<void> {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
}

/** Signs up in the browser and opens the e-mailed link, which signs in. */
async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.locator('input[name="givenName"]').fill("Ola");
  await page.locator('input[name="familyName"]').fill("Nowak");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("correct horse battery");
  await page.locator('button[type="submit"]').click();

  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const message = (await readDevelopmentInbox(e2eInboxDirectory))
          .filter((sent) => sent.to === email)
          .at(-1);
        link = message === undefined ? undefined : /https?:\/\/\S+/.exec(message.text)?.[0];
        return link !== undefined;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  await page.goto(link ?? "");
  await expect(page).toHaveURL("/");
}

/** A new facility where the person with `email` holds `role`; returns its id. */
async function facilityWithRole(email: string, role: string): Promise<string> {
  const owner = new pg.Client({ connectionString: e2eTestDatabaseUrl() });
  await owner.connect();
  try {
    const facilityId = randomUUID();
    await owner.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [
      facilityId,
      "Klub Tenisowy",
    ]);
    await owner.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       select gen_random_uuid(), $1, person_id, $3::facility_role_kind
         from auth_user where email = $2`,
      [facilityId, email, role],
    );
    return facilityId;
  } finally {
    await owner.end();
  }
}

function levelNames(page: Page) {
  return page.getByRole("main").getByRole("list").getByRole("link");
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test("a coordinator adds, reorders, renames and removes levels, in English", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  const email = `e2e-levels-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await facilityWithRole(email, "COORDINATOR");

  await page.goto(`/facilities/${facilityId}/more`);
  await page.getByRole("link", { name: "Proficiency levels" }).click();
  await expect(page.getByRole("heading", { name: "Proficiency levels" })).toBeVisible();
  await expect(levelNames(page)).toHaveText(["Entry level", "Medium level", "Advanced"]);

  // Only spaces pass the browser's check, but not the server's; what was
  // typed stays in the form.
  const add = page.getByRole("button", { name: "Add level" });
  await page.getByLabel("Name in Polish", { exact: true }).fill("   ");
  await page.getByLabel("Name in Ukrainian (optional)", { exact: true }).fill("Майстри");
  await add.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Enter the name in Polish.");
  await expect(page.getByLabel("Name in Ukrainian (optional)", { exact: true })).toHaveValue(
    "Майстри",
  );
  await page.getByLabel("Name in Ukrainian (optional)", { exact: true }).fill("");

  // Added with only a Polish name, it shows in Polish in the English app.
  await page.getByLabel("Name in Polish", { exact: true }).fill("Mistrzowski");
  expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await add.click();
  await expect(levelNames(page)).toHaveText([
    "Entry level",
    "Medium level",
    "Advanced",
    "Mistrzowski",
  ]);
  await expect(page.getByLabel("Name in Polish", { exact: true })).toHaveValue("");
  expect(await overflowsSideways(page)).toBe(false);

  const moveUp = page.getByRole("button", { name: "Move “Mistrzowski” up" });
  const box = await moveUp.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(box?.width).toBeGreaterThanOrEqual(44);
  await moveUp.click();
  await expect(levelNames(page)).toHaveText([
    "Entry level",
    "Medium level",
    "Mistrzowski",
    "Advanced",
  ]);

  await page.getByRole("link", { name: "Mistrzowski" }).click();
  await expect(page.getByRole("heading", { name: "Edit level" })).toBeVisible();
  // The note sits in the closed removal panel: open it to read the note.
  await page.locator("summary", { hasText: "Remove level" }).click();
  await expect(page.getByText("No group has this level.")).toBeVisible();
  await page.getByLabel("Name in English (optional)", { exact: true }).fill("Masters");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(levelNames(page)).toHaveText(["Entry level", "Medium level", "Masters", "Advanced"]);

  await page.getByRole("link", { name: "Medium level" }).click();
  expect(await overflowsSideways(page)).toBe(false);
  // Removal sits in a closed red panel (DangerPanel): open it, then remove.
  await page.locator("summary", { hasText: "Remove level" }).click();
  await page.getByRole("button", { name: "Remove level" }).click();
  await expect(levelNames(page)).toHaveText(["Entry level", "Masters", "Advanced"]);
});

test("shows the default levels in Polish", async ({ page, context, baseURL }) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "pl", url: baseURL ?? "" }]);
  const email = `e2e-levels-pl-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await facilityWithRole(email, "COORDINATOR");

  await page.goto(`/facilities/${facilityId}/levels`);

  await expect(page.getByRole("heading", { name: "Poziomy zaawansowania" })).toBeVisible();
  await expect(levelNames(page)).toHaveText([
    "Poziom podstawowy",
    "Poziom średni",
    "Poziom zaawansowany",
  ]);
  expect(await overflowsSideways(page)).toBe(false);
});

test("doesn't show the levels to someone who isn't a coordinator", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  const email = `e2e-levels-coach-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await facilityWithRole(email, "COACH");

  await page.goto(`/facilities/${facilityId}/more`);
  await expect(page.getByRole("heading", { name: "Klub Tenisowy" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Proficiency levels" })).toHaveCount(0);

  const levels = await page.goto(`/facilities/${facilityId}/levels`);
  expect(levels?.status()).toBe(404);
});
