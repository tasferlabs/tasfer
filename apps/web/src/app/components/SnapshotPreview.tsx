import { Button } from "@/components/ui/button";
import type { Block, EditorTheme } from "@tasfer/editor";
import { diffPageWithSnapshot } from "@tasfer/editor/sync/snapshot-diff";
import { FileText, Minus, Pencil, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppMountedEditor } from "@/editorSchema";
import { MountedEditor } from "../MountedEditor";
import type { IVersion } from "../api/pages.api";
import useMobileLayout from "../hooks/useMobileLayout";

/**
 * Translucent fills marking what this version changed. A changed block gets
 * the quiet grey of a hovered row (the text colour, faintly); an added block
 * gets a faint wash of the brand green. Each is a themeable custom property
 * first, then the app's own colour token, then a hardcoded fallback for a
 * canvas that cannot parse the token's colour syntax. Drawn at low opacity so
 * it tints the block rather than replacing its background.
 */
const DIFF_ADDED_FALLBACK = "#22c55e";
const DIFF_CHANGED_FALLBACK = "#eab308";
const DIFF_FALLBACK_OPACITY = 0.16;
const DIFF_ADDED_OPACITY = 0.14;
const DIFF_CHANGED_OPACITY = 0.07;
const DIFF_LAYER = "version-diff";

/** Where the first change is parked below the top edge when the preview opens. */
const DIFF_SCROLL_TOP_MARGIN = 96;

function readRootCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

/** Whether a canvas can paint this colour string (older engines lack oklch). */
function canPaint(color: string): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("color", color)
  );
}

/**
 * The fill for one kind of change: the override property if the theme sets
 * one, else the app token at the redesign's opacity, else the old fallback.
 */
function diffFill(
  override: string,
  token: string,
  tokenOpacity: number,
  fallback: string,
): { color: string; opacity: number } {
  const custom = readRootCssVar(override, "");
  if (custom && canPaint(custom)) {
    return { color: custom, opacity: DIFF_FALLBACK_OPACITY };
  }
  const themed = readRootCssVar(token, "");
  if (themed && canPaint(themed)) {
    return { color: themed, opacity: tokenOpacity };
  }
  return { color: fallback, opacity: DIFF_FALLBACK_OPACITY };
}

/** Desktop: the document starts 28px inside the preview well. */
const DESKTOP_PADDING = { paddingTop: 28, paddingBottom: 28 };
/** Phone: the small preview card shows the page one size down. */
const PHONE_PADDING = {
  paddingTop: 16,
  paddingBottom: 16,
  paddingLeft: 18,
  paddingRight: 18,
};
const PHONE_BODY = { fontSize: 14 };
const PHONE_TYPE = {
  heading1: { fontSize: 22, paddingTop: 0 },
  heading2: { fontSize: 17 },
  heading3: { fontSize: 15 },
  paragraph: PHONE_BODY,
  bulletList: PHONE_BODY,
  numberedList: PHONE_BODY,
  todoList: PHONE_BODY,
  quote: PHONE_BODY,
};
/**
 * Phone: the preview card's corners curve 26px, so a scrollbar at the usual
 * 4px from the edge has its top cut by the curve. 8px in clears the corner and
 * still sits outside the text.
 */
const PHONE_SCROLLBAR = { padding: 8 };

interface SnapshotPreviewProps {
  version: IVersion;
  /** Content at this version. Null while it is still being built. */
  blocks: Block[] | null;
  /** Content at the version before it, for the diff. Null when unavailable. */
  previousBlocks: Block[] | null;
  isLoading?: boolean;
  onRestore: () => void;
  onFork: () => void;
  isForking?: boolean;
  /**
   * When true, restoring in place is not a valid recovery (e.g. the page is
   * corrupted, so its op-log deterministically rebuilds to the same broken
   * state). Only Fork — which starts a clean page from these blocks — is
   * offered.
   */
  forkOnly?: boolean;
  /**
   * Leave the Restore and Fork buttons out. The phone sheet draws them in its
   * own header and footer, around the preview card rather than inside it.
   */
  hideActions?: boolean;
}

export function SnapshotPreview({
  version,
  blocks,
  previousBlocks,
  isLoading,
  onRestore,
  onFork,
  isForking,
  forkOnly,
  hideActions,
}: SnapshotPreviewProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const [editor, setEditor] = useState<AppMountedEditor["editor"] | null>(null);

  // The phone's preview card shows the page one size down. Set on the live
  // editor, after it has applied the app-wide text size, which would otherwise
  // put the body back to full size.
  useEffect(() => {
    if (!editor || !isMobile) return;
    editor.setTheme({
      styles: { blocks: PHONE_TYPE, scrollbar: PHONE_SCROLLBAR },
    } as EditorTheme);
  }, [editor, isMobile]);

  // What this version did to the one before it. Blocks it removed cannot be
  // painted — they are not in the content being shown — so they are reported as
  // a count in the header instead of being faked back into the document.
  const diff = useMemo(() => {
    if (!blocks || !previousBlocks) return null;
    return diffPageWithSnapshot(blocks, previousBlocks);
  }, [blocks, previousBlocks]);

  const touched = useMemo(
    () =>
      diff?.blocks.filter((b) => b.type === "added" || b.type === "modified") ??
      [],
    [diff],
  );

  useEffect(() => {
    if (!editor) return;
    if (!diff) {
      editor.view.clearDecorations(DIFF_LAYER);
      return;
    }
    const added = diffFill(
      "--editor-diff-added",
      "--primary",
      DIFF_ADDED_OPACITY,
      DIFF_ADDED_FALLBACK,
    );
    const changed = diffFill(
      "--editor-diff-changed",
      "--foreground",
      DIFF_CHANGED_OPACITY,
      DIFF_CHANGED_FALLBACK,
    );
    editor.view.setDecorations(
      DIFF_LAYER,
      touched.map((b) => {
        const fill = b.type === "added" ? added : changed;
        return {
          kind: "block" as const,
          block: b.blockId,
          color: fill.color,
          opacity: fill.opacity,
        };
      }),
    );
  }, [editor, diff, touched]);

  // Topmost block this version touched, in document order — `diff.blocks` is
  // keyed by id, so the content itself decides which change comes first.
  const firstChangedBlockId = useMemo(() => {
    if (!blocks || touched.length === 0) return null;
    const ids = new Set(touched.map((b) => b.blockId));
    return blocks.find((b) => !b.deleted && ids.has(b.id))?.id ?? null;
  }, [blocks, touched]);

  // Open on the change instead of at the top: a version that edited the tail of
  // a long page otherwise shows a screenful of content it never touched. Guarded
  // per editor instance (one per version — see the `preview-` pageId below) so a
  // later re-render never yanks the reader back to the first change.
  const scrolledIn = useRef<AppMountedEditor["editor"] | null>(null);
  useEffect(() => {
    if (!editor || !firstChangedBlockId) return;
    if (scrolledIn.current === editor) return;
    // The version's own editor is the only one holding this block; a handle left
    // over from the previous selection must not be scrolled and marked done.
    if (!editor.query.block({ block: firstChangedBlockId })) return;
    editor.view.scrollToPosition(
      { block: firstChangedBlockId, offset: 0 },
      { viewportOffsetY: DIFF_SCROLL_TOP_MARGIN },
    );
    scrolledIn.current = editor;
  }, [editor, firstChangedBlockId]);

  const blockCount = blocks?.filter((b) => !b.deleted).length ?? 0;

  const noContent = !blocks || blocks.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* Content at this version, in the editor's own type */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {blocks ? (
          <MountedEditor
            snapshot={blocks}
            pageId={`preview-${version.id}`}
            readonly
            className="h-full"
            padding={isMobile ? PHONE_PADDING : DESKTOP_PADDING}
            onEditorReady={setEditor}
          />
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center text-muted-foreground">
            {isLoading
              ? t("snapshot.buildingVersion", "Building this version…")
              : t("snapshot.emptyVersion", "This version has no content")}
          </div>
        )}
      </div>

      {/* Footer: actions, cancel-side first and the main one last */}
      {!hideActions && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-hairline p-2.5">
          {/* What this version changed, quietly at the start of the bar. */}
          <div className="chrome-text-sm me-auto flex min-w-0 flex-wrap gap-x-3 ps-1 text-muted-foreground tabular-nums">
            <span className="flex items-center gap-1">
              <FileText className="size-3 shrink-0" />
              {t("blocks.blocksCount", {
                count: blockCount,
                defaultValue_one: "{{count, number}} block",
                defaultValue_other: "{{count, number}} blocks",
              })}
            </span>
            {diff && diff.stats.added > 0 && (
              <span className="flex items-center gap-1 text-primary">
                <Plus className="size-3 shrink-0" />
                {t("version.diffAdded", {
                  count: diff.stats.added,
                  defaultValue_one: "{{count, number}} added",
                  defaultValue_other: "{{count, number}} added",
                })}
              </span>
            )}
            {diff && diff.stats.modified > 0 && (
              <span className="flex items-center gap-1">
                <Pencil className="size-3 shrink-0" />
                {t("version.diffChanged", {
                  count: diff.stats.modified,
                  defaultValue_one: "{{count, number}} changed",
                  defaultValue_other: "{{count, number}} changed",
                })}
              </span>
            )}
            {diff && diff.stats.removed > 0 && (
              <span className="flex items-center gap-1">
                <Minus className="size-3 shrink-0" />
                {t("version.diffRemoved", {
                  count: diff.stats.removed,
                  defaultValue_one: "{{count, number}} removed",
                  defaultValue_other: "{{count, number}} removed",
                })}
              </span>
            )}
          </div>
          <Button
            onClick={onFork}
            variant={forkOnly ? "default" : "secondary"}
            disabled={isForking || noContent}
          >
            {isForking
              ? t("snapshot.forking", "Forking...")
              : t("snapshot.fork", "Fork")}
          </Button>
          {!forkOnly && (
            <Button onClick={onRestore} disabled={noContent}>
              {t("common.restore", "Restore")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
