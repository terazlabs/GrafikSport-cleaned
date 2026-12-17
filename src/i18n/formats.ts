import type { Formats } from "next-intl";

export const formats = {
  dateTime: {
    /** 3 grudnia 2026 · 3 December 2026 · 3 грудня 2026 р. */
    date: { day: "numeric", month: "long", year: "numeric" },
    /** śr., 3 gru · Wed 3 Dec · ср, 3 груд. */
    weekdayShort: { weekday: "short", day: "numeric", month: "short" },
    /** 17:00 */
    time: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  },
  number: {
    integer: { maximumFractionDigits: 0 },
  },
} satisfies Formats;

export const defaultTimeZone = "Europe/Warsaw";
