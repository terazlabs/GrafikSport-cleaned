/**
 * Whether the facility gives the members a make-up credit for a cancelled class.
 * The coordinator is asked each time, and "no" is preselected: only an explicit
 * "yes" gives the credit. The app never decides this on its own.
 */
export function creditsChosen(value: unknown): boolean {
  return value === "yes";
}

export function creditRecipients(
  members: readonly string[],
  alreadyCredited: readonly string[],
): string[] {
  const held = new Set(alreadyCredited);
  return [...new Set(members)].filter((personId) => !held.has(personId));
}
