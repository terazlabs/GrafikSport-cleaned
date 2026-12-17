import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AbsenceSettingsForm } from "@/components/facility-settings/AbsenceSettingsForm";
import { FacilityNameForm } from "@/components/facility-settings/FacilityNameForm";
import formStyles from "@/components/forms/Form.module.css";
import { uiStyles } from "@/components/ui/Ui";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { facilitySettings } from "@/lib/facility-settings/facility-settings";

import { orNotFound } from "../or-not-found";

import { renameFacilityAction, saveAbsenceSettingsAction } from "./actions";

interface SettingsPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function FacilitySettingsPage({ params }: SettingsPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const settings = await orNotFound(facilitySettings(database(), signedIn, facilityId));
  const t = await getTranslations("FacilitySettings");

  return (
    <>
      <h1>{t("title")}</h1>
      <FacilityNameForm name={settings.name} action={renameFacilityAction.bind(null, facilityId)} />

      <section className={uiStyles["card"]}>
        <h2>{t("timeZone")}</h2>
        <p className={formStyles["value"]}>{settings.timeZone}</p>
        <p className={formStyles["hint"]}>{t("timeZoneHint")}</p>
      </section>

      <section className={uiStyles["card"]}>
        <h2>{t("absence.title")}</h2>
        <AbsenceSettingsForm
          noticeHours={settings.absenceNoticeHours}
          makeUpValidityDays={settings.makeUpValidityDays}
          action={saveAbsenceSettingsAction.bind(null, facilityId)}
        />
      </section>

      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/spaces`}>{t("spacesLink")}</Link>
        <Link href={`/facilities/${facilityId}`}>{t("backToFacility")}</Link>
      </nav>
    </>
  );
}
