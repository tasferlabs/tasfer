import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { usePeerVersion } from "../contexts/PeerVersionContext";
import {
  NudgeCard,
  NudgePanel,
  nudgeCollapsedRowClass,
  nudgeTrailingButtonClass,
} from "./NudgeCard";

/**
 * Inline sidebar warning for a device that can't sync because of a version
 * mismatch.
 *
 * A caution, not a failure: nothing is lost and local edits keep working, so
 * only its icon carries the warning hue; the panel itself stays grey.
 *
 * Collapsing shrinks it to a one-line row rather than dismissing it — sync
 * stays blocked until one of the two devices is updated, so the signal has to
 * outlast any interaction, just quietly. It goes away on its own when the
 * incompatible device disconnects.
 */
export function PeerVersionBanner() {
  const { t } = useTranslation();
  const { notice, localOutdated, collapsed, setCollapsed } = usePeerVersion();

  if (notice === null) return null;

  return (
    <NudgePanel>
      <AnimatePresence initial={false} mode="wait">
        {collapsed ? (
          <motion.div
            key="collapsed"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeInOut" }}
          >
            <Button
              type="button"
              variant="unstyled"
              size="unstyled"
              aria-expanded={false}
              aria-label={t("common.expand", "Expand")}
              onClick={() => setCollapsed(false)}
              className={nudgeCollapsedRowClass}
            >
              <AlertTriangle className="size-4 shrink-0 text-warning" />
              <span>
                {t(
                  "sync.versionIncompatibleCollapsedCta",
                  "A device can't sync",
                )}
              </span>
              <ChevronUp className="ms-auto size-4 shrink-0" />
            </Button>
          </motion.div>
        ) : (
          <motion.div
            key="expanded"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeInOut" }}
          >
            <NudgeCard
              role="alert"
              // The whole banner is an accordion header, as in the storage
              // banner: clicking anywhere collapses it, and the chevron button
              // stays for keyboard and screen-reader users.
              onClick={() => setCollapsed(true)}
              className="cursor-pointer select-none"
              icon={<AlertTriangle className="size-4 text-warning" />}
              title={t(
                "sync.versionIncompatibleTitle",
                "Can't sync with a device",
              )}
              description={
                localOutdated
                  ? t(
                      "sync.versionIncompatibleSidebarUpdate",
                      "Update Tasfer to sync with a connected device. Your local edits are unaffected.",
                    )
                  : t(
                      "sync.versionIncompatibleSidebarPeerOld",
                      "A connected device must be updated before it can sync. Your local edits are unaffected.",
                    )
              }
              trailing={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-expanded
                  aria-label={t("common.collapse", "Collapse")}
                  onClick={() => setCollapsed(true)}
                  className={nudgeTrailingButtonClass}
                >
                  <ChevronDown className="size-4" />
                </Button>
              }
            />
          </motion.div>
        )}
      </AnimatePresence>
    </NudgePanel>
  );
}
