import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { ownerDatabaseUrl, parseCreateFacilityArguments, usage } from "./create-facility";

describe("parseCreateFacilityArguments", () => {
  it("reads the name, time zone and coordinator's e-mail", () => {
    expect(
      parseCreateFacilityArguments([
        "--name",
        "Klub Tenisowy",
        "--time-zone",
        "Europe/Warsaw",
        "--coordinator",
        "ola@example.test",
      ]),
    ).toEqual({
      name: "Klub Tenisowy",
      timeZone: "Europe/Warsaw",
      coordinatorEmail: "ola@example.test",
    });
  });

  it("shows the usage when something is missing", () => {
    expect(() => parseCreateFacilityArguments(["--name", "Klub"])).toThrow(usage);
  });

  it("refuses options it doesn't know", () => {
    expect(() =>
      parseCreateFacilityArguments([
        "--name",
        "Klub",
        "--time-zone",
        "Europe/Warsaw",
        "--coordinator",
        "ola@example.test",
        "--facility-id",
        "x",
      ]),
    ).toThrow(/facility-id/);
  });
});

describe("ownerDatabaseUrl", () => {
  it("uses the owner's connection string", () => {
    expect(ownerDatabaseUrl({ MIGRATE_DATABASE_URL: "postgresql://owner@db/app" })).toBe(
      "postgresql://owner@db/app",
    );
  });

  it("fails without it, naming the variable", () => {
    expect(() => ownerDatabaseUrl({ MIGRATE_DATABASE_URL: "" })).toThrow(/MIGRATE_DATABASE_URL/);
    expect(() => ownerDatabaseUrl({})).toThrow(/MIGRATE_DATABASE_URL/);
  });
});

describe("the script on Node.js", () => {
  // Node.js runs it with type stripping only, so this proves every module it
  // imports loads there (no parameter properties, enums or path aliases left
  // unresolved).
  it("loads the app's modules and stops with the usage when given nothing", async () => {
    const run = promisify(execFile)(process.execPath, [
      "--import",
      "./tooling/app-imports.ts",
      "tooling/facility/create-facility.ts",
    ]);
    await expect(run).rejects.toMatchObject({ code: 1, stderr: `${usage}\n` });
  });
});
