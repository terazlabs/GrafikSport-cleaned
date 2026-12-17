import { describe, expect, it } from "vitest";

import {
  AuthConfigurationError,
  authSettingsFromEnvironment,
  enabledSocialProviders,
} from "./auth-settings";

const production = {
  NODE_ENV: "production",
  BETTER_AUTH_URL: "https://grafiksport.example",
  BETTER_AUTH_SECRET: "a-long-random-secret",
};

describe("authSettingsFromEnvironment", () => {
  it("needs the public URL and the secret in production", () => {
    expect(() => authSettingsFromEnvironment({ ...production, BETTER_AUTH_URL: "" })).toThrow(
      AuthConfigurationError,
    );
    expect(() => authSettingsFromEnvironment({ ...production, BETTER_AUTH_SECRET: " " })).toThrow(
      AuthConfigurationError,
    );
    expect(authSettingsFromEnvironment(production)).toEqual({
      baseURL: "https://grafiksport.example",
      trustedOrigins: [],
      secret: "a-long-random-secret",
      requireEmailVerification: true,
    });
  });

  it("takes a Vercel preview's own address when no public URL is set", () => {
    const preview = authSettingsFromEnvironment({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      VERCEL_URL: "grafiksport-abc123-terazlabs.vercel.app",
      VERCEL_BRANCH_URL: "grafiksport-git-sign-in-terazlabs.vercel.app",
      BETTER_AUTH_SECRET: "a-preview-secret",
    });

    expect(preview.baseURL).toBe("https://grafiksport-abc123-terazlabs.vercel.app");
    expect(preview.trustedOrigins).toEqual([
      "https://grafiksport-git-sign-in-terazlabs.vercel.app",
    ]);
  });

  it("still needs the secret in a Vercel preview", () => {
    expect(() =>
      authSettingsFromEnvironment({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        VERCEL_URL: "grafiksport-abc123-terazlabs.vercel.app",
      }),
    ).toThrow(AuthConfigurationError);
  });

  it("ignores Vercel's address in production", () => {
    expect(() =>
      authSettingsFromEnvironment({
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        VERCEL_URL: "grafiksport-abc123-terazlabs.vercel.app",
        BETTER_AUTH_SECRET: "a-long-random-secret",
      }),
    ).toThrow(AuthConfigurationError);
  });

  it("works in development without either", () => {
    expect(authSettingsFromEnvironment({ NODE_ENV: "development" })).toEqual({
      baseURL: "http://localhost:3000",
      trustedOrigins: [],
      secret: undefined,
      requireEmailVerification: true,
    });
  });

  it("switches Google on only with both its id and secret", () => {
    expect(enabledSocialProviders(authSettingsFromEnvironment({ GOOGLE_CLIENT_ID: "id" }))).toEqual(
      [],
    );

    const google = authSettingsFromEnvironment({
      GOOGLE_CLIENT_ID: "google-id",
      GOOGLE_CLIENT_SECRET: "google-secret",
    });
    expect(enabledSocialProviders(google)).toEqual(["google"]);
    expect(google.google).toMatchObject({ clientId: "google-id", clientSecret: "google-secret" });
  });

  it("requires e-mail confirmation unless AUTH_REQUIRE_EMAIL_VERIFICATION is false", () => {
    expect(
      authSettingsFromEnvironment({ ...production, AUTH_REQUIRE_EMAIL_VERIFICATION: "true" })
        .requireEmailVerification,
    ).toBe(true);
    expect(
      authSettingsFromEnvironment({ ...production, AUTH_REQUIRE_EMAIL_VERIFICATION: "false" })
        .requireEmailVerification,
    ).toBe(false);
  });

  it("refuses any other value for AUTH_REQUIRE_EMAIL_VERIFICATION rather than guessing", () => {
    for (const value of ["no", "0", "FALSE", "off"]) {
      expect(() =>
        authSettingsFromEnvironment({ ...production, AUTH_REQUIRE_EMAIL_VERIFICATION: value }),
      ).toThrow(AuthConfigurationError);
    }
  });

  it("has no Apple sign-in, even with Apple credentials set", () => {
    const settings = authSettingsFromEnvironment({
      APPLE_CLIENT_ID: "apple-id",
      APPLE_CLIENT_SECRET: "apple-secret",
    });
    expect(enabledSocialProviders(settings)).toEqual([]);
  });
});
