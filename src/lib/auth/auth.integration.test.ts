import { randomUUID } from "node:crypto";

import { APIError } from "better-auth/api";
import type { GoogleProfile } from "better-auth/social-providers";
import { afterAll, describe, expect, it } from "vitest";

import { addRole, createFacility } from "@/__test-utils__/facility-data";
import { linkIn, RecordingEmailSender } from "@/__test-utils__/recording-email-sender";
import { testAppDatabaseUrl } from "@/__test-utils__/test-database-url";
import { createDatabaseClient } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";

import { createAuth } from "./auth";
import { FacilityAccessDeniedError, requireFacilityAccess } from "./facility-access";
import { toSignedIn } from "./signed-in";

const db = createDatabaseClient(testAppDatabaseUrl());
const baseURL = "http://localhost:3000";
const secret = "integration-tests-only-secret-0123456789abcdef";
const password = "correct horse battery";

afterAll(async () => {
  await db.$disconnect();
});

function newEmail(): string {
  return `${randomUUID()}@example.test`;
}

/**
 * A social provider that accepts any ID token and says it belongs to
 * `profile`, standing in for Google's servers. Google identifies the person
 * by the token's `sub`.
 */
function fakeProvider(profile: {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
}) {
  const { id, ...user } = profile;
  const image = "https://example.test/photo.jpg";
  // Only the fields Better Auth reads; the rest of each provider's profile
  // doesn't matter here.
  const data = {
    sub: id,
    email: user.email,
    email_verified: user.emailVerified,
    name: user.name,
    picture: image,
  } as GoogleProfile;
  return {
    clientId: "test-client",
    clientSecret: "test-secret",
    verifyIdToken: (): Promise<boolean> => Promise.resolve(true),
    getUserInfo: () => Promise.resolve({ user: { ...user, image }, data }),
  };
}

type FakeProvider = ReturnType<typeof fakeProvider>;

function setUp(
  social: { google?: FakeProvider } = {},
  options: { requireEmailVerification?: boolean } = {},
) {
  const emails = new RecordingEmailSender();
  const auth = createAuth({
    baseURL,
    trustedOrigins: [],
    secret,
    database: db,
    emailSender: emails,
    requireEmailVerification: options.requireEmailVerification ?? true,
    ...(social.google && { google: social.google }),
  });
  return { auth, emails };
}

/** The Cookie header a browser would send back after these Set-Cookie headers. */
function cookiesFrom(headers: Headers): Headers {
  const cookie = headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .filter((pair) => pair !== "" && !pair.endsWith("="))
    .join("; ");
  return new Headers({ cookie });
}

async function errorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof APIError) return error.body?.code;
    throw error;
  }
  throw new Error("Expected the call to fail.");
}

type Auth = ReturnType<typeof setUp>["auth"];

async function signUpAndVerify(auth: Auth, emails: RecordingEmailSender, email: string) {
  await auth.api.signUpEmail({
    body: { name: "Ola Nowak", email, password, callbackURL: "/" },
  });
  const token = linkIn(emails.lastTo(email)).searchParams.get("token") ?? "";
  await auth.api.verifyEmail({ query: { token } });
}

async function signIn(auth: Auth, email: string, withPassword = password) {
  const { headers } = await auth.api.signInEmail({
    body: { email, password: withPassword },
    returnHeaders: true,
  });
  return cookiesFrom(headers);
}

describe("e-mail and password", () => {
  it("creates one Person with the login, from the name and the browser's language", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();

    const result = await auth.api.signUpEmail({
      body: { name: "Anna Maria Kowalska", email, password, callbackURL: "/" },
      headers: new Headers({ cookie: "theme=dark; locale=uk", "accept-language": "en" }),
    });

    expect(result.token).toBeNull();
    const login = await db.authUser.findUniqueOrThrow({
      where: { email },
      include: { person: true },
    });
    expect(login.person).toMatchObject({ givenName: "Anna Maria", familyName: "Kowalska", email });
    expect(login.locale).toBe("uk");
    expect(login.image).toBeNull();
    expect(emails.lastTo(email).subject).toBe("Підтвердьте електронну пошту в GrafikSport");
  });

  it("stores no password in plain text", async () => {
    const { auth } = setUp();
    const email = newEmail();
    await auth.api.signUpEmail({ body: { name: "Ola Nowak", email, password } });

    const account = await db.authAccount.findFirstOrThrow({
      where: { user: { email }, providerId: "credential" },
    });
    expect(account.password).not.toContain(password);
  });

  it("refuses to sign in until the e-mail is confirmed, then signs in", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await auth.api.signUpEmail({ body: { name: "Ola Nowak", email, password, callbackURL: "/" } });

    expect(await errorCode(auth.api.signInEmail({ body: { email, password } }))).toBe(
      "EMAIL_NOT_VERIFIED",
    );
    // Trying to sign in sends the link again.
    expect(emails.to(email)).toHaveLength(2);

    const link = linkIn(emails.lastTo(email));
    expect(link.origin).toBe(baseURL);
    expect(link.pathname).toBe("/api/auth/verify-email");
    await auth.api.verifyEmail({ query: { token: link.searchParams.get("token") ?? "" } });

    const cookies = await signIn(auth, email);
    const session = await auth.api.getSession({ headers: cookies });
    const person = await db.person.findUniqueOrThrow({ where: { email } });
    expect(session && toSignedIn(session.user)).toMatchObject({ personId: person.id, email });
  });

  it("refuses a wrong password", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);

    expect(
      await errorCode(auth.api.signInEmail({ body: { email, password: "wrong password!" } })),
    ).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("signs out: the session no longer works", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    const cookies = await signIn(auth, email);

    await auth.api.signOut({ headers: cookies });

    expect(await auth.api.getSession({ headers: cookies })).toBeNull();
  });

  it("keeps no IP address or browser details with the session", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    await auth.api.signInEmail({
      body: { email, password },
      headers: new Headers({ "user-agent": "Test browser", "x-forwarded-for": "203.0.113.7" }),
    });

    const sessions = await db.authSession.findMany({ where: { user: { email } } });
    expect(sessions.length).toBeGreaterThan(0);
    for (const session of sessions) {
      expect(session).toMatchObject({ ipAddress: null, userAgent: null });
    }
  });
});

describe("e-mail and password without confirmation (AUTH_REQUIRE_EMAIL_VERIFICATION=false)", () => {
  it("signs up and in at once, and sends no e-mail", async () => {
    const { auth, emails } = setUp({}, { requireEmailVerification: false });
    const email = newEmail();

    const result = await auth.api.signUpEmail({
      body: { name: "Ola Nowak", email, password, callbackURL: "/" },
    });

    expect(result.token).not.toBeNull();
    expect(emails.to(email)).toHaveLength(0);
    const cookies = await signIn(auth, email);
    const session = await auth.api.getSession({ headers: cookies });
    const person = await db.person.findUniqueOrThrow({ where: { email } });
    expect(session && toSignedIn(session.user)).toMatchObject({ personId: person.id, email });
  });

  it("refuses an e-mail that belongs to a person without a login, and leaves that person alone", async () => {
    const { auth, emails } = setUp({}, { requireEmailVerification: false });
    const email = newEmail();
    const existing = await db.person.create({
      data: { givenName: "Maria", familyName: "Nowak", email },
    });

    expect(
      await errorCode(
        auth.api.signUpEmail({ body: { name: "Ola Nowak", email, password, callbackURL: "/" } }),
      ),
    ).toBe("EMAIL_IN_USE_BY_PERSON");

    expect(emails.to(email)).toHaveLength(0);
    expect(await db.authUser.findUnique({ where: { email } })).toBeNull();
    const person = await db.person.findUniqueOrThrow({
      where: { id: existing.id },
      include: { authUser: true },
    });
    expect(person.authUser).toBeNull();
  });
});

describe("password reset", () => {
  it("sends a reset e-mail through the e-mail interface and sets the new password", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    const oldSession = await signIn(auth, email);

    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });

    const message = emails.lastTo(email);
    expect(message.subject).toBe("Zmiana hasła w GrafikSport");
    const link = linkIn(message);
    expect(link.pathname).toMatch(/^\/api\/auth\/reset-password\/[^/]+$/);
    const token = link.pathname.split("/").at(-1) ?? "";

    const newPassword = "a brand new passphrase";
    await auth.api.resetPassword({ body: { newPassword, token } });

    expect(await errorCode(auth.api.signInEmail({ body: { email, password } }))).toBe(
      "INVALID_EMAIL_OR_PASSWORD",
    );
    await expect(signIn(auth, email, newPassword)).resolves.toBeInstanceOf(Headers);
    // Other sessions end when the password changes.
    expect(await auth.api.getSession({ headers: oldSession })).toBeNull();
  });

  it("can't be used twice", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    const token = linkIn(emails.lastTo(email)).pathname.split("/").at(-1) ?? "";

    await auth.api.resetPassword({ body: { newPassword: "first new password", token } });

    expect(
      await errorCode(
        auth.api.resetPassword({ body: { newPassword: "second new password", token } }),
      ),
    ).toBe("INVALID_TOKEN");
  });

  it("sends nothing for an address without an account", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();

    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });

    expect(emails.to(email)).toHaveLength(0);
  });
});

describe("signing in with Google", () => {
  const provider = "google";

  it("gives a session linked to one Person, the same one each time", async () => {
    const email = newEmail();
    const accountId = randomUUID();
    const { auth } = setUp({
      google: fakeProvider({ id: accountId, email, name: "Jan Nowak", emailVerified: true }),
    });

    const first = await auth.api.signInSocial({
      body: { provider, idToken: { token: "valid-token" } },
      returnHeaders: true,
    });
    const second = await auth.api.signInSocial({
      body: { provider, idToken: { token: "valid-token" } },
      returnHeaders: true,
    });

    const session = await auth.api.getSession({ headers: cookiesFrom(first.headers) });
    const person = await db.person.findUniqueOrThrow({
      where: { email },
      include: { authUser: { include: { accounts: true } } },
    });
    expect(person).toMatchObject({ givenName: "Jan", familyName: "Nowak" });
    expect(session && toSignedIn(session.user)?.personId).toBe(person.id);
    expect(person.authUser?.image).toBeNull();
    expect(person.authUser?.accounts.map((a) => [a.providerId, a.accountId])).toEqual([
      [provider, accountId],
    ]);
    const again = await auth.api.getSession({ headers: cookiesFrom(second.headers) });
    expect(again?.user.id).toBe(session?.user.id);
  });

  it("joins an existing, confirmed e-mail login instead of creating a second Person", async () => {
    const email = newEmail();
    const withEmail = setUp();
    await signUpAndVerify(withEmail.auth, withEmail.emails, email);
    const { auth } = setUp({
      google: fakeProvider({ id: randomUUID(), email, name: "Ola Nowak", emailVerified: true }),
    });

    await auth.api.signInSocial({ body: { provider, idToken: { token: "valid-token" } } });

    expect(await db.person.count({ where: { email } })).toBe(1);
    const accounts = await db.authAccount.findMany({ where: { user: { email } } });
    expect(accounts.map((a) => a.providerId).sort()).toEqual(["credential", provider].sort());
  });

  it("doesn't join a login whose e-mail was never confirmed", async () => {
    const email = newEmail();
    const squatter = setUp();
    await squatter.auth.api.signUpEmail({ body: { name: "Someone Else", email, password } });
    const { auth } = setUp({
      google: fakeProvider({ id: randomUUID(), email, name: "Ola Nowak", emailVerified: true }),
    });

    expect(
      await errorCode(
        auth.api.signInSocial({ body: { provider, idToken: { token: "valid-token" } } }),
      ),
    ).toBe("OAUTH_LINK_ERROR");

    const accounts = await db.authAccount.findMany({ where: { user: { email } } });
    expect(accounts.map((a) => a.providerId)).toEqual(["credential"]);
  });

  it("refuses an ID token the provider doesn't confirm", async () => {
    const { auth } = setUp({
      google: {
        ...fakeProvider({ id: randomUUID(), email: newEmail(), name: "X Y", emailVerified: true }),
        verifyIdToken: () => Promise.resolve(false),
      },
    });

    expect(
      await errorCode(
        auth.api.signInSocial({ body: { provider, idToken: { token: "forged-token" } } }),
      ),
    ).toBe("INVALID_TOKEN");
  });
});

describe("sign-in data and facilities", () => {
  it("is invisible and unchangeable while a facility is selected", async () => {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    await signIn(auth, email);
    const facility = await createFacility(db);

    const seen = await withFacility(db, facility, async (tx) => ({
      users: await tx.authUser.count(),
      sessions: await tx.authSession.count(),
      accounts: await tx.authAccount.count(),
      verifications: await tx.authVerification.count(),
      updated: (await tx.authUser.updateMany({ data: { name: "Changed" } })).count,
    }));

    expect(seen).toEqual({ users: 0, sessions: 0, accounts: 0, verifications: 0, updated: 0 });
    expect(await db.authUser.findUniqueOrThrow({ where: { email } })).toMatchObject({
      name: "Ola Nowak",
    });
  });
});

describe("facility access", () => {
  async function signedInPerson() {
    const { auth, emails } = setUp();
    const email = newEmail();
    await signUpAndVerify(auth, emails, email);
    const session = await auth.api.getSession({ headers: await signIn(auth, email) });
    const signedIn = session && toSignedIn(session.user);
    if (signedIn === null) throw new Error("Expected to be signed in.");
    return signedIn;
  }

  async function reason(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof FacilityAccessDeniedError) return error.reason;
      throw error;
    }
    throw new Error("Expected access to be refused.");
  }

  it("lets a person open a facility where they have a role, with their roles", async () => {
    const signedIn = await signedInPerson();
    const facility = await createFacility(db);
    await addRole(db, facility, signedIn.personId, "COACH");
    await addRole(db, facility, signedIn.personId, "COORDINATOR");

    const access = await requireFacilityAccess(db, signedIn, facility);

    expect(access).toEqual({
      facilityId: facility,
      personId: signedIn.personId,
      roles: ["COORDINATOR", "COACH"],
    });
  });

  it("refuses a facility where the signed-in person has no role", async () => {
    const signedIn = await signedInPerson();
    const theirs = await createFacility(db, "Theirs");
    const other = await createFacility(db, "Other");
    await addRole(db, theirs, signedIn.personId, "MEMBER");

    expect(await reason(requireFacilityAccess(db, signedIn, other))).toBe("no-role");
  });

  it("refuses when the role isn't one of those allowed", async () => {
    const signedIn = await signedInPerson();
    const facility = await createFacility(db);
    await addRole(db, facility, signedIn.personId, "MEMBER");

    expect(await reason(requireFacilityAccess(db, signedIn, facility, ["STAFF"]))).toBe(
      "role-not-allowed",
    );
    await expect(
      requireFacilityAccess(db, signedIn, facility, ["STAFF", "MEMBER"]),
    ).resolves.toMatchObject({ roles: ["MEMBER"] });
  });

  it("refuses when nobody is signed in, and an invalid facility id", async () => {
    const signedIn = await signedInPerson();
    const facility = await createFacility(db);

    expect(await reason(requireFacilityAccess(db, null, facility))).toBe("signed-out");
    expect(await reason(requireFacilityAccess(db, signedIn, "not-a-uuid"))).toBe(
      "invalid-facility",
    );
  });
});
