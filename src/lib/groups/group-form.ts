import { type AppLocale, locales } from "@/i18n/locales";
import {
  type LocalizedText,
  type LocalizedTextProblem,
  parseLocalizedText,
} from "@/lib/content/localized-text";

import type { Group } from "./groups";
import {
  type GroupDraft,
  groupDescriptionMaxLength,
  groupNameMaxLength,
  type GroupProblem,
  isEnrollmentMode,
  type WeeklyTimeDraft,
} from "./group-rules";
import { durationBetween, formatClockTime, isIsoDayOfWeek, parseClockTime } from "./weekly-time";

/** One weekly time row as typed. */
export interface WeeklyTimeValues {
  readonly id: string;
  readonly day: string;
  readonly start: string;
  readonly end: string;
  readonly space: string;
}

/** Everything in the form as typed. */
export interface GroupFormValues {
  readonly name: Readonly<Record<AppLocale, string>>;
  readonly description: Readonly<Record<AppLocale, string>>;
  readonly capacity: string;
  readonly levelId: string;
  readonly enrollmentMode: string;
  readonly coachIds: readonly string[];
  readonly times: readonly WeeklyTimeValues[];
}

/** What the form shows after it is sent. */
export interface GroupFormState {
  readonly problems: readonly GroupProblem[];
  readonly values: GroupFormValues;
  /** Counts submissions, so the form starts afresh from `values` after each. */
  readonly attempt: number;
}

/** The form refused with `problems`, keeping what was typed. */
export function refusedForm(
  previous: GroupFormState,
  values: GroupFormValues,
  problems: readonly GroupProblem[],
): GroupFormState {
  return { problems, values, attempt: previous.attempt + 1 };
}

export const emptyWeeklyTimeValues: WeeklyTimeValues = {
  id: "",
  day: "",
  start: "",
  end: "",
  space: "",
};

const noText: Readonly<Record<AppLocale, string>> = { pl: "", en: "", uk: "" };

/** A new group's form: one empty weekly time row, members only. */
export function emptyGroupValues(levelId = ""): GroupFormValues {
  return {
    name: noText,
    description: noText,
    capacity: "",
    levelId,
    enrollmentMode: "MEMBERS",
    coachIds: [],
    times: [emptyWeeklyTimeValues],
  };
}

function textValues(text: LocalizedText | null): Record<AppLocale, string> {
  return { pl: text?.pl ?? "", en: text?.en ?? "", uk: text?.uk ?? "" };
}

/** The form for changing an existing group, filled in with what it has now. */
export function groupValues(group: Group): GroupFormValues {
  return {
    name: textValues(group.name),
    description: textValues(group.description),
    capacity: String(group.capacity),
    levelId: group.level.id,
    enrollmentMode: group.enrollmentMode,
    coachIds: group.coaches.map((coach) => coach.personId),
    times: group.weeklyTimes.map((time) => ({
      id: time.id,
      day: String(time.dayOfWeek),
      start: formatClockTime(time.startMinute),
      end: formatClockTime((time.startMinute + time.durationMinutes) % (24 * 60)),
      space: time.spaceId,
    })),
  };
}

function text(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}

/** Reads the submitted form as typed. */
export function readGroupForm(form: FormData): GroupFormValues {
  const perLocale = (field: string) =>
    Object.fromEntries(
      locales.map((locale) => [locale, text(form, `${field}.${locale}`)]),
    ) as Record<AppLocale, string>;
  const rows = new Set<number>();
  for (const key of form.keys()) {
    const match = /^times\.(\d{1,2})\./.exec(key);
    if (match !== null) rows.add(Number(match[1]));
  }
  const coachIds = form.getAll("coach").filter((value) => typeof value === "string");
  return {
    name: perLocale("name"),
    description: perLocale("description"),
    capacity: text(form, "capacity"),
    levelId: text(form, "level"),
    enrollmentMode: text(form, "enrollmentMode"),
    coachIds: [...new Set(coachIds)],
    times: [...rows]
      .sort((a, b) => a - b)
      .map((row) => ({
        id: text(form, `times.${String(row)}.id`),
        day: text(form, `times.${String(row)}.day`),
        start: text(form, `times.${String(row)}.start`),
        end: text(form, `times.${String(row)}.end`),
        space: text(form, `times.${String(row)}.space`),
      })),
  };
}

function textProblems(
  problems: readonly LocalizedTextProblem[],
  required: GroupProblem,
  tooLong: GroupProblem,
): GroupProblem[] {
  return [
    ...(problems.some((problem) => problem.problem === "required") ? [required] : []),
    ...(problems.some((problem) => problem.problem === "too-long") ? [tooLong] : []),
  ];
}

function isBlankRow(row: WeeklyTimeValues): boolean {
  return [row.day, row.start, row.end, row.space].every((value) => value.trim() === "");
}

function weeklyTimeDraft(row: WeeklyTimeValues): WeeklyTimeDraft | null {
  const day = Number(row.day);
  const start = parseClockTime(row.start);
  const end = parseClockTime(row.end);
  if (!isIsoDayOfWeek(day) || start === null || end === null || row.space === "") return null;
  const duration = durationBetween(start, end);
  if (duration === null) return null;
  return {
    id: row.id === "" ? null : row.id,
    dayOfWeek: day,
    startMinute: start,
    durationMinutes: duration,
    spaceId: row.space,
  };
}

/**
 * Turns what was typed into a draft, or lists what is wrong with how it was
 * typed: a missing Polish name, a translated description without the Polish
 * one, text too long, a capacity that isn't a whole number, an unknown
 * enrollment mode, or a weekly time row that is incomplete or ends before it
 * starts. Fully empty weekly time rows are left out. Whether the draft fits
 * the facility (levels, coaches, spaces, members) is for `checkGroupDraft`.
 */
export function draftFromValues(
  values: GroupFormValues,
):
  | { readonly ok: true; readonly draft: GroupDraft }
  | { readonly ok: false; readonly problems: GroupProblem[] } {
  const problems: GroupProblem[] = [];

  const name = parseLocalizedText(values.name, { maxLength: groupNameMaxLength });
  if (!name.ok) problems.push(...textProblems(name.problems, "nameRequired", "nameTooLong"));

  let description: LocalizedText | null = null;
  if (locales.some((locale) => values.description[locale].trim() !== "")) {
    const parsed = parseLocalizedText(values.description, {
      maxLength: groupDescriptionMaxLength,
    });
    if (parsed.ok) description = parsed.text;
    else {
      problems.push(
        ...textProblems(parsed.problems, "descriptionNeedsPolish", "descriptionTooLong"),
      );
    }
  }

  const capacity = /^\s*\d{1,4}\s*$/.test(values.capacity) ? Number(values.capacity) : null;
  if (capacity === null) problems.push("capacityInvalid");

  const enrollmentMode = values.enrollmentMode;
  if (!isEnrollmentMode(enrollmentMode)) problems.push("enrollmentModeInvalid");

  const weeklyTimes: WeeklyTimeDraft[] = [];
  for (const row of values.times) {
    if (isBlankRow(row)) continue;
    const time = weeklyTimeDraft(row);
    if (time === null) {
      if (!problems.includes("weeklyTimeInvalid")) problems.push("weeklyTimeInvalid");
    } else {
      weeklyTimes.push(time);
    }
  }

  if (!name.ok || capacity === null || !isEnrollmentMode(enrollmentMode) || problems.length > 0) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    draft: {
      name: name.text,
      description,
      capacity,
      levelId: values.levelId,
      enrollmentMode,
      coachIds: values.coachIds,
      weeklyTimes,
    },
  };
}
