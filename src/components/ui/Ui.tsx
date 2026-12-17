import type { ReactNode } from "react";

import { initials } from "./initials";
import styles from "./Ui.module.css";

export { styles as uiStyles };

/** The colour of a status: neutral for plain facts, info for good news, warning for what needs attention. */
export type Tone = "neutral" | "info" | "warning" | "makeup" | "danger";

/** A short status label, tinted by its tone. */
export function Chip({
  tone = "neutral",
  children,
}: Readonly<{ tone?: Tone; children: ReactNode }>) {
  return (
    <span className={styles["chip"]} data-tone={tone}>
      {children}
    </span>
  );
}

/** Places taken against capacity: the words, then a bar that turns amber over the limit. */
export function CapacityBar({
  label,
  taken,
  capacity,
}: Readonly<{ label: string; taken: number; capacity: number }>) {
  const over = taken > capacity;
  const percent = capacity > 0 ? Math.min(100, Math.round((taken / capacity) * 100)) : 100;
  return (
    <div className={styles["capacity"]}>
      <span className={styles["capacityLabel"]} data-over={over ? "true" : "false"}>
        {label}
      </span>
      <span className={styles["bar"]} aria-hidden="true">
        <span
          className={styles["barFill"]}
          data-over={over ? "true" : "false"}
          style={{ width: `${String(percent)}%` }}
        />
      </span>
    </div>
  );
}

export function DangerPanel({
  summary,
  children,
}: Readonly<{ summary: ReactNode; children: ReactNode }>) {
  return (
    <details className={styles["danger"]}>
      <summary className={styles["dangerSummary"]}>{summary}</summary>
      <div className={styles["dangerBody"]}>{children}</div>
    </details>
  );
}

/** A quiet line for a list with nothing in it yet, in a dashed box rather than a blank gap. */
export function EmptyState({ children }: Readonly<{ children: ReactNode }>) {
  return <p className={styles["empty"]}>{children}</p>;
}

/**
 * A round tile with the person's initials; the name is written out beside it.
 * The initials are drawn by CSS from `data-initials`, so they are decoration
 * only: they are not part of the text a screen reader or a test reads.
 */
export function Avatar({ name }: Readonly<{ name: string }>) {
  return <span className={styles["avatar"]} data-initials={initials(name)} aria-hidden="true" />;
}
