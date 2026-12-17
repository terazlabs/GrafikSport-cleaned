import { join } from "node:path";

import { e2eAppDatabaseUrl } from "../src/__test-utils__/test-database-url";

/**
 * The app under test's port. Set E2E_PORT to run several copies of the suite
 * at once (for example in separate worktrees), each with its own
 * TEST_DATABASE_URL.
 */
export const e2ePort = Number(process.env["E2E_PORT"] ?? "3100");
export const e2eBaseURL = `http://localhost:${String(e2ePort)}`;

/** Where the app under test "sends" e-mail (src/lib/email/development-inbox.ts). */
export const e2eInboxDirectory = join(process.cwd(), ".e2e-inbox");

/** What the app under test takes from Vercel Cron as proof (src/lib/cron/cron-request.ts). */
export const e2eCronSecret = "end-to-end-tests-only-cron-secret";

/** The environment of the app under test: its database, secrets and inbox. */
export function e2eAppEnvironment(): Record<string, string> {
  return {
    DATABASE_URL: e2eAppDatabaseUrl(),
    BETTER_AUTH_URL: e2eBaseURL,
    BETTER_AUTH_SECRET: "end-to-end-tests-only-secret-0123456789abcdef",
    EMAIL_DEVELOPMENT_INBOX: e2eInboxDirectory,
    CRON_SECRET: e2eCronSecret,
  };
}
