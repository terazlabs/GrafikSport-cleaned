import { createTranslator } from "next-intl";

import { type AppLocale, defaultLocale, isAppLocale } from "@/i18n/locales";
import { catalogs } from "@/i18n/messages";
import { appName } from "@/lib/app-name";
import type { EmailMessage } from "@/lib/email/email-sender";

interface Recipient {
  readonly email: string;
  readonly name: string;
  readonly locale?: unknown;
}

/** The language for e-mails to an account: its saved language, else Polish. */
export function emailLocale(recipient: { readonly locale?: unknown }): AppLocale {
  return isAppLocale(recipient.locale) ? recipient.locale : defaultLocale;
}

export function verificationEmail(recipient: Recipient, url: string): EmailMessage {
  const locale = emailLocale(recipient);
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email" });
  return {
    to: recipient.email,
    subject: t("verify.subject", { appName }),
    text: t("verify.body", { name: recipient.name, appName, url }),
  };
}

export function passwordResetEmail(recipient: Recipient, url: string): EmailMessage {
  const locale = emailLocale(recipient);
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Email" });
  return {
    to: recipient.email,
    subject: t("resetPassword.subject", { appName }),
    text: t("resetPassword.body", { name: recipient.name, appName, url }),
  };
}
