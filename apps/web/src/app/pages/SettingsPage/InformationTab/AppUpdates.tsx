import { useId, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/app/components/Toast";
import { useMobileUpdate } from "@/app/contexts/MobileUpdateContext";
import { useVersion } from "@/app/contexts/VersionContext";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import { detectAdapter } from "@/platform";
import { storeListing } from "@/lib/storeLinks";
import { cn } from "@/lib/utils";
import { APP_VERSION } from "@/version";
import { Section } from "../shared/Section";
import { SettingRow } from "../shared/SettingRow";
import rows from "../shared/rows.module.css";

/**
 * The Version row of the desktop layout, where the app does not update over
 * the air: the version that is running and, in the desktop app, a button that
 * looks for a newer one. A browser tab has nothing to ask (it updates through
 * its service worker), so there the row only states the version.
 *
 * The check reports through one toast, the same way the command palette's
 * "Check for Updates" does: it opens as "checking" and is updated in place
 * with what was found.
 */
function DesktopVersion({ onVersionTap }: { onVersionTap?: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { checkForUpdate } = useVersion();
  const [checking, setChecking] = useState(false);
  const canCheck = detectAdapter() === "electron";

  const handleCheck = async () => {
    setChecking(true);
    const handle = toast.loading(t("update.checking", "Checking for updates…"));
    try {
      const outcome = await checkForUpdate();
      switch (outcome.status) {
        case "available":
          handle.update({
            variant: "success",
            message: outcome.version
              ? t(
                  "update.checkFoundVersion",
                  "Version {{version}} is downloading in the background",
                  { version: outcome.version },
                )
              : t(
                  "update.checkFound",
                  "A new version is downloading in the background",
                ),
          });
          break;
        case "downloaded":
          handle.update({
            variant: "success",
            message: outcome.version
              ? t("update.readyDescVersion", "Restart to install {{version}}", {
                  version: outcome.version,
                })
              : t("update.readyDesc", "Restart to finish installing."),
          });
          break;
        case "up-to-date":
          handle.update({
            variant: "success",
            message: t("update.upToDate", "You're on the latest version"),
          });
          break;
        case "unsupported":
          handle.update({
            variant: "default",
            message: t(
              "update.checkUnsupported",
              "This installation doesn't update itself",
            ),
          });
          break;
        case "error":
          handle.update({
            variant: "error",
            message: t("update.checkFailed", "Couldn't check for updates"),
          });
          break;
      }
    } catch {
      // The loading toast never closes by itself, so a check that throws
      // still has to end it.
      handle.update({
        variant: "error",
        message: t("update.checkFailed", "Couldn't check for updates"),
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <Section>
      <div className={rows.row}>
        <div className={cn(rows.text, "select-none")} onClick={onVersionTap}>
          <p className={rows.title}>{t("common.version", "Version")}</p>
          <p className={cn(rows.hint, "tabular-nums")}>{APP_VERSION}</p>
        </div>
        {canCheck && (
          <div className={rows.control}>
            <Button
              variant="secondary"
              loading={checking}
              onClick={() => void handleCheck()}
            >
              {t("update.checkForUpdates", "Check for Updates")}
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}

/**
 * The phone apps' update rows: the version that is running with the one thing
 * that can be done about it, and whether new versions download on their own.
 * Where the app does not update over the air (web, desktop) the desktop
 * layout gets the plain Version row instead, and a phone browser draws
 * nothing.
 *
 * The version row always carries one button, and it follows the update: look
 * for one, download it, restart into it, or, when the new version needs a
 * newer app from the store, open the store.
 *
 * `onVersionTap` is the hidden "tap the version" gesture of the About
 * tab. The row takes it over because the footer drops its own version line
 * where this is shown.
 */
export function AppUpdates({ onVersionTap }: { onVersionTap?: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const update = useMobileUpdate();
  const { isMobile } = useMobileLayout();
  const switchId = useId();
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (!update) {
    return isMobile ? null : <DesktopVersion onVersionTap={onVersionTap} />;
  }
  const { status, autoUpdate } = update;
  const listing = storeListing();

  // The row shows what a check found. Only the outcomes that leave it as it
  // was need a toast, or the button would look like it did nothing.
  const handleCheck = async () => {
    setChecking(true);
    try {
      const { outcome } = await update.check();
      if (outcome === "up-to-date") {
        toast.success(t("update.upToDate", "You're on the latest version"));
      } else if (outcome === "error") {
        toast.error(t("update.checkFailed", "Couldn't check for updates"));
      } else if (outcome === "unsupported") {
        toast({
          message: t(
            "update.checkUnsupported",
            "This installation doesn't update itself",
          ),
        });
      }
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await update.download();
    } finally {
      setDownloading(false);
    }
  };

  const percent =
    status.phase === "downloading" && status.percent !== null
      ? Math.round(status.percent)
      : null;

  let detail: string | null = null;
  let action = (
    <Button
      variant="outline"
      loading={checking}
      onClick={() => void handleCheck()}
    >
      {t("update.checkForUpdates", "Check for Updates")}
    </Button>
  );

  switch (status.phase) {
    case "idle":
      break;
    case "available":
      detail = t(
        "update.availableDescVersion",
        "Version {{version}} is ready to download",
        { version: status.version },
      );
      action = (
        <Button loading={downloading} onClick={() => void handleDownload()}>
          {t("update.updateNow", "Update now")}
        </Button>
      );
      break;
    case "failed":
      detail = t("update.downloadFailedTitle", "Couldn't download the update");
      action = (
        <Button
          variant="outline"
          loading={downloading}
          onClick={() => void handleDownload()}
        >
          {t("common.tryAgain", "Try again")}
        </Button>
      );
      break;
    case "downloading":
      detail =
        percent !== null
          ? t("update.downloadingDescPercent", "{{percent}}% downloaded", {
              percent,
            })
          : t("update.downloadingDesc", "Tasfer is fetching the new version.");
      action = (
        <Loader2
          aria-hidden
          className="size-5 shrink-0 animate-spin text-muted-foreground"
        />
      );
      break;
    case "ready":
      detail = t("update.readyDescVersion", "Restart to install {{version}}", {
        version: status.version,
      });
      action = (
        <Button onClick={update.restart}>
          {t("update.restartNow", "Restart now")}
        </Button>
      );
      break;
    case "store":
      // No listing to open means nothing to offer beyond the check.
      if (!listing) break;
      detail =
        listing.store === "googlePlay"
          ? t(
              "update.storeDescGooglePlay",
              "Update Tasfer from Google Play to get version {{version}}",
              { version: status.version },
            )
          : t(
              "update.storeDescAppStore",
              "Update Tasfer from the App Store to get version {{version}}",
              { version: status.version },
            );
      action = (
        <Button asChild>
          <a href={listing.url} target="_blank" rel="noreferrer noopener">
            {listing.store === "googlePlay"
              ? t("update.openGooglePlay", "Open Google Play")
              : t("update.openAppStore", "Open App Store")}
            <ExternalLink data-icon="inline-end" className="size-3.5" />
          </a>
        </Button>
      );
      break;
  }

  return (
    <Section>
      <div className={rows.row}>
        <div className={cn(rows.text, "select-none")} onClick={onVersionTap}>
          <p className={rows.title}>{t("common.version", "Version")}</p>
          <p className={cn(rows.hint, "tabular-nums")}>{APP_VERSION}</p>
          {/* Always mounted, so a screen reader hears the state change. */}
          <p role="status" className={rows.hint}>
            {detail}
          </p>
        </div>
        <div className={rows.control}>{action}</div>
      </div>
      <SettingRow
        htmlFor={switchId}
        title={t("settings.updates.auto", "Update automatically")}
        hint={t(
          "settings.updates.autoHint",
          "Download new versions and switch to them the next time you open Tasfer.",
        )}
      >
        <Switch
          id={switchId}
          checked={autoUpdate}
          onCheckedChange={update.setAutoUpdate}
        />
      </SettingRow>
    </Section>
  );
}
