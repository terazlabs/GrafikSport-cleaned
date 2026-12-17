import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";

import { currentSignIn } from "@/lib/auth/current-sign-in";

import { chooseLocale } from "./choose-locale";
import { defaultTimeZone, formats } from "./formats";
import { localeCookieName } from "./locales";
import { catalogs } from "./messages";

export default getRequestConfig(async () => {
  const [cookieStore, headerList, signedIn] = await Promise.all([
    cookies(),
    headers(),
    currentSignIn(),
  ]);
  const locale = chooseLocale({
    chosen: signedIn?.locale ?? cookieStore.get(localeCookieName)?.value,
    acceptLanguage: headerList.get("accept-language"),
  });

  return {
    locale,
    messages: catalogs[locale],
    formats,
    timeZone: defaultTimeZone,
  };
});
