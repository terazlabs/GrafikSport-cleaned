import { describe, expect, it } from "vitest";

import { uniqueRecipients } from "./recipients";

describe("notification recipients", () => {
  it("gives each person one notice, whichever lists they are on", () => {
    // A member who is also a waiting request and a coach gets one notice.
    expect(uniqueRecipients(["anna", "ben"], ["cez"], ["anna", "dan"], ["cez"])).toEqual([
      "anna",
      "ben",
      "cez",
      "dan",
    ]);
  });

  it("keeps the order each person first appears in", () => {
    expect(uniqueRecipients(["ben"], ["anna", "ben"])).toEqual(["ben", "anna"]);
  });

  it("is empty when no one is on any list", () => {
    expect(uniqueRecipients()).toEqual([]);
    expect(uniqueRecipients([], [])).toEqual([]);
  });
});
