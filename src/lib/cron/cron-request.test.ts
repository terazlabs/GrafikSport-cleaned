import { describe, expect, it } from "vitest";

import { isCronRequest } from "./cron-request";

describe("scheduled job requests", () => {
  const secret = "a-long-random-cron-secret";

  it("are allowed with the secret as a bearer token", () => {
    expect(isCronRequest(`Bearer ${secret}`, secret)).toBe(true);
  });

  it("are refused with a wrong, partial or missing token", () => {
    expect(isCronRequest("Bearer something-else", secret)).toBe(false);
    expect(isCronRequest(secret, secret)).toBe(false);
    expect(isCronRequest(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isCronRequest(null, secret)).toBe(false);
  });

  it("are all refused when no secret is configured", () => {
    expect(isCronRequest("Bearer ", "")).toBe(false);
    expect(isCronRequest("Bearer undefined", undefined)).toBe(false);
  });
});
