import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useMemo, type AriaRole, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { getClientPlatform } from "@/platform";
import { surfaceTransition } from "@/platform/motion";

/* Shared shape for the floating bottom popovers (update prompt, mobile app
 * nudge): slide-up animation, safe-area-aware placement, and the card chrome.
 * Content, queueing, and dismissal stay with callers. */

/** How far below its resting place the card starts and ends its slide. */
const SLIDE_PX = 80;

interface BottomPopoverProps {
  show: boolean;
  role?: AriaRole;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  /** Extra classes for the card container. */
  className?: string;
  children: ReactNode;
}

export function BottomPopover({
  show,
  className,
  children,
  ...aria
}: BottomPopoverProps) {
  // Reduced motion keeps the fade and drops the travel.
  const reduceMotion = useReducedMotion();
  const popupVariants = useMemo(() => {
    const platform = getClientPlatform();
    const y = reduceMotion ? 0 : SLIDE_PX;
    const transition = (phase: "enter" | "exit") =>
      reduceMotion ? { duration: 0.15 } : surfaceTransition(platform, phase);
    return {
      hidden: { y, opacity: 0 },
      visible: { y: 0, opacity: 1, transition: transition("enter") },
      exit: { y, opacity: 0, transition: transition("exit") },
    };
  }, [reduceMotion]);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="pointer-events-none fixed z-[2000]"
          style={{
            bottom:
              "calc(0.5rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))",
            // Physical on purpose: the safe-area insets are physical edges.
            left: "calc(0.5rem + var(--safe-area-inset-left, env(safe-area-inset-left, 0px)))",
            right:
              "calc(0.5rem + var(--safe-area-inset-right, env(safe-area-inset-right, 0px)))",
          }}
          initial="hidden"
          animate="visible"
          exit="exit"
          variants={popupVariants}
          {...aria}
        >
          {/* Not selectable: this is chrome, and the buttons already opt out of
           * selection, so a double-click on the action row would otherwise land
           * on the nearest selectable text and highlight the description. */}
          <div
            className={cn(
              "pointer-events-auto",
              // Floats over the page with no scrim: panel fill, hairline and a
              // soft drop, curved like a panel (a phone card on phone).
              // Material: an opaque raised card with 16px corners (the fill
              // and shadow come from `surface-popup`).
              "surface-popup chrome-text w-full max-w-md select-none overflow-hidden rounded-panel text-foreground mobile:rounded-card material:rounded-2xl",
              className,
            )}
          >
            {children}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
