import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Section, SettingsStack } from "../shared/Section";
import { SettingRow } from "../shared/SettingRow";
import { useToast } from "@/app/components/Toast";
import {
  getPersistentStorageStatus,
  requestPersistentStorage,
  type PersistentStorageStatus,
} from "@/lib/persistentStorage";
import { Button } from "@/components/ui/button";

const ExportAllDialog = lazy(() =>
  import("@/app/components/ExportAllDialog").then((module) => ({
    default: module.ExportAllDialog,
  })),
);
const ImportAllDialog = lazy(() =>
  import("@/app/components/ImportAllDialog").then((module) => ({
    default: module.ImportAllDialog,
  })),
);

export function Data() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [storageStatus, setStorageStatus] =
    useState<PersistentStorageStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPersistentStorageStatus().then((status) => {
      if (!cancelled) setStorageStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleProtectStorage = async () => {
    const status = await requestPersistentStorage();
    setStorageStatus(status);
    if (status === "protected") {
      toast.success(
        t(
          "storage.protectionEnabled",
          "Your local data is now protected from automatic cleanup.",
        ),
      );
    } else {
      toast({
        message: t(
          "storage.protectionDeclined",
          "Your browser declined the request. Installing Tasfer as an app usually helps — then try again.",
        ),
      });
    }
  };

  return (
    <SettingsStack>
      <Section>
        <SettingRow
          title={t("export.title", "Export")}
          hint={t("export.allAsZip", "Export all pages as a ZIP file")}
        >
          <Button variant="outline" onClick={() => setShowExportDialog(true)}>
            {t("export.all", "Export all")}
          </Button>
        </SettingRow>

        <SettingRow
          title={t("import.title", "Import")}
          hint={t(
            "import.fromZipOrMarkdown",
            "Import pages from a ZIP file, a folder, or markdown files",
          )}
        >
          <Button variant="outline" onClick={() => setShowImportDialog(true)}>
            {t("import.title", "Import")}
          </Button>
        </SettingRow>

        {/* Only meaningful in the browser build — native platforms ("native")
            store data in real files outside the browser quota system. */}
        {storageStatus !== null && storageStatus !== "native" && (
          <SettingRow
            title={t("storage.protectionTitle", "Storage protection")}
            hint={
              storageStatus === "protected"
                ? t(
                    "storage.protectionOnDesc",
                    "Your browser will keep Tasfer's local data safe from automatic cleanup.",
                  )
                : storageStatus === "unprotected"
                  ? t(
                      "storage.protectionOffDesc",
                      "Your browser may delete Tasfer's local data when disk space runs low. Protect it, or export backups regularly.",
                    )
                  : t(
                      "storage.protectionUnsupportedDesc",
                      "This browser can't guarantee local data won't be cleaned up automatically. Export backups regularly.",
                    )
            }
          >
            {storageStatus === "unprotected" && (
              <Button variant="outline" onClick={handleProtectStorage}>
                {t("storage.protect", "Protect data")}
              </Button>
            )}
          </SettingRow>
        )}
      </Section>

      <Suspense fallback={null}>
        {showExportDialog && (
          <ExportAllDialog open onOpenChange={setShowExportDialog} />
        )}
        {showImportDialog && (
          <ImportAllDialog open onOpenChange={setShowImportDialog} />
        )}
      </Suspense>
    </SettingsStack>
  );
}
