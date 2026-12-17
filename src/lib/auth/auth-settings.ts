import type { GoogleOptions } from "better-auth/social-providers";

export const socialProviderIds = ["google"] as const;
export type SocialProviderId = (typeof socialProviderIds)[number];

/** Everything about sign-in that differs between environments. */
export interface AuthSettings {
  /** The app's public origin, e.g. https://grafiksport.pl: links in e-mails point here. */
  readonly baseURL: string;
  /** Other origins of the same deployment that may call sign-in (Vercel preview URLs). */
  readonly trustedOrigins: readonly string[];
  /** Signs session cookies and encrypts provider tokens. Required in production. */
  readonly secret: string | undefined;
  /** Present only when its credentials are configured; the sign-in page shows only these. */
  readonly google?: GoogleOptions;
  /**
   * Whether e-mail sign-ups must confirm their address before they can sign in.
   * Off only as a stop-gap while no e-mail provider is chosen
   * (`AUTH_REQUIRE_EMAIL_VERIFICATION=false`). While it is off, an address that
   * already belongs to a Person without a login is refused, not joined, so a
   * sign-up can't take over someone's record.
   */
  readonly requireEmailVerification: boolean;
}

type Environment = Readonly<Record<string, string | undefined>>;

const developmentBaseURL = "http://localhost:3000";

/** Thrown when the environment lacks what sign-in needs. */
export class AuthConfigurationError extends Error {
  override readonly name = "AuthConfigurationError";
}

/**
 * Reads the sign-in settings from environment variables (`.env.example` lists
 * them). Google is switched on only when both its id and secret are set, so a
 * missing credential hides the button instead of breaking sign-in.
 *
 * Every Vercel deployment is a production build, so the secret is required in
 * all of them. The public URL is required too, except in a Vercel preview:
 * each pull request's preview has its own address, which Vercel provides
 * (`VERCEL_URL`, and `VERCEL_BRANCH_URL` for the branch's stable alias).
 */
export function authSettingsFromEnvironment(environment: Environment = process.env): AuthSettings {
  const isProduction = environment["NODE_ENV"] === "production";
  const preview = environment["VERCEL_ENV"] === "preview";
  const previewOrigins = preview
    ? [environment["VERCEL_URL"], environment["VERCEL_BRANCH_URL"]]
        .map(nonEmpty)
        .filter((host) => host !== undefined)
        .map((host) => `https://${host}`)
    : [];

  const baseURL = nonEmpty(environment["BETTER_AUTH_URL"]) ?? previewOrigins[0];
  const secret = nonEmpty(environment["BETTER_AUTH_SECRET"]);
  if (isProduction && (baseURL === undefined || secret === undefined)) {
    throw new AuthConfigurationError(
      "BETTER_AUTH_SECRET, and BETTER_AUTH_URL outside Vercel previews, must be set in production.",
    );
  }

  const google = credentials(environment, "GOOGLE");

  return {
    baseURL: baseURL ?? developmentBaseURL,
    trustedOrigins: previewOrigins.filter((origin) => origin !== baseURL),
    secret,
    requireEmailVerification: requireEmailVerificationFromEnvironment(
      environment["AUTH_REQUIRE_EMAIL_VERIFICATION"],
    ),
    ...(google && { google: { ...google, prompt: "select_account" } }),
  };
}

/** Confirmation is required unless the variable says `false`; anything else is refused. */
function requireEmailVerificationFromEnvironment(value: string | undefined): boolean {
  const setting = nonEmpty(value);
  if (setting === undefined || setting === "true") return true;
  if (setting === "false") return false;
  throw new AuthConfigurationError("AUTH_REQUIRE_EMAIL_VERIFICATION must be true or false.");
}

/** The social sign-in methods these settings switch on, in display order. */
export function enabledSocialProviders(settings: AuthSettings): SocialProviderId[] {
  return socialProviderIds.filter((id) => settings[id] !== undefined);
}

function credentials(
  environment: Environment,
  prefix: "GOOGLE",
): { clientId: string; clientSecret: string } | undefined {
  const clientId = nonEmpty(environment[`${prefix}_CLIENT_ID`]);
  const clientSecret = nonEmpty(environment[`${prefix}_CLIENT_SECRET`]);
  return clientId !== undefined && clientSecret !== undefined
    ? { clientId, clientSecret }
    : undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}
