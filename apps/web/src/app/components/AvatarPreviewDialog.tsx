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
}

export function AvatarPreviewDialog({
  open,
  onOpenChange,
  imageUrl,
  name,
}: AvatarPreviewDialogProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  if (!imageUrl) return null;

  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Root open modal>
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild>
              {/* Only Apple devices blur the page behind; everywhere else
                  it is a plain scrim. */}
              <motion.div
                className="fixed inset-0 z-50 bg-scrim apple:supports-backdrop-filter:backdrop-blur-2xl"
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
                  <img
                    src={imageUrl}
                    alt={name || t("common.avatar", "Avatar")}
                    className="max-h-[70vh] max-w-[90vw] sm:max-w-[min(28rem,85vw)] rounded-(--radius-dialog) object-contain shadow-float mobile:rounded-(--radius-card)"
                  />
                  {name && (
                    // White in both themes: it sits on the dark scrim.
                    <p className="chrome-title text-white/90 drop-shadow-md">
                      {name}
                    </p>
                  )}
                </div>

                {/* The fade lives on the wrapper so the button's own opacity
                    stays free for the press feedback. */}
                <motion.div
                  className="fixed top-[max(1rem,env(safe-area-inset-top,1rem))] end-[max(1rem,env(safe-area-inset-left,1rem),env(safe-area-inset-right,1rem))] z-50"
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
