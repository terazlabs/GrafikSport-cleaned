import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { LevelNameForm } from "@/components/levels/LevelNameForm";
import { RemoveLevelForm } from "@/components/levels/RemoveLevelForm";
import { DangerPanel } from "@/components/ui/Ui";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { countLevelUse, levelNameMaxLength, listLevels } from "@/lib/levels/levels";

import { removeLevelAction, renameLevelAction } from "../actions";
import { coordinatorFacility } from "../coordinator-facility";

interface LevelPageProps {
  readonly params: Promise<{ facilityId: string; levelId: string }>;
}

export default async function LevelPage({ params }: LevelPageProps) {
  const { facilityId, levelId } = await params;
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  const [{ levels, inUse }, t, locale] = await Promise.all([
    withFacility(db, facility, async (tx) => ({
      levels: await listLevels(tx),
      inUse: await countLevelUse(tx, levelId),
    })),
    getTranslations("Levels"),
    getLocale(),
  ]);
  const level = levels.find((candidate) => candidate.id === levelId);
  if (level === undefined) notFound();
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;
  const levelsPath = `/facilities/${facility}/levels`;

  return (
    <>
      <h1>{t("editTitle")}</h1>
      <LevelNameForm
        action={renameLevelAction.bind(null, facility, level.id)}
        initial={{
          error: null,
          names: { pl: level.name.pl, en: level.name.en ?? "", uk: level.name.uk ?? "" },
        }}
        submitLabel={t("save")}
        maxLength={levelNameMaxLength}
      />
      {levels.length === 1 ? (
        <>
          <h2>{t("removeTitle")}</h2>
          <p>{t("onlyLevel")}</p>
        </>
      ) : (
        <DangerPanel summary={t("removeTitle")}>
          <RemoveLevelForm
            action={removeLevelAction.bind(null, facility, level.id)}
            inUse={inUse}
            replacements={levels
              .filter((other) => other.id !== level.id)
              .map((other) => ({ id: other.id, name: pickForLocale(other.name, shownIn) }))}
          />
        </DangerPanel>
      )}
      <nav className={formStyles["links"]}>
        <Link href={levelsPath}>{t("backToLevels")}</Link>
      </nav>
    </>
  );
}
