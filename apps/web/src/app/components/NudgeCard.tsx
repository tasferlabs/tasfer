import { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface NudgeCardProps {
  /** Small leading icon — bring your own size/color classes. */
  icon: ReactNode;
  title: ReactNode;
  description: ReactNode;
  /** Primary action (usually a Button), rendered under the description. */
  action?: ReactNode;
  /** Trailing control, e.g. a collapse chevron or a close button. */
  trailing?: ReactNode;
  className?: string;
  role?: string;
  onClick?: () => void;
}

/**
 * Compact "nudge" card body: a small leading icon, a title, a muted
 * description, an optional primary action, and an optional trailing control.
 *
 * The shared shape behind the sidebar banners and the mobile app nudge — same
 * typography and spacing so they read as one family. Callers own the
 * surrounding container: `NudgePanel` in the sidebar, `BottomPopover` when it
 * floats.
 */
/**
 * The box a sidebar banner sits in: a quiet curved panel with a hairline,
 * inset from the sidebar's edges. Grey only; what a banner means is carried by
 * its icon and its words, never by a tinted background.
 */
export function NudgePanel({ children }: { children: ReactNode }) {
  return (
    // Inset like the sidebar's own rows (10px), and like the phone drawer's
    // cards (16px), so the banner lines up with what is above it.
    // Material: a tonal card with 16px corners and no hairline.
    <div className="shrink-0 px-2.5 pb-2.5 mobile:px-4">
      <div className="overflow-hidden rounded-popup bg-hover shadow-edge mobile:rounded-card material:rounded-2xl material:bg-tile material:shadow-none">
        {children}
      </div>
    </div>
  );
}

/**
 * Classes for a banner's one-line collapsed row (a full-width button).
 * Material: a 48px row with 24px icons, 16px apart.
 */
export const nudgeCollapsedRowClass =
  "chrome-text-sm min-h-(--control-h) w-full justify-start gap-2 rounded-none px-3 font-normal text-muted-foreground hover:text-foreground mobile:px-4 mobile:font-normal material:gap-4 material:[&>svg.lucide]:size-6";

/**
 * Classes for a banner's trailing icon button (collapse, close). Material: a
 * bare 48px icon button with a 24px icon, pulled into the card's corner.
 */
export const nudgeTrailingButtonClass =
  "-me-1.5 -mt-1 shrink-0 text-muted-foreground mobile:-me-2.5 mobile:-mt-2.5 material:-me-3 material:-mt-2 material:[&>svg.lucide]:size-6";

export function NudgeCard({
  icon,
  title,
  description,
  action,
  trailing,
  className,
  role,
  onClick,
}: NudgeCardProps) {
  return (
    <div
      role={role}
      // Lets the shared press feedback treat it as a control (see press.ts).
      data-pressable={onClick ? "" : undefined}
      onClick={onClick}
      className={cn(
        "flex items-start gap-2.5 px-3 py-2.5 mobile:gap-3 mobile:px-4 mobile:py-3.5",
        // Material: a 24px leading icon 16px before the text, the title in
        // medium weight.
        "material:gap-4 material:py-4",
        className,
      )}
    >
      <span className="mt-px shrink-0 mobile:mt-0.5 material:mt-0 material:[&>svg.lucide]:size-6">
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="chrome-text font-semibold text-foreground material:font-medium">
          {title}
        </span>
        <span className="chrome-text-sm text-muted-foreground">
          {description}
        </span>
        {action}
      </div>
      {trailing}
    </div>
  );
}
