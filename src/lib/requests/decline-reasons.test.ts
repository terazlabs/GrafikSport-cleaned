import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import pl from "@/messages/pl.json";
import uk from "@/messages/uk.json";

import { checkDecline, checkDeclineReason } from "./request-rules";
import {
  declineReasonCodes,
  declineReasonKeys,
  declineWords,
  isDeclineReasonCode,
} from "./decline-reasons";

describe("checkDecline", () => {
  it("keeps a free-text decline, as the group page and the inbox give it", () => {
    expect(checkDecline({ reason: "  Pełna grupa  " })).toEqual({
      ok: true,
      reason: "Pełna grupa",
      code: null,
    });
    expect(checkDecline({ reason: "" })).toEqual({ ok: false, problems: ["reasonRequired"] });
  });

  it("takes a ready-made reason without any typed text", () => {
    expect(checkDecline({ reason: "", code: "NO_PLACES" })).toEqual({
      ok: true,
      reason: "",
      code: "NO_PLACES",
    });
    expect(checkDecline({ reason: "ignored", code: "HOLIDAY_BREAK" })).toEqual({
      ok: true,
      reason: "",
      code: "HOLIDAY_BREAK",
    });
  });

  it("needs a text for 'Other', trimmed and 1 to 300 characters", () => {
    expect(checkDecline({ reason: "   ", code: "OTHER" })).toEqual({
      ok: false,
      problems: ["reasonRequired"],
    });
    expect(checkDecline({ reason: " Szkoła ma remont ", code: "OTHER" })).toEqual({
      ok: true,
      reason: "Szkoła ma remont",
      code: "OTHER",
    });
    expect(checkDecline({ reason: "x".repeat(301), code: "OTHER" })).toEqual({
      ok: false,
      problems: ["reasonTooLong"],
    });
  });

  it("refuses a code that is not one of the ready-made reasons", () => {
    expect(checkDecline({ reason: "", code: "" })).toEqual({
      ok: false,
      problems: ["reasonRequired"],
    });
    expect(checkDecline({ reason: "", code: "NOT_A_REASON" })).toEqual({
      ok: false,
      problems: ["reasonRequired"],
    });
  });

  it("uses the same length rule as the free text", () => {
    expect(checkDeclineReason("x".repeat(300))).toEqual({ ok: true, reason: "x".repeat(300) });
  });
});

describe("declineWords", () => {
  const translate = (key: string) => `[${key}]`;

  it("reads a ready-made reason through the reader's language", () => {
    expect(declineWords({ code: "COACH_AWAY", text: null }, translate)).toBe("[coachAway]");
  });

  it("shows the typed text for 'Other' and for a free-text decline", () => {
    expect(declineWords({ code: "OTHER", text: "Boisko zamknięte" }, translate)).toBe(
      "Boisko zamknięte",
    );
    expect(declineWords({ code: null, text: "Tekst" }, translate)).toBe("Tekst");
    expect(declineWords({ code: null, text: null }, translate)).toBeNull();
  });

  it("knows the codes it is given", () => {
    expect(isDeclineReasonCode("CONTACT_CLUB")).toBe(true);
    expect(isDeclineReasonCode("contactClub")).toBe(false);
    expect(isDeclineReasonCode(null)).toBe(false);
  });
});

describe("the ready-made decline reasons", () => {
  it("has the six reasons of CORE-VIEWS.md, each with its words in all three languages", () => {
    expect(declineReasonCodes).toHaveLength(6);
    for (const code of declineReasonCodes) {
      const key = declineReasonKeys[code];
      for (const catalog of [pl, en, uk]) {
        const words: string = catalog.DeclineReasons[key];
        expect(words.trim(), `${code} in a catalog`).not.toBe("");
      }
    }
  });
});
