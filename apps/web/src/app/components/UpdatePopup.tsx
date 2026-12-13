import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePopupQueue } from "@/app/contexts/PopupQueueContext";
import { useVersion } from "../contexts/VersionContext";
import { BottomPopover } from "./BottomPopover";

export default function UpdatePopup() {
  const { t } = useTranslation();
  const { registerPopup, unregisterPopup, isActivePopup } = usePopupQueue();
  const { updateAvailable, updateDismissed, dismissUpdate, performUpdate } =
    useVersion();
  const [isUpdating, setIsUpdating] = useState(false);

  const eligible = updateAvailable && !updateDismissed;

  // Share the bottom popover slot through the queue; an available update
  // outranks the promotional app gate (see POPUP_PRIORITIES).
  useEffect(() => {
    if (!eligible) {
      unregisterPopup("versionUpdate");
      return;
    }
    registerPopup("versionUpdate");
    return () => unregisterPopup("versionUpdate");
  }, [eligible, registerPopup, unregisterPopup]);

  const showPopup = eligible && isActivePopup("versionUpdate");

  const handleUpdate = async () => {
    setIsUpdating(true);
    await performUpdate();
  };

  const handleDismiss = () => {
    unregisterPopup("versionUpdate");
    dismissUpdate();
  };

  return (
    <BottomPopover
      show={showPopup}
      role="dialog"
      aria-labelledby="update-popup-title"
      aria-describedby="update-popup-description"
    >
      {/* Material: 24px in, the title in regular weight. */}
      <div className="flex flex-col gap-1 px-[18px] pt-4 mobile:px-5 mobile:pt-5 material:gap-2 material:px-6 material:pt-6">
        <h2
          id="update-popup-title"
          className="chrome-title material:font-normal"
        >
          {t("update.available", "Update Available")}
        </h2>
        <p
          id="update-popup-description"
          className="chrome-text-sm text-muted-foreground"
        >
          {t("update.newVersionAvailable", "A new version of the app is available. Update now to get the latest features and improvements.")}
        </p>
      </div>

      {/* Actions: later first, the main one last and in green. Material:
          two text buttons at the end, as in a dialog. */}
      <div className="mt-3.5 px-[18px] pb-4 mobile:px-5 mobile:pb-5 material:mt-4 material:px-3 material:pb-3">
        <div
          data-buttons="text"
          className="flex justify-end gap-2 mobile:[&>*]:flex-1 material:[&>*]:flex-none"
        >
          <Button
            variant="secondary"
            onClick={handleDismiss}
            aria-label={t("update.dismiss", "Dismiss update notification")}
          >
            {t("common.later", "Later")}
          </Button>
          <Button
            variant="default"
            onClick={handleUpdate}
            loading={isUpdating}
            aria-label={t("update.updateTheApp", "Update the app now")}
          >
            {t("update.updateNow", "Update now")}
          </Button>
        </div>
      </div>
    </BottomPopover>
  );
}
