import { describe, expect, test } from "vitest";

import packageJson from "../../package.json" with { type: "json" };

import {
  checkNodeMajor,
  demoDataStep,
  deploySteps,
  migrationDatabaseUrl,
  requiredNodeMajor,
  stepsFor,
} from "./vercel-build";

describe("deploy steps", () => {
  test("generate the Prisma client, build, then migrate", () => {
    // The generated client isn't committed, and a restored build cache skips
    // postinstall: without its own generate step the build can't find it.
    expect(deploySteps).toEqual(["db:generate", "build", "db:deploy"]);
  });

  test("are scripts that exist in package.json", () => {
    for (const step of [...deploySteps, demoDataStep]) {
      expect(Object.keys(packageJson.scripts)).toContain(step);
    }
  });

  test("leave out the demo data unless the deployment opts in", () => {
    expect(stepsFor({ VERCEL_ENV: "production" })).toEqual(deploySteps);
    expect(stepsFor({ VERCEL_ENV: "preview", SEED_DEMO_DATA: "false" })).toEqual(deploySteps);
  });

  test("write the demo data last, after the migrations, when the deployment opts in", () => {
    expect(stepsFor({ VERCEL_ENV: "preview", SEED_DEMO_DATA: "true" })).toEqual([
      "db:generate",
      "build",
      "db:deploy",
      "demo:seed",
    ]);
  });
});

describe("Node.js version", () => {
  test.each([
    [">=26.0.0 <27.0.0", 26],
    ["26.x", 26],
    ["^26.1.0", 26],
    ["24", 24],
  ])("engines %s requires Node.js %i", (range, major) => {
    expect(requiredNodeMajor(range)).toBe(major);
  });

  test("package.json engines requires Node.js 26", () => {
    expect(requiredNodeMajor(packageJson.engines.node)).toBe(26);
  });

  test("accepts the required major version", () => {
    expect(() => {
      checkNodeMajor("v26.7.0", ">=26.0.0 <27.0.0");
    }).not.toThrow();
  });

  test("refuses another major version", () => {
    expect(() => {
      checkNodeMajor("v24.11.1", ">=26.0.0 <27.0.0");
    }).toThrow(/requires 26/);
  });

  test("refuses an unreadable engines range", () => {
    expect(() => requiredNodeMajor("")).toThrow(/Can't read/);
  });
});

describe("migration database for a preview", () => {
  const preview = {
    VERCEL_ENV: "preview",
    PGHOST_UNPOOLED: "ep-pr-42.eu-central-1.aws.neon.tech",
    PGDATABASE: "grafiksport",
    MIGRATE_DATABASE_USER: "grafiksport_owner",
    MIGRATE_DATABASE_PASSWORD: "p@ss/word",
  };

  test("is the pull request's own branch, on its direct endpoint, as the owner", () => {
    const url = new URL(migrationDatabaseUrl(preview));
    expect(url.hostname).toBe("ep-pr-42.eu-central-1.aws.neon.tech");
    expect(url.pathname).toBe("/grafiksport");
    expect(url.username).toBe("grafiksport_owner");
    expect(decodeURIComponent(url.password)).toBe("p@ss/word");
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
  });

  test("refuses a fixed MIGRATE_DATABASE_URL, which would migrate a shared database", () => {
    expect(() =>
      migrationDatabaseUrl({ ...preview, MIGRATE_DATABASE_URL: "postgresql://shared" }),
    ).toThrow(/Remove it from Vercel's Preview variables/);
  });

  test("names every missing variable, and no values", () => {
    let message = "";
    try {
      migrationDatabaseUrl({ VERCEL_ENV: "preview", MIGRATE_DATABASE_PASSWORD: "secret" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("PGHOST_UNPOOLED, PGDATABASE, MIGRATE_DATABASE_USER");
    expect(message).not.toContain("secret");
  });
});

describe("migration database for production", () => {
  test("is MIGRATE_DATABASE_URL", () => {
    expect(
      migrationDatabaseUrl({
        VERCEL_ENV: "production",
        MIGRATE_DATABASE_URL: "postgresql://owner",
      }),
    ).toBe("postgresql://owner");
  });

  test("ignores the Neon integration's per-branch variables", () => {
    expect(
      migrationDatabaseUrl({
        VERCEL_ENV: "production",
        MIGRATE_DATABASE_URL: "postgresql://owner",
        PGHOST_UNPOOLED: "ep-other.neon.tech",
      }),
    ).toBe("postgresql://owner");
  });

  test("refuses to deploy without MIGRATE_DATABASE_URL", () => {
    expect(() => migrationDatabaseUrl({ VERCEL_ENV: "production" })).toThrow(
      /MIGRATE_DATABASE_URL is not set for the production environment/,
    );
  });
});
