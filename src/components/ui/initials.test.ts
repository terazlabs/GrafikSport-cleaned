import { describe, expect, it } from "vitest";

import { initials } from "./initials";

describe("initials", () => {
  it("takes the first letter of the first and last word", () => {
    expect(initials("Ola Nowak")).toBe("ON");
    expect(initials("Jan Piotr Wiśniewski")).toBe("JW");
  });

  it("gives one letter for a single word and keeps letters outside basic Latin", () => {
    expect(initials("Żaneta")).toBe("Ż");
    expect(initials("  Бондар   Олена ")).toBe("БО");
  });

  it("is empty for an empty name", () => {
    expect(initials("   ")).toBe("");
  });
});
