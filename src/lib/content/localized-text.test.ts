import { describe, expect, it } from "vitest";

import {
  defaultMaxLength,
  type LocalizedText,
  parseLocalizedText,
  parseLocalizedTextForm,
  pickForLocale,
} from "./localized-text";

describe("pickForLocale", () => {
  const all: LocalizedText = { pl: "Poziom średni", en: "Medium level", uk: "Середній рівень" };
  const polishOnly: LocalizedText = { pl: "Poziom średni", en: null, uk: null };

  it("shows each language's own version where the facility wrote one", () => {
    expect(pickForLocale(all, "pl")).toBe("Poziom średni");
    expect(pickForLocale(all, "en")).toBe("Medium level");
    expect(pickForLocale(all, "uk")).toBe("Середній рівень");
  });

  it("shows the Polish version in English and Ukrainian when only Polish exists", () => {
    expect(pickForLocale(polishOnly, "en")).toBe("Poziom średni");
    expect(pickForLocale(polishOnly, "uk")).toBe("Poziom średni");
  });

  it("falls back per language: a missing Ukrainian version doesn't hide the English one", () => {
    const englishToo: LocalizedText = { ...polishOnly, en: "Medium level" };
    expect(pickForLocale(englishToo, "en")).toBe("Medium level");
    expect(pickForLocale(englishToo, "uk")).toBe("Poziom średni");
  });
});

describe("parseLocalizedText", () => {
  it("accepts all three versions, trimmed", () => {
    expect(parseLocalizedText({ pl: "  Mistrzowie ", en: "Masters\n", uk: " Майстри" })).toEqual({
      ok: true,
      text: { pl: "Mistrzowie", en: "Masters", uk: "Майстри" },
    });
  });

  it("accepts Polish alone; missing, blank or non-text translations become null", () => {
    expect(parseLocalizedText({ pl: "Mistrzowie" })).toEqual({
      ok: true,
      text: { pl: "Mistrzowie", en: null, uk: null },
    });
    expect(parseLocalizedText({ pl: "Mistrzowie", en: "   ", uk: 42 })).toEqual({
      ok: true,
      text: { pl: "Mistrzowie", en: null, uk: null },
    });
  });

  it.each([undefined, "", "   ", null])("requires the Polish version (given %j)", (pl) => {
    expect(parseLocalizedText({ pl, en: "Masters", uk: "Майстри" })).toEqual({
      ok: false,
      problems: [{ locale: "pl", problem: "required" }],
    });
  });

  it("allows exactly the maximum length, counted in characters", () => {
    const longest = "ś".repeat(defaultMaxLength);
    const emoji = "🎾".repeat(defaultMaxLength);
    expect(parseLocalizedText({ pl: longest, en: emoji })).toMatchObject({ ok: true });
  });

  it("refuses any version one character over the limit, naming each", () => {
    expect(
      parseLocalizedText({ pl: "a".repeat(11), en: "ok", uk: "б".repeat(11) }, { maxLength: 10 }),
    ).toEqual({
      ok: false,
      problems: [
        { locale: "pl", problem: "too-long" },
        { locale: "uk", problem: "too-long" },
      ],
    });
  });

  it("reports a missing Polish version and a too-long translation together", () => {
    expect(parseLocalizedText({ en: "a".repeat(11) }, { maxLength: 10 })).toEqual({
      ok: false,
      problems: [
        { locale: "pl", problem: "required" },
        { locale: "en", problem: "too-long" },
      ],
    });
  });
});

describe("parseLocalizedTextForm", () => {
  it("reads the field's version for each language from a form", () => {
    const form = new FormData();
    form.set("name.pl", " Mistrzowie ");
    form.set("name.uk", "Майстри");
    form.set("description.pl", "Not this field");

    expect(parseLocalizedTextForm(form, "name")).toEqual({
      ok: true,
      text: { pl: "Mistrzowie", en: null, uk: "Майстри" },
    });
  });

  it("passes the length limit on", () => {
    const form = new FormData();
    form.set("name.pl", "abc");

    expect(parseLocalizedTextForm(form, "name", { maxLength: 2 })).toEqual({
      ok: false,
      problems: [{ locale: "pl", problem: "too-long" }],
    });
  });
});
