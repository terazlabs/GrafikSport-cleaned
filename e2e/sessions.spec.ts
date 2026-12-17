import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";

import { e2eCronSecret, e2eInboxDirectory } from "./e2e-environment";

test.use({ viewport: { width: 360, height: 780 } });

async function withOwner<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: e2eTestDatabaseUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Each test presents its own client address, as sign-in.spec.ts explains. */
async function useOwnAddress(context: BrowserContext, baseURL: string | undefined, locale: string) {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
  await context.addCookies([{ name: "locale", value: locale, url: baseURL ?? "" }]);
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

/**
 * A facility where the person signed up with `email` holds `roles`, with two
 * courts, a coach ("Cezary Trener"), a member ("Zofia Gracz") and the group
 * "Tenis juniorzy" on Wednesdays 18:00–19:30 at Kort 1, which Zofia is in.
 */
async function club(email: string, roles: readonly string[]): Promise<string> {
  return withOwner(async (client) => {
    const facilityId = randomUUID();
    await client.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [
      facilityId,
      "Klub Tenisowy",
    ]);
    const { rows } = await client.query<{ person_id: string }>(
      "select person_id from auth_user where email = $1",
      [email],
    );
    for (const role of roles) {
      await client.query(
        `insert into facility_role (id, facility_id, person_id, kind)
         values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
        [facilityId, rows[0]?.person_id, role],
      );
    }
    const person = async (givenName: string, familyName: string, kind: string) => {
      const id = randomUUID();
      await client.query(
        "insert into person (id, given_name, family_name, updated_at) values ($1, $2, $3, now())",
        [id, givenName, familyName],
      );
      await client.query(
        `insert into facility_role (id, facility_id, person_id, kind)
         values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
        [facilityId, id, kind],
      );
      return id;
    };
    const coachId = await person("Cezary", "Trener", "COACH");
    const memberId = await person("Zofia", "Gracz", "MEMBER");
    const court1 = randomUUID();
    for (const [id, name] of [
      [court1, "Kort 1"],
      [randomUUID(), "Kort 2"],
    ]) {
      await client.query(
        "insert into space (id, facility_id, name, updated_at) values ($1, $2, $3, now())",
        [id, facilityId, name],
      );
    }
    const groupId = randomUUID();
    await client.query(
      `insert into "group" (id, facility_id, name_pl, name_en, capacity, level_id, updated_at)
       select $1, $2, 'Tenis juniorzy', 'Junior tennis', 8, id, now()
         from proficiency_level where facility_id = $2 order by position limit 1`,
      [groupId, facilityId],
    );
    await client.query(
      `insert into group_weekly_time
         (id, facility_id, group_id, day_of_week, start_minute, duration_minutes, space_id, updated_at)
       values (gen_random_uuid(), $1, $2, 3, 1080, 90, $3, now())`,
      [facilityId, groupId, court1],
    );
    await client.query(
      "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
      [facilityId, groupId, coachId],
    );
    await client.query(
      `insert into group_membership (id, facility_id, group_id, person_id, starts_on, updated_at)
       values (gen_random_uuid(), $1, $2, $3, '2026-01-01', now())`,
      [facilityId, groupId, memberId],
    );
    return facilityId;
  });
}

async function generateSessions(page: Page): Promise<void> {
  const refused = await page.request.get("/api/cron/sessions");
  expect(refused.status()).toBe(401);
  const response = await page.request.get("/api/cron/sessions", {
    headers: { authorization: `Bearer ${e2eCronSecret}` },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: "ok", failed: 0 });
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test("a coordinator sees next week's class, its list, and moves, resizes and cancels it", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const email = `e2e-sessions-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await club(email, ["STAFF", "COORDINATOR"]);
  await generateSessions(page);

  await page.goto(`/facilities/${facilityId}`);
  await page.getByRole("link", { name: "Schedule" }).click();
  await expect(page.getByRole("heading", { name: "Schedule", level: 1 })).toBeVisible();
  // Next week always has its Wednesday class, whatever day it is today.
  await page.getByRole("link", { name: "Next week" }).click();
  const card = page.getByRole("main").getByRole("listitem").filter({ hasText: "Junior tennis" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("18:00–19:30 Junior tennis");
  await expect(card).toContainText("Kort 1");
  await expect(card).toContainText("Cezary Trener");
  await expect(card).toContainText("1 of 8 places taken");
  // The class sits in its day's column, under that day's heading.
  await expect(
    page.locator("section").filter({ hasText: "Junior tennis" }).getByRole("heading", { level: 3 }),
  ).toContainText("Wed");
  expect(await overflowsSideways(page)).toBe(false);

  await card.getByRole("link").click();
  const panel = page.getByRole("region", { name: "Selected class" });
  await expect(panel.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveText(["Zofia Gracz"]);
  await page.getByRole("link", { name: "Open the class page" }).click();
  await expect(page.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "On the list" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveText(["Zofia Gracz"]);

  // Fewer places than people on the list is refused.
  await page.getByText("Change the number of places").click();
  await page.getByLabel("Places").fill("0");
  // The browser would stop 0 (min="1"); remove that check to reach the server's.
  await page.getByLabel("Places").evaluate((input) => {
    input.removeAttribute("min");
  });
  await page.getByRole("button", { name: "Save places" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "The number of places must be a whole number",
  );

  // Moved to 19:00–20:00 on Kort 2: everyone keeps their place.
  await page.getByText("Move this class").click();
  await page.getByLabel("Starts").fill("19:00");
  await page.getByLabel("Ends").fill("20:00");
  await page.getByLabel("Court or space").selectOption({ label: "Kort 2" });
  const move = page.getByRole("button", { name: "Move class" });
  expect((await move.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await move.click();
  await expect(page.getByRole("definition").filter({ hasText: "19:00–20:00" })).toContainText(
    "(Moved)",
  );
  await expect(page.getByRole("definition").filter({ hasText: "Kort 2" })).toHaveCount(1);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveText(["Zofia Gracz"]);
  expect(await overflowsSideways(page)).toBe(false);

  await page.getByText("Cancel this class…").click();
  await page.getByRole("button", { name: "Yes, cancel the class" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("This class is cancelled.");
  await expect(page.getByText("Move this class")).toHaveCount(0);

  await page.getByRole("link", { name: "Back to the schedule" }).click();
  await expect(card).toContainText("Cancelled");
});

test("a member sees the schedule in Polish, without the list or changes", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "pl");
  const email = `e2e-sessions-member-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await club(email, ["MEMBER"]);
  await generateSessions(page);

  await page.goto(`/facilities/${facilityId}`);
  await page.getByRole("link", { name: "Grafik", exact: true }).click();
  await page.getByRole("link", { name: "Następny tydzień" }).click();
  const card = page.getByRole("main").getByRole("listitem").filter({ hasText: "Tenis juniorzy" });
  await expect(card).toContainText("18:00–19:30 Tenis juniorzy");
  await expect(card).toContainText("Zajęte miejsca: 1 z 8");
  // The class sits in its day's column, under that day's heading.
  await expect(
    page
      .locator("section")
      .filter({ hasText: "Tenis juniorzy" })
      .getByRole("heading", { level: 3 }),
  ).toContainText("śr.");
  expect(await overflowsSideways(page)).toBe(false);

  await card.getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Tenis juniorzy" })).toBeVisible();
  await expect(page.getByText("Lista uczestników")).toHaveCount(0);
  await expect(page.getByText("Zofia Gracz")).toHaveCount(0);
  await expect(page.getByText("Zmień te zajęcia")).toHaveCount(0);
});
