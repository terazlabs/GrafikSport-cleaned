import type { AppLocale } from "./locales";
import en from "@/messages/en.json";
import pl from "@/messages/pl.json";
import uk from "@/messages/uk.json";

/**
 * The message catalogs. Polish is the reference catalog for message types;
 * the catalog check (catalogs.test.ts) makes CI fail when the others differ.
 */
export type Messages = typeof pl;

export const catalogs: Readonly<Record<AppLocale, Messages>> = { pl, en, uk };
