import { describe, expect, it } from "vitest";

import {
  checkLevelRemoval,
  isMoveDirection,
  LevelChangeError,
  type LevelRemoval,
  moveInOrder,
} from "./level-rules";

describe("checkLevelRemoval", () => {
  const removal: LevelRemoval = {
    levelIds: ["entry", "medium", "advanced"],
    levelId: "medium",
    replacementLevelId: null,
    inUse: false,
  };

  it("lets an unused level go without a replacement", () => {
    expect(checkLevelRemoval(removal)).toBeNull();
  });

  it("needs a replacement for a level that is in use", () => {
    expect(checkLevelRemoval({ ...removal, inUse: true })).toBe("replacement-required");
    expect(checkLevelRemoval({ ...removal, inUse: true, replacementLevelId: "entry" })).toBeNull();
  });

  it("never removes the last level, even with nothing using it", () => {
    expect(checkLevelRemoval({ ...removal, levelIds: ["medium"] })).toBe("last-level");
  });

  it("refuses the level itself, or a level the facility doesn't have, as the replacement", () => {
    expect(checkLevelRemoval({ ...removal, inUse: true, replacementLevelId: "medium" })).toBe(
      "invalid-replacement",
    );
    expect(checkLevelRemoval({ ...removal, replacementLevelId: "elsewhere" })).toBe(
      "invalid-replacement",
    );
  });

  it("finds no level that isn't the facility's", () => {
    expect(checkLevelRemoval({ ...removal, levelId: "elsewhere" })).toBe("not-found");
  });
});

describe("moveInOrder", () => {
  const order = ["a", "b", "c"];

  it("moves a level one place up or down", () => {
    expect(moveInOrder(order, "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveInOrder(order, "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveInOrder(order, "a", "down")).toEqual(["b", "a", "c"]);
  });

  it("leaves the order as it is at either end", () => {
    expect(moveInOrder(order, "a", "up")).toEqual(order);
    expect(moveInOrder(order, "c", "down")).toEqual(order);
  });

  it("doesn't change the list it was given", () => {
    moveInOrder(order, "b", "up");
    expect(order).toEqual(["a", "b", "c"]);
  });

  it("returns null for a level that isn't in the list", () => {
    expect(moveInOrder(order, "x", "up")).toBeNull();
  });
});

describe("isMoveDirection", () => {
  it("accepts only up and down", () => {
    expect(["up", "down", "left", "", null].map(isMoveDirection)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("LevelChangeError", () => {
  it("names the broken rule", () => {
    const error = new LevelChangeError("last-level");
    expect(error.problem).toBe("last-level");
    expect(error.name).toBe("LevelChangeError");
    expect(error.message).toContain("last-level");
  });
});
