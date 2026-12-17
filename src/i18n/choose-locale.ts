import { type AppLocale, defaultLocale, isAppLocale } from "./locales";

/**
 * Picks the language to show: the person's choice if they made one, otherwise
 * the first of their browser's languages that the app has, otherwise Polish.
 *
 * `acceptLanguage` is the raw `Accept-Language` header, e.g. `uk-UA,uk;q=0.9,en;q=0.8`.
 */
export function chooseLocale({
  chosen,
  acceptLanguage,
}: {
  chosen: string | undefined;
  acceptLanguage: string | null;
}): AppLocale {
  if (isAppLocale(chosen)) {
    return chosen;
  }
  for (const language of browserLanguages(acceptLanguage ?? "")) {
    if (isAppLocale(language)) {
      return language;
    }
  }
  return defaultLocale;
}

/** Primary language subtags from `Accept-Language`, most preferred first. */
function browserLanguages(header: string): string[] {
  return header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const quality = qParam === undefined ? 1 : Number(qParam.slice(2));
      const primary = tag.trim().split("-")[0]?.toLowerCase() ?? "";
      return { primary, quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter(({ primary, quality }) => primary !== "" && quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map(({ primary }) => primary);
}
