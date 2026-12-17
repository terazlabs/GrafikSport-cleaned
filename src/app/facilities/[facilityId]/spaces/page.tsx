import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { ActiveSpace, AddSpaceForm } from "@/components/spaces/SpaceForms";
import styles from "@/components/spaces/Spaces.module.css";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";
import { spacesScreen } from "@/lib/spaces/space-commands";

import { orNotFound } from "../or-not-found";

import { addSpaceAction, archiveSpaceAction, renameSpaceAction } from "./actions";

interface SpacesPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function SpacesPage({ params }: SpacesPageProps) {
  const [{ facilityId }, signedIn] = await Promise.all([params, currentSignIn()]);
  if (signedIn === null) redirect("/sign-in");

  const { facilityName, spaces } = await orNotFound(spacesScreen(database(), signedIn, facilityId));
  const t = await getTranslations("Spaces");
  const active = spaces.filter((space) => space.archivedAt === null);
  const archived = spaces.filter((space) => space.archivedAt !== null);

  return (
    <>
      <h1>{t("title")}</h1>
      <p>{facilityName}</p>
      <p>{t("intro")}</p>

      <h2>{t("addTitle")}</h2>
      <AddSpaceForm action={addSpaceAction.bind(null, facilityId)} />

      <h2>{t("active")}</h2>
      {active.length === 0 ? (
        <p>{t("none")}</p>
      ) : (
        <ul className={styles["list"]}>
          {active.map((space) => (
            <ActiveSpace
              key={space.id}
              name={space.name}
              rename={renameSpaceAction.bind(null, facilityId, space.id)}
              archive={archiveSpaceAction.bind(null, facilityId, space.id)}
            />
          ))}
        </ul>
      )}

      {archived.length > 0 && (
        <>
          <h2>{t("archived")}</h2>
          <ul className={styles["list"]}>
            {archived.map((space) => (
              <li key={space.id} className={`${styles["space"] ?? ""} ${styles["archived"] ?? ""}`}>
                {space.name}
              </li>
            ))}
          </ul>
        </>
      )}

      <nav className={formStyles["links"]}>
        <Link href={`/facilities/${facilityId}`}>{t("backToFacility")}</Link>
      </nav>
    </>
  );
}
