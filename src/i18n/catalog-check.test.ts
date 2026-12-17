import { describe, expect, it } from "vitest";

import { describeCatalogProblem, findCatalogProblems } from "./catalog-check";

describe("findCatalogProblems", () => {
  it("finds nothing when every catalog has the same texts", () => {
    expect(
      findCatalogProblems({
        pl: { Shell: { title: "Tytuł" }, ok: "Dobrze" },
        en: { Shell: { title: "Title" }, ok: "Fine" },
      }),
    ).toEqual([]);
  });

  it("reports a key missing from one catalog, nested or not", () => {
    expect(
      findCatalogProblems({
        pl: { Shell: { title: "Tytuł", menu: "Menu" }, ok: "Dobrze" },
        en: { Shell: { title: "Title" } },
        uk: { Shell: { title: "Назва", menu: "Меню" }, ok: "Добре" },
      }),
    ).toEqual([
      { kind: "missing", catalog: "en", key: "Shell.menu" },
      { kind: "missing", catalog: "en", key: "ok" },
    ]);
  });

  it("reports a key that only a non-Polish catalog has", () => {
    expect(findCatalogProblems({ pl: {}, uk: { extra: "Зайве" } })).toEqual([
      { kind: "missing", catalog: "pl", key: "extra" },
    ]);
  });

  it("reports a whole group missing, and each of its texts", () => {
    expect(findCatalogProblems({ pl: { Shell: { title: "Tytuł" } }, en: {} })).toEqual([
      { kind: "missing", catalog: "en", key: "Shell" },
      { kind: "missing", catalog: "en", key: "Shell.title" },
    ]);
  });

  it("reports empty and blank texts", () => {
    expect(findCatalogProblems({ pl: { a: "A", b: "B" }, en: { a: "", b: "  " } })).toEqual([
      { kind: "empty", catalog: "en", key: "a" },
      { kind: "empty", catalog: "en", key: "b" },
    ]);
  });

  it("reports values that aren't texts", () => {
    expect(findCatalogProblems({ pl: { a: "A" }, en: { a: ["A"] } })).toEqual([
      { kind: "not-text", catalog: "en", key: "a" },
    ]);
  });

  it("reports a key that is a text in one catalog and a group in another", () => {
    expect(findCatalogProblems({ pl: { a: "A" }, en: { a: { b: "B" } } })).toEqual([
      { kind: "text-and-group", key: "a" },
      { kind: "missing", catalog: "pl", key: "a.b" },
    ]);
  });
});

describe("describeCatalogProblem", () => {
  it("names the key and the catalog", () => {
    expect(describeCatalogProblem({ kind: "missing", catalog: "uk", key: "Shell.title" })).toBe(
      '"Shell.title" is missing from the uk catalog',
    );
  });
});
