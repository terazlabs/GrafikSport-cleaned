import { randomUUID } from "node:crypto";

import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox, type StoredEmail } from "../src/lib/email/development-inbox";

import { e2eCronSecret, e2eInboxDirectory } from "./e2e-environment";

test.use({ viewport: { width: 360, height: 780 } });

const password = "correct horse battery";

async function withOwner<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: e2eTestDatabaseUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function createFacility(name: string): Promise<string> {
  const id = randomUUID();
  await withOwner((client) =>
    client.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [id, name]),
  );
  return id;
}

async function giveRoles(facilityId: string, email: string, roles: string[]): Promise<void> {
  await withOwner(async (client) => {
    for (const role of roles) {
      await client.query(
        `insert into facility_role (id, facility_id, person_id, kind)
         select gen_random_uuid(), $1, person_id, $3 from auth_user where email = $2`,
        [facilityId, email, role],
      );
    }
  });
}

/** Sign-in is rate-limited per address, so each person gets their own. */
async function newPhone(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  // 198.18.0.0/15 is reserved for testing (RFC 2544).
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  return context;
}

async function sendQueuedEmails(baseURL: string | undefined): Promise<void> {
  const response = await fetch(new URL("/api/cron/notifications", baseURL), {
    headers: { authorization: `Bearer ${e2eCronSecret}` },
  });
  expect(response.status).toBe(200);
}

async function emailTo(address: string): Promise<StoredEmail> {
  let found: StoredEmail | undefined;
  await expect
    .poll(
      async () => {
        found = (await readDevelopmentInbox(e2eInboxDirectory))
          .filter((message) => message.to === address)
          .at(-1);
        return found !== undefined;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  if (found === undefined) throw new Error(`No e-mail to ${address}.`);
  return found;
}

function linkIn(message: StoredEmail): string {
  const link = /https?:\/\/\S+/.exec(message.text)?.[0];
  if (link === undefined) throw new Error(`No link in "${message.subject}".`);
  return link;
}

/** Signs up through the app and confirms the address: signed in afterwards. */
async function signUp(page: Page, givenName: string, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("First name", { exact: true }).fill(givenName);
  await page.getByLabel("Surname", { exact: true }).fill("Nowak");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();
  await page.goto(linkIn(await emailTo(email)));
  await expect(page.getByText(`Signed in as ${givenName} Nowak`)).toBeVisible();
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test("a coordinator adds a coach with an account, and invites someone without one", async ({
  browser,
  baseURL,
}) => {
  const facilityName = `Tennis club ${randomUUID().slice(0, 8)}`;
  const facilityId = await createFacility(facilityName);
  const coordinatorEmail = `e2e-coordinator-${randomUUID()}@example.test`;
  const coachEmail = `e2e-coach-${randomUUID()}@example.test`;
  const invitedEmail = `e2e-invited-${randomUUID()}@example.test`;

  const coordinatorPhone = await newPhone(browser, baseURL);
  const coordinator = await coordinatorPhone.newPage();
  await signUp(coordinator, "Ewa", coordinatorEmail);
  await giveRoles(facilityId, coordinatorEmail, ["STAFF", "COORDINATOR"]);

  const coachPhone = await newPhone(browser, baseURL);
  const coach = await coachPhone.newPage();
  await signUp(coach, "Jan", coachEmail);
  expect((await coach.goto(`/facilities/${facilityId}`))?.status()).toBe(404);

  // The coordinator opens the team from the facility's "More" page.
  await coordinator.goto(`/facilities/${facilityId}/more`);
  await coordinator.getByRole("link", { name: "Team" }).click();
  await expect(coordinator.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();
  await expect(coordinator.getByText("Ewa Nowak", { exact: true })).toBeVisible();

  await coordinator.getByLabel("E-mail", { exact: true }).fill(coachEmail);
  const coachBox = coordinator.getByRole("checkbox", { name: "Coach" });
  await coachBox.check();
  // The whole row around the box is tapped, not only the box itself.
  expect((await coachBox.locator("..").boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const add = coordinator.getByRole("button", { name: "Add to the team" });
  expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await add.click();

  await expect(coordinator.getByRole("main").getByRole("status")).toHaveText(
    `${coachEmail} is on the team now. We’ve let them know by e-mail.`,
  );
  await expect(coordinator.getByText("Jan Nowak", { exact: true })).toBeVisible();
  expect(await overflowsSideways(coordinator)).toBe(false);
  await sendQueuedEmails(baseURL);
  expect((await emailTo(coachEmail)).subject).toBe(
    `${facilityName} has added you to its team in GrafikSport`,
  );

  // The coach sees the facility, as its coach, but not the team.
  await coach.goto(`/facilities/${facilityId}/more`);
  await expect(coach.getByRole("heading", { level: 1, name: facilityName })).toBeVisible();
  await expect(coach.getByRole("listitem").filter({ hasText: /^Coach$/ })).toBeVisible();
  await expect(coach.getByRole("link", { name: "Team" })).toHaveCount(0);
  expect((await coach.goto(`/facilities/${facilityId}/team`))?.status()).toBe(404);

  // Someone without an account gets an invitation, which can be withdrawn.
  await coordinator.getByLabel("E-mail", { exact: true }).fill(invitedEmail);
  await coordinator.getByRole("checkbox", { name: "Staff" }).check();
  await coordinator.getByRole("button", { name: "Add to the team" }).click();
  await expect(coordinator.getByRole("main").getByRole("status")).toHaveText(
    `We’ve e-mailed an invitation to ${invitedEmail}. It’s valid for 14 days.`,
  );
  expect((await emailTo(invitedEmail)).subject).toBe(
    `${facilityName} invites you to its team in GrafikSport`,
  );
  const withdraw = coordinator.getByRole("button", { name: `Withdraw: ${invitedEmail}` });
  expect((await withdraw.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await overflowsSideways(coordinator)).toBe(false);
  await withdraw.click();
  await expect(withdraw).toHaveCount(0);
  await expect(coordinator.getByRole("heading", { name: "Invitations waiting" })).toHaveCount(0);

  await coordinatorPhone.close();
  await coachPhone.close();
});

test("the last coordinator can't give up coordinator rights", async ({ browser, baseURL }) => {
  const facilityId = await createFacility(`Pool ${randomUUID().slice(0, 8)}`);
  const email = `e2e-last-${randomUUID()}@example.test`;
  const phone = await newPhone(browser, baseURL);
  const page = await phone.newPage();
  await signUp(page, "Ola", email);
  await giveRoles(facilityId, email, ["STAFF", "COORDINATOR"]);

  await page.goto(`/facilities/${facilityId}/team`);
  await page.getByRole("link", { name: "Change roles: Ola Nowak" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Roles of Ola Nowak" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Coordinator rights" }).uncheck();
  await page.getByRole("button", { name: "Save roles" }).click();

  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "The facility needs at least one coordinator. Give someone else coordinator rights first.",
  );
  await expect(page.getByRole("checkbox", { name: "Coordinator rights" })).toBeChecked();
  expect(await overflowsSideways(page)).toBe(false);
  await phone.close();
});

/**
 * A coach, Cezary Trener (Coach and Staff), who coaches one future class as a
 * substitute next to the group's own coach, Anna Druga. Returns Cezary's id.
 *
 * The class is far in the future, so it isn't started or cancelled. Its week
 * is an earlier one: the daily session job (other specs run it against this
 * shared database) generates and cancels only from the current week on, so it
 * leaves this class and its coaches alone. The same is done in
 * schedule-views.spec.ts.
 */
async function seedSubstituteCoach(facilityId: string): Promise<string> {
  return withOwner(async (client) => {
    const person = async (givenName: string, familyName: string, kinds: string[]) => {
      const id = randomUUID();
      await client.query(
        "insert into person (id, given_name, family_name, updated_at) values ($1, $2, $3, now())",
        [id, givenName, familyName],
      );
      for (const kind of kinds) {
        await client.query(
          `insert into facility_role (id, facility_id, person_id, kind)
           values (gen_random_uuid(), $1, $2, $3::facility_role_kind)`,
          [facilityId, id, kind],
        );
      }
      return id;
    };
    const coachId = await person("Cezary", "Trener", ["COACH", "STAFF"]);
    const groupCoachId = await person("Anna", "Druga", ["COACH"]);
    const spaceId = randomUUID();
    await client.query(
      "insert into space (id, facility_id, name, updated_at) values ($1, $2, 'Kort 1', now())",
      [spaceId, facilityId],
    );
    const groupId = randomUUID();
    await client.query(
      `insert into "group" (id, facility_id, name_pl, name_en, capacity, level_id, updated_at)
       select $1, $2, 'Tenis juniorzy', 'Junior tennis', 8, id, now()
         from proficiency_level where facility_id = $2 order by position limit 1`,
      [groupId, facilityId],
    );
    await client.query(
      "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
      [facilityId, groupId, groupCoachId],
    );
    const startsAt = new Date("2099-06-09T17:00:00Z");
    const sessionId = randomUUID();
    await client.query(
      `insert into session
         (id, facility_id, group_id, weekly_time_id, week_of, local_date, starts_at, ends_at, space_id, capacity, updated_at)
       values ($1, $2, $3, gen_random_uuid(), $4, '2099-06-09', $5, $6, $7, 8, now())`,
      [
        sessionId,
        facilityId,
        groupId,
        "2026-01-05",
        startsAt,
        new Date(startsAt.getTime() + 90 * 60_000),
        spaceId,
      ],
    );
    for (const personId of [coachId, groupCoachId]) {
      await client.query(
        `insert into session_coach (facility_id, session_id, person_id, starts_at, ends_at, cancelled)
         values ($1, $2, $3, $4, $5, false)`,
        [facilityId, sessionId, personId, startsAt, new Date(startsAt.getTime() + 90 * 60_000)],
      );
    }
    return coachId;
  });
}

/** How many classes a person coaches, as the owner sees them. */
async function classesCoached(personId: string): Promise<number> {
  return withOwner(async (client) => {
    const { rows } = await client.query<{ count: string }>(
      "select count(*) from session_coach where person_id = $1",
      [personId],
    );
    return Number(rows[0]?.count ?? 0);
  });
}

test("taking the Coach role from someone with future classes asks first, in a dialog", async ({
  browser,
  baseURL,
}) => {
  const facilityId = await createFacility(`Klub ${randomUUID().slice(0, 8)}`);
  const email = `e2e-classes-${randomUUID()}@example.test`;
  const phone = await newPhone(browser, baseURL);
  const page = await phone.newPage();
  await signUp(page, "Ola", email);
  await giveRoles(facilityId, email, ["STAFF", "COORDINATOR"]);
  const coachId = await seedSubstituteCoach(facilityId);

  await page.goto(`/facilities/${facilityId}/team`);
  await page.getByRole("link", { name: "Change roles: Cezary Trener" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Roles of Cezary Trener" }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: "Coach", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save roles" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("They coach 1 future class");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await classesCoached(coachId)).toBe(1);

  // Sending the form resets its boxes to the saved roles, so Coach is ticked again.
  await page.getByRole("checkbox", { name: "Coach", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save roles" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Yes, remove them from those classes" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Roles saved.");
  await expect(dialog).toBeHidden();
  expect(await classesCoached(coachId)).toBe(0);
  expect(await overflowsSideways(page)).toBe(false);
  await phone.close();
});
