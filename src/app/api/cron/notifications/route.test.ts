import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const url = "http://localhost:3000/api/cron/notifications";
const secret = "a-long-random-cron-secret";

describe("the notifications job route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses a request with no Authorization header", async () => {
    vi.stubEnv("CRON_SECRET", secret);
    const response = await GET(new Request(url));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "unauthorized" });
  });

  it("refuses a request with a wrong secret, or the secret without its bearer prefix", async () => {
    vi.stubEnv("CRON_SECRET", secret);
    for (const authorization of ["Bearer something-else", secret, `Bearer ${secret}x`]) {
      const response = await GET(new Request(url, { headers: { authorization } }));
      expect(response.status).toBe(401);
    }
  });

  it("refuses every request when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new Request(url, { headers: { authorization: "Bearer " } }));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
