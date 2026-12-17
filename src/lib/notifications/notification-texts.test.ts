import { describe, expect, it } from "vitest";

import { catalogs } from "@/i18n/messages";
import type { LocalizedText } from "@/lib/content/localized-text";

import type { NotificationContent } from "./notification-kinds";
import { formatWhen, type NotificationPlace, notificationEmail } from "./notification-texts";

const place: NotificationPlace = {
  facilityId: "6f1c2a3e-5b7d-4c9e-8a1f-2b3c4d5e6f70",
  facilityName: "Klub Tenisowy Sopot",
  timeZone: "Europe/Warsaw",
  appUrl: "http://localhost:3000",
};

const group: LocalizedText = { pl: "Tenis juniorzy", en: "Junior tennis", uk: "Юніори" };
const reason = "Grupa jest pełna w tym semestrze";
const movedFrom = "2026-12-01T17:00:00Z";
const movedTo = "2026-12-08T17:00:00Z";

const samples: readonly NotificationContent[] = [
  { kind: "JOIN_REQUEST_ACCEPTED", params: { groupName: group } },
  { kind: "JOIN_REQUEST_DECLINED", params: { groupName: group, reason } },
  { kind: "ADDED_TO_GROUP", params: { groupName: group } },
  { kind: "ADDED_TO_TEAM", params: { roles: ["COACH", "STAFF"] } },
  {
    kind: "SESSION_MOVED",
    params: {
      groupName: group,
      previousStartsAt: movedFrom,
      startsAt: movedTo,
      endsAt: "2026-12-08T18:00:00Z",
      spaceName: "Kort 2",
    },
  },
  {
    kind: "SESSION_CANCELLED",
    params: { groupName: group, startsAt: movedFrom, endsAt: "2026-12-01T18:00:00Z" },
  },
  { kind: "GROUP_TIME_CHANGED", params: { groupName: group } },
  { kind: "GROUP_ENDED", params: { groupName: group } },
  {
    kind: "SESSION_REQUEST_ACCEPTED",
    params: { groupName: group, startsAt: movedTo },
  },
  {
    kind: "SESSION_REQUEST_DECLINED",
    params: { groupName: group, startsAt: movedTo, reason },
  },
];

const recipientIn = (locale: string | null | undefined) => ({
  email: "ola@example.test",
  locale,
});

describe("notification texts", () => {
  it.each(samples.map((content) => [content.kind, content] as const))(
    "%s: a subject and a body in each language, with every placeholder filled",
    (_kind, content) => {
      for (const locale of ["pl", "en", "uk"] as const) {
        const message = notificationEmail(content, recipientIn(locale), place);
        expect(message.to).toBe("ola@example.test");
        expect(message.subject.trim()).not.toBe("");
        expect(message.text.trim()).not.toBe("");
        expect(message.subject).not.toMatch(/[{}]/);
        expect(message.text).not.toMatch(/[{}]/);
      }
    },
  );

  it.each(samples.map((content) => [content.kind, content] as const))(
    "%s: the three languages read differently",
    (_kind, content) => {
      const subjects = (["pl", "en", "uk"] as const).map(
        (locale) => notificationEmail(content, recipientIn(locale), place).subject,
      );
      expect(new Set(subjects).size).toBe(3);
    },
  );

  it("writes in the recipient's language", () => {
    const content: NotificationContent = { kind: "ADDED_TO_GROUP", params: { groupName: group } };
    expect(notificationEmail(content, recipientIn("uk"), place).subject).toBe(
      "Klub Tenisowy Sopot додає вас до групи Юніори",
    );
    expect(notificationEmail(content, recipientIn("en"), place).subject).toBe(
      "Klub Tenisowy Sopot has added you to Junior tennis",
    );
  });

  it("writes in Polish when the recipient has chosen no language, or one the app doesn't have", () => {
    const content: NotificationContent = { kind: "ADDED_TO_GROUP", params: { groupName: group } };
    const polish = notificationEmail(content, recipientIn("pl"), place);
    expect(notificationEmail(content, recipientIn(null), place)).toEqual(polish);
    expect(notificationEmail(content, recipientIn(undefined), place)).toEqual(polish);
    expect(notificationEmail(content, recipientIn("de"), place)).toEqual(polish);
    expect(polish.subject).toBe("Klub Tenisowy Sopot dodaje Cię do grupy Tenis juniorzy");
  });

  it("names the group in the recipient's language, Polish where the facility gave no translation", () => {
    const content: NotificationContent = {
      kind: "GROUP_TIME_CHANGED",
      params: { groupName: { pl: "Tenis juniorzy", en: null, uk: null } },
    };
    expect(notificationEmail(content, recipientIn("en"), place).subject).toContain(
      "Tenis juniorzy",
    );
    expect(notificationEmail(content, recipientIn("uk"), place).subject).toContain(
      "Tenis juniorzy",
    );
  });

  it("gives the decline reason the coach wrote, and a link to the page for requests", () => {
    const content: NotificationContent = {
      kind: "JOIN_REQUEST_DECLINED",
      params: { groupName: group, reason },
    };
    const message = notificationEmail(content, recipientIn("pl"), place);
    expect(message.text).toContain(`Powód: ${reason}`);
    expect(message.text).toContain(`http://localhost:3000/facilities/${place.facilityId}/join`);
  });

  it("writes a ready-made decline reason in the recipient's language, and the typed text as typed", () => {
    const coded: NotificationContent = {
      kind: "JOIN_REQUEST_DECLINED",
      params: { groupName: group, reason: "", reasonCode: "NO_PLACES" },
    };
    expect(notificationEmail(coded, recipientIn("en"), place).text).toContain(
      "The reason: No places available",
    );
    expect(notificationEmail(coded, recipientIn("uk"), place).text).toContain(
      "Немає вільних місць",
    );
    const other: NotificationContent = {
      kind: "SESSION_REQUEST_DECLINED",
      params: {
        groupName: group,
        startsAt: movedTo,
        reason: "Boisko zamknięte",
        reasonCode: "OTHER",
      },
    };
    expect(notificationEmail(other, recipientIn("en"), place).text).toContain(
      "The reason: Boisko zamknięte",
    );
  });

  it("links to the schedule for changes to sessions and groups' times", () => {
    const content: NotificationContent = {
      kind: "GROUP_TIME_CHANGED",
      params: { groupName: group },
    };
    expect(notificationEmail(content, recipientIn("en"), place).text).toContain(
      `http://localhost:3000/facilities/${place.facilityId}/schedule`,
    );
  });

  it("gives a moved session its old and new time, in the facility's time zone", () => {
    const content: NotificationContent = {
      kind: "SESSION_MOVED",
      params: {
        groupName: group,
        previousStartsAt: movedFrom,
        startsAt: movedTo,
        endsAt: "2026-12-08T18:00:00Z",
        spaceName: "Kort 2",
      },
    };
    const message = notificationEmail(content, recipientIn("en"), place);
    // 17:00 UTC is 18:00 in Warsaw in winter, for both dates.
    expect(message.text).toContain("Tuesday, December 1 at 18:00");
    expect(message.text).toContain("Tuesday, December 8 at 18:00, Kort 2");
  });

  it("writes an added team member's notice with the team's own wording", () => {
    const content: NotificationContent = { kind: "ADDED_TO_TEAM", params: { roles: ["COACH"] } };
    const message = notificationEmail(content, recipientIn("pl"), place);
    expect(message.subject).toBe("Klub Tenisowy Sopot dodaje Cię do zespołu w GrafikSport");
    expect(message.text).toContain("http://localhost:3000/sign-in");
  });
});

describe("formatWhen", () => {
  it("shows the weekday, date and 24-hour time in the language and the facility's time zone", () => {
    expect(formatWhen(movedFrom, "pl", "Europe/Warsaw")).toMatch(/wtorek.*1 grudnia.*18:00/);
    expect(formatWhen(movedFrom, "en", "Europe/Warsaw")).toBe("Tuesday, December 1 at 18:00");
    expect(formatWhen(movedFrom, "uk", "Europe/Warsaw")).toMatch(/вівторок.*1 грудня.*18:00/);
  });
});

describe("the message catalogs", () => {
  it("have the Notification texts in all three languages, for every kind", () => {
    const keys = [
      "joinRequestAccepted",
      "joinRequestDeclined",
      "addedToGroup",
      "sessionMoved",
      "sessionCancelled",
      "groupTimeChanged",
      "groupEnded",
      "sessionRequestAccepted",
      "sessionRequestDeclined",
    ] as const;
    for (const locale of ["pl", "en", "uk"] as const) {
      for (const key of keys) {
        const entry = catalogs[locale].Notification[key];
        expect(entry.subject.trim()).not.toBe("");
        expect(entry.body.trim()).not.toBe("");
      }
    }
  });
});
