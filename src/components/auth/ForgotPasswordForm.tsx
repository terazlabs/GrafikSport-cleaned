"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import { authClient } from "@/lib/auth/auth-client";
import { minPasswordLength } from "@/lib/auth/password-rules";

import { useAuthForm } from "./use-auth-form";

export function ForgotPasswordForm() {
  const t = useTranslations("Account");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { error, pending, onSubmit } = useAuthForm(
    (field) =>
      authClient.requestPasswordReset({ email: field("email"), redirectTo: "/reset-password" }),
    (field) => {
      setSentTo(field("email"));
    },
  );

  if (sentTo !== null) {
    // The same answer whether or not the address has an account.
    return <FormMessage kind="notice">{t("forgotPassword.sent", { email: sentTo })}</FormMessage>;
  }

  return (
    <form className={styles["form"]} onSubmit={onSubmit}>
      <p>{t("forgotPassword.intro")}</p>
      {error !== null && (
        <FormMessage kind="error">{t(`errors.${error}`, { min: minPasswordLength })}</FormMessage>
      )}
      <TextField name="email" type="email" label={t("email")} autoComplete="email" />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("forgotPassword.submit")}
      </button>
    </form>
  );
}
