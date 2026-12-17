"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { authClient } from "@/lib/auth/auth-client";

export function SignOutButton({ className }: Readonly<{ className?: string | undefined }>) {
  const t = useTranslations("Shell");
  const router = useRouter();
  const [pending, setPending] = useState(false);

  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() => {
        setPending(true);
        void authClient
          .signOut()
          .then(() => {
            router.replace("/");
            router.refresh();
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      {t("signOut")}
    </button>
  );
}
