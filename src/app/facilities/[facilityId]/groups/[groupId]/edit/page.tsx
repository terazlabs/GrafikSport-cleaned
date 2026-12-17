import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { GroupForm } from "@/components/groups/GroupForm";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { groupFormScreen } from "@/lib/groups/group-commands";
import { groupValues } from "@/lib/groups/group-form";

import { orNotFound } from "../../../or-not-found";
import { updateGroupAction } from "../../actions";
import { formChoices } from "../../form-choices";

interface EditGroupPageProps {
  readonly params: Promise<{ facilityId: string; groupId: string }>;
}

export default async function EditGroupPage({ params }: EditGroupPageProps) {
  const [{ facilityId, groupId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const { choices, group } = await orNotFound(
    groupFormScreen(database(), signedIn, facilityId, groupId, new Date()),
  );
  if (group === null || group.endedAt !== null) notFound();
  const [t, locale] = await Promise.all([getTranslations("Groups"), getLocale()]);
  const { levels, spaces, coaches } = formChoices(
    choices,
    isAppLocale(locale) ? locale : defaultLocale,
  );

  return (
    <>
      <h1>{t("editTitle")}</h1>
      <GroupForm
        action={updateGroupAction.bind(null, facilityId, group.id)}
        initial={{ problems: [], values: groupValues(group), attempt: 0 }}
        levels={levels}
        spaces={spaces}
        coaches={coaches}
        submitLabel={t("save")}
      />
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/groups/${group.id}`}>{t("backToGroup")}</Link>
      </nav>
    </>
  );
}
