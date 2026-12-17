import { describe, expect, it } from "vitest";

import { DevelopmentInbox } from "./development-inbox";
import { type EmailSender, EmailNotConfiguredError } from "./email-sender";
import {
  defaultDevelopmentInboxDirectory,
  emailSenderFromEnvironment,
} from "./email-sender-from-environment";

function inboxDirectory(sender: EmailSender): string | undefined {
  return sender instanceof DevelopmentInbox ? sender.directory : undefined;
}

describe("emailSenderFromEnvironment", () => {
  it("uses the development inbox outside production", () => {
    expect(inboxDirectory(emailSenderFromEnvironment({ NODE_ENV: "development" }))).toBe(
      defaultDevelopmentInboxDirectory,
    );
  });

  it("uses the folder EMAIL_DEVELOPMENT_INBOX names, even in production", () => {
    const sender = emailSenderFromEnvironment({
      NODE_ENV: "production",
      EMAIL_DEVELOPMENT_INBOX: "/tmp/e2e-inbox",
    });
    expect(inboxDirectory(sender)).toBe("/tmp/e2e-inbox");
  });

  it("refuses to send in production while no provider is chosen", async () => {
    const sender = emailSenderFromEnvironment({ NODE_ENV: "production" });
    expect(inboxDirectory(sender)).toBeUndefined();
    await expect(sender.send({ to: "a@example.test", subject: "S", text: "T" })).rejects.toThrow(
      EmailNotConfiguredError,
    );
  });
});
