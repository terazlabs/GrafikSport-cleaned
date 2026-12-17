import { afterEach, describe, expect, it, vi } from "vitest";

import {
  describeDatabaseUrl,
  ownedTestDatabaseName,
  testAppDatabaseUrl,
} from "./test-database-url";

describe("describeDatabaseUrl", () => {
  it("names host, port and database without the user or password", () => {
    expect(describeDatabaseUrl("postgresql://user:secret@db.example:6543/app")).toBe(
      "db.example:6543/app",
    );
  });

  it("drops a password passed in the query string", () => {
    const described = describeDatabaseUrl("postgresql://db.example/app?password=secret");
    expect(described).toBe("db.example:5432/app");
    expect(described).not.toContain("secret");
  });

  it("never echoes a URL it can't parse", () => {
    expect(describeDatabaseUrl("not a url with secret")).toBe("<unparseable TEST_DATABASE_URL>");
  });
});

describe("ownedTestDatabaseName", () => {
  it("accepts a database whose name ends in _test", () => {
    expect(ownedTestDatabaseName("postgresql://u:p@localhost:5433/grafiksport_test")).toBe(
      "grafiksport_test",
    );
  });

  it.each([
    "postgresql://u:p@localhost:5432/grafiksport",
    "postgresql://u:p@localhost:5432/neondb",
    "postgresql://u:p@localhost:5432/",
    "not a url",
  ])("refuses to recreate %s, without echoing the password", (url) => {
    expect(() => ownedTestDatabaseName(url)).toThrow(/Refusing to recreate the test database/);
    expect(() => ownedTestDatabaseName(url)).not.toThrow(/:p@/);
  });
});

describe("testAppDatabaseUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("points at the same database as the application's role", () => {
    vi.stubEnv("TEST_DATABASE_URL", "postgresql://owner:secret@db.example:6543/x_test?password=s");
    const url = new URL(testAppDatabaseUrl());
    expect(url.username).toBe("grafiksport_app");
    expect(url.host).toBe("db.example:6543");
    expect(url.pathname).toBe("/x_test");
    expect(url.searchParams.has("password")).toBe(false);
  });
});
