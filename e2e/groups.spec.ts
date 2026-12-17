import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";

import { e2eInboxDirectory } from "./e2e-environment";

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
async function signUp(page: Page, email: string, givenName = "Ola"): Promise<void> {
  await page.goto("/sign-up");
  await page.locator('input[name="givenName"]').fill(givenName);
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

interface Club {
  readonly facilityId: string;
  readonly spaceId: string;
  readonly coachId: string;
}

/**
 * A facility where the person signed up with `email` holds `role`, with a
 * court ("Kort 1") and a coach ("Cezary Trener", or that person if `role` is
 * COACH).
 */
async function club(email: string, role: string): Promise<Club> {
  return withOwner(async (client) => {
    const facilityId = randomUUID();
    const spaceId = randomUUID();
    await client.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [
      facilityId,
      "Klub Tenisowy",
    ]);
    const { rows } = await client.query<{ person_id: string }>(
      "select person_id from auth_user where email = $1",
      [email],
    );
    const personId = rows[0]?.person_id ?? "";
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
      [facilityId, personId, role],
    );
    let coachId = personId;
    if (role !== "COACH") {
      coachId = randomUUID();
      await client.query(
        `insert into person (id, given_name, family_name, updated_at)
         values ($1, 'Cezary', 'Trener', now())`,
        [coachId],
      );
      await client.query(
        `insert into facility_role (id, facility_id, person_id, kind)
         values (gen_random_uuid(), $1, $2, 'COACH')`,
        [facilityId, coachId],
      );
    }
    await client.query(
      "insert into space (id, facility_id, name, updated_at) values ($1, $2, 'Kort 1', now())",
      [spaceId, facilityId],
    );
    return { facilityId, spaceId, coachId };
  });
}

/** "Tenis juniorzy" on Tuesdays 18:00–19:30 at Kort 1, at the entry level. */
async function groupAt({ facilityId, spaceId, coachId }: Club): Promise<string> {
  return withOwner(async (client) => {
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
       values (gen_random_uuid(), $1, $2, 2, 1080, 90, $3, now())`,
      [facilityId, groupId, spaceId],
    );
    await client.query(
      "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
      [facilityId, groupId, coachId],
    );
    return groupId;
  });
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test("a coordinator creates a group meeting on Tuesdays and Thursdays, in English", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const email = `e2e-groups-${randomUUID()}@example.test`;
  await signUp(page, email);
  const { facilityId } = await club(email, "COORDINATOR");

  await page.goto(`/facilities/${facilityId}`);
  await page.getByRole("link", { name: "Groups" }).click();
  await expect(page.getByRole("heading", { name: "Groups" })).toBeVisible();
  await expect(page.getByText("No groups yet.")).toBeVisible();
  await page.getByRole("link", { name: "New group" }).click();
  await expect(page.getByRole("heading", { name: "New group" })).toBeVisible();

  // Only spaces in Polish pass the browser's check, but not the server's;
  // the form keeps everything else that was typed.
  await page.getByLabel("Name in Polish", { exact: true }).fill("   ");
  await page.getByLabel("Name in English (optional)", { exact: true }).fill("Junior tennis");
  await page.getByLabel("Capacity").fill("8");
  await page.getByLabel("Cezary Trener").check();
  const tuesday = page.getByRole("group", { name: "Weekly time 1" });
  await tuesday.getByLabel("Day").selectOption({ label: "Tuesday" });
  await tuesday.getByLabel("Starts").fill("18:00");
  await tuesday.getByLabel("Ends").fill("19:30");
  await tuesday.getByLabel("Court or space").selectOption({ label: "Kort 1" });
  await page.getByRole("button", { name: "Add another time" }).click();
  const thursday = page.getByRole("group", { name: "Weekly time 2" });
  await thursday.getByLabel("Day").selectOption({ label: "Thursday" });
  await thursday.getByLabel("Starts").fill("18:00");
  await thursday.getByLabel("Ends").fill("19:30");
  await thursday.getByLabel("Court or space").selectOption({ label: "Kort 1" });
  expect(await overflowsSideways(page)).toBe(false);

  const create = page.getByRole("button", { name: "Create group" });
  expect((await create.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await create.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Enter the name in Polish.");
  await expect(page.getByLabel("Name in English (optional)", { exact: true })).toHaveValue(
    "Junior tennis",
  );
  await expect(page.getByRole("group", { name: "Weekly time 2" }).getByLabel("Starts")).toHaveValue(
    "18:00",
  );

  await page.getByLabel("Name in Polish", { exact: true }).fill("Tenis juniorzy");
  await create.click();

  await expect(page.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit group" })).toBeVisible();
  await page.getByRole("link", { name: "Back to groups" }).click();

  const card = page.getByRole("main").getByRole("listitem").filter({ hasText: "Junior tennis" });
  await expect(card.getByRole("listitem")).toHaveText([
    "Tue 18:00–19:30, Kort 1",
    "Thu 18:00–19:30, Kort 1",
  ]);
  await expect(card).toContainText("Cezary Trener");
  await expect(card).toContainText("0 of 8 places taken");
  await expect(card).toContainText("Entry level");
  expect(await overflowsSideways(page)).toBe(false);

  // The edit form starts from the group as it is; a second weekly time is
  // removed and the capacity raised.
  await card.getByRole("link", { name: "Junior tennis" }).click();
  await page.getByRole("link", { name: "Edit group" }).click();
  await expect(page.getByLabel("Capacity")).toHaveValue("8");
  await expect(page.getByRole("group", { name: "Weekly time 2" }).getByLabel("Ends")).toHaveValue(
    "19:30",
  );
  await page.getByRole("button", { name: "Remove weekly time 2" }).click();
  await page.getByLabel("Capacity").fill("10");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByRole("definition").filter({ hasText: "0 of 10 places taken" }),
  ).toHaveCount(1);
  await expect(page.getByRole("definition").getByRole("listitem")).toHaveText([
    "Tue 18:00–19:30, Kort 1",
  ]);

  // Ending it takes a second, explicit step.
  await page.getByText("End group…").click();
  await page.getByRole("button", { name: "Yes, end the group" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText("This group has ended.");
  await expect(page.getByRole("link", { name: "Edit group" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to groups" }).click();
  await expect(page.getByRole("heading", { name: "Ended groups" })).toBeVisible();
  await expect(page.getByText("No groups yet.")).toBeVisible();
});

test("a member sees the groups in Polish, but can't change them", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "pl");
  const email = `e2e-groups-member-${randomUUID()}@example.test`;
  await signUp(page, email);
  const place = await club(email, "MEMBER");
  const groupId = await groupAt(place);

  await page.goto(`/facilities/${place.facilityId}/groups`);
  await expect(page.getByRole("link", { name: "Nowa grupa" })).toHaveCount(0);
  const card = page.getByRole("main").getByRole("listitem").filter({ hasText: "Tenis juniorzy" });
  await expect(card).toContainText("wt. 18:00–19:30, Kort 1");
  await expect(card).toContainText("Zajęte miejsca: 0 z 8");

  await card.getByRole("link", { name: "Tenis juniorzy" }).click();
  await expect(page.getByRole("heading", { name: "Tenis juniorzy" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edytuj grupę" })).toHaveCount(0);
  await expect(page.getByText("Zmiana poziomu")).toHaveCount(0);
  expect(await overflowsSideways(page)).toBe(false);

  for (const path of ["groups/new", `groups/${groupId}/edit`]) {
    const response = await page.goto(`/facilities/${place.facilityId}/${path}`);
    expect(response?.status()).toBe(404);
  }
});

test("the group's coach changes its level, and nothing else", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const email = `e2e-groups-coach-${randomUUID()}@example.test`;
  await signUp(page, email);
  const place = await club(email, "COACH");
  const groupId = await groupAt(place);

  await page.goto(`/facilities/${place.facilityId}/groups/${groupId}`);
  await expect(page.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit group" })).toHaveCount(0);
  await expect(page.getByText("End group…")).toHaveCount(0);

  await page.getByLabel("Level").selectOption({ label: "Advanced" });
  await page.getByRole("button", { name: "Save level" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Level saved.");
  await page.reload();
  await expect(page.getByRole("definition").filter({ hasText: "Advanced" })).toHaveCount(1);

  const edit = await page.goto(`/facilities/${place.facilityId}/groups/${groupId}/edit`);
  expect(edit?.status()).toBe(404);
});

test("a coordinator adds an existing person to a group by e-mail", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coordinatorEmail = `e2e-groups-add-coordinator-${randomUUID()}@example.test`;
  await signUp(page, coordinatorEmail);
  const place = await club(coordinatorEmail, "COORDINATOR");
  const groupId = await groupAt(place);

  // The person signs up on their own, and has no role at the facility.
  const personContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(personContext, baseURL, "en");
    const personEmail = `e2e-groups-add-person-${randomUUID()}@example.test`;
    await signUp(await personContext.newPage(), personEmail, "Marta");

    await page.goto(`/facilities/${place.facilityId}/groups/${groupId}`);
    await expect(page.getByRole("heading", { name: "Add a member" })).toBeVisible();
    await page.getByLabel("E-mail of the person", { exact: true }).fill(personEmail);
    await page.getByRole("button", { name: "Add to group", exact: true }).click();
    await expect(page.getByText("Added. They are in the group from its next class.")).toBeVisible();

    const member = page.getByRole("main").getByRole("listitem").filter({ hasText: "Marta Nowak" });
    await expect(member).toHaveCount(1);
    await expect(member).toContainText("In the group from");
    await expect(page.getByText("No members yet.")).toHaveCount(0);
    expect(await overflowsSideways(page)).toBe(false);
  } finally {
    await personContext.close();
  }
});
