import { afterAll, describe, expect, it, vi } from "vitest";

import { testAppDatabaseUrl, testDatabaseUrl } from "@/__test-utils__/test-database-url";

import { createDatabaseClient } from "./db/client";
import { checkHealth } from "./health";

describe("health check", () => {
  const app = createDatabaseClient(testAppDatabaseUrl());
  const owner = createDatabaseClient(testDatabaseUrl());
  const unreachable = createDatabaseClient(
    "postgresql://grafiksport_app:wrong@localhost:1/grafiksport_test?connect_timeout=2",
  );

  afterAll(async () => {
    await Promise.all([app.$disconnect(), owner.$disconnect(), unreachable.$disconnect()]);
  });

  it("is healthy as the application's role", async () => {
    await expect(checkHealth(() => app)).resolves.toEqual({ status: "ok" });
  });

  it("refuses a role that bypasses row-level security", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(checkHealth(() => owner)).resolves.toEqual({
      status: "unavailable",
      reason: "database role",
    });
  });

  it("reports a database it can't reach", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(checkHealth(() => unreachable)).resolves.toEqual({
      status: "unavailable",
      reason: "database",
    });
  });

  it("reports a missing DATABASE_URL as an unreachable database", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const notConfigured = (): never => {
      throw new Error("DATABASE_URL is not set");
    };
    await expect(checkHealth(notConfigured)).resolves.toEqual({
      status: "unavailable",
      reason: "database",
    });
  });
});
