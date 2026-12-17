import { describe, expect, it } from "vitest";

import { coachColourIndex, coachColourOf, coachColourTable, coachPalette } from "./coach-colour";

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

/** WCAG contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

/** The distance between two #rrggbb colours in RGB space. */
function distance(a: string, b: string): number {
  const channels = (hex: string) =>
    [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  const [ar = 0, ag = 0, ab = 0] = channels(a);
  const [br = 0, bg = 0, bb = 0] = channels(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

const ids = Array.from({ length: 200 }, (_, index) => `person-${String(index)}`);

describe("coachColourIndex", () => {
  it("is always a position in the palette", () => {
    for (const id of ids) {
      const index = coachColourIndex(id);
      expect(Number.isInteger(index)).toBe(true);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(coachPalette.length);
    }
  });

  it("gives the same person the same colour every time", () => {
    for (const id of ids) {
      expect(coachColourIndex(id)).toBe(coachColourIndex(id));
    }
    expect(coachColourOf("person-7")).toEqual(coachColourOf("person-7"));
  });

  it("is a 32-bit FNV-1a hash of the id, so its value is fixed", () => {
    // Published FNV-1a 32-bit test vectors: 0xe40c292c for "a", 0xbf9cf968 for "foobar".
    expect(coachColourIndex("a")).toBe(0xe40c292c % coachPalette.length);
    expect(coachColourIndex("foobar")).toBe(0xbf9cf968 % coachPalette.length);
  });
});

describe("coachColourTable", () => {
  it("gives every coach of a facility a different colour, up to the palette's length", () => {
    const coaches = ids.slice(0, coachPalette.length);
    const table = coachColourTable(coaches);
    const used = new Set(coaches.map((id) => table(id).border));
    expect(used.size).toBe(coachPalette.length);
  });

  it("does not depend on the order the coaches are listed in", () => {
    const coaches = ids.slice(0, 5);
    const forwards = coachColourTable(coaches);
    const backwards = coachColourTable([...coaches].reverse());
    for (const id of coaches) {
      expect(forwards(id)).toEqual(backwards(id));
    }
  });

  it("gives a person who is not in the list the hashed colour", () => {
    const table = coachColourTable(ids.slice(0, 3));
    expect(table("someone-else")).toEqual(coachColourOf("someone-else"));
  });
});

describe("coachPalette", () => {
  it("has eight colours, each with a background, a border and an ink", () => {
    expect(coachPalette).toHaveLength(8);
    for (const colour of coachPalette) {
      expect(colour.background).toMatch(/^#[0-9a-f]{6}$/);
      expect(colour.border).toMatch(/^#[0-9a-f]{6}$/);
      expect(colour.ink).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("gives every entry at least 4.5:1 between its ink and its background", () => {
    for (const colour of coachPalette) {
      expect(contrast(colour.ink, colour.background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps every pair of colours far enough apart to tell apart at a glance", () => {
    for (const [index, first] of coachPalette.entries()) {
      for (const second of coachPalette.slice(index + 1)) {
        expect(distance(first.border, second.border)).toBeGreaterThanOrEqual(60);
        expect(distance(first.background, second.background)).toBeGreaterThanOrEqual(20);
      }
    }
  });
});
