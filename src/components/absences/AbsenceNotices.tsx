import { getTranslations } from "next-intl/server";

import { Chip, EmptyState, uiStyles } from "@/components/ui/Ui";
import type { SessionAbsenceView } from "@/lib/absences/absences";

import { type AbsenceAction, GiveNoticeForm, WithdrawNoticeForm } from "./AbsenceForms";
import styles from "./Absences.module.css";

interface AbsenceNoticesProps {
  readonly view: SessionAbsenceView;
  readonly giveAction: AbsenceAction;
  readonly withdrawAction: AbsenceAction;
}

export async function AbsenceNotices({ view, giveAction, withdrawAction }: AbsenceNoticesProps) {
  const t = await getTranslations("Absences");
  const choices = view.giveChoices.map((person) => ({
    id: person.personId,
    name: `${person.givenName} ${person.familyName}`,
  }));

  return (
    <section className={uiStyles["card"]}>
      <h2>{t("title")}</h2>
      <p className={styles["count"]}>{t("freePlaces", { count: view.freePlaces })}</p>

      {view.notices.length === 0 && view.manages && <EmptyState>{t("listEmpty")}</EmptyState>}
      {view.notices.length > 0 && (
        <ul className={styles["list"]}>
          {view.notices.map((notice) => (
            <li key={notice.id} className={styles["row"]}>
              <span className={styles["name"]}>
                {notice.givenName} {notice.familyName}
                {notice.own && ` (${t("own")})`}
              </span>
              <Chip tone={notice.inTime ? "info" : "warning"}>
                {notice.inTime ? t("inTime") : t("late")}
              </Chip>
              {notice.withdrawable && (
                <WithdrawNoticeForm action={withdrawAction} noticeId={notice.id} />
              )}
            </li>
          ))}
        </ul>
      )}

      {view.manages && choices.length > 0 && (
        <>
          <h3>{t("giveTitle")}</h3>
          <GiveNoticeForm action={giveAction} choices={choices} />
        </>
      )}
      {!view.manages && view.canGiveForSelf && <GiveNoticeForm action={giveAction} />}
    </section>
  );
}
