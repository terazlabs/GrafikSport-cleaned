import {
  type HTMLAttributes,
  type HTMLInputAutoCompleteAttribute,
  type HTMLInputTypeAttribute,
  useId,
} from "react";

import styles from "./Form.module.css";

interface TextFieldProps {
  readonly name: string;
  readonly label: string;
  readonly type?: HTMLInputTypeAttribute;
  /** The keyboard to show on a phone, such as "numeric" for whole numbers. */
  readonly inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  readonly autoComplete: HTMLInputAutoCompleteAttribute;
  readonly hint?: string;
  /** Defaults to true: most fields must be filled in. */
  readonly required?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  /**
   * What the field starts with: the current value when editing something that
   * exists, or what was entered before an error.
   */
  readonly defaultValue?: string | undefined;
}

/** A labelled text input, full width and tall enough to tap. Required unless told otherwise. */
export function TextField({
  name,
  label,
  type = "text",
  autoComplete,
  hint,
  required = true,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <div className={styles["field"]}>
      <label htmlFor={id} className={styles["label"]}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        className={styles["input"]}
        {...(hint !== undefined && { "aria-describedby": hintId })}
        {...rest}
      />
      {hint !== undefined && (
        <span id={hintId} className={styles["hint"]}>
          {hint}
        </span>
      )}
    </div>
  );
}

/** A message about the whole form, read out by screen readers when it appears. */
export function FormMessage({
  kind,
  children,
}: Readonly<{ kind: "error" | "notice"; children: string }>) {
  return (
    <p role={kind === "error" ? "alert" : "status"} className={styles[kind]}>
      {children}
    </p>
  );
}
