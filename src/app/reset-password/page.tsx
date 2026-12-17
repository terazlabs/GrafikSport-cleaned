import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import styles from "@/components/forms/Form.module.css";
import { FormMessage } from "@/components/forms/TextField";

interface ResetPasswordPageProps {
  /** Better Auth adds the token, or error=INVALID_TOKEN for a bad link. */
  readonly searchParams: Promise<{ token?: string; error?: string }>;
}

export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  const [t, { token, error }] = await Promise.all([getTranslations("Account"), searchParams]);
  const usable = error === undefined && token !== undefined && token !== "";

  return (
    <>
      <h1>{t("resetPassword.title")}</h1>
      {usable ? (
        <ResetPasswordForm token={token} />
      ) : (
        <>
          <FormMessage kind="error">{t("resetPassword.invalidLink")}</FormMessage>
          <nav className={styles["links"]}>
            <Link href="/forgot-password">{t("resetPassword.requestNew")}</Link>
          </nav>
        </>
      )}
    </>
  );
}
