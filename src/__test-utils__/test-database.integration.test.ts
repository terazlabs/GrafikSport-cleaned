import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { testDatabaseUrl } from "./test-database-url";

// Smoke test: proves the integration setup reaches a real PostgreSQL, locally
// and in CI. Facility separation is tested in src/lib/db/.
describe("test database", () => {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("runs queries against PostgreSQL 19", async () => {
    const result = await client.query<{ major: string }>(
      "select split_part(current_setting('server_version'), '.', 1) as major",
    );
    expect(result.rows[0]?.major).toBe("19");
  });
});
