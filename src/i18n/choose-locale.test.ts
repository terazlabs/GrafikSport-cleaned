import { describe, expect, it } from "vitest";

import { chooseLocale } from "./choose-locale";

describe("chooseLocale", () => {
  it("uses the person's chosen language over the browser's", () => {
    expect(chooseLocale({ chosen: "uk", acceptLanguage: "en-GB,en;q=0.9" })).toBe("uk");
  });

  it("ignores a chosen value that isn't one of the app's languages", () => {
    expect(chooseLocale({ chosen: "de", acceptLanguage: "en" })).toBe("en");
  });

  it("takes the first browser language the app has, by preference", () => {
    expect(chooseLocale({ chosen: undefined, acceptLanguage: "de-DE,uk;q=0.8,en;q=0.9" })).toBe(
      "en",
    );
  });

  it("matches regional variants by their language", () => {
    expect(chooseLocale({ chosen: undefined, acceptLanguage: "uk-UA" })).toBe("uk");
  });

  it("skips languages the browser marks as unwanted", () => {
    expect(chooseLocale({ chosen: undefined, acceptLanguage: "en;q=0, uk;q=0.5" })).toBe("uk");
  });

  it("falls back to Polish", () => {
    expect(chooseLocale({ chosen: undefined, acceptLanguage: null })).toBe("pl");
    expect(chooseLocale({ chosen: undefined, acceptLanguage: "de,fr;q=0.8" })).toBe("pl");
    expect(chooseLocale({ chosen: undefined, acceptLanguage: "*" })).toBe("pl");
  });
});
