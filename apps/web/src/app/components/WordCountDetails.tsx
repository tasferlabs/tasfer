import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { computeDocumentStats } from "@/lib/documentStats";
import { cn } from "@/lib/utils";
import { usePageSettings } from "../contexts/PageSettingsContext";
import useMobileLayout from "../hooks/useMobileLayout";

interface WordCountDetailsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Detailed document statistics surface opened by tapping the word-count pill.
 * Renders as a bottom drawer on mobile and a centered dialog on larger screens,
 * mirroring the app's other adaptive dialogs (e.g. ExportDialog).
 */
export function WordCountDetails({ open, onOpenChange }: WordCountDetailsProps) {
  const { currentBlocks, selectionStats } = usePageSettings();
  const { t, i18n } = useTranslation();
  const { isMobile } = useMobileLayout();

  // A selection narrows every row, not just the word count — the breakdown
  // describes whatever the pill counted.
  const stats = useMemo(
    () => selectionStats ?? computeDocumentStats(currentBlocks),
    [selectionStats, currentBlocks],
  );

  const numberFormat = useMemo(
    () => new Intl.NumberFormat(i18n.language),
    [i18n.language],
  );

  const title = selectionStats
    ? t("wordCount.selectionTitle", "Selection statistics")
    : t("wordCount.title", "Document statistics");
  const description = selectionStats
    ? t("wordCount.selectionDescription", "A breakdown of the text you selected.")
    : t("wordCount.description", "A breakdown of your document's content.");

  const rows: Array<{ label: string; value: string }> = [
    { label: t("wordCount.words", "Words"), value: numberFormat.format(stats.words) },
    {
      label: t("wordCount.characters", "Characters"),
      value: numberFormat.format(stats.characters),
    },
    {
      label: t("wordCount.charactersNoSpaces", "Characters (no spaces)"),
      value: numberFormat.format(stats.charactersNoSpaces),
    },
    {
      label: t("wordCount.sentences", "Sentences"),
      value: numberFormat.format(stats.sentences),
    },
    {
      label: t("wordCount.paragraphs", "Paragraphs"),
      value: numberFormat.format(stats.paragraphs),
    },
    {
      label: t("wordCount.readingTime", "Reading time"),
      value: t("format.minutes", "{{count}} min", {
        count: stats.readingTimeMinutes,
      }),
    },
  ];

  const statsList = (
    // Phone: the rows sit in one curved card, like every list in a sheet.
    // Material: plain 56px rows, with no card and no rules between them.
    <dl
      className={cn(
        "divide-y divide-hairline material:divide-y-0",
        isMobile && "list-card",
      )}
    >
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex items-center justify-between gap-4 py-2 mobile:min-h-[52px] mobile:px-4 material:min-h-14"
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="font-medium tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent>
          <div className="mx-auto w-full max-w-sm pb-6">
            <DrawerHeader>
              <DrawerTitle>{title}</DrawerTitle>
              <DrawerDescription>{description}</DrawerDescription>
            </DrawerHeader>
            {/* Material: the rows line up with the title, 24px in. */}
            <div className="px-3 material:px-2">{statsList}</div>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {statsList}
      </DialogContent>
    </Dialog>
  );
}
