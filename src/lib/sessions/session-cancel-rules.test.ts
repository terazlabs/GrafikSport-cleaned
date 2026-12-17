import { describe, expect, it } from "vitest";

import { creditRecipients, creditsChosen } from "./session-cancel-rules";

describe("the cancel credit question", () => {
  it("defaults to no: only an explicit yes gives the members a credit", () => {
    expect(creditsChosen(undefined)).toBe(false);
    expect(creditsChosen(null)).toBe(false);
    expect(creditsChosen("")).toBe(false);
    expect(creditsChosen("no")).toBe(false);
    expect(creditsChosen("YES")).toBe(false);
    expect(creditsChosen(["yes"])).toBe(false);
    expect(creditsChosen("yes")).toBe(true);
  });
});

describe("who gets a cancellation credit", () => {
  it("gives every member one credit", () => {
    expect(creditRecipients(["anna", "ben"], [])).toEqual(["anna", "ben"]);
  });

  it("gives no second credit to a member who already holds one for the class", () => {
    // An in-time notice gave Anna a credit for this class; Ben gave a late notice.
    expect(creditRecipients(["anna", "ben"], ["anna"])).toEqual(["ben"]);
    expect(creditRecipients(["anna"], ["anna", "other"])).toEqual([]);
  });

  it("counts each member once, and nobody when there are no members", () => {
    expect(creditRecipients(["anna", "anna"], [])).toEqual(["anna"]);
    expect(creditRecipients([], ["anna"])).toEqual([]);
  });
});
