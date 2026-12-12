import type { ComponentType, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import rows from "./rows.module.css";

/**
 * A labelled setting inside a `Section`: title and an optional line under it on
 * the start side, the control on the end side. Pass `htmlFor` to make the title
 * the control's label. Pass `wide` when the control is a field, so on a phone
 * it drops under the text instead of squeezing beside it. Pass `top` when the
 * control is taller than the text, so the text stays level with its first
 * line. `link` is a quiet second action, drawn under the hint (use
 * `rows.link` on it).
 */
export function SettingRow({
  title,
  hint,
  link,
  htmlFor,
  wide,
  top,
  className,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  link?: ReactNode;
  htmlFor?: string;
  wide?: boolean;
  top?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(rows.row, wide && rows.wide, top && rows.top, className)}
    >
      <div className={rows.text}>
        {htmlFor ? (
          <label htmlFor={htmlFor} className={rows.title}>
            {title}
          </label>
        ) : (
          <p className={rows.title}>{title}</p>
        )}
        {hint && <p className={rows.hint}>{hint}</p>}
        {link}
      </div>
      {children && <div className={rows.control}>{children}</div>}
    </div>
  );
}

type RowIcon = ComponentType<{ size?: number; className?: string }>;

/** What a pressable row shows: icon, label, an optional value, a chevron. */
export function NavRowContent({
  icon: Icon,
  label,
  value,
  chevron = true,
}: {
  icon?: RowIcon;
  label: ReactNode;
  value?: ReactNode;
  chevron?: boolean;
}) {
  return (
    <>
      {Icon && <Icon className={rows.navIcon} />}
      <span className={rows.navLabel}>{label}</span>
      {value != null && <span className={rows.navValue}>{value}</span>}
      {chevron && <ChevronRight className={rows.chevron} aria-hidden />}
    </>
  );
}

/** A row that does something when pressed. Use inside a `Section`. */
export function NavRow({
  icon,
  label,
  value,
  chevron,
  onClick,
  disabled,
}: {
  icon?: RowIcon;
  label: ReactNode;
  value?: ReactNode;
  chevron?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={rows.nav}
      data-icon={icon ? "" : undefined}
      onClick={onClick}
      disabled={disabled}
    >
      <NavRowContent
        icon={icon}
        label={label}
        value={value}
        chevron={chevron}
      />
    </button>
  );
}
