import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { useNativeSheet } from "@/native/useNativeSheet";
import { ArrowLeft, X } from "lucide-react";
import type { ComponentProps, ElementType, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";

export interface SheetHeaderProps {
  /** The sheet's name. */
  title: ReactNode;
  /**
   * What the button at the start does: close the sheet, or step back inside
   * it. Leave it out for a sheet with no such button (one that asks a
   * question and ends on its own buttons).
   */
  onLeading?: () => void;
  /** Which button that is: `"close"` (an X, the default) or `"back"` (an arrow). */
  leading?: "close" | "back";
  /** Its name for screen readers. Defaults to "Close" or "Back". */
  leadingLabel?: string;
  /** The sheet's main action: one `Button`, left at its default variant. */
  action?: ReactNode;
  /**
   * Material only: this header is the top bar of a full-screen dialog (see
   * `DrawerContent`'s `fullScreen`), not the top of a bottom sheet. Glass
   * draws the same header either way.
   */
  fullScreen?: boolean;
  /**
   * What the title is rendered as. `DrawerTitle` by default, which names the
   * drawer for screen readers; pass `DialogTitle`, or `"h2"` where there is no
   * drawer or dialog around it.
   */
  titleAs?: ElementType<{ className?: string; children?: ReactNode }>;
  /** Extra classes for the title, e.g. `whitespace-normal` to let it wrap. */
  titleClassName?: string;
  className?: string;
}

/**
 * The top of a phone sheet, one tree for both looks.
 *
 * - Glass: a round close (or back) button, the title in the middle, and the
 *   main action as a pill at the end.
 * - Material, a bottom sheet: the title at the start, 22/28 regular. There is
 *   no close button, since a swipe down or a tap outside closes the sheet; a
 *   back button stays, as a bare arrow before the title. The action is a text
 *   button at the end of the row.
 * - Material, `fullScreen`: the top bar of a full-screen dialog. A bare X (or
 *   arrow) at the start, the title, and the action as a text button at the
 *   end.
 *
 * Put it first inside `DrawerContent`. `PhoneSheet` already does.
 */
export function SheetHeader({
  title,
  onLeading,
  leading = "close",
  leadingLabel,
  action,
  fullScreen = false,
  titleAs: Title = DrawerTitle,
  titleClassName,
  className,
}: SheetHeaderProps) {
  const { t } = useTranslation();
  const back = leading === "back";
  // Glass keeps the title centred with an empty box where a button is missing.
  const side = <span className="w-11 shrink-0 material:hidden" aria-hidden />;

  return (
    <div
      data-slot="phone-sheet-header"
      className={cn(
        "flex min-h-[60px] shrink-0 items-center gap-2 px-3.5 pt-2 pb-1.5",
        fullScreen
          ? // A 64px bar, 4px from the screen edges.
            "material:h-16 material:min-h-0 material:gap-0 material:px-1 material:py-0"
          : // The title 24px in, right under the grabber. A text button at
            // the end brings 12px of its own padding.
            cn(
              "material:min-h-0 material:gap-0 material:px-6 material:pt-0 material:pb-2",
              !!action && "material:pe-3",
            ),
        className,
      )}
    >
      {onLeading ? (
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label={
            leadingLabel ??
            (back ? t("common.back", "Back") : t("common.close", "Close"))
          }
          onClick={onLeading}
          className={cn(
            // Material: a bare icon button, not a filled round one.
            "material:bg-transparent material:hover:bg-hover material:[--button-ink:var(--foreground)]",
            // In a bottom sheet the arrow lines up with the title's edge and
            // the X is left out.
            !fullScreen && (back ? "material:-ms-3" : "material:hidden"),
          )}
        >
          {back ? <ArrowLeft className="rtl:-scale-x-100" /> : <X />}
        </Button>
      ) : (
        side
      )}
      <Title
        className={cn(
          "chrome-title text-foreground min-w-0 flex-1 truncate text-center material:text-start material:font-normal",
          fullScreen && (onLeading ? "material:px-1" : "material:px-3"),
          titleClassName,
        )}
      >
        {title}
      </Title>
      {/* Glass: the header pill is a little tighter than a standalone button.
          Material: `data-buttons` makes it a text button (see Button). */}
      {action ? (
        <div data-buttons="text" className="contents *:px-4 material:*:px-3">
          {action}
        </div>
      ) : (
        side
      )}
    </div>
  );
}

interface PhoneSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** The pill at the end of the header: the sheet's main action. */
  action?: ReactNode;
  /** Leave out the round close button, for a sheet that asks a question. */
  hideClose?: boolean;
  /** Called by the close button; defaults to closing the sheet. */
  onClose?: () => void;
  /**
   * Make the button at the start a back arrow, for a step inside the sheet.
   * `onClose` is then what steps back.
   */
  leading?: "close" | "back";
  /** Work is running: a swipe, an outside tap or Escape must not hide it. */
  locked?: boolean;
  /** Keep the drawer's full height (a preview, or an editor with a keyboard). */
  tall?: boolean;
  /**
   * Material only: show this as a full-screen dialog (an X, the title and the
   * action in a top bar) instead of a bottom sheet. Defaults to `tall`. Set
   * it for a task with a choice or a preview whose sheet is not `tall` on
   * glass. It does nothing on glass.
   */
  fullScreen?: boolean;
  /** Forwarded to the drawer's content, e.g. `onOpenAutoFocus`. */
  contentProps?: Omit<ComponentProps<typeof DrawerContent>, "children">;
  /**
   * PROTOTYPE: show this in the system's own bottom sheet where the shell has
   * one (the iOS app), and in the web drawer everywhere else. Only for a
   * sheet with plain content: no text field, and no menu, select or dialog
   * opened from inside it. See `useNativeSheet`.
   */
  native?: boolean;
  children?: ReactNode;
}

/**
 * The phone's bottom sheet for anything about a page.
 *
 * - Glass: a round close button, a centred title, an optional main-action
 *   pill, then the body.
 * - Material: the title at the start and no close button; the action is a
 *   text button at the end of the sheet, under the body. A `tall` (or
 *   `fullScreen`) sheet is a full-screen dialog instead: an X, the title and
 *   the action in a top bar.
 */
export function PhoneSheet({
  open,
  onOpenChange,
  title,
  description,
  action,
  hideClose,
  onClose,
  leading,
  locked,
  tall,
  fullScreen,
  contentProps,
  native,
  children,
}: PhoneSheetProps) {
  const system = useNativeSheet({
    enabled: !!native,
    open,
    onOpenChange,
    tall,
    locked,
  });
  // Two things move on Material, so this reads the look: a tall sheet is
  // swapped for a full-screen dialog, and a bottom sheet's action goes from
  // the header to the end of the sheet. The rest is in the classes.
  const material = usePhoneLook() === "material";
  const full = material && (fullScreen ?? !!tall);
  const actionBelow = material && !full;

  // The header and body, the same in the system sheet and the web drawer.
  // Only the title and description differ: the drawer's own tie them to its
  // dialog, which the system sheet does not have.
  const content = (
    <div className="flex min-h-0 flex-1 flex-col">
      <SheetHeader
        title={title}
        titleAs={system.active ? "h2" : DrawerTitle}
        onLeading={
          hideClose ? undefined : (onClose ?? (() => onOpenChange(false)))
        }
        leading={leading}
        action={actionBelow ? undefined : action}
        fullScreen={full}
      />
      <div
        data-slot="phone-sheet-body"
        className={cn(
          "flex flex-col gap-[18px] px-3 pt-1.5 pb-[30px] material:gap-4 material:pb-4",
          // A full-screen dialog's content sits 16px in, like a page's.
          full && "material:px-4 material:pt-2",
          (tall || full) && "min-h-0 flex-1",
        )}
      >
        {description &&
          (system.active ? (
            <p className="chrome-text-sm px-3 text-muted-foreground">
              {description}
            </p>
          ) : (
            <DrawerDescription className={cn("px-3", full && "material:px-4")}>
              {description}
            </DrawerDescription>
          ))}
        {children}
        {actionBelow && action && <SheetButtons>{action}</SheetButtons>}
      </div>
    </div>
  );

  if (system.active) {
    if (!system.mount) return null;
    return createPortal(
      <>
        {/* The room the drawer's own grabber takes; the system draws its
            grabber over this. */}
        <div className="h-[13px] shrink-0" aria-hidden />
        {content}
      </>,
      system.mount,
    );
  }

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!locked}
      // A full-screen dialog is closed with its X (or Back), not dragged away.
      handleOnly={full}
    >
      <DrawerContent fit={!tall && !full} fullScreen={full} {...contentProps}>
        {content}
      </DrawerContent>
    </Drawer>
  );
}

/**
 * The buttons that end a phone sheet: cancel, then the action.
 *
 * - Glass: a row of equal 50px pills.
 * - Material: text buttons at the end of the row, whatever variant and size
 *   the buttons were given (`data-buttons`, see Button).
 */
export function SheetButtons({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-buttons"
      data-buttons="text"
      className={cn(
        "flex gap-2.5 *:flex-1 material:justify-end material:gap-2 material:*:flex-none",
        className,
      )}
      {...props}
    />
  );
}

interface ResponsiveDialogProps extends Omit<
  PhoneSheetProps,
  "action" | "contentProps"
> {
  /** Desktop: the buttons at the bottom right, cancel first. */
  footer?: ReactNode;
  /** Phone: the main-action pill in the sheet header. */
  sheetAction?: ReactNode;
  /** Phone: what ends the sheet body, usually `SheetButtons` or one pill. */
  sheetFooter?: ReactNode;
  /** Desktop: extra classes for the dialog box, e.g. a wider preview. */
  dialogClassName?: string;
}

/**
 * A centred dialog on desktop and a bottom sheet on phone, with the same body
 * in both. Callers pass the buttons for each, since the two place them
 * differently.
 */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  footer,
  sheetAction,
  sheetFooter,
  dialogClassName,
  locked,
  children,
  ...sheetProps
}: ResponsiveDialogProps) {
  const { isMobile } = useMobileLayout();

  if (isMobile) {
    return (
      <PhoneSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        action={sheetAction}
        locked={locked}
        {...sheetProps}
      >
        {children}
        {sheetFooter}
      </PhoneSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={dialogClassName}
        onInteractOutside={(e) => {
          if (locked) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (locked) e.preventDefault();
        }}
      >
        {/* The drawn dialog sets the description 7px under the title. */}
        <DialogHeader className="gap-[7px]">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/** A labelled field or group: the label is quiet on phone, medium on desktop. */
export function DialogField({
  label,
  labelId,
  className,
  children,
}: {
  label: ReactNode;
  /** Set when the control inside points back at the label by id. */
  labelId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5 mobile:gap-2", className)}>
      <span
        id={labelId}
        // Material: a section label, 14/20 medium.
        className="text-[13px] leading-[18px] font-medium mobile:px-4 mobile:font-normal mobile:text-muted-foreground material:text-[14px] material:leading-5 material:font-medium"
      >
        {label}
      </span>
      {children}
    </div>
  );
}

/** The spinner, count and bar shown while an import or export runs. */
export function ProgressBlock({
  label,
  done,
  total,
}: {
  label: ReactNode;
  done: number;
  total: number;
}) {
  return (
    <div className="flex flex-col gap-3 mobile:px-3">
      <div className="flex items-center gap-3 text-muted-foreground">
        <span
          className="size-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent"
          aria-hidden
        />
        <span className="tabular-nums">
          {label} {done}/{total}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-pressed">
        <div
          className="h-full rounded-full bg-muted-foreground transition-all duration-300"
          style={{
            width: total > 0 ? `${Math.round((done / total) * 100)}%` : "0%",
          }}
        />
      </div>
    </div>
  );
}

/** Holds `OptionRow`s: one curved card on phone, a short stack on desktop. */
export function OptionList({ children }: { children: ReactNode }) {
  const { isMobile } = useMobileLayout();
  return (
    <div className={isMobile ? "list-card" : "flex flex-col gap-1.5"}>
      {children}
    </div>
  );
}

/** A choice with an icon, a name and a line saying what it does. */
export function OptionRow({
  icon,
  title,
  hint,
  className,
  ...props
}: Omit<ComponentProps<"button">, "title"> & {
  icon: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <button
      type="button"
      data-icon
      className={cn(
        "list-row cursor-pointer disabled:pointer-events-none disabled:opacity-50 desktop:min-h-12 desktop:gap-3 desktop:bg-pressed desktop:px-3 desktop:py-1.5 desktop:hover:bg-selected",
        // Material: a two-line tile is 72px.
        !!hint && "material:min-h-[72px]",
        className,
      )}
      {...props}
    >
      {icon}
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium material:font-normal">
          {title}
        </span>
        {hint && (
          <span className="chrome-text-sm truncate text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * The dashed box files are dropped on or picked from. A real button, so it
 * takes the keyboard; the drag handlers come in through its props.
 */
export function DropZone({
  dragging,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { dragging?: boolean }) {
  return (
    <button
      type="button"
      data-file-drop-scope="local"
      className={cn(
        "flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-(--radius-control) border border-dashed p-7 text-center outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring mobile:rounded-[22px] mobile:p-6 material:rounded-xl",
        dragging
          ? "border-foreground/40 bg-selected"
          : "border-foreground/20 bg-background hover:bg-hover",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
