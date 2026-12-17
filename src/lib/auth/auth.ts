import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";

import type { PrismaClient } from "@/generated/prisma/client";
import { chooseLocale } from "@/i18n/choose-locale";
import { localeCookieName } from "@/i18n/locales";
import { appName } from "@/lib/app-name";
import { database } from "@/lib/db/client";
import type { EmailSender } from "@/lib/email/email-sender";
import { emailSenderFromEnvironment } from "@/lib/email/email-sender-from-environment";
import { acceptTeamInvitations } from "@/lib/team/accept-team-invitations";

import { passwordResetEmail, verificationEmail } from "./auth-emails";
import { emailInUseByPersonCode } from "./auth-error-message";
import { type AuthSettings, authSettingsFromEnvironment } from "./auth-settings";
import { maxPasswordLength, minPasswordLength } from "./password-rules";
import { splitPersonName } from "./person-name";

export interface AuthDependencies extends AuthSettings {
  /** The application's client (src/lib/db/client.ts), with no facility selected. */
  readonly database: PrismaClient;
  readonly emailSender: EmailSender;
}

export function createAuth(dependencies: AuthDependencies) {
  const { database: db, emailSender, google, requireEmailVerification } = dependencies;

  return betterAuth({
    appName,
    baseURL: dependencies.baseURL,
    ...(dependencies.secret !== undefined && { secret: dependencies.secret }),
    database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
    telemetry: { enabled: false },
    advanced: { database: { generateId: "uuid" } },

    user: {
      modelName: "authUser",
      additionalFields: {
        // Set by the hook below, never by the person signing up.
        personId: { type: "string", required: false, input: false },
        locale: { type: "string", required: false, input: false },
      },
    },
    session: { modelName: "authSession" },
    verification: { modelName: "authVerification" },
    account: {
      modelName: "authAccount",
      encryptOAuthTokens: true,
      // Better Auth's defaults, written out because they matter: a Google
      // sign-in joins an existing login with the same e-mail only when
      // the provider has verified the address and so has the existing login.
      // Someone who signs up with another person's address and never confirms
      // it can't later take over their Google sign-in.
      accountLinking: { enabled: true, requireLocalEmailVerified: true },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength,
      maxPasswordLength,
      requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await emailSender.send(passwordResetEmail(user, url));
      },
    },
    emailVerification: {
      sendOnSignUp: requireEmailVerification,
      sendOnSignIn: requireEmailVerification,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await emailSender.send(verificationEmail(user, url));
      },
    },

    socialProviders: { ...(google && { google }) },
    trustedOrigins: [...dependencies.trustedOrigins],

    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => ({
            data: {
              ...user,
              image: null,
              personId: await personForNewLogin(db, user.email, user.name, {
                mayJoinExistingPerson: requireEmailVerification,
              }),
              locale: chooseLocale({
                chosen: cookieValue(context?.headers, localeCookieName),
                acceptLanguage: context?.headers?.get("accept-language") ?? null,
              }),
            },
          }),
        },
      },
      session: {
        create: {
          // No feature needs them (PRINCIPLES.md constraint 3).
          before: (session) =>
            Promise.resolve({ data: { ...session, ipAddress: null, userAgent: null } }),
          after: async (session) => {
            await acceptTeamInvitations(db, session.userId).catch((error: unknown) => {
              console.error(
                `Accepting team invitations failed: ${error instanceof Error ? error.name : "unknown error"}.`,
              );
            });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * The Person a new login belongs to: one who already has this e-mail and no
 * login yet (added by a facility, or left behind by a sign-up that failed
 * half-way), otherwise a new one. The address is proved before the login can
 * be used: e-mail sign-ups must confirm it, and Google confirms it itself.
 *
 * With confirmation switched off, the address isn't proved, so joining such a
 * Person would hand their record to whoever typed the address. The sign-up is
 * refused instead.
 */
async function personForNewLogin(
  db: PrismaClient,
  email: string,
  name: string,
  options: { readonly mayJoinExistingPerson: boolean },
): Promise<string> {
  const existing = await db.person.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, authUser: { is: null } },
    select: { id: true },
  });
  if (existing !== null) {
    if (!options.mayJoinExistingPerson) {
      throw APIError.from("UNPROCESSABLE_ENTITY", {
        code: emailInUseByPersonCode,
        message: "This e-mail is already used by a person without a login.",
      });
    }
    return existing.id;
  }

  const created = await db.person.create({
    data: { ...splitPersonName(name), email: email.toLowerCase() },
    select: { id: true },
  });
  return created.id;
}

function cookieValue(headers: Headers | undefined, name: string): string | undefined {
  const header = headers?.get("cookie");
  if (header === null || header === undefined) return undefined;
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return undefined;
}

let shared: Auth | undefined;

/**
 * The app's sign-in, configured from the environment on first use, so that
 * building the app needs no database or secrets.
 */
export function auth(): Auth {
  if (shared === undefined) {
    const settings = authSettingsFromEnvironment();
    if (!settings.requireEmailVerification) {
      console.warn(
        "AUTH_REQUIRE_EMAIL_VERIFICATION=false: e-mail sign-ups are not confirmed before they can sign in.",
      );
    }
    shared = createAuth({
      ...settings,
      database: database(),
      emailSender: emailSenderFromEnvironment(),
    });
  }
  return shared;
}
