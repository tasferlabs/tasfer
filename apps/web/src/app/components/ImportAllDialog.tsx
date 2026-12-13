import React, { useState, useRef, useCallback } from "react";
import useMobileLayout from "../hooks/useMobileLayout";
import {
  DialogField,
  DropZone,
  ProgressBlock,
  ResponsiveDialog,
  SheetButtons,
} from "./PageDialogShell";
import { Button } from "../../components/ui/button";
import { SpaceSelect } from "./SpaceSelect";
import { ChevronRight, Upload } from "lucide-react";
import { useSpaces } from "../contexts/SpaceContext";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ISearchPage } from "../api/pages.api";
import { TitlePreview } from "../TitlePreview";
import { PagePicker } from "@/components/PagePicker";
import type { ImportParent } from "./ImportDialogProvider";
import { getRememberedChoice, REMEMBER_KEYS } from "@/lib/rememberedChoice";
import {
  importToSpace,
  isImportableSpaceFile,
  NoImportablePagesError,
  type ImportSelection,
  type ImportToSpaceResult,
} from "@/lib/spaceImport";
import { readDroppedFiles } from "@/lib/droppedFolders";

interface ImportAllDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * When set, imports go to this space and the space selector is hidden.
   * When omitted, the user picks the target space.
   */
  spaceId?: string;
  /**
   * When set, imported pages nest under this page and the parent picker is
   * hidden. When omitted, the user picks a parent (or top level).
   */
  parent?: ImportParent | null;
}

interface SpaceOption {
  id: string;
  name: string;
}

export function ImportAllDialog({
  open,
  onOpenChange,
  spaceId,
  parent,
}: ImportAllDialogProps) {
  const { t, i18n } = useTranslation();
  const { spaces } = useSpaces();
  const queryClient = useQueryClient();
  const { isMobile } = useMobileLayout();

  const allSpaces: SpaceOption[] = React.useMemo(() => {
    return spaces.map((s) => ({ id: s.id, name: s.name }));
  }, [spaces]);

  // A caller-supplied space/parent fixes that target and hides its control.
  const spaceFixed = spaceId != null;
  const parentFixed = parent != null;

  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("");
  // Chosen parent page when the picker is shown; null means top level.
  const [selectedParent, setSelectedParent] = useState<ISearchPage | null>(
    null,
  );
  const [selection, setSelection] = useState<ImportSelection | null>(null);
  const [phase, setPhase] = useState<"select" | "importing" | "done">("select");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<ImportToSpaceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const abortRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize when dialog opens
  React.useEffect(() => {
    if (open) {
      setSelectedSpaceId(
        spaceId ||
          getRememberedChoice(
            REMEMBER_KEYS.importSpace,
            allSpaces.map((s) => s.id),
          ) ||
          allSpaces[0]?.id ||
          "",
      );
      setSelectedParent(null);
      setSelection(null);
      setPhase("select");
      setProgress({ done: 0, total: 0 });
      setResult(null);
      setError(null);
      setIsDragging(false);
      abortRef.current = false;
    }
  }, [open, allSpaces, spaceId]);

  // A parent belongs to one space; switching space resets it to top level.
  const handleSpaceChange = useCallback((id: string) => {
    setSelectedSpaceId(id);
    setSelectedParent(null);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      void readDroppedFiles(e.dataTransfer).then((dropped) => {
        // A folder is checked for pages when imported; loose files are
        // filtered here so an unsupported drop is caught before Import.
        const picked: ImportSelection =
          dropped.kind === "folder"
            ? dropped
            : {
                kind: "files",
                files: dropped.files.filter(isImportableSpaceFile),
              };
        if (picked.files.length > 0) {
          setSelection(picked);
          setError(null);
        } else {
          setError(
            t(
              "import.pleaseSelectFiles",
              "Please select .zip, .md, or .txt files, or a folder",
            ),
          );
        }
      });
    },
    [t],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files;
      if (selected && selected.length > 0) {
        setSelection({ kind: "files", files: Array.from(selected) });
        setError(null);
      }
      e.target.value = "";
    },
    [],
  );

  const handleImport = useCallback(async () => {
    if (!selection || !selectedSpaceId) return;

    setPhase("importing");
    setError(null);

    try {
      const importResult = await importToSpace(selection, selectedSpaceId, {
        onProgress: setProgress,
        isAborted: () => abortRef.current,
        parentId: parentFixed ? parent.id : (selectedParent?.id ?? null),
      });

      if (!abortRef.current) {
        setResult(importResult);
        setPhase("done");
        // Invalidate page queries to refresh sidebar
        queryClient.invalidateQueries({ queryKey: ["pages"] });
      }
    } catch (err) {
      if (!abortRef.current) {
        setError(
          err instanceof NoImportablePagesError
            ? selection.kind === "folder"
              ? t(
                  "import.noImportablePagesInFolder",
                  "No markdown or text files found in this folder",
                )
              : t(
                  "import.noImportablePages",
                  "No importable pages found in the ZIP file",
                )
            : err instanceof Error
              ? err.message
              : t("import.failed", "Import failed"),
        );
        setPhase("select");
      }
    }
  }, [
    selection,
    selectedSpaceId,
    parentFixed,
    parent,
    selectedParent,
    queryClient,
    t,
  ]);

  const handleCancel = useCallback(() => {
    if (phase === "importing") {
      abortRef.current = true;
    }
    onOpenChange(false);
  }, [phase, onOpenChange]);

  // What the drop zone shows once something is chosen: the file's or folders'
  // names, or a count for several loose files.
  const selectionLabel = React.useMemo(() => {
    if (!selection) return null;
    if (selection.kind === "folder") {
      const roots = [
        ...new Set(selection.files.map((f) => f.path.split("/")[0])),
      ];
      return new Intl.ListFormat(i18n.language, {
        type: "conjunction",
      }).format(roots);
    }
    return selection.files.length === 1
      ? selection.files[0].name
      : t("format.filesSelected", {
          defaultValue: "{{count}} files selected",
          count: selection.files.length,
        });
  }, [selection, i18n.language, t]);

  // When a target is fixed we hide its selector, so show where imports land.
  const targetSpaceName =
    allSpaces.find((s) => s.id === selectedSpaceId)?.name ||
    t("common.untitled", "Untitled");

  // Pluralised on their own so the summary sentence stays a single translatable
  // unit; languages with dual/few/many forms need the noun phrase, not a numeral
  // glued to a bare plural.
  const pagesPhrase = t("import.pagesCount", {
    count: result?.pagesCreated ?? 0,
    defaultValue_one: "{{count, number}} page",
    defaultValue_other: "{{count, number}} pages",
  });
  const imagesPhrase = t("import.imagesCount", {
    count: result?.imagesUploaded ?? 0,
    defaultValue_one: "{{count, number}} image",
    defaultValue_other: "{{count, number}} images",
  });

  const importing = phase === "importing";
  const pill = isMobile ? "lg" : "default";
  const cancel = (
    <Button variant="secondary" size={pill} onClick={handleCancel}>
      {t("common.cancel", "Cancel")}
    </Button>
  );
  const run = (
    <Button
      size={pill}
      onClick={handleImport}
      disabled={!selection || !selectedSpaceId}
      // Material: the sheet's content sits 24px in from its edges.
      className="material:mx-3 material:w-auto"
    >
      {t("import.title", "Import")}
    </Button>
  );
  const close = (
    <Button size={pill} onClick={() => onOpenChange(false)}>
      {t("common.close", "Close")}
    </Button>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      // Work in flight is stopped by Cancel and nothing else: an outside
      // click, a swipe or Escape would only hide the progress while the run
      // kept going.
      locked={importing}
      hideClose={phase !== "select"}
      onClose={handleCancel}
      title={t("import.title", "Import")}
      description={
        phase === "select"
          ? t(
              "import.fromZipOrMarkdownDesc",
              "Import pages from a ZIP file, a folder, or markdown files.",
            )
          : importing
            ? t("import.importingPages", "Importing your pages...")
            : t("import.complete", "Import complete.")
      }
      footer={
        phase === "select" ? (
          <>
            {cancel}
            {run}
          </>
        ) : importing ? (
          cancel
        ) : (
          result && close
        )
      }
      // Cancel or Close alone: one wide pill on Apple, a text button at the
      // end on Material.
      sheetFooter={
        phase === "select"
          ? run
          : (importing || result) && (
              <SheetButtons>{importing ? cancel : close}</SheetButtons>
            )
      }
    >
      {phase === "select" && (
        <>
          <DropZone
            dragging={isDragging}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onClick={() => fileInputRef.current?.click()}
            className="material:mx-3 material:w-auto"
          >
            <Upload
              className="mb-2 size-7 text-muted-foreground"
              aria-hidden
            />
            {selectionLabel ? (
              <span className="font-medium break-all">{selectionLabel}</span>
            ) : (
              <>
                <span className="font-medium">
                  {isDragging
                    ? t("import.dropFiles", "Drop files here")
                    : t(
                        "import.dragAndDropFiles",
                        "Drag and drop files or a folder here",
                      )}
                </span>
                <span className="text-muted-foreground">
                  {t("import.orClickToSelect", "or click to select")}
                </span>
              </>
            )}
            <span className="chrome-text-xs mt-1 text-muted-foreground">
              .zip, .md, .txt
            </span>
          </DropZone>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.md,.txt"
            multiple
            onChange={handleFileSelect}
            className="hidden"
          />

          {/* Confirm the destination when a selector is hidden (fixed target). */}
          {(spaceFixed || parentFixed) && (
            <div className="flex items-center gap-2 mobile:px-3">
              <span className="whitespace-nowrap text-muted-foreground">
                {t("import.importingTo", "Importing to")}
              </span>
              <span className="flex min-w-0 items-center gap-1 font-medium">
                <span className="truncate">{targetSpaceName}</span>
                {parentFixed && (
                  <>
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-muted-foreground rtl:rotate-180"
                    />
                    <span className="truncate">
                      <TitlePreview
                        title={parent.title}
                        titleMd={parent.titleMd}
                      />
                    </span>
                  </>
                )}
              </span>
            </div>
          )}

          {/* Space selector — hidden when the caller fixed the target space. */}
          {!spaceFixed && (
            <DialogField label={t("import.to", "Import to")}>
              <SpaceSelect
                value={selectedSpaceId}
                onChange={handleSpaceChange}
                remember={REMEMBER_KEYS.importSpace}
                className="w-full material:mx-3 material:w-auto"
                aria-label={t("import.to", "Import to")}
              />
            </DialogField>
          )}

          {/* Parent picker — hidden when the caller fixed the parent page. */}
          {!parentFixed && (
            <DialogField label={t("import.under", "Import under")}>
              <PagePicker
                spaceId={selectedSpaceId || null}
                value={selectedParent}
                onChange={setSelectedParent}
                showNoneOption
                className="material:mx-3 material:w-auto"
              />
            </DialogField>
          )}

          {error && <p className="text-destructive mobile:px-3">{error}</p>}
        </>
      )}

      {importing && (
        <ProgressBlock
          label={t("import.importing", "Importing...")}
          done={progress.done}
          total={progress.total}
        />
      )}

      {phase === "done" && result && (
        <div className="flex flex-col gap-3 mobile:px-3">
          <p>
            {result.imagesUploaded > 0
              ? t("import.doneSummaryWithImages", {
                  defaultValue: "Created {{pages}}, uploaded {{images}}",
                  pages: pagesPhrase,
                  images: imagesPhrase,
                })
              : t("import.doneSummary", {
                  defaultValue: "Created {{pages}}",
                  pages: pagesPhrase,
                })}
          </p>
          {result.errors.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="font-medium text-destructive">
                {t("import.errorsCount", {
                  count: result.errors.length,
                  defaultValue_one: "{{count, number}} error:",
                  defaultValue_other: "{{count, number}} errors:",
                })}
              </p>
              <ul className="chrome-text-sm max-h-32 space-y-1 overflow-y-auto text-muted-foreground">
                {result.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </ResponsiveDialog>
  );
}
