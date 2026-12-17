import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import pg from "pg";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";

import { e2eCronSecret, e2eInboxDirectory } from "./e2e-environment";

async function withOwner<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: e2eTestDatabaseUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Each test presents its own client address, as the other end-to-end specs do. */
async function useOwnAddress(context: BrowserContext, baseURL: string | undefined, locale: string) {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
  await context.addCookies([{ name: "locale", value: locale, url: baseURL ?? "" }]);
}

/** Signs up in the browser and opens the e-mailed link, which signs in. */
async function signUp(
  page: Page,
  email: string,
  givenName: string,
  familyName: string,
): Promise<void> {
  await page.goto("/sign-up");
  await page.locator('input[name="givenName"]').fill(givenName);
  await page.locator('input[name="familyName"]').fill(familyName);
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

/** The ISO day of the week (1 = Monday … 7 = Sunday) of the facility's date `offset` days from today. */
function isoDayAhead(offset: number): { readonly date: string; readonly isoDay: number } {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);
  const moment = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, (day ?? 1) + offset));
  return {
    date: moment.toISOString().slice(0, 10),
    isoDay: ((moment.getUTCDay() + 6) % 7) + 1,
  };
}

interface Club {
  readonly facilityId: string;
  readonly groupId: string;
  readonly jogaId: string;
  readonly coachId: string;
  readonly memberId: string;
}

/**
 * A club with the coach (the signed-in account, or a coach without a login), a
 * member with a membership, the group "Junior tennis" on Kort 1 three days from
 * now at 18:00 and, when `todayClass` is set, at 22:00 today, and the group
 * "Joga" five days from now on Kort 2 with room for everyone.
 */
async function seedClub(options: {
  readonly coachEmail?: string;
  readonly memberEmail: string;
  readonly todayClass?: boolean;
  readonly capacity?: number;
}): Promise<Club> {
  const three = isoDayAhead(3);
  const five = isoDayAhead(5);
  const today = isoDayAhead(0);
  return withOwner(async (client) => {
    const facilityId = randomUUID();
    await client.query("insert into facility (id, name, updated_at) values ($1, $2, now())", [
      facilityId,
      "Klub Tenisowy",
    ]);
    const personOf = async (email: string) => {
      const { rows } = await client.query<{ person_id: string }>(
        "select person_id from auth_user where email = $1",
        [email],
      );
      return rows[0]?.person_id ?? "";
    };
    const newPerson = async (givenName: string, familyName: string) => {
      const id = randomUUID();
      await client.query(
        "insert into person (id, given_name, family_name, updated_at) values ($1, $2, $3, now())",
        [id, givenName, familyName],
      );
      return id;
    };
    const coachId =
      options.coachEmail === undefined
        ? await newPerson("Cezary", "Trener")
        : await personOf(options.coachEmail);
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, 'COACH')`,
      [facilityId, coachId],
    );
    const memberId = await personOf(options.memberEmail);
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, 'MEMBER')`,
      [facilityId, memberId],
    );
    const kortOne = randomUUID();
    const kortTwo = randomUUID();
    for (const [id, name] of [
      [kortOne, "Kort 1"],
      [kortTwo, "Kort 2"],
    ] as const) {
      await client.query(
        "insert into space (id, facility_id, name, updated_at) values ($1, $2, $3, now())",
        [id, facilityId, name],
      );
    }
    const groupId = randomUUID();
    await client.query(
      `insert into "group" (id, facility_id, name_pl, name_en, capacity, level_id, enrollment_mode, updated_at)
       select $1, $2, 'Tenis juniorzy', 'Junior tennis', $3, id, 'BOTH', now()
         from proficiency_level where facility_id = $2 order by position limit 1`,
      [groupId, facilityId, options.capacity ?? 8],
    );
    const times: [number, number, number, string][] = [[three.isoDay, 1080, 90, kortOne]];
    if (options.todayClass === true) times.push([today.isoDay, 1320, 60, kortOne]);
    for (const [day, start, duration, space] of times) {
      await client.query(
        `insert into group_weekly_time
           (id, facility_id, group_id, day_of_week, start_minute, duration_minutes, space_id, updated_at)
         values (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now())`,
        [facilityId, groupId, day, start, duration, space],
      );
    }
    await client.query(
      "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
      [facilityId, groupId, coachId],
    );
    await client.query(
      `insert into group_membership (id, facility_id, group_id, person_id, starts_on, updated_at)
       values (gen_random_uuid(), $1, $2, $3, '2026-01-01', now())`,
      [facilityId, groupId, memberId],
    );
    const jogaId = randomUUID();
    await client.query(
      `insert into "group" (id, facility_id, name_pl, name_en, capacity, level_id, enrollment_mode, updated_at)
       select $1, $2, 'Joga', 'Yoga', 5, id, 'BOTH', now()
         from proficiency_level where facility_id = $2 order by position limit 1`,
      [jogaId, facilityId],
    );
    await client.query(
      `insert into group_weekly_time
         (id, facility_id, group_id, day_of_week, start_minute, duration_minutes, space_id, updated_at)
       values (gen_random_uuid(), $1, $2, $3, 1080, 60, $4, now())`,
      [facilityId, jogaId, five.isoDay, kortTwo],
    );
    await client.query(
      "insert into group_coach (facility_id, group_id, person_id) values ($1, $2, $3)",
      [facilityId, jogaId, coachId],
    );
    return { facilityId, groupId, jogaId, coachId, memberId };
  });
}

/** The class of a group on the facility's date `offset` days from today. */
async function classOf(groupId: string, offset: number): Promise<string> {
  const { date } = isoDayAhead(offset);
  return withOwner(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "select id from session where group_id = $1 and local_date = $2::date order by starts_at limit 1",
      [groupId, date],
    );
    return rows[0]?.id ?? "";
  });
}

/** A person with no login, given the member role at the facility. */
async function addMember(
  facilityId: string,
  givenName: string,
  familyName: string,
): Promise<string> {
  return withOwner(async (client) => {
    const id = randomUUID();
    await client.query(
      "insert into person (id, given_name, family_name, updated_at) values ($1, $2, $3, now())",
      [id, givenName, familyName],
    );
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, 'MEMBER')`,
      [facilityId, id],
    );
    return id;
  });
}

async function generateSessions(page: Page): Promise<void> {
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

test.use({ viewport: { width: 360, height: 780 } });

test("the coach sees who is coming, with drop-in and make-up badges, and the absence under absences", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-today-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary", "Trener");
  const memberContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(memberContext, baseURL, "en");
    const zofiaPage = await memberContext.newPage();
    const zofiaEmail = `e2e-today-member-${randomUUID()}@example.test`;
    await signUp(zofiaPage, zofiaEmail, "Zofia", "Gracz");
    const club = await seedClub({ coachEmail, memberEmail: zofiaEmail, todayClass: true });
    await generateSessions(page);
    const session = await classOf(club.groupId, 0);

    // A drop-in (Tomek), a make-up (Lena, booked with a credit) and Zofia's notice given in time.
    const tomek = await addMember(club.facilityId, "Tomek", "Wójcik");
    const lena = await addMember(club.facilityId, "Lena", "Kaczmarek");
    await withOwner(async (client) => {
      await client.query(
        `insert into session_enrolment (id, facility_id, session_id, person_id, kind, updated_at)
         values (gen_random_uuid(), $1, $2, $3, 'DROP_IN', now())`,
        [club.facilityId, session, tomek],
      );
      const { rows } = await client.query<{ id: string }>(
        `insert into make_up_credit
           (id, facility_id, person_id, source, missed_session_id, missed_on, expires_on, status,
            booked_session_id, booked_at, updated_at)
         values (gen_random_uuid(), $1, $2, 'SESSION_CANCELLED', $3, '2026-11-20', '2026-12-20', 'BOOKED',
                 $3, now(), now())
         returning id`,
        [club.facilityId, lena, session],
      );
      await client.query(
        `insert into session_enrolment (id, facility_id, session_id, person_id, kind, make_up_credit_id, updated_at)
         values (gen_random_uuid(), $1, $2, $3, 'MAKE_UP', $4, now())`,
        [club.facilityId, session, lena, rows[0]?.id],
      );
      await client.query(
        `insert into absence_notice (id, facility_id, session_id, person_id, given_by_id, given_at, in_time, status, updated_at)
         values (gen_random_uuid(), $1, $2, $3, $3, now(), true, 'ACTIVE', now())`,
        [club.facilityId, session, club.memberId],
      );
    });

    await page.goto(`/facilities/${club.facilityId}/today`);
    await expect(page.getByRole("heading", { name: "Today's classes", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: /Junior tennis/ }).click();
    await expect(page.getByRole("heading", { name: "Junior tennis", level: 1 })).toBeVisible();

    const coming = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Who is coming" }) });
    await expect(coming.getByRole("link", { name: "Tomek Wójcik" })).toBeVisible();
    await expect(coming.getByText("Drop-in", { exact: true })).toBeVisible();
    await expect(coming.getByRole("link", { name: "Lena Kaczmarek" })).toBeVisible();
    await expect(coming.getByText("Make-up", { exact: true })).toBeVisible();
    await expect(coming.getByRole("link", { name: "Zofia Gracz" })).toHaveCount(0);
    expect(await overflowsSideways(page)).toBe(false);

    const absences = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Absences", exact: true }) });
    await expect(absences.getByRole("link", { name: "Zofia Gracz" })).toBeVisible();
    await expect(absences.getByText("In time", { exact: true })).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);
  } finally {
    await memberContext.close();
  }
});

test("the member gives an absence notice in time and withdraws it while the place is free", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const memberEmail = `e2e-week-member-${randomUUID()}@example.test`;
  await signUp(page, memberEmail, "Zofia", "Gracz");
  const club = await seedClub({ memberEmail });
  await generateSessions(page);

  await page.goto(`/facilities/${club.facilityId}/my-week`);
  await expect(page.getByRole("heading", { name: "My week", level: 1 })).toBeVisible();
  // Two Junior tennis classes fall in the next 14 days; the nearest one is the first card.
  const card = page.getByRole("listitem").filter({ hasText: "Junior tennis" }).first();
  await expect(card).toBeVisible();
  await expect(card.getByText(/In time until/)).toBeVisible();
  await expect(card.getByRole("button", { name: "I'll miss this" })).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);

  await card.getByRole("button", { name: "I'll miss this" }).click();
  await expect(
    page.getByText("Absence given in time. The place is free and the person gets a credit."),
  ).toBeVisible();
  await expect(card.getByText("Absence: in time")).toBeVisible();
  await card.getByRole("button", { name: "Coming after all" }).click();
  await expect(page.getByText("Notice withdrawn. Your place is yours again.")).toBeVisible();
  await expect(card.getByRole("button", { name: "I'll miss this" })).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
});

test("a credit shows its expiry; tapping it lists a class with a free place, and booking it", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const memberEmail = `e2e-credit-member-${randomUUID()}@example.test`;
  await signUp(page, memberEmail, "Zofia", "Gracz");
  const club = await seedClub({ memberEmail });
  await generateSessions(page);

  await page.goto(`/facilities/${club.facilityId}/my-week`);
  const card = page.getByRole("listitem").filter({ hasText: "Junior tennis" }).first();
  await card.getByRole("button", { name: "I'll miss this" }).click();
  await expect(
    page.getByText("Absence given in time. The place is free and the person gets a credit."),
  ).toBeVisible();

  const credit = page.locator("details").filter({ hasText: "Valid until" });
  await expect(credit).toHaveCount(1);
  await expect(credit.getByText(/days left|day left|left/)).toBeVisible();
  await credit.locator("summary").click();
  // Several Yoga classes fall within the credit's validity; the nearest one is listed first.
  const option = credit.getByRole("listitem").filter({ hasText: "Yoga" }).first();
  await expect(option).toBeVisible();
  await option.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Make-up booked.")).toBeVisible();
  await expect(page.getByText("You have no make-up credits.")).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
});

test("the coach declines a request to join with 'Other' and a typed reason, and the requester sees it", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-today-decline-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary", "Trener");
  const club = await seedClub({ coachEmail, memberEmail: coachEmail, todayClass: true });
  const applicantContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(applicantContext, baseURL, "en");
    const applicant = await applicantContext.newPage();
    const applicantEmail = `e2e-today-applicant-${randomUUID()}@example.test`;
    await signUp(applicant, applicantEmail, "Ola", "Nowak");
    await addMemberRole(club.facilityId, applicantEmail);
    await generateSessions(page);

    await applicant.goto(`/facilities/${club.facilityId}/join`);
    await applicant
      .getByRole("listitem")
      .filter({ hasText: "Junior tennis" })
      .getByRole("button", { name: "Ask to join" })
      .click();
    await expect(
      applicant.getByText("Your request has been sent. You will see the answer here."),
    ).toBeVisible();

    await page.goto(`/facilities/${club.facilityId}/today`);
    await page.getByRole("link", { name: /Junior tennis/ }).click();
    await expect(page.getByRole("heading", { name: "Requests to join", level: 2 })).toBeVisible();
    const decision = page.locator("form").filter({ has: page.getByLabel("Your reason") });
    await expect(decision).toHaveCount(1);
    await decision.getByLabel("Other (write your own)").check();
    await decision.getByLabel("Your reason").fill("Boisko zamknięte");
    await decision.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(page.getByText("Declined. The person sees the reason.")).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);

    await applicant.goto(`/facilities/${club.facilityId}/requests`);
    await expect(applicant.getByText("Reason: Boisko zamknięte")).toBeVisible();
    await expect(applicant.getByText("Declined", { exact: true })).toBeVisible();
    expect(await overflowsSideways(applicant)).toBe(false);
  } finally {
    await applicantContext.close();
  }
});

test("my week opens in Ukrainian with its own heading", async ({ page, context, baseURL }) => {
  await useOwnAddress(context, baseURL, "uk");
  const memberEmail = `e2e-week-uk-${randomUUID()}@example.test`;
  await signUp(page, memberEmail, "Зофія", "Ковальська");
  const club = await seedClub({ memberEmail });
  await page.goto(`/facilities/${club.facilityId}/my-week`);
  await expect(page.getByRole("heading", { name: "Мій тиждень", level: 1 })).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
});

/** Gives an existing account the member role at the facility (for an applicant who signed up). */
async function addMemberRole(facilityId: string, email: string): Promise<void> {
  await withOwner(async (client) => {
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       select gen_random_uuid(), $1, person_id, 'MEMBER' from auth_user where email = $2`,
      [facilityId, email],
    );
  });
}
