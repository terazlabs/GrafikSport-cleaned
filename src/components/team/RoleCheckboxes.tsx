import { useTranslations } from "next-intl";
import { useId } from "react";

import formStyles from "@/components/forms/Form.module.css";
import { type TeamRole, teamRoles } from "@/lib/team/team-roles";

import styles from "./Team.module.css";

/** The team roles to tick, sent as `roles`, with a word on coordinator rights. */
export function RoleCheckboxes({
  legend,
  checked = [],
}: Readonly<{ legend: string; checked?: readonly TeamRole[] | undefined }>) {
  const t = useTranslations("Team");
  const hintId = `${useId()}-hint`;

  return (
    <fieldset className={styles["roles"]} aria-describedby={hintId}>
      <legend>{legend}</legend>
      {teamRoles.map((role) => (
        <label key={role} className={styles["checkbox"]}>
          <input
            type="checkbox"
            name="roles"
            value={role}
            defaultChecked={checked.includes(role)}
          />
          {t(`roleOptions.${role}`)}
        </label>
      ))}
      <span id={hintId} className={formStyles["hint"]}>
        {t("coordinatorHint")}
      </span>
    </fieldset>
  );
}
