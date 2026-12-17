import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, test, type Page } from "@playwright/test";

import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";
import { createDatabaseClient } from "../src/lib/db/client";
import { withFacility } from "../src/lib/db/facility-scope";
import { readDevelopmentInbox } from "../src/lib/email/development-inbox";
import { createFacilityWithCoordinator } from "../src/lib/facility-settings/create-facility";

import { e2eInboxDirectory } from "./e2e-environment";

test.use({ viewport: { width: 360, height: 780 } });

const password = "correct horse battery";

/** Each test presents its own client address, as Better Auth limits attempts per address. */
async function useOwnAddress(context: BrowserContext): Promise<void> {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  // 198.18.0.0/15 is reserved for testing (RFC 2544).
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
}

/** Signs up in English and confirms the e-mail, which signs the person in. */
async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("First name", { exact: true }).fill("Kora");
  await page.getByLabel("Surname", { exact: true }).fill("Nowak");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your e-mail" })).toBeVisible();

  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const message = (await readDevelopmentInbox(e2eInboxDirectory))
          .filter((m) => m.to === email)
          .at(-1);
        link = message === undefined ? undefined : /https?:\/\/\S+/.exec(message.text)?.[0];
        return link !== undefined;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  await page.goto(link ?? "");
  await expect(page.getByText("Signed in as Kora Nowak")).toBeVisible();
}

/** What the operator's script does: a facility, with this person as its coordinator. */
async function createFacilityFor(email: string, name: string): Promise<string> {
  const db = createDatabaseClient(e2eTestDatabaseUrl());
  try {
    const { facilityId } = await createFacilityWithCoordinator(db, {
      name,
      timeZone: "Europe/Warsaw",
      coordinatorEmail: email,
    });
    return facilityId;
  } finally {
    await db.$disconnect();
  }
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

async function expectTappable(page: Page, name: string): Promise<void> {
  const box = await page.getByRole("button", { name, exact: true }).first().boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

test("a coordinator adds, renames and archives spaces, and renames the facility", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  const email = `e2e-coordinator-${randomUUID()}@example.test`;
  await signUp(page, email);
  const facilityId = await createFacilityFor(email, "Tennis Club");

  await page.goto(`/facilities/${facilityId}/more`);
  await page.getByRole("link", { name: "Courts and spaces" }).click();
  await expect(page).toHaveURL(`/facilities/${facilityId}/spaces`);
  await expect(page.getByRole("heading", { name: "Courts and spaces", level: 1 })).toBeVisible();
  await expect(page.getByText("No courts or spaces yet.")).toBeVisible();

  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Court 1");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const list = page.getByRole("list").filter({ hasText: "Court 1" });
  await expect(list.getByText("Court 1", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("");

  await name.fill("Court 2");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Court 2", { exact: true })).toBeVisible();

  // The same name again, in another case, is refused.
  await name.fill("court 1");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Another court or space already has this name.",
  );

  await expectTappable(page, "Add");
  await expectTappable(page, "Rename Court 2");
  expect(await overflowsSideways(page)).toBe(false);

  await page.getByRole("button", { name: "Rename Court 2" }).click();
  await page.getByLabel("New name for Court 2").fill("Main hall");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Main hall", { exact: true })).toBeVisible();
  await expect(page.getByText("Court 2", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Archive Court 1" }).click();
  await expect(page.getByText("Archive Court 1? It stays in past sessions")).toBeVisible();
  await page.getByRole("button", { name: "Yes, archive" }).click();
  await expect(page.getByRole("heading", { name: "Archived" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive Court 1" })).toHaveCount(0);
  expect(await overflowsSideways(page)).toBe(false);

  // The same screen in Polish and Ukrainian, chosen with the language switcher
  // (a signed-in person's saved language wins over the cookie).
  for (const [from, locale, title] of [
    ["Language", "pl", "Korty i sale"],
    ["Język", "uk", "Корти й зали"],
    ["Мова", "en", "Courts and spaces"],
  ] as const) {
    await page.getByLabel(from, { exact: true }).selectOption(locale);
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);
  }

  // Facility settings: the name changes; the time zone is only shown.
  await page.goto(`/facilities/${facilityId}/more`);
  await page.getByRole("link", { name: "Facility settings" }).click();
  await expect(page.getByText("Europe/Warsaw")).toBeVisible();
  await page.getByLabel("Facility name", { exact: true }).fill("Tennis Club Warsaw");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Saved.");
  await expectTappable(page, "Save");
  expect(await overflowsSideways(page)).toBe(false);

  await page.goto(`/facilities/${facilityId}/more`);
  await expect(page.getByRole("heading", { name: "Tennis Club Warsaw", level: 1 })).toBeVisible();
});

test("a member sees no settings, and the screens answer not found", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  const email = `e2e-member-${randomUUID()}@example.test`;
  await signUp(page, email);

  // A facility someone else coordinates, where this person is a member.
  const db = createDatabaseClient(e2eTestDatabaseUrl());
  let facilityId: string;
  try {
    const coordinator = await db.person.create({
      data: { givenName: "Ewa", familyName: "Kowal", email: `e2e-${randomUUID()}@example.test` },
    });
    ({ facilityId } = await createFacilityWithCoordinator(db, {
      name: "Swim Club",
      timeZone: "Europe/Warsaw",
      coordinatorEmail: coordinator.email ?? "",
    }));
    const member = await db.person.findFirstOrThrow({ where: { email } });
    await withFacility(db, facilityId, (tx) =>
      tx.facilityRole.create({ data: { personId: member.id, kind: "MEMBER" } }),
    );
  } finally {
    await db.$disconnect();
  }

  await page.goto(`/facilities/${facilityId}/more`);
  await expect(page.getByRole("heading", { name: "Swim Club" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Courts and spaces" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Facility settings" })).toHaveCount(0);

  for (const screen of ["spaces", "settings"]) {
    const response = await page.goto(`/facilities/${facilityId}/${screen}`);
    expect(response?.status()).toBe(404);
  }
});
