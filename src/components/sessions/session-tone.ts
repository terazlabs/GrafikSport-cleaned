/**
 * What is wrong with a class on the schedule, if anything. The first rule that
 * applies wins: a cancelled class is "cancelled" whatever else is true, so it
 * never looks like a problem; then a class with no coach is "noCoach"; then a
 * class over its places is "overLimit"; any other class is "class".
 *
 * The tone does not pick the colour. A class with a coach is painted in that
 * coach's colour (coach-colour.ts), and the tone shows as a border and a word
 * chip: a dashed grey border and the cancelled word when cancelled, a red
 * border and the no-coach word with no coach, and an amber chip with the
 * over-the-limit word over the limit. Each word is in the app's messages.
 */
export type SessionTone = "class" | "overLimit" | "noCoach" | "cancelled";

export interface SessionToneFacts {
  readonly cancelled: boolean;
  readonly coachCount: number;
  readonly onList: number;
  readonly capacity: number;
}

export function sessionTone(facts: SessionToneFacts): SessionTone {
  if (facts.cancelled) return "cancelled";
  if (facts.coachCount === 0) return "noCoach";
  if (facts.onList > facts.capacity) return "overLimit";
  return "class";
}
