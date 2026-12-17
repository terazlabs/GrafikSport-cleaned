import type { NotificationKind } from "@/generated/prisma/enums";
import type { LocalizedText } from "@/lib/content/localized-text";
import { type DeclineReasonCode, isDeclineReasonCode } from "@/lib/requests/decline-reasons";
import { type TeamRole, teamRolesFrom } from "@/lib/team/team-roles";

export interface NotificationParams {
  readonly JOIN_REQUEST_ACCEPTED: { readonly groupName: LocalizedText };
  /** `reason` is what the coach wrote, shown to the person (1 to 300 characters). */
  readonly JOIN_REQUEST_DECLINED: {
    readonly groupName: LocalizedText;
    readonly reason: string;
    readonly reasonCode?: DeclineReasonCode;
  };
  readonly ADDED_TO_GROUP: { readonly groupName: LocalizedText };
  readonly ADDED_TO_TEAM: { readonly roles: readonly TeamRole[] };
  readonly SESSION_MOVED: {
    readonly groupName: LocalizedText;
    /** The class's start before the move. */
    readonly previousStartsAt: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly spaceName: string;
  };
  readonly SESSION_CANCELLED: {
    readonly groupName: LocalizedText;
    readonly startsAt: string;
    readonly endsAt: string;
  };
  readonly GROUP_TIME_CHANGED: { readonly groupName: LocalizedText };
  readonly GROUP_ENDED: { readonly groupName: LocalizedText };
  readonly SESSION_REQUEST_ACCEPTED: {
    readonly groupName: LocalizedText;
    readonly startsAt: string;
  };
  /** `reason` is what the coach wrote, shown to the person (1 to 300 characters). */
  readonly SESSION_REQUEST_DECLINED: {
    readonly groupName: LocalizedText;
    readonly startsAt: string;
    readonly reason: string;
    readonly reasonCode?: DeclineReasonCode;
  };
}

/** What a notification says: its kind with that kind's parameters. */
export type NotificationContent = {
  [K in NotificationKind]: { readonly kind: K; readonly params: NotificationParams[K] };
}[NotificationKind];

/** A notification ready to be queued: its content and the recipient's person id. */
export type NotificationDraft = NotificationContent & {
  /** The recipient's person id. */
  readonly personId: string;
};

const kinds: readonly NotificationKind[] = [
  "JOIN_REQUEST_ACCEPTED",
  "JOIN_REQUEST_DECLINED",
  "ADDED_TO_GROUP",
  "ADDED_TO_TEAM",
  "SESSION_MOVED",
  "SESSION_CANCELLED",
  "GROUP_TIME_CHANGED",
  "GROUP_ENDED",
  "SESSION_REQUEST_ACCEPTED",
  "SESSION_REQUEST_DECLINED",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return (
    isRecord(value) &&
    typeof value["pl"] === "string" &&
    (value["en"] === null || typeof value["en"] === "string") &&
    (value["uk"] === null || typeof value["uk"] === "string")
  );
}

function isInstant(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/**
 * Reads a stored row back as a notification: its kind must be one of the
 * kinds, and its parameters must have that kind's shape. Throws otherwise: the
 * job then marks the message failed, with the reason, rather than guessing.
 */
export function readContent(kind: string, value: unknown): NotificationContent {
  if (!isKind(kind) || !isRecord(value)) throw new Error("The stored notification is not valid.");
  const params = paramsOf(kind, value);
  if (params === null) throw new Error(`The stored parameters for ${kind} are not valid.`);
  // The switch in paramsOf returns the parameters of `kind` only.
  return { kind, params } as NotificationContent;
}

/** The ready-made reason of a decline notice, if it has one that is known (older notices have none). */
function declineCodeOf(value: Record<string, unknown>): { reasonCode?: DeclineReasonCode } {
  return isDeclineReasonCode(value["reasonCode"]) ? { reasonCode: value["reasonCode"] } : {};
}

function paramsOf(kind: NotificationKind, value: Record<string, unknown>): unknown {
  switch (kind) {
    case "JOIN_REQUEST_ACCEPTED":
    case "ADDED_TO_GROUP":
    case "GROUP_TIME_CHANGED":
    case "GROUP_ENDED":
      return isLocalizedText(value["groupName"]) ? { groupName: value["groupName"] } : null;
    case "JOIN_REQUEST_DECLINED":
      return isLocalizedText(value["groupName"]) && typeof value["reason"] === "string"
        ? {
            groupName: value["groupName"],
            reason: value["reason"],
            ...declineCodeOf(value),
          }
        : null;
    case "ADDED_TO_TEAM": {
      const roles = teamRolesFrom(Array.isArray(value["roles"]) ? value["roles"] : []);
      return roles.length > 0 ? { roles } : null;
    }
    case "SESSION_MOVED":
      return isLocalizedText(value["groupName"]) &&
        isInstant(value["previousStartsAt"]) &&
        isInstant(value["startsAt"]) &&
        isInstant(value["endsAt"]) &&
        typeof value["spaceName"] === "string"
        ? {
            groupName: value["groupName"],
            previousStartsAt: value["previousStartsAt"],
            startsAt: value["startsAt"],
            endsAt: value["endsAt"],
            spaceName: value["spaceName"],
          }
        : null;
    case "SESSION_CANCELLED":
      return isLocalizedText(value["groupName"]) &&
        isInstant(value["startsAt"]) &&
        isInstant(value["endsAt"])
        ? {
            groupName: value["groupName"],
            startsAt: value["startsAt"],
            endsAt: value["endsAt"],
          }
        : null;
    case "SESSION_REQUEST_ACCEPTED":
      return isLocalizedText(value["groupName"]) && isInstant(value["startsAt"])
        ? { groupName: value["groupName"], startsAt: value["startsAt"] }
        : null;
    case "SESSION_REQUEST_DECLINED":
      return isLocalizedText(value["groupName"]) &&
        isInstant(value["startsAt"]) &&
        typeof value["reason"] === "string"
        ? {
            groupName: value["groupName"],
            startsAt: value["startsAt"],
            reason: value["reason"],
            ...declineCodeOf(value),
          }
        : null;
  }
}

function isKind(value: string): value is NotificationKind {
  return (kinds as readonly string[]).includes(value);
}
