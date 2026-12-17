"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import { authClient } from "@/lib/auth/auth-client";
import { maxPasswordLength, minPasswordLength } from "@/lib/auth/password-rules";

import { useAuthForm } from "./use-auth-form";

export function ResetPasswordForm({ token }: Readonly<{ token: string }>) {
  const t = useTranslations("Account");
  const router = useRouter();
  const { error, pending, onSubmit } = useAuthForm(
    (field) => authClient.resetPassword({ newPassword: field("newPassword"), token }),
    () => {
      router.replace("/sign-in?reset=done");
    },
  );

  return (
    <form className={styles["form"]} onSubmit={onSubmit}>
      {error !== null && (
        <FormMessage kind="error">{t(`errors.${error}`, { min: minPasswordLength })}</FormMessage>
      )}
      <TextField
        name="newPassword"
        type="password"
        label={t("newPassword")}
        autoComplete="new-password"
        hint={t("passwordHint", { min: minPasswordLength })}
        minLength={minPasswordLength}
        maxLength={maxPasswordLength}
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("resetPassword.submit")}
      </button>
    </form>
  );
}
