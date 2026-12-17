import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import styles from "@/components/facility/Facility.module.css";
import { Chip } from "@/components/ui/Ui";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { FacilityAccessDeniedError, requireFacilityAccess } from "@/lib/auth/facility-access";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";
import { canManageLevels } from "@/lib/levels/level-access";
import { isStaffRole } from "@/components/app-shell/facility-nav-items";
import { may } from "@/lib/team/permissions";

interface MorePageProps {
  readonly params: Promise<{ facilityId: string }>;
}

/**
 * "More" (Więcej): the rest of the facility, for the person's roles there, and
 * the person's own roles. The schedule, the groups and the requests are in the
 * facility's navigation, so they are not repeated here. Anyone without a role
 * gets the same "not found" as for a facility that doesn't exist.
 */
export default async function MorePage({ params }: MorePageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const access = await requireFacilityAccess(database(), signedIn, facilityId).catch(
    (error: unknown) => {
      if (error instanceof FacilityAccessDeniedError) notFound();
      throw error;
    },
  );
  const db = database();
  const [facility, t, tShell, tSettings, tSpaces, tTeam, tLevels, tRequests] = await Promise.all([
    withFacility(db, access.facilityId, (tx) =>
      tx.facility.findUniqueOrThrow({ where: { id: access.facilityId }, select: { name: true } }),
    ),
    getTranslations("Facility"),
    getTranslations("Shell"),
    getTranslations("FacilitySettings"),
    getTranslations("Spaces"),
    getTranslations("Team"),
    getTranslations("Levels"),
    getTranslations("JoinRequests"),
  ]);
  const staff = isStaffRole(access.roles);
  const links = [
    staff && { href: "join", label: tRequests("link") },
    staff && { href: "requests", label: tRequests("myLink") },
    may(access.roles, "manageFacility") && { href: "settings", label: tSettings("link") },
    may(access.roles, "manageFacility") && { href: "spaces", label: tSpaces("link") },
    canManageLevels(access.roles) && { href: "levels", label: tLevels("title") },
    may(access.roles, "manageTeam") && { href: "team", label: tTeam("link") },
  ].filter((link) => link !== false);

  return (
    <>
      <h1>{facility.name}</h1>
      <p>{tShell("more")}</p>
      <h2>{t("yourRoles")}</h2>
      <ul className={styles["roles"]}>
        {access.roles.map((role) => (
          <li key={role}>
            <Chip tone="info">{t(`roles.${role}`)}</Chip>
          </li>
        ))}
      </ul>
      {links.length > 0 && (
        <nav className={formStyles["links"]} aria-label={tSettings("manage")}>
          {links.map((link) => (
            <Link key={link.href} href={`/facilities/${access.facilityId}/${link.href}`}>
              {link.label}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}
