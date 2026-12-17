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

/** Each test presents its own client address, as the other end-to-end specs do. */
async function useOwnAddress(context: BrowserContext, baseURL: string | undefined, locale: string) {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
  await context.addCookies([{ name: "locale", value: locale, url: baseURL ?? "" }]);
}

/** Fills in and submits the sign-up form on the page it is on. */
async function fillSignUp(page: Page, email: string, givenName: string): Promise<void> {
  await page.locator('input[name="givenName"]').fill(givenName);
  await page.locator('input[name="familyName"]').fill("Nowak");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("correct horse battery");
  await page.locator('button[type="submit"]').click();
}

/** The link in the e-mail the app sent to `email`, once it has been sent. */
async function confirmationLink(email: string): Promise<string> {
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
  return link ?? "";
}

/** Signs up in the browser and opens the e-mailed link, which signs in. */
async function signUp(page: Page, email: string, givenName: string): Promise<void> {
  await page.goto("/sign-up");
  await fillSignUp(page, email, givenName);
  await page.goto(await confirmationLink(email));
  await expect(page).toHaveURL("/");
}

interface Club {
  readonly facilityId: string;
  readonly spaceId: string;
  readonly coachId: string;
}

/** A facility where the person signed up with `email` is its coach, with a court. */
async function clubWithCoach(email: string): Promise<Club> {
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
    const coachId = rows[0]?.person_id ?? "";
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, 'COACH')`,
      [facilityId, coachId],
    );
    await client.query(
      "insert into space (id, facility_id, name, updated_at) values ($1, $2, 'Kort 1', now())",
      [spaceId, facilityId],
    );
    return { facilityId, spaceId, coachId };
  });
}

/** "Tenis juniorzy" on Tuesdays 18:00–19:30 at Kort 1, coached by `coachId`, with no members yet. */
async function groupCoachedBy({ facilityId, spaceId, coachId }: Club): Promise<string> {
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

test("someone asks to join a group, and its coach accepts from the next class", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-join-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  const groupId = await groupCoachedBy(club);

  // The applicant has no role at the facility, only a login.
  const applicantContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(applicantContext, baseURL, "en");
    const applicant = await applicantContext.newPage();
    await signUp(applicant, `e2e-join-applicant-${randomUUID()}@example.test`, "Ola");

    await applicant.goto(`/facilities/${club.facilityId}/join`);
    await expect(applicant.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
    await applicant.getByRole("button", { name: "Ask to join" }).click();
    await expect(
      applicant.getByText("Your request has been sent. You will see the answer here."),
    ).toBeVisible();
    expect(await overflowsSideways(applicant)).toBe(false);

    // The coach sees the waiting request, by name, and accepts it.
    await page.goto(`/facilities/${club.facilityId}/groups/${groupId}`);
    await expect(page.getByRole("heading", { name: "Requests to join" })).toBeVisible();
    await expect(page.getByText("Ola Nowak")).toBeVisible();
    await page.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(
      page.getByText("Accepted. They are in the group from its next class."),
    ).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);

    // The applicant now belongs to the group.
    await applicant.goto(`/facilities/${club.facilityId}/requests`);
    await expect(applicant.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(applicant.getByText(/In the group from/)).toBeVisible();
    expect(await overflowsSideways(applicant)).toBe(false);
  } finally {
    await applicantContext.close();
  }
});

test("a coach declines a request with a reason, and the requester sees it", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-decline-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  const groupId = await groupCoachedBy(club);

  const applicantContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(applicantContext, baseURL, "en");
    const applicant = await applicantContext.newPage();
    await signUp(applicant, `e2e-decline-applicant-${randomUUID()}@example.test`, "Ola");

    await applicant.goto(`/facilities/${club.facilityId}/join`);
    await applicant.getByRole("button", { name: "Ask to join" }).click();
    await expect(
      applicant.getByText("Your request has been sent. You will see the answer here."),
    ).toBeVisible();

    await page.goto(`/facilities/${club.facilityId}/groups/${groupId}`);
    await expect(page.getByText("Ola Nowak")).toBeVisible();
    // Both answers sit inside the request's card, not past its edge (AC5 audit).
    const fitsInCard = await page
      .getByRole("button", { name: "Decline", exact: true })
      .evaluate((button) => {
        const form = button.closest("form");
        return (
          form !== null &&
          button.getBoundingClientRect().right <= form.getBoundingClientRect().right + 1
        );
      });
    expect(fitsInCard).toBe(true);
    await page
      .getByLabel("Reason for declining (the person sees it)", { exact: true })
      .fill("The group is full this term.");
    await page.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(page.getByText("Declined. The person sees your reason.")).toBeVisible();
    await expect(page.getByText("Ola Nowak")).toHaveCount(0);
    expect(await overflowsSideways(page)).toBe(false);

    await applicant.goto(`/facilities/${club.facilityId}/requests`);
    await expect(applicant.getByText("Declined", { exact: true })).toBeVisible();
    await expect(applicant.getByText("Reason: The group is full this term.")).toBeVisible();
    expect(await overflowsSideways(applicant)).toBe(false);
  } finally {
    await applicantContext.close();
  }
});

test("signs in from the join page and lands back on it", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-return-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  await groupCoachedBy(club);

  const applicantContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(applicantContext, baseURL, "en");
    const applicant = await applicantContext.newPage();
    const applicantEmail = `e2e-return-applicant-${randomUUID()}@example.test`;
    await signUp(applicant, applicantEmail, "Ola");
    await applicant.getByRole("button", { name: "Sign out" }).click();
    await expect(
      applicant.getByRole("banner").getByRole("link", { name: "Sign in" }),
    ).toBeVisible();

    await applicant.goto(`/facilities/${club.facilityId}/join`);
    await expect(applicant).toHaveURL(/\/sign-in\?next=/);
    await applicant.getByLabel("E-mail", { exact: true }).fill(applicantEmail);
    await applicant.getByLabel("Password", { exact: true }).fill("correct horse battery");
    expect(await overflowsSideways(applicant)).toBe(false);
    await applicant.getByRole("main").getByRole("button", { name: "Sign in" }).click();

    await expect(applicant).toHaveURL(`/facilities/${club.facilityId}/join`);
    await expect(applicant.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
    expect(await overflowsSideways(applicant)).toBe(false);
  } finally {
    await applicantContext.close();
  }
});

test("creates an account from the join page, and lands back on it after confirming", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-return-up-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  await groupCoachedBy(club);

  const newcomerContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(newcomerContext, baseURL, "en");
    const newcomer = await newcomerContext.newPage();
    const newcomerEmail = `e2e-return-newcomer-${randomUUID()}@example.test`;
    await newcomer.goto(`/facilities/${club.facilityId}/join`);
    await expect(newcomer).toHaveURL(/\/sign-in\?next=/);
    await newcomer.getByRole("link", { name: "Create an account", exact: true }).click();
    await expect(newcomer).toHaveURL(/\/sign-up\?next=/);

    await fillSignUp(newcomer, newcomerEmail, "Ola");
    await expect(newcomer.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();
    expect(await overflowsSideways(newcomer)).toBe(false);

    await newcomer.goto(await confirmationLink(newcomerEmail));
    await expect(newcomer).toHaveURL(`/facilities/${club.facilityId}/join`);
    await expect(newcomer.getByRole("heading", { name: "Junior tennis" })).toBeVisible();
    expect(await overflowsSideways(newcomer)).toBe(false);
  } finally {
    await newcomerContext.close();
  }
});

/**
 * Makes the person a member of the group since 1 January, with the Member role
 * that adding someone gives, as an operator would.
 */
async function addMembership(club: Club, groupId: string, personId: string): Promise<void> {
  await withOwner(async (client) => {
    await client.query(
      `insert into facility_role (id, facility_id, person_id, kind)
       values (gen_random_uuid(), $1, $2, 'MEMBER') on conflict do nothing`,
      [club.facilityId, personId],
    );
    await client.query(
      `insert into group_membership (id, facility_id, group_id, person_id, starts_on, updated_at)
       values (gen_random_uuid(), $1, $2, $3, '2026-01-01', now())`,
      [club.facilityId, groupId, personId],
    );
  });
}

/** The person id of the account signed up with `email`. */
async function personWithEmail(email: string): Promise<string> {
  return withOwner(async (client) => {
    const { rows } = await client.query<{ person_id: string }>(
      "select person_id from auth_user where email = $1",
      [email],
    );
    return rows[0]?.person_id ?? "";
  });
}

test("a member withdraws a request and leaves a group, and sees each answer", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-leave-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  const groupId = await groupCoachedBy(club);

  const memberContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    await useOwnAddress(memberContext, baseURL, "en");
    const member = await memberContext.newPage();
    const memberEmail = `e2e-leave-member-${randomUUID()}@example.test`;
    await signUp(member, memberEmail, "Ola");

    await member.goto(`/facilities/${club.facilityId}/join`);
    await member.getByRole("button", { name: "Ask to join" }).click();
    await expect(
      member.getByText("Your request has been sent. You will see the answer here."),
    ).toBeVisible();

    await member.goto(`/facilities/${club.facilityId}/requests`);
    await member.getByRole("button", { name: "Withdraw request" }).click();
    await expect(member.getByText("Request withdrawn.")).toBeVisible();
    await expect(member.getByText("Withdrawn", { exact: true })).toBeVisible();
    await expect(member.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);

    await addMembership(club, groupId, await personWithEmail(memberEmail));
    await member.reload();
    await member.locator("summary", { hasText: "Leave group…" }).click();
    await member.getByRole("button", { name: "Yes, leave the group" }).click();
    await expect(member.getByText("You have left the group from its next class.")).toBeVisible();
    await expect(member.getByText(/^Leaving the group from /)).toBeVisible();
    await expect(member.getByText("Leave group…")).toHaveCount(0);
    expect(await overflowsSideways(member)).toBe(false);

    // The group's coach sees that she is leaving, and can't remove her again.
    await page.goto(`/facilities/${club.facilityId}/groups/${groupId}`);
    await expect(page.getByText("Ola Nowak")).toBeVisible();
    await expect(page.getByText(/^Leaving the group from /)).toBeVisible();
    await expect(page.getByText("Remove Ola Nowak")).toHaveCount(0);
  } finally {
    await memberContext.close();
  }
});

test("a coach removes a member and sees the answer", async ({ page, context, baseURL }) => {
  await useOwnAddress(context, baseURL, "en");
  const coachEmail = `e2e-remove-coach-${randomUUID()}@example.test`;
  await signUp(page, coachEmail, "Cezary");
  const club = await clubWithCoach(coachEmail);
  const groupId = await groupCoachedBy(club);
  const memberId = randomUUID();
  await withOwner((client) =>
    client.query(
      `insert into person (id, given_name, family_name, email, updated_at)
       values ($1, 'Ola', 'Kowalska', $2, now())`,
      [memberId, `e2e-removed-${randomUUID()}@example.test`],
    ),
  );
  await addMembership(club, groupId, memberId);

  await page.goto(`/facilities/${club.facilityId}/groups/${groupId}`);
  await expect(page.getByText("Ola Kowalska", { exact: true })).toBeVisible();
  await page.locator("summary", { hasText: "Remove Ola Kowalska" }).click();
  await page.getByRole("button", { name: "Remove Ola Kowalska" }).click();
  await expect(page.getByText("Removed from the group from its next class.")).toBeVisible();
  await expect(page.getByText(/^Leaving the group from /)).toBeVisible();
  await expect(page.getByText("Remove Ola Kowalska")).toHaveCount(0);
  expect(await overflowsSideways(page)).toBe(false);
});
