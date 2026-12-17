/**
 * The colour of a coach on the schedule. Every class a coach teaches takes
 * that coach's colour as its block background, in every view and on every
 * screen. A coach gets the colour that goes with their place in the facility's
 * coach list (sorted by person id), so the coaches of a facility, up to the
 * palette's length, always have different colours. A coach who is not in that
 * list falls back to a stable hash of the person's id.
 */

import type { CSSProperties } from "react";

export interface CoachColour {
  /** The class block's background. */
  readonly background: string;
  /** The block's border, and the coach's square in the legend. */
  readonly border: string;
  /** The text on the block. Reaches at least 4.5:1 against the background. */
  readonly ink: string;
}

/** The colour of the coach with this person id. */
export type CoachColourOf = (personId: string) => CoachColour;

/**
 * Eight hues a person can tell apart at a glance: leaf green, violet, sky,
 * magenta, teal, navy, slate and sand brown. The order matters: neighbours in
 * the list (the first two coaches of a facility, for example) are far apart in
 * hue. Amber, red and orange are left out on purpose: on the schedule those
 * mean a problem, so a coach's colour must never look like one. The brown is
 * desaturated for the same reason, so it does not read as amber.
 */
export const coachPalette: readonly CoachColour[] = [
  { background: "#c8ebb4", border: "#4a9a22", ink: "#1f4a0c" },
  { background: "#dccbf5", border: "#7a45c4", ink: "#3a1d6e" },
  { background: "#b8e1f8", border: "#2a8ccc", ink: "#0c3f5e" },
  { background: "#f5c3e6", border: "#b03a94", ink: "#5a1a48" },
  { background: "#aee3d8", border: "#17806f", ink: "#0a4539" },
  { background: "#a9bfe9", border: "#2a4fa0", ink: "#14286a" },
  { background: "#d5dde6", border: "#56687c", ink: "#1f2d3b" },
  { background: "#e3d2bd", border: "#7a5a3a", ink: "#3b2a18" },
];

/** 32-bit FNV-1a offset basis and prime. */
const fnvOffsetBasis = 0x811c9dc5;
const fnvPrime = 0x01000193;

/**
 * The palette index for a person by hash: a 32-bit FNV-1a hash of the id's
 * UTF-8 bytes, modulo the palette length. Used only for a coach who is not in
 * the facility's list.
 */
export function coachColourIndex(personId: string): number {
  let hash = fnvOffsetBasis;
  for (const byte of new TextEncoder().encode(personId)) {
    hash = Math.imul(hash ^ byte, fnvPrime);
  }
  return (hash >>> 0) % coachPalette.length;
}

/** The colour of a coach by hash, for a coach who is not in the facility's list. */
export function coachColourOf(personId: string): CoachColour {
  const colour = coachPalette[coachColourIndex(personId)];
  if (colour === undefined) throw new Error("coachColourIndex is outside the palette");
  return colour;
}

/**
 * The colours of a facility's coaches: the coaches sorted by person id, each
 * given the next colour of the palette, so neighbours in that list never
 * share one until the palette runs out. A person not in the list gets the
 * hashed colour.
 */
export function coachColourTable(personIds: readonly string[]): CoachColourOf {
  const sorted = [...new Set(personIds)].sort();
  const table = new Map<string, CoachColour>();
  sorted.forEach((personId, rank) => {
    const colour = coachPalette[rank % coachPalette.length];
    if (colour !== undefined) table.set(personId, colour);
  });
  return (personId) => table.get(personId) ?? coachColourOf(personId);
}

/**
 * The colour as CSS custom properties (--coach-bg, --coach-border, --coach-ink),
 * so a CSS module can paint a block with `var(--coach-bg)`.
 */
export function coachCustomProperties(colour: CoachColour): CSSProperties {
  return {
    "--coach-bg": colour.background,
    "--coach-border": colour.border,
    "--coach-ink": colour.ink,
  } as CSSProperties;
}
