import { describe, expect, test } from "vitest";

import { contentSecurityPolicy, securityHeaders } from "./security-headers";

function header(production: boolean, key: string): string | undefined {
  return securityHeaders({ production }).find((h) => h.key === key)?.value;
}

function directive(policy: string, name: string): string | undefined {
  return policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `));
}

describe("security headers", () => {
  for (const production of [true, false]) {
    describe(production ? "in production" : "in development", () => {
      test("forbid other sites from framing the app", () => {
        const policy = header(production, "Content-Security-Policy") ?? "";
        expect(directive(policy, "frame-ancestors")).toBe("frame-ancestors 'none'");
      });

      test("load everything from the app's own origin by default", () => {
        const policy = header(production, "Content-Security-Policy") ?? "";
        expect(directive(policy, "default-src")).toBe("default-src 'self'");
        expect(directive(policy, "object-src")).toBe("object-src 'none'");
        expect(directive(policy, "base-uri")).toBe("base-uri 'self'");
        expect(directive(policy, "form-action")).toBe("form-action 'self'");
      });

      test("stop browsers guessing content types", () => {
        expect(header(production, "X-Content-Type-Options")).toBe("nosniff");
      });

      test("send only the origin to other sites", () => {
        expect(header(production, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      });
    });
  }

  test("production sends HSTS for at least a year", () => {
    const hsts = header(true, "Strict-Transport-Security") ?? "";
    const maxAge = Number(/max-age=(\d+)/.exec(hsts)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(31_536_000);
  });

  test("development sends no HSTS", () => {
    expect(header(false, "Strict-Transport-Security")).toBeUndefined();
  });

  test("only development allows eval, for React's error overlay", () => {
    expect(directive(contentSecurityPolicy({ production: true }), "script-src")).not.toContain(
      "'unsafe-eval'",
    );
    expect(directive(contentSecurityPolicy({ production: false }), "script-src")).toContain(
      "'unsafe-eval'",
    );
  });

  test("production upgrades insecure requests", () => {
    expect(contentSecurityPolicy({ production: true })).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy({ production: false })).not.toContain("upgrade-insecure-requests");
  });

  test("a production build served over plain HTTP doesn't upgrade requests", () => {
    // Safari would otherwise load the page's own files from https://localhost.
    const policy = contentSecurityPolicy({ production: true, servedOverHttps: false });
    expect(policy).not.toContain("upgrade-insecure-requests");
    expect(directive(policy, "script-src")).not.toContain("'unsafe-eval'");
  });
});
