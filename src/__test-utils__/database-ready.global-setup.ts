import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import pg from "pg";
import type { TestProject } from "vitest/node";

import {
  appRole,
  describeDatabaseUrl,
  ownedTestDatabaseName,
  testDatabaseUrl,
} from "./test-database-url";

const timeoutMs = 30_000;
const retryEveryMs = 500;

declare module "vitest" {
  export interface ProvidedContext {
    /** The oid of the database this run created, to prove it starts clean. */
    testDatabaseOid: number;
  }
}

/**
 * Before any integration test runs (TESTING.md → Running Tests), prepares a
 * clean test database (see `prepareTestDatabase`) and passes its oid to the
 * tests, so they can prove they run on the database this run created.
 */
export default async function prepareIntegrationDatabase(project: TestProject): Promise<void> {
  project.provide("testDatabaseOid", await prepareTestDatabase(testDatabaseUrl()));
}

/**
 * Prepares the test database at `url` and returns its oid:
 *
 * 1. a bounded readiness check (TESTING.md principle 9), reported as a fixture
 *    problem rather than a product bug;
 * 2. drops and recreates the database, so each run starts clean even if the
 *    container kept data from an earlier run;
 * 3. applies every migration with `prisma migrate deploy`, as production does;
 * 4. gives the application's role a login with its test-only password.
 *
 * The end-to-end tests use it too, for their own database (e2e/global-setup.ts).
 */
export async function prepareTestDatabase(url: string): Promise<number> {
  const name = ownedTestDatabaseName(url);
  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres";

  await waitForDatabase(maintenanceUrl.toString(), url);

  let oid: number | undefined;
  const admin = new pg.Client({ connectionString: maintenanceUrl.toString() });
  await admin.connect();
  try {
    const database = admin.escapeIdentifier(name);
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.query(`create database ${database}`);
    const { rows } = await admin.query<{ oid: number }>(
      "select oid::int as oid from pg_catalog.pg_database where datname = $1",
      [name],
    );
    oid = rows[0]?.oid;
    if (oid === undefined) throw new Error(`The test database ${name} was not created.`);
  } finally {
    await admin.end();
  }

  await applyMigrations(url);

  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    // Roles belong to the whole server, so this also covers later runs.
    await owner.query(
      `alter role ${owner.escapeIdentifier(appRole.user)} login password ${owner.escapeLiteral(appRole.password)}`,
    );
  } finally {
    await owner.end();
  }
  return oid;
}

async function waitForDatabase(connectionString: string, reportedUrl: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: 2_000 });
    try {
      await client.connect();
      await client.query("select current_setting('server_version_num')");
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, retryEveryMs));
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `TEST FIXTURE NOT READY: the test database at ${describeDatabaseUrl(reportedUrl)} did not answer within ` +
      `${String(timeoutMs / 1000)}s (${reason}). Start it with \`pnpm db:up\` or set TEST_DATABASE_URL.`,
  );
}

async function applyMigrations(url: string): Promise<void> {
  const prisma = join(process.cwd(), "node_modules", ".bin", "prisma");
  try {
    await promisify(execFile)(prisma, ["migrate", "deploy"], {
      env: { ...process.env, MIGRATE_DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
    });
  } catch (error) {
    const output =
      typeof error === "object" && error !== null && "stdout" in error && "stderr" in error
        ? `${String(error.stdout)}${String(error.stderr)}`
        : String(error);
    throw new Error(
      `TEST FIXTURE NOT READY: migrations failed on ${describeDatabaseUrl(url)}.\n${output}`,
    );
  }
}
