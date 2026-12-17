import { describe, expect, it } from "vitest";

import { changeError, nameError, typedNames } from "./level-form";
import type { LevelChangeProblem } from "./level-rules";

describe("typedNames", () => {
  it("keeps what was typed for each language, untrimmed, and empty for a missing field", () => {
    const form = new FormData();
    form.set("name.pl", " Mistrzowie ");
    form.set("name.uk", "Майстри");

    expect(typedNames(form)).toEqual({ pl: " Mistrzowie ", en: "", uk: "Майстри" });
  });
});

describe("nameError", () => {
  it("asks for the Polish name before anything else", () => {
    expect(
      nameError([
        { locale: "pl", problem: "required" },
        { locale: "en", problem: "too-long" },
      ]),
    ).toBe("nameRequired");
  });

  it("says when a name is too long", () => {
    expect(nameError([{ locale: "uk", problem: "too-long" }])).toBe("nameTooLong");
  });
});

describe("changeError", () => {
  it.each<[LevelChangeProblem, string]>([
    ["not-found", "notFound"],
    ["last-level", "lastLevel"],
    ["replacement-required", "replacementRequired"],
    ["invalid-replacement", "invalidReplacement"],
  ])("shows %s as %s", (problem, message) => {
    expect(changeError(problem)).toBe(message);
  });
});
