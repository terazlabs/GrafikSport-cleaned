"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import styles from "@/components/forms/Form.module.css";
import { authClient } from "@/lib/auth/auth-client";
import type { SocialProviderId } from "@/lib/auth/auth-settings";
import { pathWithReturn } from "@/lib/auth/return-path";

const labels = { google: "signIn.withGoogle" } as const;

export function SocialSignIn({
  providers,
  returnTo,
}: Readonly<{ providers: readonly SocialProviderId[]; returnTo: string }>) {
  const t = useTranslations("Account");
  const [pending, setPending] = useState<SocialProviderId | null>(null);

  if (providers.length === 0) return null;

  return (
    <div className={styles["form"]}>
      <p className={styles["separator"]}>{t("signIn.or")}</p>
      {providers.map((provider) => (
        <button
          key={provider}
          type="button"
          className={styles["secondaryButton"]}
          disabled={pending !== null}
          onClick={() => {
            setPending(provider);
            void authClient.signIn
              .social({
                provider,
                callbackURL: returnTo,
                errorCallbackURL: pathWithReturn("/sign-in?error=social", returnTo),
              })
              .finally(() => {
                setPending(null);
              });
          }}
        >
          {pending === provider ? t("submitting") : t(labels[provider])}
        </button>
      ))}
    </div>
  );
}
