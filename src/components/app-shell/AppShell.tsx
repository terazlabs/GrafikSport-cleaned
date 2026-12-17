import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

import { SignOutButton } from "@/components/auth/SignOutButton";
import { appName } from "@/lib/app-name";
import { currentSignIn } from "@/lib/auth/current-sign-in";

import styles from "./AppShell.module.css";
import { LanguageSwitcher } from "./LanguageSwitcher";

export async function AppShell({ children }: Readonly<{ children: ReactNode }>) {
  const [t, signedIn] = await Promise.all([getTranslations("Shell"), currentSignIn()]);

  return (
    <div className={styles["shell"]}>
      <a href="#main" className={styles["skipLink"]}>
        {t("skipToContent")}
      </a>
      <header className={styles["header"]}>
        <Link href="/" className={styles["brand"]}>
          <svg
            className={styles["mark"]}
            width="24"
            height="16"
            viewBox="0 0 24 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <rect x="1" y="1" width="22" height="14" rx="1" />
            <path d="M12 1v14" />
          </svg>
          {appName}
        </Link>
        <div className={styles["actions"]}>
          <LanguageSwitcher />
          {signedIn === null ? (
            <Link href="/sign-in" className={styles["account"]}>
              {t("signIn")}
            </Link>
          ) : (
            <SignOutButton className={styles["signOut"]} />
          )}
        </div>
      </header>
      <main id="main" className={styles["main"]} tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
