import type { JoinRequestDeclineReason } from "@/generated/prisma/enums";

export const declineReasonCodes = [
  "NO_PLACES",
  "COACH_AWAY",
  "HOLIDAY_BREAK",
  "SUGGEST_OTHER",
  "CONTACT_CLUB",
  "OTHER",
] as const satisfies readonly JoinRequestDeclineReason[];

export type DeclineReasonCode = (typeof declineReasonCodes)[number];

/** The message key of each reason, under the `DeclineReasons` namespace. */
export const declineReasonKeys = {
  NO_PLACES: "noPlaces",
  COACH_AWAY: "coachAway",
  HOLIDAY_BREAK: "holidayBreak",
  SUGGEST_OTHER: "suggestOther",
  CONTACT_CLUB: "contactClub",
  OTHER: "other",
} as const satisfies Record<DeclineReasonCode, string>;

/** Whether a value is one of the ready-made reason codes. */
export function isDeclineReasonCode(value: unknown): value is DeclineReasonCode {
  return typeof value === "string" && (declineReasonCodes as readonly string[]).includes(value);
}

/** The message key of a ready-made reason, under `DeclineReasons`. */
export type DeclineReasonKey = (typeof declineReasonKeys)[DeclineReasonCode];

/**
 * The words of a decline as the person reads them: the ready-made reason in the
 * reader's language (through `translate`, which takes a `DeclineReasons` key),
 * or the typed text for "OTHER" and for a free-text decline (no code).
 */
export function declineWords(
  decline: { readonly code: DeclineReasonCode | null; readonly text: string | null },
  translate: (key: DeclineReasonKey) => string,
): string | null {
  if (decline.code === null) return decline.text;
  if (decline.code === "OTHER") return decline.text;
  return translate(declineReasonKeys[decline.code]);
}
