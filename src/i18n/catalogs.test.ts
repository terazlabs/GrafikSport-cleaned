import { expect, it } from "vitest";

import { describeCatalogProblem, findCatalogProblems } from "./catalog-check";
import en from "@/messages/en.json";
import pl from "@/messages/pl.json";
import uk from "@/messages/uk.json";

it("has every message in all three catalogs", () => {
  const problems = findCatalogProblems({ pl, en, uk }).map(describeCatalogProblem);
  expect(problems).toEqual([]);
});
