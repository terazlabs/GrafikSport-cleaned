/** The longest facility name, in characters. */
export const facilityNameMaxLength = 100;

/** Why a facility name was refused; each has a message in the "FacilitySettings" catalog. */
export type FacilityNameProblem = "empty" | "tooLong";

export type FacilityNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: FacilityNameProblem };

/** Checks a typed facility name and returns it as stored: trimmed, single spaces inside. */
export function checkFacilityName(raw: string): FacilityNameCheck {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name === "") return { ok: false, problem: "empty" };
  if (Array.from(name).length > facilityNameMaxLength) return { ok: false, problem: "tooLong" };
  return { ok: true, name };
}

export function isFacilityTimeZone(timeZone: string): boolean {
  if (!/^[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z0-9_+-]*)+$/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const absenceNoticeHoursRange = { min: 0, max: 168, default: 24 } as const;
export const makeUpValidityDaysRange = { min: 1, max: 365, default: 30 } as const;

export type AbsenceSettingField = "noticeHours" | "makeUpValidityDays";

/** Why a typed absence setting was refused. */
export type AbsenceSettingProblem = "notWhole" | "outOfRange";

export interface AbsenceSettingIssue {
  readonly field: AbsenceSettingField;
  readonly problem: AbsenceSettingProblem;
}

export interface AbsenceSettings {
  readonly noticeHours: number;
  readonly makeUpValidityDays: number;
}

export type AbsenceSettingsCheck =
  | { readonly ok: true; readonly settings: AbsenceSettings }
  | { readonly ok: false; readonly issues: readonly AbsenceSettingIssue[] };

export type WholeNumberCheck =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly problem: AbsenceSettingProblem };

/**
 * Checks one typed whole number against its bounds. Accepts a number, or a
 * text as typed ("24", " 24 "); anything else that isn't a whole number is
 * "notWhole", and a whole number outside the bounds is "outOfRange".
 */
export function checkWholeNumber(
  raw: unknown,
  range: { readonly min: number; readonly max: number },
): WholeNumberCheck {
  let value: number | undefined;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && /^\s*-?\d+\s*$/.test(raw)) {
    value = Number(raw.trim());
  }
  if (value === undefined || !Number.isSafeInteger(value))
    return { ok: false, problem: "notWhole" };
  if (value < range.min || value > range.max) return { ok: false, problem: "outOfRange" };
  return { ok: true, value };
}

/**
 * Checks both absence settings together, so a form can show every problem at
 * once. Nothing is saved unless both are valid.
 */
export function checkAbsenceSettings(input: {
  readonly noticeHours: unknown;
  readonly makeUpValidityDays: unknown;
}): AbsenceSettingsCheck {
  const notice = checkWholeNumber(input.noticeHours, absenceNoticeHoursRange);
  const validity = checkWholeNumber(input.makeUpValidityDays, makeUpValidityDaysRange);
  const issues: AbsenceSettingIssue[] = [];
  if (!notice.ok) issues.push({ field: "noticeHours", problem: notice.problem });
  if (!validity.ok) issues.push({ field: "makeUpValidityDays", problem: validity.problem });
  if (!notice.ok || !validity.ok) return { ok: false, issues };
  return { ok: true, settings: { noticeHours: notice.value, makeUpValidityDays: validity.value } };
}
