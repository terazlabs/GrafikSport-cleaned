/**
 * The error code sign-up returns when its address already belongs to a Person
 * without a login and confirmation is switched off (see `personForNewLogin`).
 */
export const emailInUseByPersonCode = "EMAIL_IN_USE_BY_PERSON";

/** The keys of `Account.errors` in the message catalogs. */
export type AuthErrorMessage =
  | "invalidCredentials"
  | "emailNotVerified"
  | "emailInUse"
  | "passwordTooShort"
  | "passwordTooLong"
  | "invalidEmail"
  | "tooManyAttempts"
  | "invalidToken"
  | "generic";

const byCode: Readonly<Record<string, AuthErrorMessage>> = {
  INVALID_EMAIL_OR_PASSWORD: "invalidCredentials",
  EMAIL_NOT_VERIFIED: "emailNotVerified",
  [emailInUseByPersonCode]: "emailInUse",
  PASSWORD_TOO_SHORT: "passwordTooShort",
  PASSWORD_TOO_LONG: "passwordTooLong",
  INVALID_EMAIL: "invalidEmail",
  INVALID_TOKEN: "invalidToken",
};

export function authErrorMessage(error: {
  readonly code?: string | undefined;
  readonly status?: number | undefined;
}): AuthErrorMessage {
  if (error.status === 429) return "tooManyAttempts";
  return (error.code !== undefined && byCode[error.code]) || "generic";
}
