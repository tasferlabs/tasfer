import { useTranslation } from "react-i18next";
import { Inbox } from "lucide-react";
import type { ISpace } from "../api/spaces.api";
import { SpacePickerDialog } from "../components/SpacePickerDialog";
import type { useFileDropImport } from "../hooks/useFileDropImport";

type FileDrop = ReturnType<typeof useFileDropImport>;

/**
 * The visual layer for window-level file drag-and-drop: the full-window "drop to
 * import" overlay (markdown/text/ZIP → pages) and the space picker. Import status
 * is surfaced through the global toast, and the in-document image insertion line
 * is painted by the editor canvas itself, so neither needs chrome here.
 */
export function FileDropChrome({
  fileDrop,
  spaces,
}: {
  fileDrop: FileDrop;
  spaces: ISpace[];
}) {
  return (
    <>
      <DropImportOverlay visible={fileDrop.dragKind === "doc"} />
      <SpacePickerDialog
        open={fileDrop.spacePicker.open}
        spaces={spaces}
        onSelect={fileDrop.spacePicker.onSelect}
        onOpenChange={(open) => {
          if (!open) fileDrop.spacePicker.onCancel();
        }}
      />
    </>
  );
}

function DropImportOverlay({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  if (!visible) return null;
  return (
    // The page behind is blurred on Apple devices only. Material covers it
    // with the page colour instead: nothing there is see-through.
    <div
      className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-background/55 apple:backdrop-blur-[1px] animate-in fade-in-0 duration-150 material:bg-background"
      aria-hidden
    >
      {/* Inset ring hugging the window edges — the whole workspace is the target.
          Material: a tonal card with 16px corners. */}
      <div className="absolute inset-2 rounded-panel border border-dashed border-foreground/30 bg-hover mobile:rounded-card material:rounded-2xl material:border-edge material:bg-tile" />
      <div className="relative flex flex-col items-center gap-4 px-6 text-center">
        <div className="surface-panel grid size-14 place-items-center rounded-panel material:rounded-2xl material:bg-surface-high material:shadow-none">
          <Inbox className="size-7 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="chrome-title material:font-normal">
            {t("import.dropToImport", "Drop to import")}
          </p>
          <p className="chrome-text text-muted-foreground">
            {t(
              "import.dropToImportHint",
              "Markdown, text, or ZIP files and folders become pages",
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
