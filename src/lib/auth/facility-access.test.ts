import { describe, expect, it } from "vitest";

import { FacilityAccessDeniedError, notFoundWhenRefused } from "./facility-access";

describe("notFoundWhenRefused", () => {
  it("turns a refusal of the person into not found, whichever shape the result has", () => {
    expect(() => notFoundWhenRefused({ ok: false, problems: ["full", "notFound"] })).toThrow(
      FacilityAccessDeniedError,
    );
    expect(() => notFoundWhenRefused({ ok: false, problem: "notAllowed" })).toThrow(
      FacilityAccessDeniedError,
    );
  });

  it("passes other results through unchanged", () => {
    const done = { ok: true, outcome: "booked" } as const;
    const full = { ok: false, problems: ["full"] } as const;
    const started = { ok: false, problem: "sessionStarted" } as const;
    expect(notFoundWhenRefused(done)).toBe(done);
    expect(notFoundWhenRefused(full)).toBe(full);
    expect(notFoundWhenRefused(started)).toBe(started);
  });
});
