export const locales = ["pl", "en", "uk"] as const;

export type AppLocale = (typeof locales)[number];

export const defaultLocale: AppLocale = "pl";

/**
 * Each language's name in that language, so a person can find their own
 * language whatever language the app is showing.
 */
export const localeNames: Readonly<Record<AppLocale, string>> = {
  pl: "Polski",
  en: "English",
  uk: "Українська",
};

/** The cookie that holds the chosen language until it is saved with the account. */
export const localeCookieName = "locale";

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}
