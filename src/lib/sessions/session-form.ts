import { isLocalDate } from "@/lib/groups/local-date";
import { durationBetween, parseClockTime } from "@/lib/groups/weekly-time";

import { creditsChosen } from "./session-cancel-rules";
import type { MoveDraft } from "./session-rules";

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/** The move form: date, start and end clock times ("00:00" as end is midnight), space. */
export function readMoveForm(form: FormData): MoveDraft {
  const date = text(form, "date");
  const start = parseClockTime(text(form, "start"));
  const end = parseClockTime(text(form, "end"));
  const duration = start === null || end === null ? null : durationBetween(start, end);
  return {
    date: isLocalDate(date) ? date : "",
    startMinute: start ?? -1,
    durationMinutes: duration ?? 0,
    spaceId: text(form, "spaceId"),
  };
}

/** The coaches form: the chosen coaches, and whether to change the group's too. */
export function readCoachesForm(form: FormData): {
  readonly coachIds: string[];
  readonly permanent: boolean;
} {
  const coachIds = form
    .getAll("coachIds")
    .filter((value): value is string => typeof value === "string" && value !== "");
  return { coachIds: [...new Set(coachIds)], permanent: text(form, "permanent") === "yes" };
}

/** The capacity form: a whole number, or NaN. */
export function readCapacityForm(form: FormData): number {
  const value = text(form, "capacity");
  return /^\d{1,6}$/.test(value) ? Number(value) : Number.NaN;
}

export function readCancelForm(form: FormData): { readonly creditMembers: boolean } {
  return { creditMembers: creditsChosen(text(form, "credits")) };
}
