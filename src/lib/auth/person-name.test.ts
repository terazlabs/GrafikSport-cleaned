import { describe, expect, it } from "vitest";

import { joinPersonName, splitPersonName } from "./person-name";

describe("splitPersonName", () => {
  it.each([
    ["Jan Nowak", "Jan", "Nowak"],
    ["Anna Maria Kowalska", "Anna Maria", "Kowalska"],
    ["Ewa Nowak-Kowalska", "Ewa", "Nowak-Kowalska"],
    ["  Олена   Шевченко  ", "Олена", "Шевченко"],
    ["Cher", "Cher", ""],
    ["", "", ""],
  ])("splits %j into given %j and family %j", (name, givenName, familyName) => {
    expect(splitPersonName(name)).toEqual({ givenName, familyName });
  });

  it("gets back what the sign-up form joined, for names without spaces inside", () => {
    const name = { givenName: "Zofia", familyName: "Wiśniewska" };
    expect(splitPersonName(joinPersonName(name))).toEqual(name);
  });
});

describe("joinPersonName", () => {
  it("trims each part and leaves out an empty one", () => {
    expect(joinPersonName({ givenName: " Jan ", familyName: " Nowak " })).toBe("Jan Nowak");
    expect(joinPersonName({ givenName: "Jan", familyName: "  " })).toBe("Jan");
  });
});
