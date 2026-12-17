import { createTranslator } from "next-intl";

import type { AppLocale } from "@/i18n/locales";
import { catalogs } from "@/i18n/messages";
import { appName } from "@/lib/app-name";
import type { EmailMessage } from "@/lib/email/email-sender";

import { invitationValidDays, type TeamRole } from "./team-roles";

interface TeamEmail {
  readonly to: string;
  readonly locale: AppLocale;
  readonly facilityName: string;
  readonly roles: readonly TeamRole[];
  /** Where to sign up (invitation) or sign in (added). */
  readonly url: string;
}

/** To someone without an account: sign up with this address to join the team. */
export function teamInvitationEmail(email: TeamEmail): EmailMessage {
  const t = translator(email.locale);
  return {
    to: email.to,
    subject: t("Team.email.invitation.subject", { facility: email.facilityName, appName }),
    text: t("Team.email.invitation.body", {
      facility: email.facilityName,
      appName,
      roles: roleList(email.locale, email.roles),
      url: email.url,
      days: invitationValidDays,
    }),
  };
}

export function memberInvitationEmail(email: Omit<TeamEmail, "roles">): EmailMessage {
  const t = translator(email.locale);
  return {
    to: email.to,
    subject: t("Team.email.memberInvitation.subject", {
      facility: email.facilityName,
      appName,
    }),
    text: t("Team.email.memberInvitation.body", {
      facility: email.facilityName,
      appName,
      url: email.url,
      days: invitationValidDays,
    }),
  };
}

/** To someone with an account: they're on the team now, so they know who sees their profile. */
export function addedToTeamEmail(email: TeamEmail): EmailMessage {
  const t = translator(email.locale);
  return {
    to: email.to,
    subject: t("Team.email.added.subject", { facility: email.facilityName, appName }),
    text: t("Team.email.added.body", {
      facility: email.facilityName,
      appName,
      roles: roleList(email.locale, email.roles),
      url: email.url,
    }),
  };
}

function translator(locale: AppLocale) {
  return createTranslator({ locale, messages: catalogs[locale] });
}

/** "Staff, Coach and Coordinator", in the recipient's language. */
function roleList(locale: AppLocale, roles: readonly TeamRole[]): string {
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Facility.roles" });
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(roles.map((role) => t(role)));
}
