import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { SignUpForm } from "@/components/auth/SignUpForm";
import { SocialSignIn } from "@/components/auth/SocialSignIn";
import { authSettingsFromEnvironment, enabledSocialProviders } from "@/lib/auth/auth-settings";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pathWithReturn, returnPathFrom } from "@/lib/auth/return-path";

interface SignUpPageProps {
  /** `next`: the page to go to afterwards, from a page that asked for sign-in first. */
  readonly searchParams: Promise<{ next?: string | string[] | undefined }>;
}

export default async function SignUpPage({ searchParams }: SignUpPageProps) {
  const [t, { next }] = await Promise.all([getTranslations("Account"), searchParams]);
  const returnTo = returnPathFrom(next);
  if ((await currentSignIn()) !== null) redirect(returnTo);

  const providers = enabledSocialProviders(authSettingsFromEnvironment());

  return (
    <>
      <h1>{t("signUp.title")}</h1>
      <SignUpForm returnTo={returnTo} />
      <SocialSignIn providers={providers} returnTo={returnTo} />
      <p>
        {t("signUp.haveAccount")}{" "}
        <Link href={pathWithReturn("/sign-in", returnTo)}>{t("signUp.signIn")}</Link>
      </p>
    </>
  );
}
