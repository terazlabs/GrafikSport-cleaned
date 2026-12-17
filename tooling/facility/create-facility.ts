import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { createDatabaseClient } from "@/lib/db/client";
import {
  createFacilityWithCoordinator,
  type NewFacility,
} from "@/lib/facility-settings/create-facility";

export const usage =
  "Usage: pnpm facility:create --name <name> --time-zone <IANA zone, e.g. Europe/Warsaw> " +
  "--coordinator <e-mail of an existing person>";

/** Reads the command line; throws with the usage when something is missing. */
export function parseCreateFacilityArguments(args: readonly string[]): NewFacility {
  const { values } = parseArgs({
    args: [...args],
    options: {
      name: { type: "string" },
      "time-zone": { type: "string" },
      coordinator: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });
  const name = values.name;
  const timeZone = values["time-zone"];
  const coordinatorEmail = values.coordinator;
  if (name === undefined || timeZone === undefined || coordinatorEmail === undefined) {
    throw new Error(usage);
  }
  return { name, timeZone, coordinatorEmail };
}

/** The owner's connection string: never the app's role, which can't see enough. */
export function ownerDatabaseUrl(
  environment: Readonly<Record<string, string | undefined>>,
): string {
  const url = environment["MIGRATE_DATABASE_URL"];
  if (url === undefined || url === "") {
    throw new Error("MIGRATE_DATABASE_URL is not set: it must name the database owner.");
  }
  return url;
}

async function main(): Promise<void> {
  // Like prisma.config.ts: .env for local development; elsewhere, the
  // variables are set directly.
  if (existsSync(".env")) process.loadEnvFile(".env");
  const input = parseCreateFacilityArguments(process.argv.slice(2));
  const db = createDatabaseClient(ownerDatabaseUrl(process.env));
  try {
    const { facilityId } = await createFacilityWithCoordinator(db, input);
    console.log(`Created facility ${facilityId}. Its home page is /facilities/${facilityId}.`);
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
