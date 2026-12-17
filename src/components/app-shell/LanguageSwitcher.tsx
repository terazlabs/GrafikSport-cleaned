"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useTransition } from "react";

import { localeNames, locales } from "@/i18n/locales";
import { setLocale } from "@/i18n/set-locale";

import styles from "./AppShell.module.css";

export function LanguageSwitcher() {
  const t = useTranslations("Shell");
  const locale = useLocale();
  const [isPending, startTransition] = useTransition();
  const id = useId();

  return (
    <div className={styles["language"]}>
      <label htmlFor={id} className={styles["visuallyHidden"]}>
        {t("language")}
      </label>
      <select
        id={id}
        className={styles["languageSelect"]}
        value={locale}
        disabled={isPending}
        onChange={(event) => {
          const chosen = event.target.value;
          startTransition(async () => {
            // The server action saves the choice (a cookie, and the account
            // when signed in); Next.js then re-renders the page in the new
            // language.
            await setLocale(chosen);
          });
        }}
      >
        {locales.map((value) => (
          <option key={value} value={value} lang={value}>
            {localeNames[value]}
          </option>
        ))}
      </select>
    </div>
  );
}
