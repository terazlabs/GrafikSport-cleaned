"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import styles from "@/components/forms/Form.module.css";
import { FormMessage, TextField } from "@/components/forms/TextField";
import type { SpaceFormState } from "@/app/facilities/[facilityId]/spaces/actions";
import { spaceNameMaxLength } from "@/lib/spaces/space-rules";

import listStyles from "./Spaces.module.css";

const idle: SpaceFormState = { status: "idle" };

type AddAction = (previous: SpaceFormState, form: FormData) => Promise<SpaceFormState>;
type ArchiveAction = (previous: SpaceFormState) => Promise<SpaceFormState>;

/** The message for a refused change, or nothing. */
function Refusal({ state }: Readonly<{ state: SpaceFormState }>) {
  const t = useTranslations("Spaces");
  if (state.status !== "refused") return null;
  return (
    <FormMessage kind="error">
      {t(`problems.${state.problem}`, { max: spaceNameMaxLength })}
    </FormMessage>
  );
}

/** Adds a court or space. The field empties after each one added. */
export function AddSpaceForm({ action }: Readonly<{ action: AddAction }>) {
  const t = useTranslations("Spaces");
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className={styles["form"]}>
      <Refusal state={state} />
      <TextField
        name="name"
        label={t("name")}
        hint={t("nameHint", { max: spaceNameMaxLength })}
        autoComplete="off"
        maxLength={spaceNameMaxLength}
      />
      <button type="submit" className={styles["button"]} disabled={pending}>
        {pending ? t("saving") : t("add")}
      </button>
    </form>
  );
}

/**
 * One active space in the list, with its two changes: rename (a form that
 * opens in place) and archive (asks once more first, as it can't be undone
 * on this screen).
 */
export function ActiveSpace({
  name,
  rename,
  archive,
}: Readonly<{ name: string; rename: AddAction; archive: ArchiveAction }>) {
  const t = useTranslations("Spaces");
  const [mode, setMode] = useState<"view" | "rename" | "archive">("view");
  const [renameState, renameAction, renaming] = useActionState(
    async (previous: SpaceFormState, form: FormData) => {
      const next = await rename(previous, form);
      if (next.status === "saved") setMode("view");
      return next;
    },
    idle,
  );
  const [archiveState, archiveAction, archiving] = useActionState(archive, idle);

  if (mode === "rename") {
    return (
      <li className={listStyles["space"]}>
        <form action={renameAction} className={styles["form"]}>
          <Refusal state={renameState} />
          <TextField
            name="name"
            label={t("newName", { name })}
            autoComplete="off"
            defaultValue={name}
            maxLength={spaceNameMaxLength}
          />
          <div className={listStyles["buttons"]}>
            <button type="submit" className={styles["button"]} disabled={renaming}>
              {renaming ? t("saving") : t("save")}
            </button>
            <button
              type="button"
              className={styles["secondaryButton"]}
              onClick={() => {
                setMode("view");
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className={listStyles["space"]}>
      <span className={listStyles["name"]}>{name}</span>
      <Refusal state={archiveState} />
      {mode === "archive" ? (
        <form action={archiveAction} className={styles["form"]}>
          <p role="status">{t("archiveConfirm", { name })}</p>
          <div className={listStyles["buttons"]}>
            <button type="submit" className={styles["button"]} disabled={archiving}>
              {archiving ? t("saving") : t("archiveYes")}
            </button>
            <button
              type="button"
              className={styles["secondaryButton"]}
              onClick={() => {
                setMode("view");
              }}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className={listStyles["buttons"]}>
          <button
            type="button"
            className={styles["secondaryButton"]}
            aria-label={t("renameSpace", { name })}
            onClick={() => {
              setMode("rename");
            }}
          >
            {t("rename")}
          </button>
          <button
            type="button"
            className={styles["secondaryButton"]}
            aria-label={t("archiveSpace", { name })}
            onClick={() => {
              setMode("archive");
            }}
          >
            {t("archive")}
          </button>
        </div>
      )}
    </li>
  );
}
