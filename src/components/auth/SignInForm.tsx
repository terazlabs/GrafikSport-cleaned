"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import { authClient } from "@/lib/auth/auth-client";
import { minPasswordLength } from "@/lib/auth/password-rules";

import { useAuthForm } from "./use-auth-form";

export function SignInForm({ returnTo }: Readonly<{ returnTo: string }>) {
  const t = useTranslations("Account");
  const router = useRouter();
  const { error, pending, onSubmit } = useAuthForm(
    (field) => authClient.signIn.email({ email: field("email"), password: field("password") }),
    () => {
      router.replace(returnTo);
      router.refresh();
    },
  );

  return (
    <form className={styles["form"]} onSubmit={onSubmit}>
      {error !== null && (
        <FormMessage kind="error">{t(`errors.${error}`, { min: minPasswordLength })}</FormMessage>
      )}
      <TextField name="email" type="email" label={t("email")} autoComplete="email" />
      <TextField
        name="password"
        type="password"
        label={t("password")}
        autoComplete="current-password"
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("signIn.submit")}
      </button>
    </form>
  );
}
