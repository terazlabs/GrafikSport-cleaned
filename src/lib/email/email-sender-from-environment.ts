import { DevelopmentInbox } from "./development-inbox";
import { type EmailSender, EmailNotConfiguredError } from "./email-sender";

/** Where the development inbox writes when EMAIL_DEVELOPMENT_INBOX isn't set. */
export const defaultDevelopmentInboxDirectory = ".dev-inbox";

export function emailSenderFromEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): EmailSender {
  const inbox = environment["EMAIL_DEVELOPMENT_INBOX"];
  if (inbox !== undefined && inbox !== "") {
    return new DevelopmentInbox(inbox);
  }
  if (environment["NODE_ENV"] !== "production") {
    return new DevelopmentInbox(defaultDevelopmentInboxDirectory);
  }
  return {
    send: () =>
      Promise.reject(
        new EmailNotConfiguredError(
          "No e-mail provider is configured, so the message was not sent.",
        ),
      ),
  };
}
