import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { TeamRolesForm } from "@/components/team/TeamRolesForm";
import { joinPersonName } from "@/lib/auth/person-name";
import { database } from "@/lib/db/client";
import { listTeam } from "@/lib/team/team";

import { setTeamRolesAction } from "../actions";
import { teamManagerAccess } from "../team-access";

interface TeamMemberPageProps {
  readonly params: Promise<{ facilityId: string; personId: string }>;
}

export default async function TeamMemberPage({ params }: TeamMemberPageProps) {
  const { facilityId, personId } = await params;
  const access = await teamManagerAccess(facilityId);
  const [team, t] = await Promise.all([listTeam(database(), access), getTranslations("Team")]);
  const member = team.members.find((candidate) => candidate.personId === personId);
  if (member === undefined) notFound();

  return (
    <>
      <h1>{t("edit.title", { name: joinPersonName(member) })}</h1>
      <TeamRolesForm
        action={setTeamRolesAction.bind(null, facilityId, personId)}
        roles={member.roles}
      />
      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}/team`}>{t("edit.back")}</Link>
      </nav>
    </>
  );
}
