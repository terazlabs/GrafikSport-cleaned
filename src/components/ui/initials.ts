/**
 * Up to two capitals for an avatar: the first letter of the first word and of
 * the last word, so "Ola Nowak" gives "ON" and "Żaneta" gives "Ż". Letters
 * outside basic Latin are kept whole (a code point, not a UTF-16 unit).
 */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== "");
  const first = words[0];
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  return [first, last]
    .map((word) => (word === undefined ? "" : (Array.from(word)[0] ?? "")))
    .join("")
    .toLocaleUpperCase();
}
