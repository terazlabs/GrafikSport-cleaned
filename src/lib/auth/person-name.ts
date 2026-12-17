export interface PersonName {
  readonly givenName: string;
  readonly familyName: string;
}

/**
 * Splits the single name Better Auth keeps (from our sign-up form or
 * Google) into a given and a family name, at the last space: "Anna Maria
 * Kowalska" is Anna Maria + Kowalska. Double-barrelled surnames keep their
 * hyphen ("Nowak-Kowalska"). A family name with spaces ("van der Berg")
 * splits wrongly, and the person corrects it in their profile.
 */
export function splitPersonName(name: string): PersonName {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length <= 1) {
    return { givenName: words[0] ?? "", familyName: "" };
  }
  return { givenName: words.slice(0, -1).join(" "), familyName: words.at(-1) ?? "" };
}

/** The single name to give Better Auth for a given and a family name. */
export function joinPersonName({ givenName, familyName }: PersonName): string {
  return [givenName.trim(), familyName.trim()].filter((part) => part !== "").join(" ");
}
