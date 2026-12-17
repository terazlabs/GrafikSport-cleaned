import { describe, expect, it } from "vitest";

import { isLocalDatabaseUrl, mayReceiveDemoData } from "./seed-demo";

// The guard of `pnpm demo:seed`: the fake demo passwords only ever reach a
// database on this machine, or a Vercel deployment that opted in with
// SEED_DEMO_DATA=true. What the seed writes is tested in
// src/lib/demo/demo-seed.integration.test.ts.

const neonBranch =
  "postgresql://grafiksport_app:app@ep-example-123-pooler.eu-central-1.aws.neon.tech/grafiksport?sslmode=verify-full";

describe("mayReceiveDemoData", () => {
  it("accepts this machine without any deployment variables", () => {
    expect(mayReceiveDemoData("postgresql://u:p@localhost:5433/grafiksport_dev", {})).toBe(true);
  });

  it.each(["preview", "production"])(
    "accepts a %s deployment that opted in, on its own database",
    (deployment) => {
      expect(
        mayReceiveDemoData(neonBranch, { VERCEL_ENV: deployment, SEED_DEMO_DATA: "true" }),
      ).toBe(true);
    },
  );

  it("refuses a remote database when no deployment opted in", () => {
    expect(mayReceiveDemoData(neonBranch, { VERCEL_ENV: "production" })).toBe(false);
    expect(mayReceiveDemoData(neonBranch, { SEED_DEMO_DATA: "true" })).toBe(false);
  });

  it("refuses a remote database for an opt-in on any other environment", () => {
    expect(
      mayReceiveDemoData(neonBranch, { VERCEL_ENV: "development", SEED_DEMO_DATA: "true" }),
    ).toBe(false);
    expect(mayReceiveDemoData(neonBranch, { VERCEL_ENV: "preview", SEED_DEMO_DATA: "yes" })).toBe(
      false,
    );
  });
});

describe("isLocalDatabaseUrl", () => {
  it.each([
    "postgresql://grafiksport:grafiksport@localhost:5433/grafiksport_dev",
    "postgresql://grafiksport:grafiksport@127.0.0.1:5433/grafiksport_dev",
    "postgresql://grafiksport:grafiksport@[::1]:5433/grafiksport_dev",
  ])("accepts a database on this machine: %s", (url) => {
    expect(isLocalDatabaseUrl(url)).toBe(true);
  });

  it("refuses a remote database, such as the Neon branches", () => {
    expect(
      isLocalDatabaseUrl(
        "postgresql://grafiksport_owner:owner@ep-example-123.eu-central-1.aws.neon.tech/grafiksport?sslmode=verify-full",
      ),
    ).toBe(false);
  });

  it("refuses a host that only starts with localhost", () => {
    expect(
      isLocalDatabaseUrl("postgresql://owner:owner@localhost.example.com:5432/grafiksport"),
    ).toBe(false);
  });

  it("refuses something that is not a connection string", () => {
    expect(isLocalDatabaseUrl("not a connection string")).toBe(false);
  });
});
