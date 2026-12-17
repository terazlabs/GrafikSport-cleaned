import { afterEach, describe, expect, it, vi } from "vitest";

describe("database", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("refuses to start without DATABASE_URL", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const { database } = await import("./client");
    expect(() => database()).toThrow("DATABASE_URL is not set");
  });

  it("shares one client (one connection pool) per process", async () => {
    // Creating a client doesn't connect, so no database is needed.
    vi.stubEnv("DATABASE_URL", "postgresql://app:app@localhost:1/none");
    const { database } = await import("./client");
    expect(database()).toBe(database());
  });
});
