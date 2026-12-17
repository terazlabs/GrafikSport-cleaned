import type { EmailMessage, EmailSender } from "@/lib/email/email-sender";

/** Keeps sent e-mails in memory, so tests can read the links in them. */
export class RecordingEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  /** The messages sent to one address, oldest first. */
  to(address: string): EmailMessage[] {
    return this.sent.filter((message) => message.to === address);
  }

  /** The last message sent to an address; fails the test if there is none. */
  lastTo(address: string): EmailMessage {
    const message = this.to(address).at(-1);
    if (message === undefined) throw new Error(`No e-mail was sent to ${address}.`);
    return message;
  }
}

/** The first link in an e-mail's text. */
export function linkIn(message: EmailMessage): URL {
  const match = /https?:\/\/\S+/.exec(message.text);
  if (match === null) throw new Error(`No link in the e-mail "${message.subject}".`);
  return new URL(match[0]);
}
