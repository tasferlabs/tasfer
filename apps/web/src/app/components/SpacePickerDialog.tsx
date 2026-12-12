import { useTranslation } from "react-i18next";
import { FolderInput } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { rememberChoice, REMEMBER_KEYS } from "@/lib/rememberedChoice";
import type { ISpace } from "../api/spaces.api";
import useMobileLayout from "../hooks/useMobileLayout";

interface SpacePickerDialogProps {
  open: boolean;
  spaces: ISpace[];
  onSelect: (spaceId: string) => void;
  onOpenChange: (open: boolean) => void;
}

/**
 * Asks which space a set of dropped markdown/text/ZIP files should import into.
 * Only shown when more than one space exists — with a single space the caller
 * imports straight into it without prompting.
 */
export function SpacePickerDialog({
  open,
  spaces,
  onSelect,
  onOpenChange,
}: SpacePickerDialogProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("import.chooseSpace", "Choose a space")}</DialogTitle>
          <DialogDescription>
            {t(
              "import.chooseSpaceDesc",
              "Select which space to import the dropped files into.",
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Glass: one curved card of rows. Material: plain rows of the
            dialog, their icons in line with its title. Desktop: plain rows. */}
        <div
          className={
            isMobile
              ? "list-card material:-mx-4"
              : "-mx-2 flex flex-col gap-0.5"
          }
        >
          {spaces.map((space) => (
            <button
              key={space.id}
              type="button"
              data-icon
              onClick={() => {
                // Keep the drop path and the import dialog on one memory of
                // where imports go.
                rememberChoice(REMEMBER_KEYS.importSpace, space.id);
                onSelect(space.id);
              }}
              className="list-row"
            >
              <FolderInput />
              <span className="min-w-0 flex-1 truncate">
                {space.name || t("common.untitled", "Untitled")}
              </span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
