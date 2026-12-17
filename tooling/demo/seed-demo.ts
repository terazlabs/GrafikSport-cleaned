import { existsSync } from "node:fs";

import { createDatabaseClient } from "@/lib/db/client";
import { demoFacilityName, demoLogins, seedDemoData } from "@/lib/demo/demo-seed";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True only when the connection string's host is this machine. */
export function isLocalDatabaseUrl(connectionString: string): boolean {
  if (!URL.canParse(connectionString)) return false;
  return localHosts.has(new URL(connectionString).hostname);
}

/**
 * True when the demo data may be written to this connection string: a database
 * on this machine, or, for a Vercel preview or production deployment that opted
 * in with SEED_DEMO_DATA=true (vercel-build.ts), that deployment's own database.
 */
export function mayReceiveDemoData(
  connectionString: string,
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  const deployment = environment["VERCEL_ENV"];
  const optedIn =
    environment["SEED_DEMO_DATA"] === "true" &&
    (deployment === "preview" || deployment === "production");
  return optedIn || isLocalDatabaseUrl(connectionString);
}

async function main(): Promise<void> {
  // Like the other operator commands: .env for local development.
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env["DATABASE_URL"];
  const ownerUrl = process.env["MIGRATE_DATABASE_URL"];
  if (url === undefined || url === "" || ownerUrl === undefined || ownerUrl === "") {
    throw new Error(
      "DATABASE_URL and MIGRATE_DATABASE_URL must be set: the application's role writes the demo data, " +
        "and the owner replaces the old one.",
    );
  }
  if (!mayReceiveDemoData(url, process.env) || !mayReceiveDemoData(ownerUrl, process.env)) {
    throw new Error(
      "The demo data goes only to a database on this machine (localhost, 127.0.0.1 or [::1]), " +
        "or to a Vercel deployment that set SEED_DEMO_DATA=true. Nothing was written.",
    );
  }

  const db = createDatabaseClient(url);
  const owner = createDatabaseClient(ownerUrl);
  try {
    const { facilityId } = await seedDemoData(db, owner, new Date());
    console.log(`Wrote the demo facility "${demoFacilityName}", replacing any earlier demo data.`);
    console.log(`Its home page is /facilities/${facilityId}, after signing in at /sign-in:`);
    for (const login of Object.values(demoLogins)) {
      console.log(`  ${login.label.padEnd(12)} ${login.email}  ${login.password}`);
    }
  } finally {
    await db.$disconnect();
    await owner.$disconnect();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    // The stack shows where the seed failed; it holds no connection string.
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  }
}
