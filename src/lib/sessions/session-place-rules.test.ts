import { describe, expect, it } from "vitest";

import {
  decideAcceptRequest,
  decideDropInCancel,
  decideSignUp,
  earliestRequest,
  openPlaces,
  type SignUpFacts,
  takesDropIns,
} from "./session-place-rules";

const open: SignUpFacts = {
  mode: "DROP_INS",
  groupEnded: false,
  sessionCancelled: false,
  sessionStarted: false,
  onList: false,
  alreadyBooked: false,
  alreadyWaiting: false,
  openPlaces: 1,
};

describe("taking drop-ins by mode", () => {
  it("takes drop-ins for drop-ins and for both, never for members only", () => {
    expect(takesDropIns("DROP_INS")).toBe(true);
    expect(takesDropIns("BOTH")).toBe(true);
    expect(takesDropIns("MEMBERS")).toBe(false);
  });
});

describe("signing up for one session", () => {
  it("gives a drop-in place when the session has one free", () => {
    expect(decideSignUp(open)).toEqual({ kind: "place" });
    expect(decideSignUp({ ...open, mode: "BOTH" })).toEqual({ kind: "place" });
  });

  it("makes a request to join when the session is full, and takes no place", () => {
    expect(decideSignUp({ ...open, openPlaces: 0 })).toEqual({ kind: "request" });
    expect(decideSignUp({ ...open, openPlaces: -2 })).toEqual({ kind: "request" });
  });

  it("refuses a group that takes members only, whatever the places", () => {
    expect(decideSignUp({ ...open, mode: "MEMBERS" })).toEqual({
      kind: "refused",
      problem: "dropInsOff",
    });
    expect(decideSignUp({ ...open, mode: "MEMBERS", openPlaces: 0 })).toEqual({
      kind: "refused",
      problem: "dropInsOff",
    });
  });

  it("refuses a cancelled or started session, and an ended group", () => {
    expect(decideSignUp({ ...open, sessionCancelled: true })).toEqual({
      kind: "refused",
      problem: "sessionCancelled",
    });
    expect(decideSignUp({ ...open, sessionStarted: true })).toEqual({
      kind: "refused",
      problem: "sessionStarted",
    });
    expect(decideSignUp({ ...open, groupEnded: true })).toEqual({
      kind: "refused",
      problem: "groupEnded",
    });
  });

  it("refuses someone already on the list through their membership", () => {
    expect(decideSignUp({ ...open, onList: true })).toEqual({
      kind: "refused",
      problem: "alreadyOnList",
    });
  });

  it("says so, rather than booking twice, for a place or a request already held", () => {
    expect(decideSignUp({ ...open, alreadyBooked: true })).toEqual({
      kind: "already",
      as: "place",
    });
    expect(decideSignUp({ ...open, alreadyWaiting: true, openPlaces: 0 })).toEqual({
      kind: "already",
      as: "request",
    });
  });
});

describe("cancelling a drop-in place", () => {
  it("cancels at any time before the session starts", () => {
    expect(
      decideDropInCancel({ hasPlace: true, sessionCancelled: false, sessionStarted: false }),
    ).toEqual({ kind: "cancel" });
  });

  it("refuses once the session has started, or when it is cancelled", () => {
    expect(
      decideDropInCancel({ hasPlace: true, sessionCancelled: false, sessionStarted: true }),
    ).toEqual({ kind: "refused", problem: "sessionStarted" });
    expect(
      decideDropInCancel({ hasPlace: true, sessionCancelled: true, sessionStarted: false }),
    ).toEqual({ kind: "refused", problem: "sessionCancelled" });
  });

  it("refuses when there is no place to cancel", () => {
    expect(
      decideDropInCancel({ hasPlace: false, sessionCancelled: false, sessionStarted: false }),
    ).toEqual({ kind: "refused", problem: "noPlace" });
  });
});

describe("accepting a request for a session", () => {
  const accept = {
    onList: false,
    sessionCancelled: false,
    sessionStarted: false,
    groupEnded: false,
    openPlaces: 1,
    beyondCapacity: false,
  };

  it("accepts into a free place", () => {
    expect(decideAcceptRequest(accept)).toEqual({ kind: "allowed" });
  });

  it("refuses a full session unless the coach or coordinator accepts beyond capacity", () => {
    expect(decideAcceptRequest({ ...accept, openPlaces: 0 })).toEqual({
      kind: "refused",
      problem: "full",
    });
    expect(decideAcceptRequest({ ...accept, openPlaces: 0, beyondCapacity: true })).toEqual({
      kind: "allowed",
    });
  });

  it("refuses a person already on the list, a started or cancelled session, and an ended group", () => {
    expect(decideAcceptRequest({ ...accept, onList: true })).toEqual({
      kind: "refused",
      problem: "alreadyOnList",
    });
    expect(decideAcceptRequest({ ...accept, sessionStarted: true })).toEqual({
      kind: "refused",
      problem: "sessionStarted",
    });
    expect(decideAcceptRequest({ ...accept, sessionCancelled: true })).toEqual({
      kind: "refused",
      problem: "sessionCancelled",
    });
    expect(decideAcceptRequest({ ...accept, groupEnded: true })).toEqual({
      kind: "refused",
      problem: "groupEnded",
    });
  });
});

describe("the places a session has open", () => {
  it("is the capacity less the places taken, negative when the session is over capacity", () => {
    expect(openPlaces({ capacity: 10, taken: 9 })).toBe(1);
    expect(openPlaces({ capacity: 10, taken: 10 })).toBe(0);
    expect(openPlaces({ capacity: 10, taken: 12 })).toBe(-2);
  });
});

describe("the earliest waiting request", () => {
  const at = (id: string, time: string) => ({ id, createdAt: new Date(time) });

  it("is the one that waited longest, whatever the order given", () => {
    const requests = [
      at("c", "2026-11-30T10:00:00Z"),
      at("a", "2026-11-30T09:00:00Z"),
      at("b", "2026-11-30T09:30:00Z"),
    ];
    expect(earliestRequest(requests)?.id).toBe("a");
    expect(earliestRequest([...requests].reverse())?.id).toBe("a");
  });

  it("breaks a tie by id, so the choice is the same every time", () => {
    const same = "2026-11-30T09:00:00Z";
    expect(earliestRequest([at("b", same), at("a", same)])?.id).toBe("a");
    expect(earliestRequest([at("a", same), at("b", same)])?.id).toBe("a");
  });

  it("is none for no requests", () => {
    expect(earliestRequest([])).toBeNull();
  });
});
