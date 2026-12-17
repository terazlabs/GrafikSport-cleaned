"use server";

import { cookies } from "next/headers";

import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { servedOverHttps } from "@/lib/served-over-https";

import { isAppLocale, localeCookieName } from "./locales";

const oneYearInSeconds = 60 * 60 * 24 * 365;

export async function setLocale(locale: unknown): Promise<void> {
  if (!isAppLocale(locale)) {
    return;
  }
  const [cookieStore, signedIn] = await Promise.all([cookies(), currentSignIn()]);
  cookieStore.set(localeCookieName, locale, {
    path: "/",
    maxAge: oneYearInSeconds,
    sameSite: "lax",
    // Secure wherever the app is HTTPS-only; a browser may refuse a Secure
    // cookie from a local production build over plain HTTP.
    secure: servedOverHttps(),
    httpOnly: true,
  });
  if (signedIn !== null) {
    await database().authUser.update({ where: { id: signedIn.userId }, data: { locale } });
  }
}
