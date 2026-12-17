import { describe, expect, it } from "vitest";

import { servedOverHttps } from "./served-over-https";

describe("servedOverHttps", () => {
  it("is true on Vercel, which serves every deployment over HTTPS", () => {
    expect(servedOverHttps({ VERCEL: "1", NODE_ENV: "production" })).toBe(true);
  });

  it("is false for a production build run locally over HTTP", () => {
    expect(servedOverHttps({ NODE_ENV: "production" })).toBe(false);
    expect(servedOverHttps({ VERCEL: "", NODE_ENV: "production" })).toBe(false);
  });
});
