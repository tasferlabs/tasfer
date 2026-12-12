import type { CSSProperties, ReactNode } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { AnimatePresence, motion } from "framer-motion";
import { XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { clsx } from "clsx";
import useMobileLayout from "../hooks/useMobileLayout";

interface AvatarPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  imageUrl: string | null;
  name?: string | null;
  /** Drawn large in place of the picture when the person has none. */
  initials?: string | null;
  /** The person's colour, for the initials. Green without it. */
  color?: string | null;
  /** More about the person, shown under the name. Sits on the dark scrim. */
  children?: ReactNode;
}

export function AvatarPreviewDialog({
  open,
  onOpenChange,
  imageUrl,
  name,
  initials,
  color,
  children,
}: AvatarPreviewDialogProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  if (!imageUrl && !initials) return null;

  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Root open modal>
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild>
              {/* Only Apple devices blur the page behind. Everywhere else the
                  page stays sharp, so the scrim is nearly solid to keep the
                  name and caption readable. */}
              <motion.div
                className="fixed inset-0 z-50 bg-scrim-strong apple:supports-backdrop-filter:bg-scrim apple:supports-backdrop-filter:backdrop-blur-2xl"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                onClick={() => onOpenChange(false)}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content asChild>
              <motion.div
                className="fixed inset-0 z-50 flex items-center justify-center outline-none"
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                onClick={() => onOpenChange(false)}
              >
                <DialogPrimitive.Title className="sr-only">
                  {name || t("common.avatar", "Avatar")}
                </DialogPrimitive.Title>

                <div
                  className="relative flex flex-col items-center gap-4"
                  onClick={(e) => e.stopPropagation()}
                >
                  {imageUrl ? (
                    <img
                      src={imageUrl}
                      alt={name || t("common.avatar", "Avatar")}
                      className="max-h-[70vh] max-w-[90vw] sm:max-w-[min(28rem,85vw)] rounded-(--radius-dialog) object-contain shadow-float mobile:rounded-(--radius-card)"
                    />
                  ) : (
                    // No picture: the initial on the same curved square a
                    // picture gets, so both previews share one shape.
                    <div
                      aria-hidden
                      className="avatar-tint grid aspect-square w-[min(20rem,90vw,70vh)] place-items-center rounded-(--radius-dialog) text-[8rem] leading-none shadow-float mobile:rounded-(--radius-card)"
                      style={
                        color
                          ? ({ "--avatar-color": color } as CSSProperties)
                          : undefined
                      }
                    >
                      {initials}
                    </div>
                  )}
                  {name && (
                    // White in both themes: it sits on the dark scrim.
                    <p className="chrome-title text-white/90 drop-shadow-md">
                      {name}
                    </p>
                  )}
                  {children}
                </div>

                {/* The fade lives on the wrapper so the button's own opacity
                    stays free for the press feedback. Android gives the
                    status bar's height as a custom property and iOS as
                    env(), so read both or the button hides under the bar.
                    Material: where a top bar's action sits. */}
                <motion.div
                  className={clsx(
                    "fixed z-50",
                    "[--safe-top:var(--safe-area-inset-top,env(safe-area-inset-top,0px))]",
                    "[--safe-side:max(var(--safe-area-inset-left,env(safe-area-inset-left,0px)),var(--safe-area-inset-right,env(safe-area-inset-right,0px)))]",
                    "top-[max(1rem,var(--safe-top))] end-[max(1rem,var(--safe-side))]",
                    "material:top-[calc(var(--safe-top)+0.5rem)] material:end-[max(0.25rem,var(--safe-side))]",
                  )}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2, delay: 0.1 }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    aria-label={t("common.close", "Close")}
                    className={clsx(
                      "outline-none focus-visible:ring-3 focus-visible:ring-ring",
                      // Glass: the round glass button every floating top
                      // control uses. Material: a bare icon button, white
                      // since it sits on the scrim. Desktop: a quiet
                      // white-on-scrim circle.
                      isMobile
                        ? "glass-button text-foreground material:text-white"
                        : "grid size-9 place-items-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white",
                    )}
                  >
                    <XIcon className={isMobile ? undefined : "size-5"} />
                  </button>
                </motion.div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
    </AnimatePresence>
  );
}
