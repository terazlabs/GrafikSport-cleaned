import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import styles from "@/components/groups/Groups.module.css";
import { WeeklyTimes } from "@/components/groups/WeeklyTimes";
import { CapacityBar } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { groupsScreen } from "@/lib/groups/group-commands";
import type { Group } from "@/lib/groups/groups";

import { orNotFound } from "../or-not-found";

interface GroupsPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function GroupsPage({ params }: GroupsPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const { canManage, groups } = await orNotFound(
    groupsScreen(database(), signedIn, facilityId, new Date()),
  );
  const [t, locale] = await Promise.all([getTranslations("Groups"), getLocale()]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const running = groups.filter((group) => group.endedAt === null);
  const ended = groups.filter((group) => group.endedAt !== null);

  const card = (group: Group) => (
    <li key={group.id} className={styles["card"]}>
      <Link href={`/facilities/${facilityId}/groups/${group.id}`} className={styles["name"]}>
        {pickForLocale(group.name, shownIn)}
      </Link>
      <p className={styles["detail"]}>
        {t("level")}: {pickForLocale(group.level.name, shownIn)}
      </p>
      <WeeklyTimes times={group.weeklyTimes} />
      <p className={styles["detail"]}>
        {t("coaches")}:{" "}
        {group.coaches.map((coach) => `${coach.givenName} ${coach.familyName}`).join(", ")}
      </p>
      <CapacityBar
        label={t("places", { taken: group.currentMembers, capacity: group.capacity })}
        taken={group.currentMembers}
        capacity={group.capacity}
      />
    </li>
  );

  return (
    <>
      <h1>{t("title")}</h1>
      <p>{t("intro")}</p>
      {canManage && (
        <nav className={formStyles["links"]}>
          <Link href={`/facilities/${facilityId}/groups/new`}>{t("new")}</Link>
        </nav>
      )}
      {running.length === 0 ? (
        <p>{t("none")}</p>
      ) : (
        <ul className={styles["list"]}>{running.map(card)}</ul>
      )}
      {ended.length > 0 && (
        <>
          <h2>{t("endedTitle")}</h2>
          <ul className={styles["list"]}>{ended.map(card)}</ul>
        </>
      )}
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}`}>{t("backToFacility")}</Link>
      </nav>
    </>
  );
}
