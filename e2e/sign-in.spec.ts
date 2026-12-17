import { randomUUID } from "node:crypto";

import { type BrowserContext, expect, test, type Page } from "@playwright/test";

import { readDevelopmentInbox, type StoredEmail } from "../src/lib/email/development-inbox";

import { e2eInboxDirectory } from "./e2e-environment";

test.use({ viewport: { width: 360, height: 780 } });

const password = "correct horse battery";

const languages = [
  {
    locale: "pl",
    givenName: "Imię",
    familyName: "Nazwisko",
    email: "E-mail",
    password: "Hasło",
    createAccount: "Załóż konto",
    checkEmail: "Sprawdź skrzynkę e-mail",
    verifySubject: "Potwierdź swój e-mail w GrafikSport",
    signIn: "Zaloguj się",
    signOut: "Wyloguj się",
    signedInAs: "Zalogowano jako Ola Nowak",
  },
  {
    locale: "en",
    givenName: "First name",
    familyName: "Surname",
    email: "E-mail",
    password: "Password",
    createAccount: "Create account",
    checkEmail: "Check your e-mail",
    verifySubject: "Confirm your e-mail for GrafikSport",
    signIn: "Sign in",
    signOut: "Sign out",
    signedInAs: "Signed in as Ola Nowak",
  },
  {
    locale: "uk",
    givenName: "Ім’я",
    familyName: "Прізвище",
    email: "Електронна пошта",
    password: "Пароль",
    createAccount: "Створити обліковий запис",
    checkEmail: "Перевірте пошту",
    verifySubject: "Підтвердьте електронну пошту в GrafikSport",
    signIn: "Увійти",
    signOut: "Вийти",
    signedInAs: "Ви увійшли як Ola Nowak",
  },
] as const;

/**
 * Better Auth limits sign-in and sign-up attempts per client address (3 in
 * 10 seconds in production). The tests run in parallel from one machine, so
 * each presents its own address, as different people's phones would.
 */
async function useOwnAddress(context: BrowserContext): Promise<void> {
  const part = () => String(Math.floor(Math.random() * 254) + 1);
  // 198.18.0.0/15 is reserved for testing (RFC 2544).
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${part()}.${part()}` });
}

/** The form's own message, not Next.js's route announcer (also an alert). */
function formAlert(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

async function overflowsSideways(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

/** Waits for the app to "send" an e-mail to `address`, and returns the newest. */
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

for (const language of languages) {
  test(`signs up, confirms the e-mail, signs out and in again, in ${language.locale}`, async ({
    page,
    context,
    baseURL,
  }) => {
    await useOwnAddress(context);
    await context.addCookies([{ name: "locale", value: language.locale, url: baseURL ?? "" }]);
    const email = `e2e-${language.locale}-${randomUUID()}@example.test`;

    await page.goto("/sign-up");
    await expect(page.locator("html")).toHaveAttribute("lang", language.locale);
    await page.getByLabel(language.givenName, { exact: true }).fill("Ola");
    await page.getByLabel(language.familyName, { exact: true }).fill("Nowak");
    await page.getByLabel(language.email, { exact: true }).fill(email);
    await page.getByLabel(language.password, { exact: true }).fill(password);
    expect(await overflowsSideways(page)).toBe(false);
    const submit = page.getByRole("button", { name: language.createAccount });
    expect((await submit.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await submit.click();

    await expect(page.getByRole("heading", { name: language.checkEmail })).toBeVisible();
    const message = await emailTo(email);
    expect(message.subject).toBe(language.verifySubject);

    // The link confirms the address and signs the person in.
    await page.goto(linkIn(message));
    await expect(page).toHaveURL("/");
    await expect(page.getByText(language.signedInAs)).toBeVisible();

    // The header's link: the home page also has a sign-in button (the same words).
    await page.getByRole("button", { name: language.signOut }).click();
    await expect(
      page.getByRole("banner").getByRole("link", { name: language.signIn }),
    ).toBeVisible();
    await expect(page.getByText(language.signedInAs)).toHaveCount(0);

    await page.getByRole("banner").getByRole("link", { name: language.signIn }).click();
    await expect(page).toHaveURL("/sign-in");
    await page.getByLabel(language.email, { exact: true }).fill(email);
    await page.getByLabel(language.password, { exact: true }).fill(password);
    expect(await overflowsSideways(page)).toBe(false);
    await page.getByRole("main").getByRole("button", { name: language.signIn }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByText(language.signedInAs)).toBeVisible();
    expect(await overflowsSideways(page)).toBe(false);

    // A facility where they have no role is refused, as if it didn't exist.
    const facility = await page.goto(`/facilities/${randomUUID()}`);
    expect(facility?.status()).toBe(404);
  });
}

test("resets a forgotten password from the e-mailed link", async ({ page, context, baseURL }) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "en", url: baseURL ?? "" }]);
  const email = `e2e-reset-${randomUUID()}@example.test`;
  await page.goto("/sign-up");
  await page.getByLabel("First name", { exact: true }).fill("Ola");
  await page.getByLabel("Surname", { exact: true }).fill("Nowak");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.goto(linkIn(await emailTo(email)));
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();

  await page.goto("/forgot-password");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText(`If an account uses ${email}`)).toBeVisible();

  const message = await emailTo(email);
  expect(message.subject).toBe("Reset your GrafikSport password");
  await page.goto(linkIn(message));
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  const newPassword = "a brand new passphrase";
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Save password" }).click();

  await expect(page.getByText("Your password is changed.")).toBeVisible();
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Signed in as Ola Nowak")).toBeVisible();
});

test("refuses a wrong password, and slows down repeated tries", async ({
  page,
  context,
  baseURL,
}) => {
  await useOwnAddress(context);
  await context.addCookies([{ name: "locale", value: "pl", url: baseURL ?? "" }]);
  await page.goto("/sign-in");
  await page.getByLabel("E-mail", { exact: true }).fill(`nobody-${randomUUID()}@example.test`);
  await page.getByLabel("Hasło", { exact: true }).fill("not the password");
  const submit = page.getByRole("main").getByRole("button", { name: "Zaloguj się" });

  await submit.click();
  await expect(formAlert(page)).toHaveText("Nieprawidłowy e-mail lub hasło.");

  // Better Auth allows 3 tries in 10 seconds from one address.
  for (let attempt = 2; attempt <= 3; attempt += 1) {
    await submit.click();
    await expect(submit).toBeEnabled();
  }
  await submit.click();
  await expect(formAlert(page)).toHaveText("Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie.");
});

test("doesn't open a facility for someone signed out", async ({ page }) => {
  await page.goto(`/facilities/${randomUUID()}`);
  await expect(page).toHaveURL("/sign-in");
});
