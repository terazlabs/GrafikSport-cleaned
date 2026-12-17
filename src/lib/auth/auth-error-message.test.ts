import { describe, expect, it } from "vitest";

import { authErrorMessage } from "./auth-error-message";

describe("authErrorMessage", () => {
  it.each([
    [{ code: "INVALID_EMAIL_OR_PASSWORD", status: 401 }, "invalidCredentials"],
    [{ code: "EMAIL_NOT_VERIFIED", status: 403 }, "emailNotVerified"],
    [{ code: "PASSWORD_TOO_SHORT", status: 400 }, "passwordTooShort"],
    [{ code: "PASSWORD_TOO_LONG", status: 400 }, "passwordTooLong"],
    [{ code: "INVALID_EMAIL", status: 400 }, "invalidEmail"],
    [{ code: "INVALID_TOKEN", status: 400 }, "invalidToken"],
    [{ status: 429 }, "tooManyAttempts"],
    [{ code: "USER_ALREADY_EXISTS", status: 422 }, "generic"],
    [{ code: "SOMETHING_NEW", status: 500 }, "generic"],
    [{}, "generic"],
  ] as const)("shows %j as %s", (error, message) => {
    expect(authErrorMessage(error)).toBe(message);
  });
});
