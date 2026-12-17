import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { GroupForm } from "@/components/groups/GroupForm";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { groupFormScreen } from "@/lib/groups/group-commands";
import { emptyGroupValues } from "@/lib/groups/group-form";

import { orNotFound } from "../../or-not-found";
import { createGroupAction } from "../actions";
import { formChoices } from "../form-choices";

interface NewGroupPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function NewGroupPage({ params }: NewGroupPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const { choices } = await orNotFound(
    groupFormScreen(database(), signedIn, facilityId, null, new Date()),
  );
  const [t, locale] = await Promise.all([getTranslations("Groups"), getLocale()]);
  const { levels, spaces, coaches } = formChoices(
    choices,
    isAppLocale(locale) ? locale : defaultLocale,
  );

  return (
    <>
      <h1>{t("newTitle")}</h1>
      <GroupForm
        action={createGroupAction.bind(null, facilityId)}
        initial={{ problems: [], values: emptyGroupValues(levels[0]?.id), attempt: 0 }}
        levels={levels}
        spaces={spaces}
        coaches={coaches}
        submitLabel={t("create")}
      />
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/groups`}>{t("backToGroups")}</Link>
      </nav>
    </>
  );
}
