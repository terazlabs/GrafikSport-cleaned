import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";

import formStyles from "@/components/forms/Form.module.css";
import { LevelNameForm } from "@/components/levels/LevelNameForm";
import styles from "@/components/levels/Levels.module.css";
import { defaultLocale, isAppLocale } from "@/i18n/locales";
import { pickForLocale } from "@/lib/content/localized-text";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { emptyLevelForm } from "@/lib/levels/level-form";
import { levelNameMaxLength, listLevels } from "@/lib/levels/levels";

import { addLevelAction, moveLevelAction } from "./actions";
import { coordinatorFacility } from "./coordinator-facility";

interface LevelsPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function LevelsPage({ params }: LevelsPageProps) {
  const { facilityId } = await params;
  const db = database();
  const facility = await coordinatorFacility(db, facilityId);
  const [levels, t, locale] = await Promise.all([
    withFacility(db, facility, listLevels),
    getTranslations("Levels"),
    getLocale(),
  ]);
  const shownIn = isAppLocale(locale) ? locale : defaultLocale;

  return (
    <>
      <h1>{t("title")}</h1>
      <p>{t("intro")}</p>
      <ol className={styles["list"]}>
        {levels.map((level, index) => {
          const name = pickForLocale(level.name, shownIn);
          return (
            <li key={level.id} className={styles["item"]}>
              <Link href={`/facilities/${facility}/levels/${level.id}`} className={styles["name"]}>
                {name}
              </Link>
              <form
                className={styles["move"]}
                action={moveLevelAction.bind(null, facility, level.id, "up")}
              >
                <button
                  type="submit"
                  className={styles["moveButton"]}
                  aria-label={t("moveUp", { name })}
                  disabled={index === 0}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      d="M9 14V4M4.5 8.5 9 4l4.5 4.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </form>
              <form
                className={styles["move"]}
                action={moveLevelAction.bind(null, facility, level.id, "down")}
              >
                <button
                  type="submit"
                  className={styles["moveButton"]}
                  aria-label={t("moveDown", { name })}
                  disabled={index === levels.length - 1}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      d="M9 4v10M4.5 9.5 9 14l4.5-4.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </form>
            </li>
          );
        })}
      </ol>
      <h2>{t("addTitle")}</h2>
      <LevelNameForm
        action={addLevelAction.bind(null, facility)}
        initial={emptyLevelForm}
        submitLabel={t("add")}
        maxLength={levelNameMaxLength}
      />
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facility}`}>{t("backToFacility")}</Link>
      </nav>
    </>
  );
}
