import { type AppLocale, defaultLocale, locales } from "@/i18n/locales";

export interface LocalizedText {
  readonly pl: string;
  readonly en: string | null;
  readonly uk: string | null;
}

/** What may be wrong with one language's version. */
export interface LocalizedTextProblem {
  readonly locale: AppLocale;
  readonly problem: "required" | "too-long";
}

export type LocalizedTextResult =
  | { readonly ok: true; readonly text: LocalizedText }
  | { readonly ok: false; readonly problems: readonly LocalizedTextProblem[] };

/** Longest text in any one language, unless the caller sets another limit. */
export const defaultMaxLength = 100;

/**
 * Checks what a person typed for each language and turns it into
 * `LocalizedText`. Each version is trimmed; an empty or missing English or
 * Ukrainian version becomes null. Fails when the Polish version is empty or a
 * version is longer than `maxLength` characters, naming every problem.
 *
 * Values that aren't strings (for example `FormData` files) count as empty.
 */
export function parseLocalizedText(
  input: Readonly<Partial<Record<AppLocale, unknown>>>,
  { maxLength = defaultMaxLength }: { readonly maxLength?: number } = {},
): LocalizedTextResult {
  const problems: LocalizedTextProblem[] = [];
  const version = (locale: AppLocale): string | null => {
    const raw = input[locale];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (characterCount(value) > maxLength) problems.push({ locale, problem: "too-long" });
    return value === "" ? null : value;
  };

  const pl = version(defaultLocale);
  const en = version("en");
  const uk = version("uk");
  if (pl === null) problems.unshift({ locale: defaultLocale, problem: "required" });

  if (pl === null || problems.length > 0) return { ok: false, problems };
  return { ok: true, text: { pl, en, uk } };
}

/**
 * Reads the fields `<field>.pl`, `<field>.en` and `<field>.uk` of a submitted
 * form, as the forms for facility-written text name them, and checks them
 * with `parseLocalizedText`.
 */
export function parseLocalizedTextForm(
  form: FormData,
  field: string,
  options?: { readonly maxLength?: number },
): LocalizedTextResult {
  const input = Object.fromEntries(
    locales.map((locale) => [locale, form.get(`${field}.${locale}`)]),
  );
  return parseLocalizedText(input, options);
}

/** Characters as people see them (an emoji is one), not UTF-16 code units. */
function characterCount(value: string): number {
  return Array.from(new Intl.Segmenter().segment(value)).length;
}

/** The version to show in `locale`: its own if the facility wrote one, otherwise Polish. */
export function pickForLocale(text: LocalizedText, locale: AppLocale): string {
  return locale === "pl" ? text.pl : (text[locale] ?? text.pl);
}
