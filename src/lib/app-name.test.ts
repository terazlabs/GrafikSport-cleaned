import { describe, expect, it } from "vitest";

import { appName } from "./app-name";

// Smoke test: proves the unit test setup runs locally and in CI.
describe("appName", () => {
  it("is the product's brand name", () => {
    expect(appName).toBe("GrafikSport");
  });
});
