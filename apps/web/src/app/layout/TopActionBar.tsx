import React from "react";
import style from "./Layout.module.css";
import { clsx } from "clsx";
import { ArrowLeft, ChevronLeft, PanelLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import useMobileLayout from "../hooks/useMobileLayout";
import useKeyboardInset from "../hooks/useKeyboardInset";
import { Button } from "../../components/ui/button";
import { usePeerVersion } from "../contexts/PeerVersionContext";
import { useMobileUpdate } from "../contexts/MobileUpdateContext";
import { usePageSettings } from "../contexts/PageSettingsContext";
import { useTopActionBarSlotRef } from "./TopActionBarSlot";
import { ShortcutTooltip } from "../components/ShortcutTooltip";
export function TopActionBar({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { t } = useTranslation();
  const { isMobile, isShort } = useMobileLayout();
  const keyboardInset = useKeyboardInset();
  const slotRef = useTopActionBarSlotRef();
  // The sidebar warning is invisible while the sidebar is closed, so the button
  // that opens it carries a dot instead.
  const { notice } = usePeerVersion();
  // Same for the phone apps' update card, in the brand colour: it is news, not
  // a problem. It shows while the card has something to act on and goes once
  // the card is collapsed, which is how an update is put off.
  const mobileUpdate = useMobileUpdate();
  const updateNotice =
    mobileUpdate?.notice &&
    !mobileUpdate.collapsed &&
    mobileUpdate.notice.phase !== "downloading"
      ? mobileUpdate.notice
      : null;
  // Shares the archived banner's wash when the open page is archived.
  const { isPageArchived } = usePageSettings();

  // On a landscape phone the keyboard already takes half the screen; the bar
  // would eat a third of what is left, so it steps aside while typing and comes
  // back the moment the keyboard closes. `inert` keeps the hidden controls out
  // of focus and assistive tech.
  const collapsed = isShort && keyboardInset > 0;

  return (
    <div
      className={clsx(
        style.appHeader,
        !open && style.appHeaderSidebarClosed,
        isPageArchived && style.appHeaderArchived,
        collapsed && style.appHeaderCollapsed,
      )}
      inert={collapsed ? (true as unknown as boolean) : undefined}
    >
      {(!open || isMobile) &&
        (() => {
          const button = (
            <Button
              // Phone: a round glass button, like every control that floats at
              // the top of a phone screen; on Material the same class is a
              // bare 48px icon button. Desktop: a quiet 28px icon button.
              variant={isMobile ? "unstyled" : "ghost"}
              size={isMobile ? "unstyled" : "icon-sm"}
              className={clsx(
                "relative",
                isMobile
                  ? "glass-button text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setOpen(true)}
            >
              {isMobile ? (
                // Back is a chevron on glass and an arrow on Material.
                <>
                  <ChevronLeft className="rtl:-scale-x-100 material:hidden" />
                  <ArrowLeft className="hidden rtl:-scale-x-100 material:block" />
                </>
              ) : (
                <PanelLeft className="rtl:-scale-x-100" />
              )}
              {notice !== null && (
                <span
                  aria-hidden
                  className="absolute end-0.5 top-0.5 size-2 rounded-full bg-destructive ring-2 ring-background mobile:end-2 mobile:top-2 material:end-2.5 material:top-2.5"
                />
              )}
              {notice === null && updateNotice !== null && (
                <span
                  aria-hidden
                  className="absolute end-0.5 top-0.5 size-2 rounded-full bg-primary ring-2 ring-background mobile:end-2 mobile:top-2 material:end-2.5 material:top-2.5"
                />
              )}
              <span className="sr-only">{t("sidebar.open", "Open sidebar")}</span>
              {notice !== null && (
                <span className="sr-only">
                  {t("sync.versionIncompatibleTitle", "Can't sync with a device")}
                </span>
              )}
              {updateNotice !== null && (
                <span className="sr-only">
                  {updateNotice.phase === "ready"
                    ? t("update.readyTitle", "Update ready")
                    : updateNotice.phase === "failed"
                      ? t(
                          "update.downloadFailedTitle",
                          "Couldn't download the update",
                        )
                      : t("update.availableTitle", "Update available")}
                </span>
              )}
            </Button>
          );
          // The shortcut hint is for a hardware keyboard; on mobile there is
          // nothing to hover with and the chord is not offered.
          return isMobile ? (
            button
          ) : (
            <ShortcutTooltip
              label={t("sidebar.open", "Open sidebar")}
              commandKey=";"
            >
              {button}
            </ShortcutTooltip>
          );
        })()}

      <div
        ref={slotRef}
        className={clsx(
          "flex min-w-0 flex-1 items-center gap-2.5",
          style.appHeaderSlot,
        )}
      />
    </div>
  );
}
