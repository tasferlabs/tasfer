import React, { useState, useRef, useCallback } from "react";
import JSZip from "jszip";
import useMobileLayout from "../hooks/useMobileLayout";
import {
  ProgressBlock,
  ResponsiveDialog,
  SheetButtons,
} from "./PageDialogShell";
import { Button } from "../../components/ui/button";
import { getPages, getPage } from "../api/pages.api";
import { useSpaces } from "../contexts/SpaceContext";
import { downloadFile } from "@/downloadFile";
import { useTranslation } from "react-i18next";
import { fetchImageBlob } from "@/lib/exportAssets";
import { buildSpaceExport, sanitizeName } from "@/lib/spaceExport";
import type { IListPage } from "../api/pages.api";
import { ChevronRight } from "lucide-react";
import { TitlePreview } from "../TitlePreview";

interface ExportAllDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * With `page`, export only that page and its subpages from `spaceId`, and
   * hide the space checklist. When omitted, the user picks whole spaces.
   */
  spaceId?: string;
  page?: IListPage | null;
}

interface SpaceOption {
  id: string;
  name: string;
}

export function ExportAllDialog({
  open,
  onOpenChange,
  spaceId,
  page,
}: ExportAllDialogProps) {
  const { t } = useTranslation();
  const { spaces } = useSpaces();
  const { isMobile } = useMobileLayout();

  const allSpaces: SpaceOption[] = React.useMemo(() => {
    return spaces.map((s) => ({ id: s.id, name: s.name }));
  }, [spaces]);

  const pageSpace = page ? allSpaces.find((s) => s.id === spaceId) : undefined;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<"select" | "exporting">("select");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef(false);

  // Initialize all selected when dialog opens
  React.useEffect(() => {
    if (open) {
      setSelected(new Set(allSpaces.map((s) => s.id)));
      setPhase("select");
      setProgress({ done: 0, total: 0 });
      setError(null);
      abortRef.current = false;
    }
  }, [open, allSpaces]);

  const toggleSpace = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExport = useCallback(async () => {
    setPhase("exporting");
    setError(null);

    try {
      const entries = await buildSpaceExport({
        spaces:
          page && pageSpace
            ? [{ ...pageSpace, rootPage: page }]
            : allSpaces.filter((s) => selected.has(s.id)),
        source: {
          listPages: (spaceId, parentId) =>
            getPages(spaceId, parentId, { includeTasks: true }),
          getPage,
          fetchAsset: async (ref) => {
            const blob = await fetchImageBlob(ref);
            if (!blob) return null;
            return {
              data: new Uint8Array(await blob.arrayBuffer()),
              mime: blob.type,
            };
          },
        },
        onProgress: setProgress,
        isAborted: () => abortRef.current,
      });

      const zip = new JSZip();
      for (const entry of entries) zip.file(entry.path, entry.data);

      const blob = await zip.generateAsync({ type: "blob" });
      const fileName = page
        ? `${sanitizeName(page.title)}.zip`
        : "tasfer-export.zip";
      await downloadFile(blob, fileName, "application/zip");

      onOpenChange(false);
    } catch (err) {
      // A cancel unwinds through here too; the dialog is already closing.
      if (!abortRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : t("export.failed", "Export failed"),
        );
        setPhase("select");
      }
    }
  }, [allSpaces, selected, onOpenChange, page, pageSpace]);

  const handleCancel = useCallback(() => {
    if (phase === "exporting") {
      abortRef.current = true;
    }
    onOpenChange(false);
  }, [phase, onOpenChange]);

  const exporting = phase === "exporting";
  const cancel = (
    <Button
      variant="secondary"
      size={isMobile ? "lg" : "default"}
      onClick={handleCancel}
    >
      {t("common.cancel", "Cancel")}
    </Button>
  );
  const run = (
    <Button
      size={isMobile ? "lg" : "default"}
      onClick={handleExport}
      disabled={page ? !pageSpace : selected.size === 0}
      // Material: the sheet's content sits 24px in from its edges.
      className="material:mx-3 material:w-auto"
    >
      {t("export.title", "Export")}
    </Button>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      // Work in flight is stopped by Cancel and nothing else: an outside
      // click, a swipe or Escape would only hide the progress while the run
      // kept going.
      locked={exporting}
      hideClose={exporting}
      onClose={handleCancel}
      title={page ? t("export.page", "Export page") : t("export.all", "Export all")}
      description={
        exporting
          ? t("export.exportingPages", "Exporting your pages...")
          : page
            ? t(
                "export.pageAsZip",
                "Export this page and its subpages as a ZIP file.",
              )
            : t("export.selectSpaces", "Select spaces to export as a ZIP file.")
      }
      footer={
        exporting ? (
          cancel
        ) : (
          <>
            {cancel}
            {run}
          </>
        )
      }
      // Cancel alone: one wide pill on Apple, a text button at the end on
      // Material.
      sheetFooter={exporting ? <SheetButtons>{cancel}</SheetButtons> : run}
    >
      {!exporting &&
        (page ? (
          <div className="flex items-center gap-2 mobile:px-3">
            <span className="whitespace-nowrap text-muted-foreground">
              {t("export.exportingFrom", "Exporting")}
            </span>
            <span className="flex min-w-0 items-center gap-1 font-medium">
              <span className="truncate">
                {pageSpace?.name || t("common.untitled", "Untitled")}
              </span>
              <ChevronRight
                size={14}
                className="shrink-0 text-muted-foreground rtl:rotate-180"
              />
              <span className="truncate">
                <TitlePreview title={page.title} titleMd={page.titleMd} />
              </span>
            </span>
          </div>
        ) : allSpaces.length === 0 ? (
          <p className="text-muted-foreground mobile:px-3">
            {t("space.noSpacesFound", "No spaces found.")}
          </p>
        ) : (
          <div className={isMobile ? "list-card" : "flex flex-col gap-px"}>
            {allSpaces.map((space) => (
              <label key={space.id} className="list-row cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.has(space.id)}
                  onChange={() => toggleSpace(space.id)}
                  // Material: a 24px slot like a row icon, ticked in green.
                  className="size-4 shrink-0 rounded accent-foreground mobile:size-5 material:mx-0.5 material:accent-primary"
                />
                <span className="min-w-0 flex-1 truncate">
                  {space.name || t("common.untitled", "Untitled")}
                </span>
                <span className="chrome-text-sm text-muted-foreground">
                  {t("space.space", "Space")}
                </span>
              </label>
            ))}
          </div>
        ))}

      {!exporting && error && (
        <p className="text-destructive mobile:px-3">{error}</p>
      )}

      {exporting && (
        <ProgressBlock
          label={t("export.exporting", "Exporting...")}
          done={progress.done}
          total={progress.total}
        />
      )}
    </ResponsiveDialog>
  );
}
