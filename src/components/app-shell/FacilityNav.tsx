"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import styles from "./FacilityNav.module.css";

export interface FacilityNavLink {
  readonly key: string;
  readonly href: string;
  readonly label: string;
}

/**
 * The facility's navigation: a row of tabs under the facility's name on a
 * desktop, and a fixed bar at the foot of the screen on a phone, where the
 * thumb reaches it. The page the person is on is marked with aria-current, so
 * it is clear without colour.
 */
export function FacilityNav({
  label,
  links,
}: Readonly<{ label: string; links: readonly FacilityNavLink[] }>): ReactNode {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className={styles["nav"]}>
      {links.map((link) => {
        const current = pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.key}
            href={link.href}
            className={styles["link"]}
            aria-current={current ? "page" : undefined}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
