import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { SignInForm } from "@/components/auth/SignInForm";
import { SocialSignIn } from "@/components/auth/SocialSignIn";
import styles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";
import { authSettingsFromEnvironment, enabledSocialProviders } from "@/lib/auth/auth-settings";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pathWithReturn, returnPathFrom } from "@/lib/auth/return-path";

interface SignInPageProps {
  /** `next`: the page to go to afterwards, from a page that asked for sign-in first. */
  readonly searchParams: Promise<{
    next?: string | string[] | undefined;
    reset?: string;
    error?: string;
  }>;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const [t, { next, reset, error }] = await Promise.all([getTranslations("Account"), searchParams]);
  const returnTo = returnPathFrom(next);
  // Also where the e-mail confirmation link lands, already signed in.
  if ((await currentSignIn()) !== null) redirect(returnTo);

  const providers = enabledSocialProviders(authSettingsFromEnvironment());

  return (
    <>
      <h1>{t("signIn.title")}</h1>
      {reset === "done" && <FormMessage kind="notice">{t("signIn.passwordChanged")}</FormMessage>}
      {error === "social" && <FormMessage kind="error">{t("signIn.socialFailed")}</FormMessage>}
      {error === "invalid_token" && (
        <FormMessage kind="error">{t("errors.invalidToken")}</FormMessage>
      )}
      <SignInForm returnTo={returnTo} />
      <SocialSignIn providers={providers} returnTo={returnTo} />
      <nav className={styles["links"]}>
        <Link href="/forgot-password">{t("signIn.forgotPassword")}</Link>
      </nav>
      <p>
        {t("signIn.noAccount")}{" "}
        <Link href={pathWithReturn("/sign-up", returnTo)}>{t("signIn.createAccount")}</Link>
      </p>
    </>
  );
}
