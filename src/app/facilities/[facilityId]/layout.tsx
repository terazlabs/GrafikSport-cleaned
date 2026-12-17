import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { facilityNavItems } from "@/components/app-shell/facility-nav-items";
import { FacilityNav, type FacilityNavLink } from "@/components/app-shell/FacilityNav";
import navStyles from "@/components/app-shell/FacilityNav.module.css";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { FacilityAccessDeniedError, requireFacilityAccess } from "@/lib/auth/facility-access";
import { personFacilities } from "@/lib/auth/person-facilities";
import { database } from "@/lib/db/client";
import { withFacility } from "@/lib/db/facility-scope";

interface FacilityLayoutProps {
  readonly children: ReactNode;
  readonly params: Promise<{ facilityId: string }>;
}

export default async function FacilityLayout({ children, params }: FacilityLayoutProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  // Someone signed out, or signed in with no role at the facility, gets the
  // page without the navigation. Each page then decides what to show them: the
  // sign-in redirect that keeps the return address, the join page (open to
  // anyone signed in), and "not found" for the rest.
  if (signedIn === null) return <>{children}</>;

  const db = database();
  const access = await requireFacilityAccess(db, signedIn, facilityId).catch(
    (error: unknown): null => {
      if (error instanceof FacilityAccessDeniedError && error.reason === "no-role") return null;
      if (error instanceof FacilityAccessDeniedError) notFound();
      throw error;
    },
  );
  if (access === null) return <>{children}</>;
  const [facility, facilities, tShell, tSessions, tGroups] = await Promise.all([
    withFacility(db, access.facilityId, (tx) =>
      tx.facility.findUniqueOrThrow({ where: { id: access.facilityId }, select: { name: true } }),
    ),
    personFacilities(db, signedIn.userId),
    getTranslations("Shell"),
    getTranslations("Sessions"),
    getTranslations("Groups"),
  ]);

  const labels = {
    schedule: tSessions("link"),
    requests: tShell("requests"),
    groups: tGroups("link"),
    more: tShell("more"),
  };
  const links: FacilityNavLink[] = facilityNavItems(access.roles).map((item) => ({
    key: item.key,
    href: `/facilities/${access.facilityId}/${item.segment}`,
    label: labels[item.key],
  }));

  return (
    <>
      <div className={navStyles["top"]}>
        <div className={navStyles["bar"]}>
          <p className={navStyles["facility"]}>{facility.name}</p>
          <nav className={navStyles["quick"]} aria-label={tShell("quickLinks")}>
            {access.roles.some((role) => role === "COACH" || role === "COORDINATOR") && (
              <Link href={`/facilities/${access.facilityId}/today`}>{tShell("today")}</Link>
            )}
            {access.roles.some((role) => role === "MEMBER" || role === "PARENT") && (
              <Link href={`/facilities/${access.facilityId}/my-week`}>{tShell("myWeek")}</Link>
            )}
          </nav>
          {facilities.length > 1 && (
            <details className={navStyles["switcher"]}>
              <summary>{tShell("switchFacility")}</summary>
              <ul className={navStyles["switcherList"]}>
                {facilities.map((other) => (
                  <li key={other.id}>
                    <Link
                      href={`/facilities/${other.id}/schedule`}
                      aria-current={other.id === access.facilityId ? "true" : undefined}
                    >
                      {other.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <FacilityNav label={tShell("mainNav")} links={links} />
      </div>
      <div className={navStyles["screen"]}>{children}</div>
    </>
  );
}
