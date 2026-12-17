import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import formStyles from "@/components/forms/Form.module.css";
import { appName } from "@/lib/app-name";
import { personFacilities } from "@/lib/auth/person-facilities";
import { currentSignIn } from "@/lib/auth/current-sign-in";
import { database } from "@/lib/db/client";

export default async function HomePage() {
  const [t, tShell, tAccount, signedIn] = await Promise.all([
    getTranslations("Home"),
    getTranslations("Shell"),
    getTranslations("Account"),
    currentSignIn(),
  ]);
  const facilities = signedIn === null ? [] : await personFacilities(database(), signedIn.userId);
  const [onlyFacility] = facilities;
  if (facilities.length === 1 && onlyFacility !== undefined) {
    redirect(`/facilities/${onlyFacility.id}/schedule`);
  }

  return (
    <>
      <h1>{appName}</h1>
      {signedIn !== null && <p>{tShell("signedInAs", { name: signedIn.name })}</p>}
      {signedIn !== null && (
        <section aria-labelledby="home-facilities">
          <h2 id="home-facilities">{t("facilitiesHeading")}</h2>
          {facilities.length === 0 ? (
            <p>{t("noFacilities")}</p>
          ) : (
            <ul>
              {facilities.map((facility) => (
                <li key={facility.id}>
                  <Link href={`/facilities/${facility.id}`}>{facility.name}</Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p>{t("intro")}</p>
      {signedIn === null && (
        // The two ways in, as the screen's own actions: sign in first, then create an account.
        <div className={formStyles["actions"]}>
          <Link
            href="/sign-in"
            className={[formStyles["button"], formStyles["linkButton"]].join(" ")}
          >
            {tShell("signIn")}
          </Link>
          <Link
            href="/sign-up"
            className={[formStyles["secondaryButton"], formStyles["linkButton"]].join(" ")}
          >
            {tAccount("signUp.title")}
          </Link>
        </div>
      )}
    </>
  );
}
