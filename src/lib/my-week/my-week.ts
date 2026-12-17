import type { LocalizedText } from "@/lib/content/localized-text";
import { decideWithdraw } from "@/lib/absences/absence-rules";
import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { coversDate } from "@/lib/groups/group-rules";
import { facilityToday } from "@/lib/groups/groups";
import { addDays, fromLocalDate, type LocalDate, toLocalDate } from "@/lib/groups/local-date";
import { memberMakeUps } from "@/lib/make-ups/make-up-credits";
import { isSpent, monthOf, withinValidity } from "@/lib/make-ups/make-up-rules";
import { type MyMembership, type MyRequest, myRequests } from "@/lib/requests/requests";
import { type SessionPlaceFacts, placeCount } from "@/lib/sessions/session-places";
import { type FacilityActor } from "@/lib/team/permissions";

import { creditAction, creditDaysLeft, isInTimeAt, noticeDeadline } from "./my-week-rules";

/** How far ahead "my week" lists classes. */
export const myWeekWindowDays = 14;

/** How a person has a place in a class. */
export type MyPlaceKind = "member" | "dropIn" | "makeUp";

/** The person's own notice for a class, as the screen shows it. */
export interface MyNotice {
  readonly noticeId: string;
  readonly inTime: boolean;
  /** "Coming after all" can be pressed: the place is still free. */
  readonly withdrawable: boolean;
}

/** One class in the next two weeks where the person has a place. */
export interface MyClass {
  readonly sessionId: string;
  readonly groupName: LocalizedText;
  readonly levelName: LocalizedText;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly spaceName: string;
  readonly cancelled: boolean;
  readonly kind: MyPlaceKind;
  /** The make-up credit a make-up place uses. */
  readonly creditId: string | null;
  readonly notice: MyNotice | null;
  /** The notice deadline: the class's start less the facility's notice period. */
  readonly deadline: Date;
  /** A notice given now is in time (at or before the deadline): "in time until" the deadline. */
  readonly inTimeNow: boolean;
  /** "I'll miss this" can be pressed (a membership place, not started, no notice yet). */
  readonly canMiss: boolean;
  /** A drop-in place can be cancelled (before the class starts). */
  readonly canCancelPlace: boolean;
  /** A make-up place can be cancelled through its credit. */
  readonly canCancelMakeUp: boolean;
}

/** A class a credit could be booked into, with free places or a request. */
export interface CreditCandidate {
  readonly sessionId: string;
  readonly groupName: LocalizedText;
  readonly levelName: LocalizedText;
  readonly localDate: LocalDate;
  readonly startsAt: Date;
  readonly spaceName: string;
  readonly capacity: number;
  readonly open: number;
  /** "book" where a place is free; "request" where the class is full. */
  readonly action: "book" | "request";
}

/** One unused credit, with its expiry countdown and the classes it can be used for. */
export interface MyCredit {
  readonly creditId: string;
  readonly missedOn: LocalDate;
  readonly expiresOn: LocalDate;
  /** Days from today to the last day it can be used (0 on the last day). */
  readonly daysLeft: number;
  readonly candidates: readonly CreditCandidate[];
}

/** The whole "my week" screen. */
export interface MyWeekView {
  /** The facility's time zone: classes and deadlines are shown in it. */
  readonly timeZone: string;
  readonly today: LocalDate;
  readonly month: string;
  readonly noticeHours: number;
  readonly classes: readonly MyClass[];
  /** Absences this calendar month (the same figure the coach sees). */
  readonly absences: number;
  readonly credits: readonly MyCredit[];
  readonly requests: readonly MyRequest[];
  readonly memberships: readonly MyMembership[];
}

interface ClassRow {
  readonly id: string;
  readonly groupId: string;
  readonly localDate: Date;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly capacity: number;
  readonly cancelled: boolean;
  readonly group: {
    readonly namePl: string;
    readonly nameEn: string | null;
    readonly nameUk: string | null;
    readonly endedAt: Date | null;
    readonly enrollmentMode: "MEMBERS" | "DROP_INS" | "BOTH";
    readonly level: {
      readonly namePl: string;
      readonly nameEn: string | null;
      readonly nameUk: string | null;
    };
  };
  readonly space: { readonly name: string };
}

const classSelect = {
  id: true,
  groupId: true,
  localDate: true,
  startsAt: true,
  endsAt: true,
  capacity: true,
  cancelled: true,
  group: {
    select: {
      namePl: true,
      nameEn: true,
      nameUk: true,
      endedAt: true,
      enrollmentMode: true,
      level: { select: { namePl: true, nameEn: true, nameUk: true } },
    },
  },
  space: { select: { name: true } },
} as const;

function textOf(row: {
  readonly namePl: string;
  readonly nameEn: string | null;
  readonly nameUk: string | null;
}): LocalizedText {
  return { pl: row.namePl, en: row.nameEn, uk: row.nameUk };
}

function placeFactsOf(row: ClassRow): SessionPlaceFacts {
  return {
    id: row.id,
    groupId: row.groupId,
    localDate: toLocalDate(row.localDate),
    startsAt: row.startsAt,
    capacity: row.capacity,
    cancelled: row.cancelled,
    groupEnded: row.group.endedAt !== null,
    mode: row.group.enrollmentMode,
  };
}

/** The person's memberships, read once: membership covers a class's date when `coversDate` says so. */
async function membershipsOf(tx: FacilityTransaction, personId: string) {
  const rows = await tx.groupMembership.findMany({
    where: { personId },
    select: { groupId: true, startsOn: true, endsOn: true },
  });
  return rows.map((row) => ({
    groupId: row.groupId,
    startsOn: toLocalDate(row.startsOn),
    endsOn: row.endsOn === null ? null : toLocalDate(row.endsOn),
  }));
}

/** Whether a membership list covers a class's group on its local date. */
function listedFor(
  memberships: readonly { groupId: string; startsOn: LocalDate; endsOn: LocalDate | null }[],
  groupId: string,
  date: LocalDate,
): boolean {
  return memberships.some(
    (membership) => membership.groupId === groupId && coversDate(membership, date),
  );
}

/**
 * The person's "my week" screen for the signed-in person: their places, notices,
 * credits and requests. `actor` is the person at the facility (their roles are
 * not needed beyond the counts' visibility, which is theirs).
 */
export async function myWeek(
  tx: FacilityTransaction,
  actor: FacilityActor,
  now: Date,
): Promise<MyWeekView> {
  const facility = await tx.facility.findFirstOrThrow({
    select: { absenceNoticeHours: true, timeZone: true },
  });
  const today = await facilityToday(tx, now);
  const windowEnd = addDays(today, myWeekWindowDays);
  const memberships = await membershipsOf(tx, actor.personId);
  const enrolments = await tx.sessionEnrolment.findMany({
    where: { personId: actor.personId, cancelledAt: null },
    select: { sessionId: true, kind: true, makeUpCreditId: true },
  });
  const notices = await tx.absenceNotice.findMany({
    where: { personId: actor.personId, status: "ACTIVE" },
    select: { id: true, sessionId: true, inTime: true, givenById: true },
  });
  const classes: MyClass[] = [];
  const windowRows = await tx.session.findMany({
    where: {
      localDate: { gte: fromLocalDate(today), lt: fromLocalDate(windowEnd) },
      OR: [
        { groupId: { in: memberships.map((membership) => membership.groupId) } },
        { id: { in: enrolments.map((place) => place.sessionId) } },
      ],
    },
    select: classSelect,
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  for (const row of windowRows) {
    const date = toLocalDate(row.localDate);
    const enrolment = enrolments.find((place) => place.sessionId === row.id);
    const onList = listedFor(memberships, row.groupId, date);
    if (!onList && enrolment === undefined) continue;
    const kind: MyPlaceKind = onList
      ? "member"
      : enrolment?.kind === "MAKE_UP"
        ? "makeUp"
        : "dropIn";
    const started = row.startsAt.getTime() <= now.getTime();
    const deadline = noticeDeadline({
      startsAt: row.startsAt,
      noticeHours: facility.absenceNoticeHours,
    });
    const notice = notices.find((candidate) => candidate.sessionId === row.id) ?? null;
    let myNotice: MyNotice | null = null;
    if (notice !== null) {
      const facts = placeFactsOf(row);
      const count = await placeCount(tx, facts);
      const enrolled = count.places.length;
      const credit = await tx.makeUpCredit.findFirst({
        where: { absenceNoticeId: notice.id },
        select: { status: true },
      });
      const withdraw = decideWithdraw({
        actor: { personId: actor.personId, manages: false },
        givenById: notice.givenById,
        active: true,
        inTime: notice.inTime,
        sessionStarted: started,
        sessionCancelled: row.cancelled,
        capacity: row.capacity,
        enrolments: enrolled,
        freedPlaces: count.freed,
        creditUsed: credit !== null && isSpent(credit.status),
      });
      myNotice = {
        noticeId: notice.id,
        inTime: notice.inTime,
        withdrawable: withdraw.kind === "allowed",
      };
    }
    classes.push({
      sessionId: row.id,
      groupName: textOf(row.group),
      levelName: textOf(row.group.level),
      localDate: date,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      spaceName: row.space.name,
      cancelled: row.cancelled,
      kind,
      creditId: kind === "makeUp" ? (enrolment?.makeUpCreditId ?? null) : null,
      notice: myNotice,
      deadline,
      inTimeNow: isInTimeAt({ now, deadline }),
      canMiss: kind === "member" && myNotice === null && !row.cancelled && !started,
      canCancelPlace: kind === "dropIn" && !row.cancelled && !started,
      canCancelMakeUp: kind === "makeUp" && !row.cancelled && !started,
    });
  }

  const month = monthOf(today);
  const counts = await memberMakeUps(tx, { personId: actor.personId, actor, month, now });
  const credits = await myCredits(tx, actor, { today, now, memberships, enrolments });
  const { requests, memberships: current } = await myRequests(tx, actor.personId, now);

  return {
    timeZone: facility.timeZone,
    today,
    month,
    noticeHours: facility.absenceNoticeHours,
    classes,
    absences: counts?.absences ?? 0,
    credits,
    requests,
    memberships: current,
  };
}

/**
 * The person's unused credits that haven't expired, each with the classes it
 * could be booked into before it expires: classes not started, not cancelled,
 * in a group that hasn't ended, where the person isn't already on the list,
 * booked or waiting. A class with a free place is "book"; a full one "request".
 */
async function myCredits(
  tx: FacilityTransaction,
  actor: FacilityActor,
  input: {
    readonly today: LocalDate;
    readonly now: Date;
    readonly memberships: readonly {
      groupId: string;
      startsOn: LocalDate;
      endsOn: LocalDate | null;
    }[];
    readonly enrolments: readonly { sessionId: string }[];
  },
): Promise<MyCredit[]> {
  const rows = await tx.makeUpCredit.findMany({
    where: {
      personId: actor.personId,
      status: "UNUSED",
      expiresOn: { gte: fromLocalDate(input.today) },
    },
    orderBy: [{ expiresOn: "asc" }, { id: "asc" }],
    select: { id: true, missedOn: true, expiresOn: true },
  });
  if (rows.length === 0) return [];
  const latest = rows.reduce(
    (max, row) => (toLocalDate(row.expiresOn) > max ? toLocalDate(row.expiresOn) : max),
    input.today,
  );
  const candidates = await tx.session.findMany({
    where: {
      cancelled: false,
      startsAt: { gt: input.now },
      localDate: { gte: fromLocalDate(input.today), lte: fromLocalDate(latest) },
    },
    select: classSelect,
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const waiting = await tx.joinRequest.findMany({
    where: { personId: actor.personId, status: "WAITING", sessionId: { not: null } },
    select: { sessionId: true },
  });
  const waitingIds = new Set(waiting.map((request) => request.sessionId));
  const enrolledIds = new Set(input.enrolments.map((place) => place.sessionId));

  const credits: MyCredit[] = [];
  for (const row of rows) {
    const expiresOn = toLocalDate(row.expiresOn);
    const options: CreditCandidate[] = [];
    for (const session of candidates) {
      const date = toLocalDate(session.localDate);
      if (!withinValidity(date, expiresOn)) continue;
      if (listedFor(input.memberships, session.groupId, date)) continue;
      if (enrolledIds.has(session.id) || waitingIds.has(session.id)) continue;
      const facts = placeFactsOf(session);
      if (facts.groupEnded) continue;
      const { open } = await placeCount(tx, facts);
      options.push({
        sessionId: session.id,
        groupName: textOf(session.group),
        levelName: textOf(session.group.level),
        localDate: date,
        startsAt: session.startsAt,
        spaceName: session.space.name,
        capacity: session.capacity,
        open,
        action: creditAction(open),
      });
    }
    credits.push({
      creditId: row.id,
      missedOn: toLocalDate(row.missedOn),
      expiresOn,
      daysLeft: creditDaysLeft({ today: input.today, expiresOn }),
      candidates: options,
    });
  }
  return credits;
}
