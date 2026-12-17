"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";

import formStyles from "@/components/forms/Form.module.css";
import { TextField } from "@/components/forms/TextField";
import { locales } from "@/i18n/locales";
import {
  emptyWeeklyTimeValues,
  type GroupFormState,
  type GroupFormValues,
  type WeeklyTimeValues,
} from "@/lib/groups/group-form";
import {
  enrollmentModes,
  groupCapacityMax,
  groupDescriptionMaxLength,
  groupNameMaxLength,
} from "@/lib/groups/group-rules";
import { dayKey, isoDaysOfWeek } from "@/lib/groups/weekly-time";

import { GroupProblems } from "./GroupProblems";
import styles from "./Groups.module.css";

/** A choice in a list, its name already in the person's language. */
export interface Choice {
  readonly id: string;
  readonly name: string;
}

interface GroupFormProps {
  readonly action: (previous: GroupFormState, form: FormData) => Promise<GroupFormState>;
  readonly initial: GroupFormState;
  readonly levels: readonly Choice[];
  readonly spaces: readonly Choice[];
  readonly coaches: readonly Choice[];
  readonly submitLabel: string;
}

export function GroupForm(props: GroupFormProps) {
  const [state, formAction, pending] = useActionState(props.action, props.initial);
  // A new key after each submission starts the fields afresh from the state.
  return (
    <GroupFields
      key={state.attempt}
      {...props}
      state={state}
      formAction={formAction}
      pending={pending}
    />
  );
}

function GroupFields({
  state,
  formAction,
  pending,
  levels,
  spaces,
  coaches,
  submitLabel,
}: GroupFormProps & {
  readonly state: GroupFormState;
  readonly formAction: (form: FormData) => void;
  readonly pending: boolean;
}) {
  const t = useTranslations("Groups");
  const { values } = state;
  const [times, setTimes] = useState(() =>
    values.times.map((time, index) => ({ key: index, time })),
  );
  const [nextKey, setNextKey] = useState(values.times.length);
  const capacityId = useId();
  const levelId = useId();
  const modeId = useId();
  const modeHintId = `${modeId}-hint`;

  return (
    <form className={formStyles["form"]} action={formAction}>
      <GroupProblems problems={state.problems} />
      <TextField
        name="name.pl"
        label={t("namePl")}
        autoComplete="off"
        defaultValue={values.name.pl}
        maxLength={groupNameMaxLength}
      />
      <p className={formStyles["hint"]}>{t("translationHint")}</p>
      <TextField
        name="name.en"
        label={t("nameEn")}
        autoComplete="off"
        required={false}
        defaultValue={values.name.en}
        maxLength={groupNameMaxLength}
      />
      <TextField
        name="name.uk"
        label={t("nameUk")}
        autoComplete="off"
        required={false}
        defaultValue={values.name.uk}
        maxLength={groupNameMaxLength}
      />
      {locales.map((locale) => (
        <DescriptionField key={locale} locale={locale} values={values} />
      ))}
      <div className={formStyles["field"]}>
        <label htmlFor={capacityId} className={formStyles["label"]}>
          {t("capacity")}
        </label>
        <input
          id={capacityId}
          name="capacity"
          type="number"
          inputMode="numeric"
          required
          min={1}
          max={groupCapacityMax}
          defaultValue={values.capacity}
          aria-describedby={`${capacityId}-hint`}
          className={formStyles["input"]}
        />
        <span id={`${capacityId}-hint`} className={formStyles["hint"]}>
          {t("capacityHint")}
        </span>
      </div>
      <div className={formStyles["field"]}>
        <label htmlFor={levelId} className={formStyles["label"]}>
          {t("level")}
        </label>
        <select
          id={levelId}
          name="level"
          required
          defaultValue={values.levelId}
          className={formStyles["input"]}
        >
          {levels.map((level) => (
            <option key={level.id} value={level.id}>
              {level.name}
            </option>
          ))}
        </select>
      </div>
      <div className={formStyles["field"]}>
        <label htmlFor={modeId} className={formStyles["label"]}>
          {t("enrollmentMode")}
        </label>
        <select
          id={modeId}
          name="enrollmentMode"
          required
          defaultValue={values.enrollmentMode}
          aria-describedby={modeHintId}
          className={formStyles["input"]}
        >
          {enrollmentModes.map((mode) => (
            <option key={mode} value={mode}>
              {t(`enrollmentModes.${mode}`)}
            </option>
          ))}
        </select>
        <span id={modeHintId} className={formStyles["hint"]}>
          {t("enrollmentModeHint")}
        </span>
      </div>
      <fieldset className={styles["group"]}>
        <legend>{t("coaches")}</legend>
        {coaches.length === 0 ? (
          <p className={formStyles["hint"]}>{t("noCoaches")}</p>
        ) : (
          <>
            <span className={formStyles["hint"]}>{t("coachesHint")}</span>
            {coaches.map((coach) => (
              <label key={coach.id} className={styles["checkbox"]}>
                <input
                  type="checkbox"
                  name="coach"
                  value={coach.id}
                  defaultChecked={values.coachIds.includes(coach.id)}
                />
                {coach.name}
              </label>
            ))}
          </>
        )}
      </fieldset>
      <fieldset className={styles["group"]}>
        <legend>{t("weeklyTimes")}</legend>
        {spaces.length === 0 && <p className={formStyles["hint"]}>{t("noSpaces")}</p>}
        {times.map(({ key, time }, index) => (
          <WeeklyTimeRow
            key={key}
            index={index}
            time={time}
            spaces={spaces}
            onRemove={
              times.length > 1
                ? () => {
                    setTimes(times.filter((row) => row.key !== key));
                  }
                : null
            }
          />
        ))}
        <button
          type="button"
          className={formStyles["secondaryButton"]}
          onClick={() => {
            setTimes([...times, { key: nextKey, time: emptyWeeklyTimeValues }]);
            setNextKey(nextKey + 1);
          }}
        >
          {t("addTime")}
        </button>
      </fieldset>
      <button type="submit" className={formStyles["button"]} disabled={pending}>
        {pending ? t("submitting") : submitLabel}
      </button>
    </form>
  );
}

function DescriptionField({
  locale,
  values,
}: Readonly<{ locale: (typeof locales)[number]; values: GroupFormValues }>) {
  const t = useTranslations("Groups");
  const id = useId();
  const label = { pl: t("descriptionPl"), en: t("descriptionEn"), uk: t("descriptionUk") }[locale];
  return (
    <div className={formStyles["field"]}>
      <label htmlFor={id} className={formStyles["label"]}>
        {label}
      </label>
      <textarea
        id={id}
        name={`description.${locale}`}
        rows={3}
        maxLength={groupDescriptionMaxLength}
        defaultValue={values.description[locale]}
        className={formStyles["input"]}
      />
    </div>
  );
}

function WeeklyTimeRow({
  index,
  time,
  spaces,
  onRemove,
}: Readonly<{
  index: number;
  time: WeeklyTimeValues;
  spaces: readonly Choice[];
  onRemove: (() => void) | null;
}>) {
  const t = useTranslations("Groups");
  const id = useId();
  const field = (name: string) => `times.${String(index)}.${name}`;
  const number = index + 1;

  return (
    <fieldset className={styles["timeRow"]}>
      <legend>{t("timeRow", { number })}</legend>
      <input type="hidden" name={field("id")} value={time.id} />
      <div className={formStyles["field"]}>
        <label htmlFor={`${id}-day`} className={formStyles["label"]}>
          {t("day")}
        </label>
        <select
          id={`${id}-day`}
          name={field("day")}
          required
          defaultValue={time.day}
          className={formStyles["input"]}
        >
          <option value="" disabled>
            {t("chooseDay")}
          </option>
          {isoDaysOfWeek.map((day) => (
            <option key={day} value={dayKey(day)}>
              {t(`days.${dayKey(day)}`)}
            </option>
          ))}
        </select>
      </div>
      <div className={styles["clock"]}>
        <div className={formStyles["field"]}>
          <label htmlFor={`${id}-start`} className={formStyles["label"]}>
            {t("start")}
          </label>
          <input
            id={`${id}-start`}
            name={field("start")}
            type="time"
            required
            defaultValue={time.start}
            className={formStyles["input"]}
          />
        </div>
        <div className={formStyles["field"]}>
          <label htmlFor={`${id}-end`} className={formStyles["label"]}>
            {t("end")}
          </label>
          <input
            id={`${id}-end`}
            name={field("end")}
            type="time"
            required
            defaultValue={time.end}
            className={formStyles["input"]}
          />
        </div>
      </div>
      <div className={formStyles["field"]}>
        <label htmlFor={`${id}-space`} className={formStyles["label"]}>
          {t("space")}
        </label>
        <select
          id={`${id}-space`}
          name={field("space")}
          required
          defaultValue={spaces.some((space) => space.id === time.space) ? time.space : ""}
          className={formStyles["input"]}
        >
          <option value="" disabled>
            {t("chooseSpace")}
          </option>
          {spaces.map((space) => (
            <option key={space.id} value={space.id}>
              {space.name}
            </option>
          ))}
        </select>
      </div>
      {onRemove !== null && (
        <button type="button" className={formStyles["secondaryButton"]} onClick={onRemove}>
          {t("removeTime", { number })}
        </button>
      )}
    </fieldset>
  );
}
