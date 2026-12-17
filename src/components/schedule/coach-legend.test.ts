import { describe, expect, it } from "vitest";

import { legendCoaches } from "./coach-legend";

const anna = { personId: "p-anna", givenName: "Anna", familyName: "Nowak" };
const piotr = { personId: "p-piotr", givenName: "Piotr", familyName: "Adamski" };
const ola = { personId: "p-ola", givenName: "Ola", familyName: "Nowak" };

describe("legendCoaches", () => {
  it("lists nobody when no session has a coach", () => {
    expect(legendCoaches([])).toEqual([]);
    expect(legendCoaches([{ coaches: [] }])).toEqual([]);
  });

  it("lists each coach once, however many sessions they teach", () => {
    const coaches = legendCoaches([
      { coaches: [anna] },
      { coaches: [anna, piotr] },
      { coaches: [piotr] },
    ]);
    expect(coaches.map((coach) => coach.personId)).toEqual(["p-piotr", "p-anna"]);
  });

  it("sorts by family name, then given name", () => {
    const coaches = legendCoaches([{ coaches: [anna, ola, piotr] }]);
    expect(coaches.map((coach) => coach.personId)).toEqual(["p-piotr", "p-anna", "p-ola"]);
  });
});
