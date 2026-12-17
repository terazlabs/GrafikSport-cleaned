import { createTranslator } from "next-intl";

import { emailLocale } from "@/lib/auth/auth-emails";
import type { AppLocale } from "@/i18n/locales";
import { catalogs } from "@/i18n/messages";
import { appName } from "@/lib/app-name";
import { pickForLocale } from "@/lib/content/localized-text";
import type { EmailMessage } from "@/lib/email/email-sender";
import { declineReasonKeys, type DeclineReasonCode } from "@/lib/requests/decline-reasons";
import { addedToTeamEmail } from "@/lib/team/team-emails";

import type { NotificationContent } from "./notification-kinds";

/** Who gets it: the address and the language chosen on their account. */
export interface NotificationRecipient {
  readonly email: string;
  /** The account's saved language, if any (anything else counts as none). */
  readonly locale: unknown;
}

/** Where it is about: the facility's id, name and time zone, and the app's address. */
export interface NotificationPlace {
  readonly facilityId: string;
  readonly facilityName: string;
  readonly timeZone: string;
  /** The app's public address, for the links in the text (no trailing path). */
  readonly appUrl: string;
}

/** The keys of the `Notification` catalog, one subject and body each. */
type TextKey =
  | "joinRequestAccepted"
  | "joinRequestDeclined"
  | "addedToGroup"
  | "sessionMoved"
  | "sessionCancelled"
  | "groupTimeChanged"
  | "groupEnded"
  | "sessionRequestAccepted"
  | "sessionRequestDeclined";

/**
 * The words of a decline for the recipient: the ready-made reason in their
 * language (the `DeclineReasons` catalog), or the typed text.
 */
function declineWordsFor(
  params: { readonly reason: string; readonly reasonCode?: DeclineReasonCode },
  locale: AppLocale,
): string {
  if (params.reasonCode === undefined || params.reasonCode === "OTHER") return params.reason;
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "DeclineReasons" });
  return t(declineReasonKeys[params.reasonCode]);
}

/**
 * The e-mail for a notification, in the recipient's language. Its subject and
 * plain-text body name the group, and link to the page the recipient needs.
 */
export function notificationEmail(
  content: NotificationContent,
  recipient: NotificationRecipient,
  place: NotificationPlace,
): EmailMessage {
  const locale = emailLocale(recipient);
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: "Notification" });
  const url = (path: string) => new URL(path, place.appUrl).toString();
  const joinPage = url(`/facilities/${place.facilityId}/join`);
  const schedulePage = url(`/facilities/${place.facilityId}/schedule`);
  const common = { appName, facility: place.facilityName };

  const message = (key: TextKey, values: Record<string, string>) => {
    const all = { ...common, ...values };
    return {
      to: recipient.email,
      subject: t(`${key}.subject`, all),
      text: t(`${key}.body`, all),
    };
  };

  switch (content.kind) {
    case "JOIN_REQUEST_ACCEPTED":
      return message("joinRequestAccepted", {
        group: pickForLocale(content.params.groupName, locale),
        url: joinPage,
      });
    case "JOIN_REQUEST_DECLINED":
      return message("joinRequestDeclined", {
        group: pickForLocale(content.params.groupName, locale),
        reason: declineWordsFor(content.params, locale),
        url: joinPage,
      });
    case "ADDED_TO_GROUP":
      return message("addedToGroup", {
        group: pickForLocale(content.params.groupName, locale),
        url: joinPage,
      });
    case "SESSION_MOVED":
      return message("sessionMoved", {
        group: pickForLocale(content.params.groupName, locale),
        previousWhen: formatWhen(content.params.previousStartsAt, locale, place.timeZone),
        when: formatWhen(content.params.startsAt, locale, place.timeZone),
        space: content.params.spaceName,
        url: schedulePage,
      });
    case "SESSION_CANCELLED":
      return message("sessionCancelled", {
        group: pickForLocale(content.params.groupName, locale),
        when: formatWhen(content.params.startsAt, locale, place.timeZone),
        url: schedulePage,
      });
    case "GROUP_TIME_CHANGED":
      return message("groupTimeChanged", {
        group: pickForLocale(content.params.groupName, locale),
        url: schedulePage,
      });
    case "GROUP_ENDED":
      return message("groupEnded", {
        group: pickForLocale(content.params.groupName, locale),
        url: joinPage,
      });
    case "SESSION_REQUEST_ACCEPTED":
      return message("sessionRequestAccepted", {
        group: pickForLocale(content.params.groupName, locale),
        when: formatWhen(content.params.startsAt, locale, place.timeZone),
        url: schedulePage,
      });
    case "SESSION_REQUEST_DECLINED":
      return message("sessionRequestDeclined", {
        group: pickForLocale(content.params.groupName, locale),
        when: formatWhen(content.params.startsAt, locale, place.timeZone),
        reason: declineWordsFor(content.params, locale),
        url: schedulePage,
      });
    case "ADDED_TO_TEAM":
      // The team's own wording, with the sign-in address (team-emails.ts).
      return addedToTeamEmail({
        to: recipient.email,
        locale,
        facilityName: place.facilityName,
        roles: content.params.roles,
        url: url("/sign-in"),
      });
  }
}

/**
 * A date and time as people read it in `locale`, in the facility's time zone:
 * "wtorek, 1 grudnia, 18:00", "Tuesday, December 1, 18:00".
 */
export function formatWhen(instant: string, locale: AppLocale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}
