import { rm } from "node:fs/promises";

import { prepareTestDatabase } from "../src/__test-utils__/database-ready.global-setup";
import { e2eTestDatabaseUrl } from "../src/__test-utils__/test-database-url";

import { e2eInboxDirectory } from "./e2e-environment";

/**
 * Before the end-to-end tests: a clean, migrated database of their own
 * (TESTING.md → Running Tests) and an empty development inbox. The app
 * under test connects only when the first page asks for data.
 */
export default async function prepareEndToEndRun(): Promise<void> {
  await prepareTestDatabase(e2eTestDatabaseUrl());
  await rm(e2eInboxDirectory, { recursive: true, force: true });
}
