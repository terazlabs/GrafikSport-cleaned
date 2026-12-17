/** The home page: where people go when no other page was asked for. */
export const homePath = "/";

/** The query parameter that carries the page to return to (`/sign-in?next=…`). */
export const returnParameter = "next";

export function returnPathFrom(value: string | readonly string[] | undefined): string {
  if (typeof value !== "string") return homePath;
  if (!/^\/(?![/\\])/.test(value)) return homePath;
  if (hasControlCharacter(value) || value.includes("\\")) return homePath;
  return value;
}

/**
 * `path` with the page to return to added, so the sign-in and sign-up pages
 * can send the person back to it. The home page needs no parameter, so the
 * links to it stay as they were.
 */
export function pathWithReturn(path: string, returnTo: string): string {
  if (returnTo === homePath) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}${returnParameter}=${encodeURIComponent(returnTo)}`;
}

function hasControlCharacter(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
