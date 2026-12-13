import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { DateTime } from "luxon";
import { RotateCcw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { MountedEditor } from "../../MountedEditor";
import {
  useRebuiltPageBlocks,
  type ArchivedPageItem,
} from "../../api/pages.api";
import { TitlePreview } from "../../TitlePreview";
import usePhoneLook from "../../hooks/usePhoneLook";
import EmptyStateIllustration from "../../components/illustrations/empty-state";
import { isPageEmpty } from "@/lib/isPageEmpty";
import style from "./TimelinePage.module.css";

interface TimelinePreviewProps {
  item: ArchivedPageItem;
  onRestore: () => void;
  restoring: boolean;
  /** Render the title/restore header. False when the host shows it elsewhere
   * (e.g. the desktop top action bar). Defaults to true for the mobile drawer. */
  showHeader?: boolean;
}

/**
 * Read-only preview of a deleted page. The page is archived, so it can't be
 * loaded through `pages.get` (which filters `archived_at IS NULL`). Instead we
 * rebuild it — `pages.rebuild` replays the op log with no archived filter —
 * and render it through the editor's static readonly mount
 * (no sync, no offline store), mirroring SnapshotPreview.
 */
export default function TimelinePreview({
  item,
  onRestore,
  restoring,
  showHeader = true,
}: TimelinePreviewProps) {
  const { t, i18n } = useTranslation();
  const { data: rebuilt, isLoading } = useRebuiltPageBlocks(item.id);
  const blocks = useMemo(() => rebuilt ?? null, [rebuilt]);
  // Material: the sheet's action is a text button at the end of its header.
  const material = usePhoneLook() === "material";

  // Luxon defaults to the system locale, which is not what the app is set to.
  const archivedAgo =
    DateTime.fromISO(item.archivedAt).toRelative({ locale: i18n.language }) ??
    item.archivedAt;

  return (
    <div className={style.preview}>
      {showHeader && (
        <header className={style.previewHeader}>
          <span
            className={style.previewColor}
            style={item.color ? { backgroundColor: item.color } : undefined}
            aria-hidden
          />
          <div className={style.previewHeading}>
            <h2 className={style.previewTitle}>
              <TitlePreview
                title={item.title}
                titleMd={item.titleMd}
                mathFontSize={16}
              />
            </h2>
            <span className={style.previewMeta}>
              {t("archive.archivedAgo", "Archived {{time}}", {
                time: archivedAgo,
              })}
            </span>
          </div>
          <Button
            variant={material ? "ghost" : "default"}
            className={style.previewRestore}
            onClick={onRestore}
            disabled={restoring}
          >
            <RotateCcw data-icon="inline-start" aria-hidden />
            {t("archive.restore", "Restore")}
          </Button>
        </header>
      )}

      <div className={style.previewBody}>
        {isLoading ? (
          <div className={style.previewState}>
            {t("common.loading", "Loading…")}
          </div>
        ) : blocks && !isPageEmpty(blocks) ? (
          <MountedEditor
            key={item.id}
            snapshot={blocks}
            pageId={`timeline-preview-${item.id}`}
            readonly
            className="h-full"
          />
        ) : (
          // A blank page would draw as a blank pane, so say so instead.
          <div className={style.previewBlank}>
            <EmptyStateIllustration aria-hidden className={style.blankArt} />
            <p className={style.emptyTitle}>
              {t("archive.noContent", "This page has no content")}
            </p>
            <p className={style.emptyHint}>
              {t(
                "archive.noContentHint",
                "There is nothing to preview. You can still restore it.",
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
