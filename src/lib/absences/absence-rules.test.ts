import { describe, expect, it } from "vitest";

import {
  canRestoreInTimeNotice,
  decideGive,
  decideWithdraw,
  freePlaces,
  type NoticeActor,
} from "./absence-rules";

const member: NoticeActor = { personId: "maja", manages: false };
const coach: NoticeActor = { personId: "cezary", manages: true };
const coordinator: NoticeActor = { personId: "kora", manages: true };
const otherCoach: NoticeActor = { personId: "zofia", manages: false };

const open = { sessionStarted: false, sessionCancelled: false };
const started = { sessionStarted: true, sessionCancelled: false };

describe("decideGive", () => {
  it("lets a member give a notice for themselves before the session starts", () => {
    expect(
      decideGive({ actor: member, targetPersonId: "maja", targetOnList: true, ...open }),
    ).toEqual({ kind: "allowed", as: "member" });
  });

  it("lets a coach give one for a member of the group, and a coordinator for anyone", () => {
    expect(
      decideGive({ actor: coach, targetPersonId: "ola", targetOnList: true, ...open }),
    ).toEqual({ kind: "allowed", as: "manager" });
    expect(
      decideGive({ actor: coordinator, targetPersonId: "ola", targetOnList: true, ...open }),
    ).toEqual({ kind: "allowed", as: "manager" });
  });

  it("refuses a member giving one for someone else, and a coach of another group", () => {
    expect(
      decideGive({ actor: member, targetPersonId: "ola", targetOnList: true, ...open }),
    ).toEqual({ kind: "notAllowed" });
    expect(
      decideGive({ actor: otherCoach, targetPersonId: "ola", targetOnList: true, ...open }),
    ).toEqual({ kind: "notAllowed" });
  });

  it("refuses a notice for someone who is not on this session's list, even from its coach", () => {
    // A member of a different group, for whom this group's coach gives a notice.
    expect(
      decideGive({ actor: coach, targetPersonId: "ola", targetOnList: false, ...open }),
    ).toEqual({ kind: "refused", problem: "notOnList" });
    expect(
      decideGive({ actor: member, targetPersonId: "maja", targetOnList: false, ...open }),
    ).toEqual({ kind: "refused", problem: "notOnList" });
  });

  it("refuses a member a notice once the session has started, but not a manager", () => {
    expect(
      decideGive({ actor: member, targetPersonId: "maja", targetOnList: true, ...started }),
    ).toEqual({ kind: "refused", problem: "sessionStarted" });
    expect(
      decideGive({ actor: coach, targetPersonId: "ola", targetOnList: true, ...started }),
    ).toEqual({ kind: "allowed", as: "manager" });
  });

  it("refuses every notice for a cancelled session", () => {
    const cancelled = { sessionStarted: false, sessionCancelled: true };
    expect(
      decideGive({ actor: coordinator, targetPersonId: "ola", targetOnList: true, ...cancelled }),
    ).toEqual({ kind: "refused", problem: "sessionCancelled" });
    expect(
      decideGive({ actor: member, targetPersonId: "maja", targetOnList: true, ...cancelled }),
    ).toEqual({ kind: "refused", problem: "sessionCancelled" });
  });
});

describe("freePlaces and the withdrawal of an in-time notice", () => {
  it("frees one place for an in-time notice from a full list", () => {
    // Capacity 10, all 10 on the list, one of them gave notice in time.
    expect(freePlaces({ capacity: 10, enrolments: 10, freedPlaces: 1 })).toBe(1);
    expect(freePlaces({ capacity: 10, enrolments: 10, freedPlaces: 0 })).toBe(0);
  });

  it("can take the notice back while its freed place is still free", () => {
    expect(canRestoreInTimeNotice({ capacity: 10, enrolments: 10, freedPlaces: 1 })).toBe(true);
  });

  it("cannot take it back once a request has taken the freed place", () => {
    // Capacity 10; a request was accepted into the freed place, so 11 take a place.
    expect(canRestoreInTimeNotice({ capacity: 10, enrolments: 11, freedPlaces: 1 })).toBe(false);
    expect(freePlaces({ capacity: 10, enrolments: 11, freedPlaces: 1 })).toBe(0);
  });
});

describe("decideWithdraw", () => {
  const notice = { givenById: "maja", active: true, inTime: true, capacity: 10, enrolments: 10 };

  it("lets the member who gave an in-time notice withdraw it while its place is free", () => {
    expect(decideWithdraw({ actor: member, ...notice, freedPlaces: 1, ...open })).toEqual({
      kind: "allowed",
    });
  });

  it("refuses the withdrawal once the freed place has been taken", () => {
    expect(
      decideWithdraw({ actor: member, ...notice, enrolments: 11, freedPlaces: 1, ...open }),
    ).toEqual({ kind: "refused", problem: "placeTaken" });
  });

  it("lets a late notice be withdrawn even with the session full, since it freed no place", () => {
    expect(
      decideWithdraw({
        actor: member,
        ...notice,
        inTime: false,
        enrolments: 10,
        freedPlaces: 0,
        ...open,
      }),
    ).toEqual({ kind: "allowed" });
  });

  it("lets a member withdraw only before the session starts, but a coach at any time", () => {
    expect(decideWithdraw({ actor: member, ...notice, freedPlaces: 1, ...started })).toEqual({
      kind: "refused",
      problem: "sessionStarted",
    });
    expect(decideWithdraw({ actor: coach, ...notice, freedPlaces: 1, ...started })).toEqual({
      kind: "allowed",
    });
  });

  it("refuses anyone who neither gave the notice nor manages the session", () => {
    // A notice a coach gave for a member: the member can't withdraw it.
    expect(
      decideWithdraw({
        actor: member,
        ...notice,
        givenById: "cezary",
        freedPlaces: 1,
        ...open,
      }),
    ).toEqual({ kind: "notAllowed" });
    expect(decideWithdraw({ actor: otherCoach, ...notice, freedPlaces: 1, ...open })).toEqual({
      kind: "notAllowed",
    });
  });

  it("refuses a notice that is already withdrawn, and any change to a cancelled session", () => {
    expect(
      decideWithdraw({ actor: member, ...notice, active: false, freedPlaces: 0, ...open }),
    ).toEqual({ kind: "refused", problem: "alreadyWithdrawn" });
    expect(
      decideWithdraw({
        actor: coordinator,
        ...notice,
        freedPlaces: 1,
        sessionStarted: false,
        sessionCancelled: true,
      }),
    ).toEqual({ kind: "refused", problem: "sessionCancelled" });
  });
});
