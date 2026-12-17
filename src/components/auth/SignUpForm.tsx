"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import { authClient } from "@/lib/auth/auth-client";
import { maxPasswordLength, minPasswordLength } from "@/lib/auth/password-rules";
import { joinPersonName } from "@/lib/auth/person-name";
import { pathWithReturn } from "@/lib/auth/return-path";

import { useAuthForm } from "./use-auth-form";

export function SignUpForm({ returnTo }: Readonly<{ returnTo: string }>) {
  const t = useTranslations("Account");
  const router = useRouter();
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Set when the server signs the person in at once, which it does only when
  // e-mail confirmation is switched off (AUTH_REQUIRE_EMAIL_VERIFICATION).
  const signedIn = useRef(false);
  const { error, pending, onSubmit } = useAuthForm(
    async (field) => {
      const result = await authClient.signUp.email({
        name: joinPersonName({ givenName: field("givenName"), familyName: field("familyName") }),
        email: field("email"),
        password: field("password"),
        // The confirmation link signs the person in and lands on sign-in,
        // which sends them on to the page they asked for.
        callbackURL: pathWithReturn("/sign-in", returnTo),
      });
      signedIn.current = result.data?.token != null;
      return result;
    },
    (field) => {
      if (signedIn.current) {
        router.push(returnTo);
        return;
      }
      setSentTo(field("email"));
    },
  );

  if (sentTo !== null) {
    return (
      <section aria-live="polite">
        <h2>{t("signUp.checkEmailTitle")}</h2>
        <p>{t("signUp.checkEmail", { email: sentTo })}</p>
      </section>
    );
  }

  return (
    <form className={styles["form"]} onSubmit={onSubmit}>
      {error !== null && (
        <FormMessage kind="error">{t(`errors.${error}`, { min: minPasswordLength })}</FormMessage>
      )}
      <TextField
        name="givenName"
        label={t("givenName")}
        autoComplete="given-name"
        maxLength={100}
      />
      <TextField
        name="familyName"
        label={t("familyName")}
        autoComplete="family-name"
        maxLength={100}
      />
      <TextField name="email" type="email" label={t("email")} autoComplete="email" />
      <TextField
        name="password"
        type="password"
        label={t("password")}
        autoComplete="new-password"
        hint={t("passwordHint", { min: minPasswordLength })}
        minLength={minPasswordLength}
        maxLength={maxPasswordLength}
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("submitting") : t("signUp.submit")}
      </button>
    </form>
  );
}
