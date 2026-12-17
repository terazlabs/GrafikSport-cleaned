import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";

import formStyles from "@/components/forms/Form.module.css";
import { AddTeamMemberForm } from "@/components/team/AddTeamMemberForm";
import styles from "@/components/team/Team.module.css";
import { joinPersonName } from "@/lib/auth/person-name";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { listTeam } from "@/lib/team/team";
import type { TeamRole } from "@/lib/team/team-roles";

import { addTeamMemberAction, withdrawInvitationAction } from "./actions";
import { teamManagerAccess } from "./team-access";

interface TeamPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function TeamPage({ params }: TeamPageProps) {
  const { facilityId } = await params;
  const access = await teamManagerAccess(facilityId);
  const db = database();
  const [team, facility, t, tFacility, format] = await Promise.all([
    listTeam(db, access),
    withFacility(db, access.facilityId, (tx) =>
      tx.facility.findUniqueOrThrow({ where: { id: access.facilityId }, select: { name: true } }),
    ),
    getTranslations("Team"),
    getTranslations("Facility"),
    getFormatter(),
  ]);
  const roleNames = (roles: readonly TeamRole[]) =>
    format.list(roles.map((role) => tFacility(`roles.${role}`)));

  return (
    <>
      <h1>{t("title")}</h1>
      <p>{t("intro", { facility: facility.name })}</p>

      <ul className={styles["list"]}>
        {team.members.map((member) => {
          const name = joinPersonName(member);
          return (
            <li key={member.personId} className={styles["card"]}>
              <span className={styles["name"]}>{name}</span>
              <span>{roleNames(member.roles)}</span>
              {member.email !== null && <span className={styles["detail"]}>{member.email}</span>}
              <span className={styles["detail"]}>{member.phone ?? t("noPhone")}</span>
              <Link
                href={`/facilities/${facilityId}/team/${member.personId}`}
                className={styles["action"]}
                aria-label={`${t("changeRoles")}: ${name}`}
              >
                {t("changeRoles")}
              </Link>
            </li>
          );
        })}
      </ul>

      <section className={styles["section"]}>
        <h2>{t("add.title")}</h2>
        <AddTeamMemberForm action={addTeamMemberAction.bind(null, facilityId)} />
      </section>

      {team.invitations.length > 0 && (
        <section className={styles["section"]}>
          <h2>{t("invitations.title")}</h2>
          <ul className={styles["list"]}>
            {team.invitations.map((invitation) => (
              <li key={invitation.id} className={styles["card"]}>
                <span className={styles["name"]}>{invitation.email}</span>
                <span>{roleNames(invitation.roles)}</span>
                <span className={styles["detail"]}>
                  {invitation.expired
                    ? t("invitations.expired")
                    : t("invitations.validUntil", {
                        date: format.dateTime(invitation.expiresAt, "date"),
                      })}
                </span>
                <form
                  className={styles["withdraw"]}
                  action={withdrawInvitationAction.bind(null, facilityId, invitation.id)}
                >
                  <button
                    type="submit"
                    className={formStyles["secondaryButton"]}
                    aria-label={`${t("invitations.withdraw")}: ${invitation.email}`}
                  >
                    {t("invitations.withdraw")}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
