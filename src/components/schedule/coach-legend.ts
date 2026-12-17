import type { SessionPerson } from "@/lib/sessions/sessions";

/**
 * The coaches the legend lists: each coach once, however many of the sessions
 * they teach, sorted by family name then given name (the order the app uses
 * for people in a class). Sessions the schedule shows, cancelled ones too.
 */
export function legendCoaches(
  sessions: readonly { readonly coaches: readonly SessionPerson[] }[],
): SessionPerson[] {
  const byId = new Map<string, SessionPerson>();
  for (const session of sessions) {
    for (const coach of session.coaches) {
      if (!byId.has(coach.personId)) byId.set(coach.personId, coach);
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.familyName.localeCompare(b.familyName) || a.givenName.localeCompare(b.givenName),
  );
}
