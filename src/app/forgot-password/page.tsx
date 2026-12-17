import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import styles from "@/components/forms/Form.module.css";

export default async function ForgotPasswordPage() {
  const t = await getTranslations("Account");

  return (
    <>
      <h1>{t("forgotPassword.title")}</h1>
      <ForgotPasswordForm />
      <nav className={styles["links"]}>
        <Link href="/sign-in">{t("forgotPassword.backToSignIn")}</Link>
      </nav>
    </>
  );
}
