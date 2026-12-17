import { type AppLocale, isAppLocale } from "@/i18n/locales";

/** The signed-in person, as the rest of the app sees them. */
export interface SignedIn {
  readonly userId: string;
  readonly personId: string;
  readonly name: string;
  readonly email: string;
  /** The language saved with the account, if they chose one. */
  readonly locale: AppLocale | null;
}

/** The user record Better Auth returns for a session. */
export interface SessionUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly personId?: string | null | undefined;
  readonly locale?: string | null | undefined;
}

/**
 * Turns Better Auth's session user into a `SignedIn`. A login without a
 * Person can't happen (the column is NOT NULL); if it ever did, the session
 * counts as signed out rather than as someone without a profile.
 */
export function toSignedIn(user: SessionUser): SignedIn | null {
  if (typeof user.personId !== "string" || user.personId === "") return null;
  return {
    userId: user.id,
    personId: user.personId,
    name: user.name,
    email: user.email,
    locale: isAppLocale(user.locale) ? user.locale : null,
  };
}
