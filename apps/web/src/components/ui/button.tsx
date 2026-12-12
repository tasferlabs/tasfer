import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { touchPressKind } from "./press";

const buttonVariants = cva(
  // Desktop: small, 8px corners. Phone: fully round, and the standard sizes
  // grow to a 44px tap target. Height, side padding and radius come from the
  // `--control-*` / `--radius-button*` tokens in styles.css, which change with
  // the layout, so a caller's own `h-…` or `rounded-…` still replaces them.
  //
  // Material (the phone layout off Apple devices): the same tokens make the
  // standard sizes 48px pills, and the variants below become Material's
  // filled, tonal and text buttons. Text colour goes through `--button-ink`
  // rather than a `material:` colour class, so a caller's own `text-…` class
  // still wins on every look.
  //
  // Inside a container marked `data-buttons="text"` (a dialog footer, a sheet
  // header, `SheetButtons`) every filled or tonal button is drawn as a
  // Material text button. The mark does nothing on glass or desktop.
  "button-square-ripple chrome-text relative isolate overflow-hidden cursor-pointer disabled:cursor-not-allowed group/button inline-flex shrink-0 items-center justify-center rounded-(--radius-button) border border-transparent bg-clip-border font-medium mobile:font-semibold material:font-medium whitespace-nowrap transition-all outline-none select-none touch-manipulation focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // The one main action of a screen or overlay: the only green button.
        // Material: the filled button.
        default:
          "bg-primary text-(--button-ink,var(--primary-foreground)) hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--foreground))] material:in-data-[buttons=text]:bg-transparent material:in-data-[buttons=text]:[--button-ink:var(--accent-text)]",
        // Material: the outlined button.
        outline:
          "border-hairline bg-foreground/5 text-(--button-ink,var(--foreground)) hover:bg-foreground/10 aria-expanded:bg-foreground/10 material:border-edge material:bg-transparent material:[--button-ink:var(--accent-text)] material:in-data-[buttons=text]:border-transparent",
        secondary:
          // 10% on desktop; on phone the quiet 8% fill the canvas gives sheet
          // buttons. Material: the tonal button.
          "bg-foreground/10 mobile:bg-pressed material:bg-tonal text-(--button-ink,var(--foreground)) material:[--button-ink:var(--on-tonal)] hover:bg-foreground/15 aria-expanded:bg-foreground/15 material:hover:bg-[color-mix(in_oklab,var(--on-tonal)_8%,var(--tonal))] material:in-data-[buttons=text]:bg-transparent material:in-data-[buttons=text]:[--button-ink:var(--accent-text)]",
        // Material: a text button where it carries text (see the compound
        // variants below), a bare icon button where it is icon-sized.
        ghost:
          "text-(--button-ink,inherit) hover:bg-hover hover:text-(--button-hover-ink,var(--foreground)) [&:active:not([data-touch])]:bg-pressed data-pressed:bg-pressed aria-expanded:bg-selected aria-expanded:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40 material:in-data-[buttons=text]:bg-transparent!",
        link: "text-(--button-ink,var(--primary)) underline-offset-4 hover:underline",
        // `text-inherit` would otherwise take the tonal icon colour off a
        // Material FAB (`glass-button fab`, styles.css) built on this variant.
        unstyled: "text-inherit material:[&.fab]:text-on-tonal",
      },
      size: {
        // Desktop 30px; phone 44px; Material 48px with 14/20 labels.
        default:
          "h-(--control-h) gap-1.5 px-(--control-px) has-data-[icon=inline-end]:pe-[calc(var(--control-px)-4px)] has-data-[icon=inline-start]:ps-[calc(var(--control-px)-4px)] material:[font-size:var(--chrome-size-sm)] material:[line-height:var(--chrome-leading-sm)] material:in-data-[buttons=text]:[--control-px:12px]",
        // Compact sizes stay compact on phone: use them only inside a row or
        // bar that is itself the tap target, or where space is tight.
        xs: "chrome-text-xs h-(--control-h-xs) gap-1 rounded-(--radius-button-xs) px-2 mobile:px-2.5 has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "chrome-text-sm h-(--control-h-sm) gap-1 rounded-(--radius-button-sm) px-2.5 mobile:px-3.5 has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5",
        // Desktop 36px; phone the 50px pill that ends a sheet; Material the
        // 48px full-width button.
        lg: "h-(--control-h-lg) gap-1.5 px-4 mobile:px-6 has-data-[icon=inline-end]:pe-3 has-data-[icon=inline-start]:ps-3 material:w-full material:[font-size:var(--chrome-size-sm)] material:[line-height:var(--chrome-leading-sm)] material:in-data-[buttons=text]:w-auto material:in-data-[buttons=text]:px-3",
        icon: "size-(--control-h) mobile:[&_svg:not([class*='size-'])]:size-[22px] material:[&_svg:not([class*='size-'])]:size-6",
        "icon-xs":
          "size-(--control-h-xs) rounded-(--radius-button-xs) [&_svg:not([class*='size-'])]:size-3 mobile:[&_svg:not([class*='size-'])]:size-4",
        "icon-sm":
          "size-(--control-h-sm) rounded-(--radius-button-sm) mobile:[&_svg:not([class*='size-'])]:size-5",
        "icon-lg":
          "size-(--control-h-lg) mobile:[&_svg:not([class*='size-'])]:size-[22px] material:[&_svg:not([class*='size-'])]:size-6",
        // Contributes no box of its own: for elements whose size comes from a
        // CSS module or the surrounding layout, but that still want the shared
        // press/focus affordances.
        unstyled: "",
      },
    },
    compoundVariants: [
      // Material text button: a ghost or link button that carries text is
      // green, and stays green under the pointer.
      {
        variant: ["ghost", "link"],
        size: ["default", "xs", "sm", "lg"],
        class:
          "material:[--button-ink:var(--accent-text)] material:[--button-hover-ink:var(--accent-text)]",
      },
      // …and is padded 12px, not the 24px of a filled button.
      {
        variant: ["ghost", "link"],
        size: "default",
        class: "material:[--control-px:12px]",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  loading = false,
  disabled,
  children,
  onPointerDown,
  onAnimationEnd,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    loading?: boolean;
}) {
  const Comp = asChild ? Slot.Root : "button";

  const handlePointerDown: React.PointerEventHandler<HTMLButtonElement> = (
    event,
  ) => {
    // A mouse gets the centred ripple. A finger gets its platform's own
    // press feedback from ./press.ts instead: iOS dims with no ripple, and
    // Android's ripple starts from under the finger.
    if (
      touchPressKind(event.pointerType) === null &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      event.currentTarget.removeAttribute("data-ripple-active");
      void event.currentTarget.offsetWidth;
      event.currentTarget.setAttribute("data-ripple-active", "");
    }

    onPointerDown?.(event);
  };

  const handleAnimationEnd: React.AnimationEventHandler<HTMLButtonElement> = (
    event,
  ) => {
    if (event.animationName === "button-square-ripple") {
      event.currentTarget.removeAttribute("data-ripple-active");
    }

    onAnimationEnd?.(event);
  };

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size, className }))}
      onPointerDown={handlePointerDown}
      onAnimationEnd={handleAnimationEnd}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && <Loader2 className="animate-spin" />}
          {children}
        </>
      )}
    </Comp>
  );
}

export { Button, buttonVariants };
