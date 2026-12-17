export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  /** Plain text: every message must read well without HTML. */
  readonly text: string;
  /**
   * The same for every try of one message (its queue row's id). A provider that
   * takes an idempotency key gets it, so a try that went out but wasn't marked
   * sent (the job's transaction failed after the send) isn't delivered twice.
   */
  readonly idempotencyKey?: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** Thrown when e-mail would be sent but no way of sending it is configured. */
export class EmailNotConfiguredError extends Error {
  override readonly name = "EmailNotConfiguredError";
}
