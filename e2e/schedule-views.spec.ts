import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";

import { e2eInboxDirectory } from "./e2e-environment";

const phoneWidth = 360;
const desktopWidth = 1280;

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
 * A facility where the person who signed up with `email` is a coordinator:
 * two coaches, a member, three courts, and three groups.
 *
 * - Junior tennis (Cezary, court 1, 18:00–19:30 on Tue 3 June and Thu 5 June):
 *   its member Zofia is on the list, and has given a late absence notice for
 *   the Tuesday; a person's request to join waits.
 * - Senior tennis (Ewa, court 2, 18:00–19:00 on Tue 3 June): one place, taken by Zofia: full.
 * - A class with no coach (court 3, 20:00–21:00 on Tue 3 June), and one cancelled
 *   on Wed 4 June.
 */
async function scheduleClub(email: string): Promise<string> {
  return withOwner(async (client) => {
    const facilityId = randomUUID();
    await client.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [
      facilityId,
      "Klub Tenisowy",
    ]);
    const { rows: accounts } = await client.query<{ person_id: string }>(
      "select person_id from auth_user where email = $1",
      [email],
    );
    const coordinatorId = accounts[0]?.person_id;
    for (const role of ["STAFF", "COORDINATOR"]) {
      await client.query(
        `insert into facility_role (id, facility_id, person_id, kind)
         values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
        [facilityId, coordinatorId, role],
      );
    }
    const person = async (givenName: string, familyName: string, kind: string | null) => {
      const id = randomUUID();
      await client.query(
        "insert into person (id, given_name, family_name, updated_at) values ($1, $2, $3, now())",
        [id, givenName, familyName],
      );
      if (kind !== null) {
        await client.query(
          `insert into facility_role (id, facility_id, person_id, kind)
           values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
          [facilityId, id, kind],
        );
      }
      return id;
    };
    const cezary = await person("Cezary", "Trener", "COACH");
    const ewa = await person("Ewa", "Trenerka", "COACH");
    const zofia = await person("Zofia", "Gracz", "MEMBER");
    const applicant = await person("Kandydat", "Nowy", null);

    const { rows: levels } = await client.query<{ id: string }>(
      "select id from proficiency_level where facility_id = $1 order by position limit 2",
      [facilityId],
    );
    const juniorLevel = levels[0]?.id ?? "";
    const seniorLevel = levels[1]?.id ?? juniorLevel;

    const court = async (name: string) => {
      const id = randomUUID();
      await client.query(
        "insert into space (id, facility_id, name, updated_at) values ($1, $2, $3, now())",
        [id, facilityId, name],
      );
      return id;
    };
    const court1 = await court("Kort 1");
    const court2 = await court("Kort 2");
    const court3 = await court("Kort 3");

    const group = async (
      namePl: string,
      nameEn: string,
      capacity: number,
      levelId: string,
      coachId: string | null,
    ) => {
      const id = randomUUID();
      await client.query(
        `insert into "group" (id, facility_id, name_pl, name_en, capacity, level_id, updated_at)
         values ($1, $2, $3, $4, $5, $6, now())`,
        [id, facilityId, namePl, nameEn, capacity, levelId],
      );
      if (coachId !== null) {
        await client.query(
          "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
          [facilityId, id, coachId],
        );
      }
      return id;
    };
    const junior = await group("Tenis juniorzy", "Junior tennis", 8, juniorLevel, cezary);
    const senior = await group("Tenis dorosli", "Senior tennis", 1, seniorLevel, ewa);
    const loose = await group("Zajecia bez trenera", "Class without a coach", 8, juniorLevel, null);

    for (const groupId of [junior, senior]) {
      await client.query(
        `insert into group_membership (id, facility_id, group_id, person_id, starts_on, updated_at)
         values (gen_random_uuid(), $1, $2, $3, '2026-01-01', now())`,
        [facilityId, groupId, zofia],
      );
    }
    await client.query(
      `insert into join_request (id, facility_id, group_id, person_id, status, updated_at)
       values (gen_random_uuid(), $1, $2, $3, 'WAITING', now())`,
      [facilityId, junior, applicant],
    );

    // A class: its group's place, its date and its local times (Warsaw, summer time: UTC+2).
    // Its week is an earlier one: the daily job (sessions.spec.ts runs it against the same
    // database) generates and cancels only from the current week on, so it leaves these alone.
    const session = async (
      groupId: string,
      spaceId: string,
      localDate: string,
      startsAt: string,
      endsAt: string,
      capacity: number,
      coachIds: string[],
      cancelled = false,
    ) => {
      const id = randomUUID();
      await client.query(
        `insert into session (id, facility_id, group_id, weekly_time_id, week_of, local_date,
                              starts_at, ends_at, space_id, capacity, cancelled, cancelled_at, updated_at)
         values ($1, $2, $3, gen_random_uuid(), '2026-01-05', $4, $5, $6, $7, $8, $9,
                 case when $9 then now() else null end, now())`,
        [id, facilityId, groupId, localDate, startsAt, endsAt, spaceId, capacity, cancelled],
      );
      for (const coachId of coachIds) {
        await client.query(
          `insert into session_coach (facility_id, session_id, person_id, starts_at, ends_at, cancelled)
           values ($1, $2, $3, $4, $5, $6)`,
          [facilityId, id, coachId, startsAt, endsAt, cancelled],
        );
      }
      return id;
    };
    const tuesdayJunior = await session(
      junior,
      court1,
      "2031-06-03",
      "2031-06-03T16:00:00Z",
      "2031-06-03T17:30:00Z",
      8,
      [cezary],
    );
    await session(senior, court2, "2031-06-03", "2031-06-03T16:00:00Z", "2031-06-03T17:00:00Z", 1, [
      ewa,
    ]);
    await session(
      loose,
      court3,
      "2031-06-03",
      "2031-06-03T18:00:00Z",
      "2031-06-03T19:00:00Z",
      8,
      [],
    );
    await session(junior, court1, "2031-06-05", "2031-06-05T16:00:00Z", "2031-06-05T17:30:00Z", 8, [
      cezary,
    ]);
    await session(
      loose,
      court3,
      "2031-06-04",
      "2031-06-04T16:00:00Z",
      "2031-06-04T17:00:00Z",
      8,
      [],
      true,
    );

    await client.query(
      `insert into absence_notice (id, facility_id, session_id, person_id, given_by_id, given_at,
                                   in_time, status, updated_at)
       values (gen_random_uuid(), $1, $2, $3, $3, now(), false, 'ACTIVE', now())`,
      [facilityId, tuesdayJunior, zofia],
    );
    return facilityId;
  });
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

/** The table cell of one day of the month view. */
function dayCell(page: Page, date: string) {
  return page.locator("td", { has: page.locator(`time[datetime="${date}"]`) });
}

for (const [width, label] of [
  [phoneWidth, "phone"],
  [desktopWidth, "desktop"],
] as const) {
  test.describe(`the schedule at a ${label} width (${String(width)} px)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("switches between day, week and month, keeps the date and filters, marks problems in words, and refuses a move onto a busy court", async ({
      page,
      context,
      baseURL,
    }) => {
      await useOwnAddress(context, baseURL, "en");
      const email = `e2e-schedule-${randomUUID()}@example.test`;
      await signUp(page, email);
      const facilityId = await scheduleClub(email);
      const schedule = `/facilities/${facilityId}/schedule`;

      // The day: each class is a block in its court's column, its problems in words.
      await page.goto(`${schedule}?view=day&date=2031-06-03`);
      await expect(page.getByRole("heading", { level: 2, name: /3 June|June 3/ })).toBeVisible();
      const juniorBlock = page.getByRole("link", { name: /18:00–19:30 Junior tennis/ });
      await expect(juniorBlock).toContainText("1 of 8 places taken");
      await expect(juniorBlock).toContainText("1 request waiting");
      await expect(juniorBlock).toContainText("1 late absence");
      await expect(page.getByRole("link", { name: /18:00–19:00 Senior tennis/ })).toContainText(
        "Full",
      );
      await expect(
        page.getByRole("link", { name: /20:00–21:00 Class without a coach/ }),
      ).toContainText("No coach");
      await expect(
        page.getByText("1 request to join is waiting for a decision", { exact: true }),
      ).toBeVisible();
      expect(await overflowsSideways(page)).toBe(false);

      // The week keeps the day: the same problems, in its own column.
      await page
        .getByRole("navigation", { name: "Show the schedule as" })
        .getByRole("link", { name: "Week", exact: true })
        .click();
      await expect(page).toHaveURL(/view=week&date=2031-06-03/);
      await expect(
        page.getByRole("heading", { level: 2, name: /Week of .*(2 June|June 2)/ }),
      ).toBeVisible();
      const weekJunior = page.getByRole("main").getByRole("listitem").filter({
        hasText: "Junior tennis",
      });
      await expect(weekJunior.first()).toContainText("1 request waiting");
      await expect(page.getByRole("main").getByText("Full", { exact: true })).toBeVisible();
      expect(await overflowsSideways(page)).toBe(false);

      // The month: one cell per day, with its classes and the ones that need attention.
      await page
        .getByRole("navigation", { name: "Show the schedule as" })
        .getByRole("link", { name: "Month", exact: true })
        .click();
      await expect(page).toHaveURL(/view=month&date=2031-06-03/);
      await expect(page.getByRole("heading", { level: 2, name: "June 2031" })).toBeVisible();
      await expect(dayCell(page, "2031-06-03")).toContainText("3 classes");
      await expect(dayCell(page, "2031-06-03")).toContainText("3 classes need attention");
      await expect(dayCell(page, "2031-06-04")).toContainText("1 cancelled");
      await expect(dayCell(page, "2031-06-05")).toContainText("1 class needs attention");
      expect(await overflowsSideways(page)).toBe(false);

      // A coach filter, chosen in the month view, is kept by the day view.
      await page.getByText("Filters", { exact: true }).click();
      await page.getByLabel("Coach", { exact: true }).selectOption({ label: "Cezary Trener" });
      await page.getByRole("button", { name: "Show", exact: true }).click();
      await expect(page).toHaveURL(/view=month/);
      await expect(page).toHaveURL(/date=2031-06-03/);
      await expect(page).toHaveURL(/coach=/);
      await expect(dayCell(page, "2031-06-03")).toContainText("1 class");
      await expect(dayCell(page, "2031-06-03")).not.toContainText("3 classes");
      await expect(dayCell(page, "2031-06-04")).not.toContainText("cancelled");
      await page
        .getByRole("navigation", { name: "Show the schedule as" })
        .getByRole("link", { name: "Day", exact: true })
        .click();
      await expect(page).toHaveURL(/view=day&date=2031-06-03/);
      await expect(page).toHaveURL(/coach=/);
      await expect(page.getByRole("link", { name: /18:00–19:30 Junior tennis/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Senior tennis/ })).toHaveCount(0);

      // A class opens its side panel, with its list and the coordinator's changes.
      await page.getByRole("link", { name: /18:00–19:30 Junior tennis/ }).click();
      await expect(page).toHaveURL(/session=/);
      const panel = page.getByRole("region", { name: "Selected class" });
      await expect(panel.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
      await expect(panel.getByRole("listitem")).toHaveText(["Zofia Gracz"]);

      // A move onto a court that is busy at that time is refused, and nothing changes.
      await panel.getByText("Move this class").click();
      await panel.getByLabel("Starts").fill("18:00");
      await panel.getByLabel("Ends").fill("19:00");
      await panel.getByLabel("Court or space").selectOption({ label: "Kort 2" });
      await panel.getByRole("button", { name: "Move class" }).click();
      await expect(panel.getByRole("alert")).toContainText(
        "That court or space is already in use at that time.",
      );
      await expect(page).toHaveURL(/session=/);
      await expect(panel.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
      expect(await overflowsSideways(page)).toBe(false);

      // Cancelling is a link to the class page, where the cancel action is.
      await panel.getByText("Cancel this class…").click();
      await panel.getByRole("link", { name: "Cancel it on the class page" }).click();
      await expect(page).toHaveURL(/\/sessions\//);
      await expect(page.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
      expect(await overflowsSideways(page)).toBe(false);
    });
  });
}
