export const maxSendAttempts = 5;

/**
 * What a failed try leaves the message as, given how many tries it has had in
 * all (this one included): queued while tries remain, failed on the last one.
 * A failure that no later try can fix (no e-mail provider, an unreadable
 * message) doesn't wait for the limit: the job marks it failed at once.
 */
export function statusAfterFailedTry(
  attempts: number,
  maxAttempts: number = maxSendAttempts,
): "QUEUED" | "FAILED" {
  return attempts >= maxAttempts ? "FAILED" : "QUEUED";
}

/** The most of an error's text kept as a message's last error. */
export const maxLastErrorLength = 300;

/**
 * The last error, as stored: its kind and its message, cut to a sensible
 * length. Provider messages can echo an address, so this is kept in the queue
 * only, never written to a log.
 */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return "The message could not be sent.";
  const text = `${error.name}: ${error.message}`;
  return text.length <= maxLastErrorLength ? text : `${text.slice(0, maxLastErrorLength - 1)}…`;
}
