import type { AppLocale } from "@/i18n/locales";
import type { LocalizedTextProblem } from "@/lib/content/localized-text";

import type { LevelChangeProblem } from "./level-rules";

/** Keys of the messages under `Levels.errors` in the catalogs. */
export type LevelFormError =
  | "nameRequired"
  | "nameTooLong"
  | "notFound"
  | "lastLevel"
  | "replacementRequired"
  | "invalidReplacement";

/**
 * What a level form shows after it is sent: the error, if any, and the
 * names as typed, so a refused form keeps them.
 */
export interface LevelFormState {
  readonly error: LevelFormError | null;
  readonly names: Readonly<Record<AppLocale, string>>;
}

export const emptyLevelForm: LevelFormState = { error: null, names: { pl: "", en: "", uk: "" } };

/** The names as typed into the `name.<locale>` fields of a form. */
export function typedNames(form: FormData): Record<AppLocale, string> {
  const typed = (locale: AppLocale) => {
    const value = form.get(`name.${locale}`);
    return typeof value === "string" ? value : "";
  };
  return { pl: typed("pl"), en: typed("en"), uk: typed("uk") };
}

/** The message for a refused name: a missing Polish name first. */
export function nameError(problems: readonly LocalizedTextProblem[]): LevelFormError {
  return problems.some((problem) => problem.problem === "required")
    ? "nameRequired"
    : "nameTooLong";
}

/** The message for a change the level rules refused. */
export function changeError(problem: LevelChangeProblem): LevelFormError {
  switch (problem) {
    case "not-found":
      return "notFound";
    case "last-level":
      return "lastLevel";
    case "replacement-required":
      return "replacementRequired";
    case "invalid-replacement":
      return "invalidReplacement";
  }
}
