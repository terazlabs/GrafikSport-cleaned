import { describe, expect, it } from "vitest";

import { homePath, pathWithReturn, returnPathFrom } from "./return-path";

describe("returnPathFrom", () => {
  it.each([
    "/facilities/0b6c1f7e-2d1a-4c3b-9e8f-7a6b5c4d3e2f/join",
    "/facilities/abc/groups?week=2",
    "/",
  ])("keeps the path %s on this site", (path) => {
    expect(returnPathFrom(path)).toBe(path);
  });

  it.each([
    ["no value", undefined],
    ["an empty value", ""],
    ["a value given twice", ["/facilities/abc/join", "/"]],
    ["another site", "https://evil.example/facilities/abc/join"],
    ["a protocol-relative address", "//evil.example"],
    ["a backslash address", "/\\evil.example"],
    ["a backslash path", "\\\\evil.example"],
    ["a path with a backslash", "/facilities\\abc"],
    ["a tab that browsers would drop", "/\t/evil.example"],
    ["a line break", "/facilities/abc/join\n"],
    ["a control character", "/facilities/\u0007abc"],
    ["a path with a leading space", " //evil.example"],
    ["a path without a leading slash", "facilities/abc/join"],
    ["a script address", "javascript:alert(1)"],
  ])("sends %s to the home page", (_label, value) => {
    expect(returnPathFrom(value)).toBe(homePath);
  });
});

describe("pathWithReturn", () => {
  it("leaves the path alone when the home page is the return page", () => {
    expect(pathWithReturn("/sign-in", homePath)).toBe("/sign-in");
  });

  it("adds the return page as a parameter", () => {
    expect(pathWithReturn("/sign-in", "/facilities/abc/join")).toBe(
      "/sign-in?next=%2Ffacilities%2Fabc%2Fjoin",
    );
  });

  it("adds to a path that already has a query", () => {
    expect(pathWithReturn("/sign-in?error=social", "/facilities/abc/join")).toBe(
      "/sign-in?error=social&next=%2Ffacilities%2Fabc%2Fjoin",
    );
  });

  it("round-trips through a URL to the same page", () => {
    const href = pathWithReturn("/sign-in", "/facilities/abc/join?week=2&tab=a#top");
    const next = new URL(href, "https://grafiksport.test").searchParams.get("next");
    expect(returnPathFrom(next ?? undefined)).toBe("/facilities/abc/join?week=2&tab=a#top");
  });
});
