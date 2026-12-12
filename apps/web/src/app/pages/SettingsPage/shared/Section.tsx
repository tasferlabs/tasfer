import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./Section.module.css";

/**
 * One group of settings: a heading, a line of explanation, and a curved card
 * with the rows. On desktop the explanation sits under the heading; on a phone
 * it is the grey note under the card. Leave out `title` when something above
 * already names the group, such as the bottom sheet header a tab opens in on
 * phones.
 *
 * Put `SettingRow`s or `NavRow`s straight inside; they draw the hairline
 * between themselves. Pass `inset` when the card holds something that is not a
 * row, so it gets its own padding. Pass `plain` for content that stands on the
 * page with no card around it on desktop (a phone still draws the card).
 * `action` is a button for the whole group, shown at the end of the heading.
 */
export function Section({
  title,
  description,
  action,
  inset,
  plain,
  className,
  cardClassName,
  children,
}: {
  title?: string;
  description?: ReactNode;
  action?: ReactNode;
  inset?: boolean;
  plain?: boolean;
  className?: string;
  cardClassName?: string;
  children: ReactNode;
}) {
  const text = (
    <>
      {title && <h3 className={styles.heading}>{title}</h3>}
      {description && <p className={styles.note}>{description}</p>}
    </>
  );

  return (
    <section className={cn(styles.section, className)}>
      {action ? (
        <div className={styles.header}>
          <div className={styles.headerText}>{text}</div>
          {action}
        </div>
      ) : (
        text
      )}
      <div
        className={cn(
          "list-card",
          styles.card,
          inset && styles.inset,
          plain && styles.plain,
          cardClassName,
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** The column a tab stacks its groups in, with the gap between them. */
export function SettingsStack({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn(styles.stack, className)}>{children}</div>;
}
