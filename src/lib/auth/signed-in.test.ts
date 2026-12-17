import { describe, expect, it } from "vitest";

import { toSignedIn } from "./signed-in";

const user = { id: "u1", name: "Ola Nowak", email: "ola@example.test", personId: "p1" };

describe("toSignedIn", () => {
  it("keeps the person and a valid saved language", () => {
    expect(toSignedIn({ ...user, locale: "uk" })).toEqual({
      userId: "u1",
      personId: "p1",
      name: "Ola Nowak",
      email: "ola@example.test",
      locale: "uk",
    });
  });

  it("ignores a language the app doesn't have", () => {
    expect(toSignedIn({ ...user, locale: "de" })?.locale).toBeNull();
    expect(toSignedIn({ ...user, locale: null })?.locale).toBeNull();
  });

  it("treats a login without a Person as signed out", () => {
    expect(toSignedIn({ ...user, personId: null })).toBeNull();
    expect(toSignedIn({ ...user, personId: "" })).toBeNull();
  });
});
