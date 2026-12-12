import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActiveEditor } from "../contexts/ActiveEditorContext";
import { cn } from "@/lib/utils";
import { usePageSettings } from "../contexts/PageSettingsContext";
import useMobileLayout from "../hooks/useMobileLayout";
import { WordCountDetails } from "./WordCountDetails";

export function WordCountOverlay() {
  const { showWordCount, wordCount, selectionStats } = usePageSettings();
  const { editor } = useActiveEditor();
  const { t } = useTranslation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const { isMobile } = useMobileLayout();

  const openDetails = useCallback(() => {
    // Drop the editor's focus so the soft keyboard retracts: these are read-only
    // statistics, and a drawer squeezed into the strip above an open keyboard
    // has no room for them. Blur before opening so the inset is already
    // collapsing as the drawer animates in.
    editor?.blur();
    setDetailsOpen(true);
  }, [editor]);

  // With text selected the pill counts that text, not the document.
  const label = selectionStats
    ? t("common.wordCountSelected", {
        count: selectionStats.words,
        defaultValue_one: "{{count, number}} word selected",
        defaultValue_other: "{{count, number}} words selected",
      })
    : t("common.wordCount", {
        count: wordCount,
        defaultValue_one: "{{count, number}} word",
        defaultValue_other: "{{count, number}} words",
      });

  // Desktop: the quiet count at the bottom corner of the page, as plain grey
  // text on the page colour (so document text scrolling under it stays
  // readable). Phone: a glass capsule, like the other floating controls; on
  // Material a small opaque tonal chip above the bottom bar.
  const pillClass = cn(
    "chrome-text-sm cursor-pointer select-none tabular-nums text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring",
    isMobile
      ? "glass-button w-auto px-4 material:h-8 material:rounded-[8px] material:bg-tonal material:px-3 material:font-medium material:text-on-tonal material:hover:text-on-tonal material:data-pressed:bg-[color-mix(in_oklab,var(--on-tonal)_12%,var(--tonal))]"
      : "flex h-[30px] items-center rounded-control bg-background px-2",
  );
  const motionProps = {
    initial: { opacity: 0, y: 4, scale: 0.96 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: 4, scale: 0.96 },
    transition: reduceMotion ? { duration: 0 } : { duration: 0.15 },
  };

  // `initial={false}` so the pill is simply present on a page that already has
  // the setting on; only toggling it animates.
  return (
    <>
      <AnimatePresence initial={false}>
        {showWordCount && (
          <motion.button
            key="word-count"
            type="button"
            {...motionProps}
            // The dock settles the tap on pointerdown (it rides the keyboard,
            // where a `click` never arrives) and forwards it here as a
            // synthesized click; see BottomToolDock.
            onClick={openDetails}
            className={pillClass}
            aria-label={
              selectionStats
                ? t(
                    "wordCount.showSelectionDetails",
                    "Show selection statistics",
                  )
                : t("wordCount.showDetails", "Show document statistics")
            }
            aria-haspopup="dialog"
          >
            {label}
          </motion.button>
        )}
      </AnimatePresence>
      {showWordCount && (
        <WordCountDetails open={detailsOpen} onOpenChange={setDetailsOpen} />
      )}
    </>
  );
}
