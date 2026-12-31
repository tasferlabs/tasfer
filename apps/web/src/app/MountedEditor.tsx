import { type SyncState } from "@/app/hooks/useP2PRoom";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { getPlatform } from "@/platform";
import type { PageFrontier } from "@/platform/types";
import { getBridge } from "@/platform/bridge";
import {
  CLOSE_CONTEXT_MENU,
  CONTEXT_MENU_POINTER_MOVE,
  CONTEXT_MENU_RELEASE,
  CURSOR_DRAG_BOUNDARY,
  CURSOR_DRAG_END,
  CURSOR_DRAG_MOVE,
  CURSOR_DRAG_START,
  canRepositionImageAt,
  DRAG_DETENT,
  ENTER_IMAGE_REPOSITION,
  EXIT_IMAGE_REPOSITION,
  IMAGE_PASTE,
  INDENT_LIST_ITEM,
  MOVE_CURSOR_LEFT,
  MOVE_CURSOR_RIGHT,
  OPEN_CONTEXT_MENU,
  OPEN_LINK,
  OUTDENT_LIST_ITEM,
  REGION_DRAG_START,
  SCROLL,
  TEXT_INPUT,
  isApplePlatform,
  mergeRegister,
  type Block,
  type ContentPoint,
  type CursorDragInfo,
  type Decoration,
  type DocPoint,
  type ViewWindow,
} from "@tasfer/editor";
import { downloadFile } from "@/downloadFile";
import { exportBaseName } from "@/lib/exportFileName";
import {
  INSERT_MATH_COMMAND,
  RESIZE_MATH_MATRIX,
  mathCommandInsertion,
  mathContentSelectionFromSourceOffset,
  mathMatrixContext,
  mathMatrixContextInRange,
  mathMatrixResize,
  mathSourceAtEdge,
} from "@tasfer/math";
import {
  CODE_LANGUAGE_OVERLAY,
  CODE_LANGUAGES,
  type CodeLanguageOverlayData,
  codeLanguageLabel,
  INDENT_CODE,
  OUTDENT_CODE,
} from "@tasfer/code";
import {
  cleanSnapshotForSave,
  clearFailedImageCache,
  canHaveFormats,
  isAndroid,
  isIOS,
  isTextualBlock,
  isTouchDevice,
  isTouchOnlyDevice,
  type EditorWiring,
  type NodeOverlay,
  type PlaceholderStyles,
  type TextStyle,
} from "@tasfer/editor/internal";
import {
  cursorPresenceToDecorations,
  getDisplayName,
  selectionToCursorPresence,
  isSamePerson,
  type CursorPresence,
  type CursorUser,
} from "@tasfer/provider-core/cursors";
import {
  collidingDisplayNames,
  deviceIcon,
  isCollidingName,
} from "@/lib/presenceLabels";
import i18next from "i18next";
import {
  Bold,
  Check,
  Clipboard,
  Code,
  Copy,
  Download,
  Grid3x3,
  Hash,
  Image as ImageIcon,
  Italic,
  Link,
  Move,
  Scissors,
  Search,
  Sigma,
  Strikethrough,
  Table as TableIcon,
  Type,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ContextMenu, type ContextMenuItem } from "../editor/ContextMenu";
import { TableTools } from "../editor/TableTools";
import { TableToolsContext, useTableTools } from "../editor/tableContext";
import {
  selectionSpansTableCells,
  tableContextForCaret,
} from "../editor/tableContext";
import {
  TABLE_DELETE_COLUMN,
  TABLE_DELETE_ROW,
  TABLE_INSERT_COLUMN,
  TABLE_INSERT_ROW,
  TABLE_MOVE_COLUMN,
  TABLE_SELECT_COLUMN,
  TABLE_SELECT_ROW,
  TABLE_SET_COLUMN_ALIGN,
  TABLE_TOOLS_OVERLAY,
  type TableToolsOverlayData,
} from "@tasfer/table";
import {
  toNativeMenu,
  getNativeContextMenuPresenter,
  prewarmMenuIcons,
} from "./nativeContextMenu";
import { FindBar } from "../editor/FindBar";
import { findDocumentMatches, type FindMatch } from "../editor/findMatches";
import { ImageUploadPopover } from "../editor/ImageUploadPopover";
import { LinkDrawer } from "../editor/LinkDrawer";
import { LinkEditPopover } from "../editor/LinkEditPopover";
import { LinkTooltip } from "../editor/LinkTooltip";
import { MathCommandMenu } from "../editor/MathCommandMenu";
import {
  activeTreeMath,
  activeTreeMathCommandRun,
  heldFormula,
  treeMathAtAnchor,
  treeMathAtFocus,
} from "../editor/treeMath";
import { MatrixEditor } from "../editor/MatrixEditor";
import { SlashActionMenu } from "../editor/SlashActionMenu";
import {
  SpellcheckLayer,
  type SpellcheckLayerHandle,
} from "../spell/SpellcheckLayer";
import {
  buildSpellMenuItems,
  spellMenuItems,
  type SpellMenuT,
} from "../spell/spellContextMenuItems";
import {
  appSchema,
  openCodeLanguageMenu,
  openImageUploadMenu,
  linkFromSelection,
  openLinkEditMenu,
  openLinkMenuForSelection,
  type LinkEditOverlayData,
  type AppTasferEditor,
  type AppMountedEditor as MountedEditorInstance,
} from "../editorSchema";
import { useSafeAreaInsets } from "./hooks/useSafeAreaInsets";
import { cn } from "../lib/utils";
import { uploadImage } from "./api/images.api";
import { CursorMagnifier } from "./components/CursorMagnifier";
import { useOpenExternalUrl } from "./components/ExternalLinkDialog";
import { MobileKeyboardToolbar } from "./components/MobileKeyboardToolbar";
import {
  fontStyleToFamily,
  horizontalPaddingForWidth,
  paddingAroundFold,
  editorThemeForDensity,
  usePageSettings,
} from "./contexts/PageSettingsContext";
import useMobileLayout from "./hooks/useMobileLayout";
import { readWebKeyboardOverlap } from "./hooks/useKeyboardInset";
import { readFold, subscribeToFold } from "./hooks/useFold";
import { ROOM_BELOW_VAR, useRoomBelow } from "./hooks/useRoomBelow";
import {
  activeBlockMathCommand,
  createMobileToolbarModel,
  isMobileToolbarBlockType,
  mathChipAssetName,
  type MobileToolbarAction,
  type MobileToolbarBlockType,
  type MobileToolbarMathContext,
  type MobileToolbarMatrixContext,
  type MobileToolbarTableContext,
  type NativeMobileToolbarModel,
} from "./mobileToolbar";
import {
  isFormattingToolbarSuppressed,
  onFormattingToolbarSuppressionChange,
  postKeyboardAccessoryFocus,
} from "./mobileToolbarSuppression";
import { EditorLoadingState } from "./pages/EditorPage";
// The whole page mounts on the shared EditorCore (theme, strings, fonts, and
// live dark-mode/font re-theming) — the same core a TitleEditor uses, so both
// surfaces render identically and gain editor features together (see `editorCore`).
import { useEditorCore } from "./editorCore";
import {
  useCollaborativeDoc,
  type CollaborativeDoc,
  type UseCollaborativeDocOptions,
} from "./useCollaborativeDoc";

function toolbarBlockTypeFromQueryBlock(
  block: { type: string; attrs?: Record<string, unknown> } | null | undefined,
): MobileToolbarBlockType {
  if (!block) return "paragraph";
  if (block.type === "heading") {
    const level = Number(block.attrs?.level);
    if (level === 1 || level === 2 || level === 3) {
      return `heading${level}` as MobileToolbarBlockType;
    }
    return "heading1";
  }
  return isMobileToolbarBlockType(block.type) ? block.type : "paragraph";
}

/**
 * The inline-math chip the caret rests in or directly abuts in block `blockId`,
 * or undefined. BOTH edges count as in the chip, mirroring the engine's
 * edge-join (typing at either boundary extends the same formula, so the math
 * toolbar should help there too):
 *
 * - The start edge / interior is left-inclusive — `query.marks` returns a run
 *   for `from <= offset < to`. This also covers a single-char chip, whose only
 *   caret stop is its start edge (a tap snaps there; see TextNode.hitTest).
 * - The end edge is right-exclusive in `query.marks`, so a caret at `to` (the
 *   common "I just finished the chip, keep going" spot) returns no run. Probe
 *   one position back: a math run ending exactly at the caret is the right edge.
 *
 * `marksAt` is `editor.query.marks` (an arrow property, so it stays bound);
 * generic over the schema's mark-info element so it accepts it as-is.
 */
function inlineMathChipAt<M extends { name: string; from: number; to: number }>(
  marksAt: (at?: DocPoint) => M[],
  blockId: string,
  caretOffset: number,
): M | undefined {
  const here = marksAt({ block: blockId, offset: caretOffset }).find(
    (mark) => mark.name === "math",
  );
  if (here) return here;
  if (caretOffset > 0) {
    const before = marksAt({ block: blockId, offset: caretOffset - 1 }).find(
      (mark) => mark.name === "math",
    );
    if (before && before.to === caretOffset) return before;
  }
  return undefined;
}

type EditorInstance = MountedEditorInstance["editor"];

/**
 * Where a matrix edit for the current caret would apply. Resolves the caret to a
 * math source and a source-local offset: a block equation is its whole text; an
 * inline chip is its own LaTeX at a chip-local offset (with `chip` carrying the
 * block-relative bounds so the caller can map offsets back). Null when the caret
 * is not in math. Used by both the toolbar drawer and the context menu.
 */
function matrixCaretTarget(editor: EditorInstance): {
  blockId: string;
  sourceLatex: string;
  localOffset: number;
  /** Far end of a same-block range selection; equals `localOffset` at a caret. */
  localEnd: number;
  chip: { from: number; to: number } | null;
} | null {
  const range = editor.state.selection.range;
  if (!range || typeof range !== "object") return null;
  let blockId: string | undefined;
  let offset: number | undefined;
  let end: number | undefined;
  if ("offset" in range && "block" in range) {
    blockId = range.block;
    offset = range.offset ?? 0;
  } else if ("from" in range) {
    const from = range.from;
    if (
      from &&
      typeof from === "object" &&
      !("side" in from) &&
      "block" in from
    ) {
      blockId = from.block;
      offset = from.offset ?? 0;
      const to = "to" in range ? range.to : undefined;
      if (
        to &&
        typeof to === "object" &&
        !("side" in to) &&
        "block" in to &&
        to.block === blockId
      ) {
        end = to.offset ?? 0;
      }
    }
  }
  if (blockId === undefined || offset === undefined) return null;

  const block = editor.query.block({ block: blockId, offset });
  if (!block) return null;
  if (block.type === "math") {
    return {
      blockId: block.id,
      sourceLatex: block.text,
      localOffset: offset,
      localEnd: end ?? offset,
      chip: null,
    };
  }
  const chip = inlineMathChipAt(editor.query.marks, block.id, offset);
  if (!chip) return null;
  return {
    blockId: block.id,
    sourceLatex: chip.text,
    localOffset: offset - chip.from,
    // A range reaching past the chip still only addresses this chip's LaTeX.
    localEnd: Math.min(end ?? offset, chip.to) - chip.from,
    chip: { from: chip.from, to: chip.to },
  };
}

/**
 * The grid the caret sits in, in the toolbar/context-menu shape — or null when
 * the caret is not inside a matrix. Thin adapter over {@link mathMatrixContext}
 * that maps the caret to its math source first.
 */
function matrixContextForCaret(
  editor: EditorInstance,
): MobileToolbarMatrixContext | null {
  // Structured math keeps its authoritative source and nested focus outside the
  // legacy flat selection. Resolve it first so the matrix action is available
  // both at a tree caret and while a construct inside MathNode/MathMark is held.
  const treeFocus = treeMathAtFocus(editor);
  const treeAnchor = treeMathAtAnchor(editor);
  const treeTargets = [treeFocus, treeAnchor].filter(
    (target): target is NonNullable<typeof target> => target !== null,
  );
  // A whole construct selection ends immediately after the matrix. That focus
  // is outside the environment's exclusive source span, while its anchor is on
  // the opening boundary; probe both endpoints before declaring no matrix.
  const treeEndpointCtx = treeTargets
    .map((target) => mathMatrixContext(target.source, target.sourceOffset))
    .find((ctx) => ctx !== null);
  // A mouse drag across the matrix can anchor before `\begin` AND focus on the
  // exclusive span end — both endpoint probes miss. Resolve the swept range.
  const treeRangeCtx =
    treeFocus &&
    treeAnchor &&
    treeFocus.blockId === treeAnchor.blockId &&
    treeFocus.contentId === treeAnchor.contentId &&
    treeFocus.sourceOffset !== treeAnchor.sourceOffset
      ? mathMatrixContextInRange(
          treeFocus.source,
          treeAnchor.sourceOffset,
          treeFocus.sourceOffset,
        )
      : null;
  const treeCtx = treeEndpointCtx ?? treeRangeCtx;
  const target = treeTargets.length === 0 ? matrixCaretTarget(editor) : null;
  const ctx =
    treeCtx ??
    (target
      ? (mathMatrixContext(target.sourceLatex, target.localOffset) ??
        (target.localEnd !== target.localOffset
          ? mathMatrixContextInRange(
              target.sourceLatex,
              target.localOffset,
              target.localEnd,
            )
          : null))
      : null) ??
    heldFormulaMatrix(editor)?.ctx;
  if (!ctx) return null;
  return {
    env: ctx.env,
    rows: ctx.rows,
    cols: ctx.cols,
    row: ctx.row,
    col: ctx.col,
  };
}

/**
 * The matrix inside a formula held from the text around it (see
 * {@link heldFormula}), or null. The whole formula is held, so no caret says
 * which grid is meant; with several, the first one is taken.
 */
function heldFormulaMatrix(editor: EditorInstance) {
  const formula = heldFormula(editor);
  if (!formula) return null;
  const ctx = mathMatrixContextInRange(
    formula.source,
    0,
    formula.source.length,
  );
  return ctx ? { formula, ctx } : null;
}

/**
 * Move a selection that holds a formula from the text around it into the
 * formula itself, holding its matrix whole — the selection a paragraph has
 * after a matrix is held — so the matrix editor's resize, which works on the
 * nested selection, has a grid to work on. No-op when the selection is
 * anything else.
 */
function enterHeldFormulaMatrix(editor: EditorInstance): void {
  if (treeMathAtFocus(editor)) return;
  const found = heldFormulaMatrix(editor);
  if (!found) return;
  const { formula, ctx } = found;
  const at = (offset: number) =>
    mathContentSelectionFromSourceOffset(
      formula.blockId,
      formula.contentId,
      formula.document,
      offset,
    );
  const start = at(ctx.span.start);
  const end = at(ctx.span.end);
  if (!start || !end) return;
  editor.change((change) =>
    change.selectContent({ ...start, focus: end.focus }),
  );
}

/**
 * Resize the matrix at the current caret to `rows` × `cols`. Rewrites the
 * enclosing environment's source span through the normal `editor.change` path;
 * for an inline chip it re-marks the (grown/shrunk) run as math so the rewrite
 * joins the chip rather than spilling raw LaTeX. The caret is left inside the
 * grid so a following resize still resolves it. No-op when the caret is not in a
 * matrix. Does not touch DOM focus — the resize is driven from a dialog/drawer
 * that must keep focus while it is open.
 */
function applyMatrixResize(
  editor: EditorInstance,
  rows: number,
  cols: number,
): void {
  if (treeMathAtFocus(editor)) {
    editor.dispatch(RESIZE_MATH_MATRIX, { rows, cols });
    return;
  }
  const target = matrixCaretTarget(editor);
  if (!target) return;
  const result = mathMatrixResize(
    target.sourceLatex,
    target.localOffset,
    rows,
    cols,
  );
  if (!result || result.edits.length === 0) return;

  const base = target.chip ? target.chip.from : 0;
  // Net length change — the chip's new end, for re-marking inline math.
  const delta = result.edits.reduce(
    (d, e) => d + (e.text.length - (e.end - e.start)),
    0,
  );
  // Apply right-to-left (descending start) so each edit's original offsets stay
  // valid against the yet-unmodified left side; at a shared start apply the
  // deletion (longer range) before the insertion so the new cells land at the
  // freed boundary.
  const ordered = [...result.edits].sort(
    (a, b) => b.start - a.start || b.end - b.start - (a.end - a.start),
  );

  editor.change((change) => {
    for (const e of ordered) {
      const from = { block: target.blockId, offset: e.start + base };
      const to = { block: target.blockId, offset: e.end + base };
      if (e.text.length === 0) change.deleteRange({ from, to });
      else change.insertText(e.text, { from, to });
    }
    // Inline chips: appended cells land inside the math mark's extent but don't
    // inherit it — re-mark the chip's new span so the grid stays one formula.
    if (target.chip) {
      const newTo = target.chip.to + delta;
      if (newTo > target.chip.from) {
        change.setMark("math", {
          active: true,
          range: {
            from: { block: target.blockId, offset: target.chip.from },
            to: { block: target.blockId, offset: newTo },
          },
        });
      }
    }
    change.select({ block: target.blockId, offset: result.caret + base });
  });
}

/**
 * Host overlay registry: maps a node-declared overlay `key` (see
 * {@link NodeOverlay}) to the React component that renders it. Node-declared
 * overlays are framework-free in the engine — this registry is where they
 * become real UI, positioned at the descriptor's `rect`.
 *
 * The built-in image-upload popover renders here: `TasferImageNode.overlays()`
 * declares an `"image-upload"` slot whenever the active menu targets its block
 * (see `editorSchema.ts`). The math popover still renders through its own
 * `activeMenu` path; custom nodes register their editing chrome here too.
 */
type NodeOverlayProps = {
  readonly overlay: NodeOverlay;
  readonly editor: MountedEditorInstance["editor"];
  readonly portalContainer: HTMLElement;
  /** Return focus to the editor canvas (restores the native/mobile toolbar). */
  readonly refocus: () => void;
};

/**
 * Renders the image upload/edit popover for a `TasferImageNode`-declared
 * `"image-upload"` overlay slot. The descriptor's `rect` carries the anchor in
 * canvas/container space; the popover anchors in fixed viewport space, so we
 * shift by the container's on-screen origin. All editing goes through the
 * editor instance (no React state), so the engine's `activeMenu` stays the
 * single source of truth for whether the popover is open.
 */
const ImageUploadOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  portalContainer,
  refocus,
}) => {
  const { blockId } = overlay;
  const uploadStatus =
    (
      overlay.data as {
        uploadStatus?: "idle" | "uploading" | "complete" | "error";
      }
    )?.uploadStatus ?? "idle";

  const containerRect = portalContainer.getBoundingClientRect();

  const close = () => {
    editor.host.closeActiveMenu();
    // Restore the native/mobile toolbar after the drawer dismisses.
    if (window.TasferBridge) refocus();
  };

  return (
    <ImageUploadPopover
      x={containerRect.left + overlay.rect.x}
      y={containerRect.top + overlay.rect.y}
      uploadStatus={uploadStatus}
      onUpload={async (file) => {
        const block = editor.query.block({ block: blockId });
        if (!block || block.type !== "image") return;

        // Clear any failed-cache entry for the URL we're replacing.
        const currentUrl = block.attrs.url;
        if (typeof currentUrl === "string") {
          clearFailedImageCache(currentUrl);
        }

        editor.host.setNodeViewState(block.id, { uploadStatus: "uploading" });

        try {
          const imageData = await uploadImage(file);
          // Address by id — the upload may have shifted the block index.
          editor.change((c) =>
            c.setBlock(
              { url: imageData.url, alt: imageData.fileName },
              { block: block.id },
            ),
          );
          editor.host.setNodeViewState(block.id, null);
          editor.host.closeActiveMenu();
        } catch (error) {
          console.error("Image upload failed:", error);
          editor.host.setNodeViewState(block.id, { uploadStatus: "error" });
        }
      }}
      onUrlSubmit={(url) => {
        const block = editor.query.block({ block: blockId });
        if (!block || block.type !== "image") return;

        // Clear failed cache for this URL to allow retry
        clearFailedImageCache(url);

        editor.change((c) => c.setBlock({ url }, { block: block.id }));
        editor.host.setNodeViewState(block.id, null);
      }}
      onDelete={() => {
        // "Remove Image" deletes the block (was a no-op on the desktop edit
        // path before this migration; the mobile drawer already deleted).
        const block = editor.query.block({ block: blockId });
        if (block) editor.change((c) => c.deleteBlock({ block: block.id }));
        close();
      }}
      onClose={close}
      collisionBoundary={portalContainer}
      container={portalContainer}
    />
  );
};

/**
 * Renders the image hover chrome (download + edit + reposition buttons) for a
 * `TasferImageNode`-declared `"image-hover"` slot. The descriptor's `rect` is
 * the image's drawn box; the buttons sit at its top-right. "Edit Image" opens
 * the image upload/edit menu just below itself.
 *
 * While the block is in reposition mode this row becomes the mode's own
 * confirm/cancel pair — same slot, same button style and size — so entering the
 * mode swaps the controls in place rather than opening a second piece of chrome
 * somewhere else. The node suppresses the whole overlay mid-pan, so nothing here
 * covers the crop while the user is actually dragging it.
 */
const ImageHoverOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  portalContainer,
}) => {
  const { t } = useTranslation();
  const { blockId } = overlay;
  const { repositioning, canReposition, blockIndex } = overlay.data as {
    repositioning: boolean;
    canReposition: boolean;
    blockIndex: number;
  };
  const block = editor.query.block({ block: blockId });
  if (block?.type !== "image" || typeof block.attrs.url !== "string")
    return null;
  const url = block.attrs.url;
  const alt = typeof block.attrs.alt === "string" ? block.attrs.alt : undefined;

  const repositionLabel = t("image.reposition", "Reposition");
  const doneLabel = t("common.done", "Done");
  const cancelLabel = t("common.cancel", "Cancel");

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          right: "8px",
          top: "8px",
          pointerEvents: "auto",
          display: "flex",
          gap: "6px",
        }}
      >
        {repositioning ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                editor.dispatch(EXIT_IMAGE_REPOSITION, {
                  blockIndex,
                  revert: true,
                })
              }
              onMouseDown={(e) => e.preventDefault()}
              aria-label={cancelLabel}
              title={cancelLabel}
            >
              <X className="size-4" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                editor.dispatch(EXIT_IMAGE_REPOSITION, {
                  blockIndex,
                  revert: false,
                })
              }
              onMouseDown={(e) => e.preventDefault()}
              aria-label={doneLabel}
              title={doneLabel}
            >
              <Check className="size-4" />
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                void downloadImage(url, alt);
              }}
              onMouseDown={(e) => e.preventDefault()}
              aria-label={t("contextMenu.downloadImage", "Download image")}
              title={t("contextMenu.downloadImage", "Download image")}
            >
              <Download className="size-4" />
            </Button>
            {canReposition && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  editor.dispatch(ENTER_IMAGE_REPOSITION, { blockIndex })
                }
                onMouseDown={(e) => e.preventDefault()}
                aria-label={repositionLabel}
                title={repositionLabel}
              >
                <Move className="size-4" />
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={(e) => {
                const buttonRect = e.currentTarget.getBoundingClientRect();
                const containerRect = portalContainer.getBoundingClientRect();
                openImageUploadMenu(
                  editor,
                  blockId,
                  buttonRect.left - containerRect.left,
                  buttonRect.bottom - containerRect.top,
                );
              }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <ImageIcon className="size-4" />
              <span className="text-xs">
                {t("image.editImage", "Edit Image")}
              </span>
            </Button>
          </>
        )}
      </div>
    </div>
  );
};

/**
 * Renders the link hover tooltip for a `TasferLinkMark`-declared
 * `"link-tooltip"` slot. "Edit" promotes the hover menu to the `linkEdit` menu
 * in place (clearing the selection first, as the old flow did). In a readonly
 * document the Edit affordance is omitted, leaving only "Open".
 */
const LinkTooltipOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  portalContainer,
}) => {
  const { blockId } = overlay;
  const { url, text, startIndex, endIndex, content } = overlay.data as Pick<
    LinkEditOverlayData,
    "url" | "text" | "startIndex" | "endIndex" | "content"
  >;
  const containerRect = portalContainer.getBoundingClientRect();

  return (
    <div
      style={{
        pointerEvents: "none",
        position: "fixed",
        inset: 0,
        zIndex: 50,
      }}
    >
      <LinkTooltip
        url={url}
        linkText={text}
        x={containerRect.left + overlay.rect.x}
        y={containerRect.top + overlay.rect.y}
        onDismiss={() => editor.host.clearLinkHover()}
        // No `onOpen`: the tooltip's default path already routes through the
        // app's link confirmation, the same one Ctrl+click takes.
        // Readonly documents show the tooltip for opening the link only —
        // editing the URL mutates the doc, so the Edit affordance is dropped
        // (the tooltip hides the button when `onEdit` is absent). Gated on
        // `isReadonlyBase` so it also holds in the select mode used for copy.
        onEdit={
          editor.state.isReadonlyBase
            ? undefined
            : () => {
                editor.setSelection(null);
                openLinkEditMenu(editor, {
                  blockId,
                  startIndex,
                  endIndex,
                  url,
                  text,
                  content,
                  x: overlay.rect.x,
                  y: overlay.rect.y,
                });
              }
        }
      />
    </div>
  );
};

/**
 * Renders the link edit/create popover (desktop) or drawer (mobile) for a
 * `TasferLinkMark`-declared `"link-edit"` slot. Both update/clear the link via
 * the editor; the engine's `linkEdit` menu is the single source of truth for
 * whether it's open.
 */
const LinkEditOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  portalContainer,
  refocus,
}) => {
  const { isMobile } = useMobileLayout();
  const { blockId } = overlay;
  const { url, text, selectedText, startIndex, endIndex, content } =
    overlay.data as LinkEditOverlayData;
  const containerRect = portalContainer.getBoundingClientRect();
  const x = containerRect.left + overlay.rect.x;
  const y = containerRect.top + overlay.rect.y;

  const close = () => {
    editor.host.closeActiveMenu();
    // Restore the native/mobile toolbar after the drawer dismisses.
    if (window.TasferBridge) refocus();
  };
  const updateUrl = (newUrl: string) =>
    editor.change((c) => {
      const linkText = text || selectedText || "";
      if (!linkText) return;
      const block = editor.query.block({ block: blockId });
      if (!block) return;
      c.setMark("link", {
        attrs: { url: newUrl },
        // A link in a table cell is written through its nested range.
        range: content ?? {
          from: { block: block.id, offset: startIndex },
          to: { block: block.id, offset: endIndex },
        },
      });
    });
  const clearLink = () =>
    editor.change((c) => {
      const block = editor.query.block({ block: blockId });
      if (!block) return;
      c.setMark("link", {
        active: false,
        range: content ?? {
          from: { block: block.id, offset: startIndex },
          to: { block: block.id, offset: endIndex },
        },
      });
    });

  if (isMobile) {
    return (
      <LinkDrawer
        x={x}
        y={y}
        url={url || undefined}
        selectedText={selectedText}
        onUpdate={(newUrl) => {
          updateUrl(newUrl);
          close();
        }}
        onClear={
          url
            ? () => {
                clearLink();
                close();
              }
            : undefined
        }
        onClose={close}
        collisionBoundary={portalContainer}
        container={portalContainer}
      />
    );
  }

  return (
    <LinkEditPopover
      x={x}
      y={y}
      url={url}
      onUpdate={updateUrl}
      onClear={clearLink}
      onClose={close}
      collisionBoundary={portalContainer}
      container={portalContainer}
    />
  );
};

/**
 * Renders the language band for a `CodeNode`-declared {@link CODE_LANGUAGE_OVERLAY}
 * slot.
 * The descriptor anchors a 1×1 point at the block box's top-right corner; the
 * chip insets itself from there. The current language is read live off the block
 * and a selection is written back via `setBlock` (a `language` block_set op),
 * so the document stays the single source of truth — no React-side state.
 */
const CodeLanguageOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  refocus,
}) => {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { blockId } = overlay;
  // On mobile the drawer's open state is the engine's `activeMenu` (mirrored onto
  // the descriptor's `data.open` by TasferCodeNode), so the picker can be opened
  // from the floating chip or the keyboard toolbar's "code language" button
  // through one source of truth. Closing clears the menu.
  const overlayData = overlay.data as CodeLanguageOverlayData | undefined;
  const drawerOpen = Boolean(overlayData?.open);
  // Set by CodeNode.overlays from `state.ui.isReadonlyBase`. The slot is emitted
  // in a readonly document too (the band is reserved either way, and the
  // language is worth reading), so the picker is gated here instead.
  const isReadonly = Boolean(overlayData?.readonly);
  const closeDrawer = () => {
    editor.host.closeActiveMenu();
    setSearch("");
    // Restore the mobile keyboard/toolbar after the modal drawer dismisses.
    if (window.TasferBridge) refocus();
  };
  const block = editor.query.block({ block: blockId });
  if (block?.type !== "code") return null;

  const language = block.attrs.language;

  // Language *names* stay as written: "JavaScript" is JavaScript in every
  // locale. The un-tagged default (`id: ""`) is the one catalog entry that is a
  // description rather than a proper noun, so it is the one that gets a key.
  // Translating at this boundary — rather than in the engine's `CODE_LANGUAGES`
  // — keeps `packages/code` free of an i18n dependency.
  const optionLabel = (option: (typeof CODE_LANGUAGES)[number]): string =>
    option.id === "" ? t("code.plainText", "Plain Text") : option.label;

  const rawLabel = codeLanguageLabel(
    typeof language === "string" ? language : undefined,
  );
  // `codeLanguageLabel` returns the plain-text fallback only for an empty tag,
  // so this matches it exactly (an unknown non-empty tag is shown verbatim).
  const isPlainText = !(typeof language === "string" ? language : "").trim();
  const currentLabel = isPlainText
    ? t("code.plainText", "Plain Text")
    : rawLabel;
  // Items, value and the change handler all speak *translated* labels, so the
  // combobox's `value` renders in-locale and the round-trip back to an id still
  // matches. Previously `value` was the untranslated catalog label and
  // `code.plainText` sat unreachable behind the combobox's empty-value
  // placeholder, so the Arabic string never rendered.
  const items = CODE_LANGUAGES.map(optionLabel);

  const handleChange = (label: string | null) => {
    const nextLanguage =
      CODE_LANGUAGES.find((l) => optionLabel(l) === label)?.id ?? "";
    const b = editor.query.block({ block: blockId });
    if (b && b.type === "code") {
      editor.change((c) =>
        c.setBlock({ language: nextLanguage }, { block: b.id }),
      );
    }
  };

  const normalizedSearch = search.trim().toLowerCase();
  const filteredLanguages = CODE_LANGUAGES.filter((option) => {
    if (!normalizedSearch) return true;
    // The translated label joins the haystack so an Arabic reader can search
    // the term they can actually see.
    return [
      optionLabel(option),
      option.label,
      option.id,
      ...(option.aliases ?? []),
    ].some((value) => value.toLowerCase().includes(normalizedSearch));
  });

  // The overlay rect IS the language band (CodeNode.overlays) — the reserved
  // strip between the box top and the first line — so the label fills it rather
  // than insetting itself by numbers the engine would have to be kept in sync
  // with. `direction: ltr` pins the label to the *visual* right in an Arabic UI
  // too, matching the code beneath it, which CodeNode paints LTR regardless of
  // document direction.
  const bandStyle: CSSProperties = {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    direction: "ltr",
    pointerEvents: "none",
  };
  // Resting state is a caption, not a control: no border, no background. The
  // chevron stays put, though — it is the only thing that says the language can
  // be changed at all, and a label that only reveals itself on hover is a
  // control nobody finds. Hover promotes text and chevron to foreground. The
  // `[&>…]` overrides retune the shared combobox trigger (h-9, full width, 14px
  // text, bordered) to band scale.
  const triggerClassName = cn(
    // `dark:bg-transparent` is load-bearing: the shared trigger carries
    // `dark:bg-input/30`, and an unprefixed `bg-transparent` does not override a
    // dark-variant class in tailwind-merge — they are different groups. Without
    // it the caption renders as a filled pill in dark mode, which is the chip
    // this replaced.
    "h-auto w-auto cursor-pointer justify-end gap-0.5 rounded border-0 bg-transparent dark:bg-transparent px-1 py-0 shadow-none",
    "text-muted-foreground transition-colors hover:text-foreground focus-within:ring-0",
    "[&>span]:flex-none [&>span]:text-[11px] [&>span]:leading-none",
    // The shared trigger pins its chevron to `text-muted-foreground`; inherit
    // instead so the arrow lights up with the label on hover.
    "[&>svg]:size-3 [&>svg]:text-current",
  );

  // Shown wherever the picker is not reachable: a readonly document, and mobile
  // (where editing lives in the keyboard toolbar's drawer, so a second on-canvas
  // control would only compete with it). Informative, not interactive — and it
  // keeps the reserved band from reading as a gap.
  const staticLabel = (
    <div style={bandStyle}>
      <span className="truncate px-1 text-[11px] leading-none text-muted-foreground">
        {currentLabel}
      </span>
    </div>
  );

  if (isReadonly) return staticLabel;

  if (isMobile) {
    // No floating *control* on mobile: the code block's language is edited
    // entirely from the keyboard toolbar's "code language" button, which opens
    // this drawer via the `code-language` menu (see `openCodeLanguageMenu`), so
    // a tappable chip here would only compete with it. The band still shows the
    // read-only label — it is reserved in the layout regardless, and leaving it
    // blank would read as a gap. The drawer itself renders nothing until the
    // menu targets this block.
    return (
      <>
        {staticLabel}
        <Drawer
          open={drawerOpen}
          onOpenChange={(open) => {
            if (!open) closeDrawer();
          }}
          modal={true}
          dismissible={true}
          shouldScaleBackground={false}
        >
          <DrawerContent
            data-editor-overlay
            className="md:h-[min(72vh,560px)] overflow-hidden"
            // Focus the search field as the drawer opens (Radix would otherwise
            // land focus on the first list item), so typing filters immediately
            // and the soft keyboard comes up ready for the query.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              searchInputRef.current?.focus();
            }}
          >
            <div className="mx-auto flex h-full w-full max-w-lg flex-col">
              <DrawerHeader>
                <DrawerTitle>
                  {t("code.selectLanguage", "Select language")}
                </DrawerTitle>
              </DrawerHeader>
              <div className="relative px-3 pb-3">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute start-7 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchInputRef}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t("editor.search", "Search...")}
                  aria-label={t("editor.search", "Search...")}
                  className="ps-12"
                />
              </div>
              {/* A pick list: the check marks the choice and the row stays
                  plain (a radio, not a pressed button, so it takes no fill). */}
              <div
                role="radiogroup"
                aria-label={t("code.selectLanguage", "Select language")}
                className="min-h-0 flex-1 overflow-y-auto border-t border-hairline"
              >
                {filteredLanguages.length > 0 ? (
                  filteredLanguages.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      className="list-row"
                      aria-checked={currentLabel === optionLabel(option)}
                      onClick={() => {
                        handleChange(optionLabel(option));
                        closeDrawer();
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {optionLabel(option)}
                      </span>
                      {currentLabel === optionLabel(option) && (
                        <Check aria-hidden="true" className="text-primary" />
                      )}
                    </button>
                  ))
                ) : (
                  <div className="chrome-text-sm px-4 py-10 text-center text-muted-foreground">
                    {t("common.noResults", "No results")}
                  </div>
                )}
              </div>
            </div>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <div style={bandStyle}>
      <div style={{ pointerEvents: "auto", maxWidth: "100%" }}>
        {/* Non-modal, like every other surface anchored to the canvas (the
            table tools, the image popover): a modal backdrop would swallow the
            press that dismisses it, so clicking away would cost a click before
            the caret could move. The combobox dismisses itself on an outside
            press instead — see the capture-phase handler in ui/combobox.tsx. */}
        <Combobox
          items={items}
          value={currentLabel}
          onValueChange={handleChange}
          modal={false}
        >
          <ComboboxInput
            className={triggerClassName}
            placeholder={t("code.plainText", "Plain Text")}
            aria-label={t("code.selectLanguage", "Select language")}
            title={t("code.selectLanguage", "Select language")}
          />
          <ComboboxContent className="w-44">
            <ComboboxList>
              {(item) => (
                <ComboboxItem key={item} value={item}>
                  {item}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </div>
    </div>
  );
};

/**
 * The table's inline structural controls (TableNode.overlays → "table-tools").
 *
 * A grip anchored to the cell the caret is in, opening a menu of the row/column
 * commands — every one of which is relative to that cell, so they are acted on
 * where they apply. The desktop context menu's "Edit table" opens the same menu.
 *
 * Nothing on a phone: there the keyboard toolbar's table menu carries the
 * identical commands, within reach of a thumb and clear of the soft keyboard, so
 * a second on-canvas surface for them would only compete with it.
 */
const TableToolsOverlay: ComponentType<NodeOverlayProps> = ({
  overlay,
  editor,
  portalContainer,
}) => {
  const data = overlay.data as TableToolsOverlayData | undefined;
  const { open, setOpen } = useTableTools();
  if (!data || isTouchOnlyDevice()) return null;
  return (
    <TableTools
      container={portalContainer}
      shape={data.shape}
      anchor={{
        x: overlay.rect.x,
        y: overlay.rect.y,
        width: overlay.rect.width ?? 0,
        height: overlay.rect.height ?? 0,
      }}
      grid={data.grid}
      open={open}
      onOpenChange={setOpen}
      onInsertRow={(side) => editor.dispatch(TABLE_INSERT_ROW, { side })}
      onDeleteRow={() => editor.dispatch(TABLE_DELETE_ROW, {})}
      onInsertColumn={(side) => editor.dispatch(TABLE_INSERT_COLUMN, { side })}
      onDeleteColumn={() => editor.dispatch(TABLE_DELETE_COLUMN, {})}
      onMoveColumn={(to) => editor.dispatch(TABLE_MOVE_COLUMN, { to })}
      onAlign={(align) => editor.dispatch(TABLE_SET_COLUMN_ALIGN, { align })}
      onSelectRow={() => editor.dispatch(TABLE_SELECT_ROW, {})}
      onSelectColumn={() => editor.dispatch(TABLE_SELECT_COLUMN, {})}
    />
  );
};

const NODE_OVERLAYS: Record<string, ComponentType<NodeOverlayProps>> = {
  "image-upload": ImageUploadOverlay,
  "image-hover": ImageHoverOverlay,
  "link-tooltip": LinkTooltipOverlay,
  "link-edit": LinkEditOverlay,
  [CODE_LANGUAGE_OVERLAY]: CodeLanguageOverlay,
  [TABLE_TOOLS_OVERLAY]: TableToolsOverlay,
};

/**
 * Structural compare of two overlay lists so we only re-render the React tree
 * when `collectOverlays()` actually changes (it runs every state tick).
 */
function nodeOverlaysEqual(a: NodeOverlay[], b: NodeOverlay[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.key !== y.key ||
      x.blockId !== y.blockId ||
      x.rect.x !== y.rect.x ||
      x.rect.y !== y.rect.y ||
      x.rect.width !== y.rect.width ||
      x.rect.height !== y.rect.height ||
      // The serializable payload (e.g. an image's upload status) is part of the
      // descriptor — a change there must re-render the overlay component.
      JSON.stringify(x.data) !== JSON.stringify(y.data)
    ) {
      return false;
    }
  }
  return true;
}

async function downloadImage(url: string, alt?: string): Promise<void> {
  const resolvedUrl = await resolveImageUrl(url);

  const response = await fetch(resolvedUrl);
  const blob = await response.blob();

  const extFromMime = blob.type.split("/")[1]?.split(";")[0];
  const extFromUrl = url.match(/\.([a-zA-Z0-9]+)(?:\?|$)/)?.[1];
  const ext = extFromUrl || extFromMime || "png";
  const baseName = (alt && alt.trim()) || "image";
  const safeName = baseName.replace(/[/\\?%*:|"<>]/g, "-");
  const filename = safeName.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
    ? safeName
    : `${safeName}.${ext}`;

  const bridge = window.TasferBridge;
  if (bridge) {
    const base64 = await blobToBase64(blob);
    const mimeType = blob.type || `image/${ext}`;
    await bridge.files.shareFile(base64, filename, mimeType);
    return;
  }

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objectUrl);
}

async function resolveImageUrl(url: string): Promise<string> {
  const isAlreadyUrl =
    url.startsWith("blob:") ||
    url.startsWith("data:") ||
    url.startsWith("http://") ||
    url.startsWith("https://");
  if (isAlreadyUrl) return url;
  try {
    return await getPlatform().assets.getUrl(url);
  } catch {
    // fall through; fetch will fail with the unresolved ref
    return url;
  }
}

/**
 * The async clipboard API only reliably accepts `image/png` across browsers, so
 * decode anything else through a canvas before writing.
 */
async function blobToPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!png) throw new Error("canvas.toBlob returned null");
    return png;
  } finally {
    bitmap.close();
  }
}

async function copyImageToClipboard(url: string): Promise<void> {
  const resolvedUrl = await resolveImageUrl(url);
  const response = await fetch(resolvedUrl);
  const blob = await response.blob();
  const png = await blobToPngBlob(blob);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// --- Cursor position persistence ---
const CURSOR_STORAGE_KEY = "tasfer:cursor-positions";
const MAX_STORED_PAGES = 50;

interface StoredCursorPosition {
  /** Stable CRDT block id (not an index — survives concurrent edits). */
  block: string;
  offset: number;
  scrollY: number;
  /** Caret Y within the viewport, used to restore without laying out prior blocks. */
  viewportOffsetY?: number;
  /**
   * A caret inside a block's structured content (a table cell),
   * addressed by stable ids. `block` is then its block and `offset` 0 — the
   * fallback when the content it names is gone.
   */
  content?: { anchor: ContentPoint; focus: ContentPoint };
}

function saveCursorPosition(pageId: string, position: StoredCursorPosition) {
  try {
    const raw = localStorage.getItem(CURSOR_STORAGE_KEY);
    const map: Record<string, StoredCursorPosition> = raw
      ? JSON.parse(raw)
      : {};
    map[pageId] = position;

    // Evict oldest entries if over limit
    const keys = Object.keys(map);
    if (keys.length > MAX_STORED_PAGES) {
      for (const key of keys.slice(0, keys.length - MAX_STORED_PAGES)) {
        delete map[key];
      }
    }

    localStorage.setItem(CURSOR_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function loadCursorPosition(pageId: string): StoredCursorPosition | null {
  try {
    const raw = localStorage.getItem(CURSOR_STORAGE_KEY);
    if (!raw) return null;
    const map: Record<string, StoredCursorPosition> = JSON.parse(raw);
    return map[pageId] ?? null;
  } catch {
    return null;
  }
}

interface MountedEditorProps {
  snapshot: Block[];
  /**
   * The op log's frontier when `snapshot` was read (`PageFull.frontier`).
   * Editable mounts need it — see `UseCollaborativeDocOptions.frontier`.
   */
  frontier?: PageFrontier;
  className?: string;
  /** Called when content changes locally (for saving). */
  onContentChange?: (blocks: Block[]) => void;
  /** Callback for all content updates (local and remote) - used for word count, etc. */
  onContentUpdate?: (blocks: Block[]) => void;
  autoFocus?: boolean;
  /** Unique page ID for CRDT sync - if provided, enables live collaboration */
  pageId: string;
  /** Space ID that owns this page - required for P2P sync to use the correct topic */
  spaceId?: string;
  /** Callback when sync state changes */
  onSyncStateChange?: (state: SyncState) => void;
  /** Callback when active users change */
  onAwarenessChange?: (users: CursorUser[]) => void;
  /** Callback when restore function is ready */
  onRestoreReady?: (restoreFn: (blocks: Block[]) => void) => void;
  /**
   * Receives the live editor handle once mounted (and `null` on unmount). Used
   * by the host to expose the editor to debug chrome (the staging DevToolbar's
   * Editor tab). Only the primary, editing instance should wire this — readonly
   * previews leave it unset so they never become the "active" editor.
   */
  onEditorReady?: (editor: AppTasferEditor | null) => void;
  /** When true, editor is read-only - no editing, no CRDT sync, no native bridge updates */
  readonly?: boolean;
  /**
   * Override default canvas padding. Setting a side padding also opts out of
   * the page-width gutter (and `onHorizontalPaddingChange`).
   */
  padding?: Partial<{
    paddingTop: number;
    paddingBottom: number;
    paddingLeft: number;
    paddingRight: number;
  }>;
  /** Override block text styles (e.g. heading font sizes) */
  blockStyleOverrides?: Partial<Record<string, Partial<TextStyle>>> | null;
  /** Override placeholder copy for a specific mounted editor instance */
  placeholderOverrides?: Partial<PlaceholderStyles> | null;
  /** Callback when canvas scroll position changes */
  onScroll?: (scrollY: number) => void;
  /**
   * Reports the editor's current horizontal canvas padding (px), which tracks
   * the wide/narrow width setting and viewport size. The sides differ only when
   * the text keeps clear of a folding phone's crease. Hosts use this to align
   * chrome overlaid on the canvas (e.g. the schedule tag) with the text column.
   * Fired on mount and whenever the padding changes.
   */
  onHorizontalPaddingChange?: (padding: { left: number; right: number }) => void;
  /**
   * How much of the canvas top (px) the host hides once the page scrolls, e.g.
   * a strip tucked under the top bar. The badge for a collaborator further up
   * the page is drawn below it, so its arrow is not cut off.
   */
  peerIndicatorInsetTop?: number;
  /**
   * How far above the screen's bottom edge (px) the badge for a collaborator
   * further down the page should stop, while the canvas reaches that edge.
   * Set it when host chrome sits there: the height a floating bar covers, or
   * 0 when a docked bar already ends the canvas above the home indicator.
   * Left out, the badge clears the home indicator.
   */
  peerIndicatorInsetBottom?: number;
  /**
   * Show only part of the page (e.g. `bodyBlocksWindow()` beside a
   * `TitleEditor`). Must be stable for the editor's lifetime — a module
   * constant or a memo. Omit for the full page.
   */
  viewWindow?: ViewWindow;
  /**
   * A shared doc owned by a {@link PageDocScope} above, for when other surfaces
   * (a `TitleEditor`) edit the same page. Omit to have this editor own its doc.
   */
  collab?: CollaborativeDoc;
}

// Find-in-document highlight colors (host-owned now that the engine paints
// generic decorations rather than knowing about "search"). Active match is
// emphasized; both opt into a scrollbar gutter marker. Colors come from CSS
// variables so they track the theme / dark mode and a rebrand can retint them;
// the historical yellow/orange is the fallback when the vars are absent.
const SEARCH_HIGHLIGHT_FALLBACK = "#facc15";
const SEARCH_HIGHLIGHT_ACTIVE_FALLBACK = "#f97316";
const SEARCH_HIGHLIGHT_OPACITY = 0.35;
const SEARCH_HIGHLIGHT_ACTIVE_OPACITY = 0.5;

/** Read a CSS custom property off the document root, or a fallback (SSR/tests). */
function readRootCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

/** Build the find-decoration list for a set of matches and the active index. */
function searchDecorations(
  matches: readonly FindMatch[],
  activeIndex: number,
): Decoration[] {
  const baseColor = readRootCssVar(
    "--editor-search-highlight",
    SEARCH_HIGHLIGHT_FALLBACK,
  );
  const activeColor = readRootCssVar(
    "--editor-search-highlight-active",
    SEARCH_HIGHLIGHT_ACTIVE_FALLBACK,
  );
  return matches.map((m, i) => {
    const isActive = i === activeIndex;
    return {
      kind: "range",
      range: m.range,
      color: isActive ? activeColor : baseColor,
      opacity: isActive
        ? SEARCH_HIGHLIGHT_ACTIVE_OPACITY
        : SEARCH_HIGHLIGHT_OPACITY,
      gutter: true,
    };
  });
}

/** Decoration layer name for a remote peer's cursor/selection. */
const presenceLayer = (peerId: string) => `presence:${peerId}`;

/**
 * Minimum visualViewport shrink (CSS px) that counts as an open soft keyboard on
 * plain web. Comfortably above transient chrome like the mobile URL bar, so a
 * touch-capable desktop — which never opens a soft keyboard — stays below it and
 * keeps the mobile toolbar hidden.
 */
const MOBILE_WEB_KEYBOARD_MIN_INSET = 120;

interface KeyboardHeightMessage {
  type: "keyboard-height-changed";
  height: number;
  isOpen: boolean;
}

function isKeyboardHeightMessage(data: unknown): data is KeyboardHeightMessage {
  if (typeof data !== "object" || data === null) return false;

  const message = data as Partial<KeyboardHeightMessage>;
  return (
    message.type === "keyboard-height-changed" &&
    typeof message.height === "number" &&
    Number.isFinite(message.height) &&
    message.height >= 0 &&
    typeof message.isOpen === "boolean"
  );
}

// ---------------------------------------------------------------------------
// iOS native keyboard accessory toolbar
// ---------------------------------------------------------------------------
// On iOS the formatting toolbar is a native `inputAccessoryView` (see
// apps/ios/App/App/KeyboardAccessoryView.swift) glued to the keyboard by UIKit,
// instead of the in-webview React {@link MobileKeyboardToolbar} (which Android
// and the web still use). The web side here only mirrors toolbar state to native
// and exposes an action dispatcher the native bar calls back into.

/** True when running inside the native iOS (Capacitor/WKWebView) shell. */
const IS_IOS_NATIVE =
  (
    window as { Capacitor?: { getPlatform?: () => string } }
  ).Capacitor?.getPlatform?.() === "ios";

/** Post a message to the native `KeyboardToolbar` WKScriptMessageHandler. No-op
 * off iOS / when the handler isn't registered. The native accessory consumes the
 * flat `items` (plus a compact `mathRow` in math context) and has no use for the
 * web-only `layout`. */
function postKeyboardToolbar(model: NativeMobileToolbarModel): void {
  (
    window as {
      webkit?: {
        messageHandlers?: {
          KeyboardToolbar?: { postMessage(m: unknown): void };
        };
      };
    }
  ).webkit?.messageHandlers?.KeyboardToolbar?.postMessage(model);
}

/** Tell the native `KeyboardCaretMoved` handler that the editor moved the caret
 * or deleted text with JavaScript. WebKit refreshes the keyboard's suggestion
 * bar only after moves and edits it made itself, so without this a tap or a
 * Backspace back onto an earlier word keeps the old suggestions. No-op off iOS
 * / when the handler isn't registered. */
function postKeyboardCaretMoved(): void {
  (
    window as {
      webkit?: {
        messageHandlers?: {
          KeyboardCaretMoved?: { postMessage(m: unknown): void };
        };
      };
    }
  ).webkit?.messageHandlers?.KeyboardCaretMoved?.postMessage(null);
}

// The accessory enable flag (`postKeyboardAccessoryFocus`) lives in
// `mobileToolbarSuppression.ts`, shared with compact surfaces (TitleEditor)
// that disable the accessory while they hold focus.

/**
 * Whether `el` is a surface that keystrokes are currently going into — a form
 * field or any contenteditable, including another canvas editor's hidden input
 * surface. A focused button or link is not one: it holds focus after a click
 * without consuming typing, so it must not stop the editor from taking focus.
 */
function holdsTypedInput(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA"
  );
}

/**
 * Whether `el` is a sidebar page row, or the title inside one, that should
 * keep focus after opening its page. The docked sidebar works like a file
 * explorer: opening a page leaves focus on its row, so the arrow keys keep
 * walking the tree, and a click in the canvas is what brings typing into the
 * editor. If the editor took focus on every opened page, the arrow after a
 * click would move the caret instead. In the mobile drawer a tap is not
 * conceded to — the drawer closes on navigation and the editor is what is
 * left — but a row reached with the keyboard is, wherever it sits.
 */
function isFocusedPageRow(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const row = el.closest("[data-page-row]");
  if (!row) return false;
  return (
    el.matches(":focus-visible") ||
    row.closest('[data-page-tree="docked"]') !== null
  );
}

/**
 * Public mount component. Keys the collaborative wrapper per page (or read-only
 * mode) so a page switch tears the doc + editor down and rebuilds them for the
 * new page — the `key` is how we recreate them, replacing the old in-effect
 * teardown/rebuild.
 */
export function MountedEditor(props: MountedEditorProps) {
  const key = `${props.pageId}::${props.readonly ? "ro" : "rw"}`;
  if (props.collab) {
    return <PageEditor key={key} {...props} collab={props.collab} />;
  }
  return <CollaborativeEditor key={key} {...props} />;
}

/**
 * Owns one page's shared {@link Doc} (as {@link CollaborativeEditor} does) and
 * hands it to `children`, so several surfaces — a `TitleEditor` and a windowed
 * `MountedEditor` passed `collab` — edit one page with sync wired once. The
 * surfaces render inside it, so they are torn down before the doc. Key it per
 * page, so a page switch builds a fresh doc.
 */
export function PageDocScope({
  children,
  ...options
}: UseCollaborativeDocOptions & {
  children: (collab: CollaborativeDoc) => ReactNode;
}) {
  const collab = useCollaborativeDoc(options);
  return <>{children(collab)}</>;
}

/**
 * Owns the page's shared {@link Doc} and all its collaboration/persistence via
 * {@link useCollaborativeDoc} — hoisted ABOVE the editor — then renders the body
 * {@link PageEditor} as a view over it. Keeping doc ownership a level up means the
 * editor (a child) is always torn down before the doc, and lets other surfaces
 * (a live title/preview) attach to the same doc with sync wired exactly once.
 */
function CollaborativeEditor(props: MountedEditorProps) {
  const collab = useCollaborativeDoc({
    pageId: props.pageId,
    spaceId: props.spaceId,
    snapshot: props.snapshot,
    frontier: props.frontier,
    readonly: props.readonly ?? false,
    onSyncStateChange: props.onSyncStateChange,
  });
  return <PageEditor {...props} collab={collab} />;
}

interface PageEditorProps extends MountedEditorProps {
  /** The shared doc + collaboration handles this editor is a view over. */
  collab: CollaborativeDoc;
}

/**
 * PageEditor — the full-page WYSIWYG editor: the app's core editing experience
 * over an entire document. It renders and edits the shared `Doc` (owned by
 * {@link useCollaborativeDoc} above it) through the shared {@link useEditorCore}
 * mount — the same core the compact {@link TitleEditor} uses — and owns the page
 * chrome: presence rendering, the mobile + native toolbars, context menu, find
 * bar, node/mark overlays, and cursor persistence.
 */
function PageEditor({
  collab,
  className = "",
  onContentChange,
  onContentUpdate,
  autoFocus = false,
  pageId,
  onAwarenessChange,
  onRestoreReady,
  onEditorReady,
  readonly = false,
  padding,
  blockStyleOverrides,
  placeholderOverrides,
  onScroll,
  onHorizontalPaddingChange,
  peerIndicatorInsetTop = 0,
  peerIndicatorInsetBottom,
  viewWindow,
}: PageEditorProps) {
  const { setOnOpenFind, setIsFindOpen, fontStyle, editorWidth, density } =
    usePageSettings();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const mountedRef = useRef<MountedEditorInstance | null>(null);
  // The shared doc is owned above us by useCollaborativeDoc; we're a view over it.
  const doc = collab.doc;
  const onScrollRef = useRef(onScroll);
  // Latest selected font family, read at mount time without making it a mount
  // dependency (changing it re-themes via setTheme below, not a full re-mount).
  const fontStyleRef = useRef(fontStyle);
  fontStyleRef.current = fontStyle;
  onScrollRef.current = onScroll;
  const onHorizontalPaddingChangeRef = useRef(onHorizontalPaddingChange);
  onHorizontalPaddingChangeRef.current = onHorizontalPaddingChange;
  const onContentChangeRef = useRef(onContentChange);
  onContentChangeRef.current = onContentChange;
  const onContentUpdateRef = useRef(onContentUpdate);
  onContentUpdateRef.current = onContentUpdate;
  const [contextMenuState, setContextMenuState] = useState<{
    x: number;
    y: number;
    hasSelection: boolean;
    hoveredItemId?: string | null;
    openedByTouch: boolean;
  } | null>(null);
  /** Whether the last press on the page was a finger: it decides the menu's side. */
  const lastPressWasTouchRef = useRef(false);

  // Spelling: the layer's handle (context-menu builder + footer), and the
  // spelling group at the top of the open web menu. The group starts with a
  // "Looking up…" row and is swapped when suggestions land; the token drops a
  // late result for a menu that has since closed or reopened elsewhere.
  const spellLayerRef = useRef<SpellcheckLayerHandle | null>(null);
  const [spellMenuGroup, setSpellMenuGroup] = useState<
    ContextMenuItem[] | null
  >(null);
  const spellMenuTokenRef = useRef(0);

  // The matrix editor surface (dialog on desktop, drawer on touch): null while
  // closed, else the live dimensions of the grid the caret sits in. Both the
  // context menu's "Edit matrix" and the mobile toolbar's matrix button open it;
  // its steppers resize the grid in place, and the stored dimensions are refreshed
  // from the caret after each edit so the preview mirrors the real matrix.
  const [matrixEditor, setMatrixEditor] = useState<{
    rows: number;
    cols: number;
  } | null>(null);

  // Open the matrix editor from the current caret's grid, or no-op when the caret
  // is not in one. Shared by the toolbar action and the context-menu item.
  const openMatrixEditor = useCallback(() => {
    const editor = mountedRef.current?.editor;
    if (editor) enterHeldFormulaMatrix(editor);
    const ctx = editor ? matrixContextForCaret(editor) : null;
    if (ctx) setMatrixEditor({ rows: ctx.rows, cols: ctx.cols });
  }, []);

  // Resize the caret's grid, then re-read its dimensions so the surface reflects
  // the applied (and clamped) size.
  const handleMatrixResize = useCallback((rows: number, cols: number) => {
    const editor = mountedRef.current?.editor;
    if (!editor) return;
    applyMatrixResize(editor, rows, cols);
    const ctx = matrixContextForCaret(editor);
    setMatrixEditor(ctx ? { rows: ctx.rows, cols: ctx.cols } : { rows, cols });
  }, []);

  // The mount effect registers OPEN_LINK once (it runs on `editor` alone), while
  // the opener's identity changes with the UI language — so the handler reads it
  // through a ref rather than capturing the mount-time closure.
  const openExternalUrl = useOpenExternalUrl();
  const openExternalUrlRef = useRef(openExternalUrl);
  useEffect(() => {
    openExternalUrlRef.current = openExternalUrl;
  }, [openExternalUrl]);

  const closeMatrixEditor = useCallback(() => {
    setMatrixEditor(null);
    // Restore the caret on desktop; on touch this would re-raise the soft keyboard
    // right after dismissing the drawer, so leave focus where the drawer left it.
    if (!isTouchOnlyDevice()) mountedRef.current?.editor.focus();
  }, []);

  // Whether the table's on-canvas menu is open (pointer devices; on touch the
  // keyboard toolbar carries those commands instead). Host state rather than the
  // engine's `activeMenu`, because this menu is host chrome with its own
  // lifecycle: an outside press dismisses the popover, and the context menu
  // re-opens it — the engine has no part in either.
  const [tableToolsOpen, setTableToolsOpen] = useState(false);

  // The context menu's "Edit table" opens the grip's menu rather than a surface
  // of its own — one menu for the grid, two ways in.
  const openTableEditor = useCallback(() => {
    setTableToolsOpen(true);
  }, []);

  const tableTools = useMemo(
    () => ({ open: tableToolsOpen, setOpen: setTableToolsOpen }),
    [tableToolsOpen],
  );

  // True while a text-input popover (image upload/edit or link edit) is open, so
  // the editor enters "suspended" mode and the canvas stops capturing input. These
  // popovers now render via the node/mark overlay registry; this mirror is just
  // the suspended-mode signal, derived from the engine's active menu.
  const [modalPopoverOpen, setModalPopoverOpen] = useState(false);

  // Whether the mobile cursor-drag magnifier is showing. Bracketed by the
  // engine's CURSOR_DRAG_START/END actions; the loupe anchors its body to the
  // caret (resolving live coords itself) and reads the latest finger geometry
  // below for the pointer aim + fingertip clearance.
  const [magnifierActive, setMagnifierActive] = useState(false);
  const latestTouchRef = useRef<CursorDragInfo>({
    touchX: 0,
    touchY: 0,
    touchRadiusX: 0,
    touchRadiusY: 0,
  });

  // Node-declared overlay slots (engine, framework-free) collected each state
  // tick and rendered via NODE_OVERLAYS. The ref dedupes equivalent collections
  // so an unchanged set doesn't churn the React tree.
  const [nodeOverlays, setNodeOverlays] = useState<NodeOverlay[]>([]);
  const lastNodeOverlaysRef = useRef<NodeOverlay[]>([]);

  // Find bar state
  const [findBarOpen, setFindBarOpen] = useState(false);
  const findBarOpenRef = useRef(false);
  findBarOpenRef.current = findBarOpen;
  const [findSearchText, setFindSearchText] = useState("");
  const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
  const [findActiveIndex, setFindActiveIndex] = useState(0);

  // Register find callback for PageSettings drawer
  useEffect(() => {
    setOnOpenFind(() => setFindBarOpen(true));
    return () => setOnOpenFind(null);
  }, [setOnOpenFind]);

  // Phone: the find bar rides the keyboard, so the page's bottom bar and the
  // formatting toolbar step aside while it is open.
  const { isMobile: isPhoneLayout } = useMobileLayout();
  useEffect(() => {
    if (!findBarOpen) return;
    setIsFindOpen(true);
    return () => setIsFindOpen(false);
  }, [findBarOpen, setIsFindOpen]);
  // What the phone find bar covers at the bottom of the page: the keyboard
  // under it (which the editor's own keyboard inset misses on the web, where
  // it only counts a keyboard the editor raised), or null while the bar is not
  // docked there.
  const [findBarKeyboardInset, setFindBarKeyboardInset] = useState<
    number | null
  >(null);

  const lastContextMenuStateRef = useRef<typeof contextMenuState>(null);
  // Spinner overlay: hidden once we've confirmed local storage state (ops
  // loaded or snapshot has content). Keyed by pageId rather than a boolean so
  // a page switch hides the canvas on the very first render (a boolean reset
  // in the mount effect lands one render too late, flashing the previous
  // page's content) and so a stale reveal from a previous page's pending
  // rAF/ops-load can't dismiss the new page's overlay.
  const [readyPageId, setReadyPageId] = useState<string | null>(null);
  const isContentReady = readyPageId === pageId;

  // Mobile keyboard toolbar state (updated on every editor state change)
  const [mobileToolbar, setMobileToolbar] = useState({
    canUndo: false,
    canRedo: false,
    isBold: false,
    isItalic: false,
    isCode: false,
    isMath: false,
    canOpenMathCommands: false,
    table: null as MobileToolbarTableContext | null,
    isStrikethrough: false,
    blockType: "paragraph" as MobileToolbarBlockType,
    codeLanguage: "",
    listIndent: 0,
    todoChecked: false,
    math: null as MobileToolbarMathContext | null,
    linkActive: false,
    canCreateLink: false,
    canRepositionImage: false,
    caretTouchesMark: false,
    repositioningImage: false,
  });

  // The soft-keyboard inset (CSS px) the editor's viewport height is reduced by,
  // so the canvas — caret, bottom peer chrome — stays above the keyboard. Both
  // mobile WebViews now keep their FULL height when the keyboard opens (Android is
  // edge-to-edge; iOS runs Capacitor Keyboard `resize: "none"`), so the inset is
  // reported per platform: Android posts it from MainActivity; iOS derives it from
  // visualViewport (effect below). Zero on desktop and whenever the keyboard is
  // closed.
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Only what the keyboard really covers of this editor comes off its height
  // (see the wrapper's height below).
  useRoomBelow(wrapperRef, keyboardHeight > 0 || findBarKeyboardInset !== null);

  // Whether the soft keyboard is currently open; drives the mobile toolbar's
  // visibility. Owned per platform by the effects below.
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Another surface (e.g. a focused TitleEditor — a plain input-like field with
  // no block formatting) can claim the keyboard and suppress this editor's
  // formatting toolbar; the keyboard-open signals above are keyboard-scoped,
  // not surface-scoped, so without this the body's bar rides a keyboard that
  // another editor raised (rename dialog, calendar draft sheet).
  const [toolbarSuppressed, setToolbarSuppressed] = useState(
    isFormattingToolbarSuppressed,
  );
  useEffect(
    () =>
      onFormattingToolbarSuppressionChange(() =>
        setToolbarSuppressed(isFormattingToolbarSuppressed()),
      ),
    [],
  );

  // Whether the soft keyboard is currently open. This — not editor focus — drives
  // the mobile toolbar so it rides the keyboard: it appears when
  // the keyboard opens and disappears the instant it closes, including external
  // dismissals (Android back button, iOS swipe-down) that leave the editor still
  // logically focused. The signal source differs per platform; see the effects
  // below. Once a native source reports, the visualViewport fallback is ignored.
  const hasNativeKeyboardRef = useRef(false);

  // Whether the editor surface currently holds focus. On plain web this gates the
  // visualViewport keyboard check so the editor's toolbar never reacts to a soft
  // keyboard raised by some unrelated input.
  const editorFocusedRef = useRef(false);
  // Re-run the web visualViewport keyboard check on demand. Focus arrives before
  // the keyboard finishes animating in, so a resize event may already be open by
  // the time we focus; calling this on focus re-evaluates the current viewport.
  const syncWebKeyboardRef = useRef<(() => void) | null>(null);

  // Native shells post the IME inset with both the height for positioning and an
  // isOpen flag so position and visibility stay in lockstep. Android: MainActivity
  // posts it (resize:"native" is a no-op on the edge-to-edge WebView). iOS:
  // TasferViewController posts it from UIKit's keyboard frame, because under
  // Capacitor Keyboard resize:"none" the WKWebView keeps its full height and
  // visualViewport never shrinks — so there is no viewport-derived signal there.
  useEffect(() => {
    const handleKeyboardHeight = (event: MessageEvent) => {
      if (event.source !== window || !isKeyboardHeightMessage(event.data)) {
        return;
      }

      hasNativeKeyboardRef.current = true;
      setKeyboardHeight(event.data.isOpen ? event.data.height : 0);
      // The IME inset and toolbar visibility stay in lockstep: the bar shows only
      // while the keyboard is open, and an external dismissal (back button) that
      // leaves the editor focused still hides it.
      setKeyboardOpen(event.data.isOpen);
    };

    window.addEventListener("message", handleKeyboardHeight);
    return () => window.removeEventListener("message", handleKeyboardHeight);
  }, []);

  // Web (mobile and desktop): the only reliable cross-browser signal that a soft
  // keyboard is actually on screen is visualViewport shrinking. Desktop browsers
  // never shrink it on focus — even touch-capable ones (touchscreen laptops,
  // device-emulation) that report `maxTouchPoints > 0` — so this is what keeps
  // the mobile toolbar off the desktop. Skipped on iOS native (its WebView resize
  // keeps the viewport full, so focus is the signal there) and once a native
  // source reports (Android), whose IME message takes precedence.
  useEffect(() => {
    if (IS_IOS_NATIVE) return;
    const vv = window.visualViewport;
    if (!vv) return;
    // Edge-to-edge Android Chrome under-reports the keyboard: with the IME open,
    // the visualViewport shrink (and the VirtualKeyboard API rect alike) is
    // short by exactly the gesture-nav bar, and `env(safe-area-inset-bottom)`
    // reads 0 at that same moment (measured on a Pixel 10 Pro: 946px IME inset,
    // 883px viewport shrink, 63px nav bar). The nav-bar height is observable
    // only while the keyboard is closed, so probe it then and fold the captured
    // value into the open inset. iOS Safari's shrink already spans the full
    // keyboard, hence the Android gate.
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;" +
      "padding-bottom:var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px));";
    document.body.appendChild(probe);
    let closedSafeAreaBottom = 0;
    // Chrome on iOS resizes the window itself to the area above the keyboard
    // (measured on an iPhone: innerHeight, clientHeight and visualViewport
    // height all 392 with the keyboard up), so "visible area shorter than the
    // window" reads 0 there. Compare against the tallest window seen at this
    // width instead. iOS only: on desktop a window dragged smaller would look
    // the same as a keyboard.
    const trackFullHeight = isIOS();
    // With the keyboard up, Chrome on iOS keeps a thin address strip above it
    // and the resized window runs underneath that strip, so `bottom: 0` hides
    // the lower edge of the toolbar. Nothing reports the strip (the safe-area
    // inset reads 0), so lift by a fixed amount, tuned by eye on an iPhone 17
    // Pro.
    const chromeIOSStripOverlap =
      trackFullHeight && /CriOS/.test(navigator.userAgent) ? 13 : 0;
    let fullHeight = 0;
    let fullHeightWidth = 0;
    const sync = () => {
      if (hasNativeKeyboardRef.current) return;
      const overlap = readWebKeyboardOverlap(vv);
      const { inset } = overlap;
      let { shrink } = overlap;
      if (trackFullHeight) {
        if (window.innerWidth !== fullHeightWidth) {
          fullHeightWidth = window.innerWidth;
          fullHeight = 0;
        }
        fullHeight = Math.max(fullHeight, overlap.layoutHeight);
        shrink = fullHeight - vv.height;
      }
      // shrink <= 0 means no keyboard overlays the viewport at all — the only
      // state where the nav-bar inset is visible to CSS. Not `!open`: an IME
      // raised by a non-editor input keeps `open` false while already zeroing
      // the env value.
      if (shrink <= 0) {
        closedSafeAreaBottom =
          parseFloat(getComputedStyle(probe).paddingBottom) || 0;
      }
      const open =
        editorFocusedRef.current && shrink > MOBILE_WEB_KEYBOARD_MIN_INSET;
      setKeyboardOpen(open);
      // Browsers that overlay the keyboard on the layout viewport (iOS Safari,
      // edge-to-edge Android Chrome) leave `position: fixed` elements behind
      // it, so the toolbar and canvas must yield this inset, same as the
      // native-message path. Browsers that resize the layout viewport instead
      // report ~0 here and `bottom: 0` is already right. Rounded because
      // vv.height is fractional; the `open` gate keeps over-scroll
      // rubber-banding and desktop viewports at 0. `open` reads the shrink and
      // the offset reads the inset: once iOS slides the page up to reveal the
      // caret the inset falls (to 0 at a full slide) while the keyboard is
      // still up, so gating on it would hide the toolbar. Shared with
      // useKeyboardInset's web fallback.
      // The strip only overlaps once Chrome has resized the window (inset 0).
      const stripOverlap = inset < 1 ? chromeIOSStripOverlap : 0;
      setKeyboardHeight(
        open
          ? Math.round(
              inset + stripOverlap + (isAndroid() ? closedSafeAreaBottom : 0),
            )
          : 0,
      );
    };
    sync();
    syncWebKeyboardRef.current = sync;
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    // The page slide also scrolls the window; listen there too so the offset
    // never keeps a pre-slide value.
    window.addEventListener("scroll", sync, { passive: true });
    // Chrome on iOS shrinks visualViewport first and resizes the window a
    // moment later, with no second visualViewport event; without this the
    // toolbar keeps the in-between offset and floats above the keyboard.
    window.addEventListener("resize", sync);
    return () => {
      syncWebKeyboardRef.current = null;
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      probe.remove();
    };
  }, []);

  // iOS native keyboard height comes from the TasferViewController message
  // handled above, NOT visualViewport: under Capacitor Keyboard `resize: "none"`
  // (see capacitor.config) the WKWebView keeps its full height when the keyboard
  // opens and visualViewport never shrinks, so a viewport-derived inset would
  // read 0 (or a negative rubber-band value on scroll) and leave the canvas and
  // the bottom fixed overlays behind the keyboard. Deliberately NOT
  // resize:"native": that shrank the whole document on every keyboard toggle,
  // reflowing the app layout and repainting every viewport-sized canvas.
  // keyboardOpen is still driven by focus (above/below), and the native inset
  // message keeps it in lockstep with the actual keyboard.

  // Self-heal images that failed while offline. Connectivity is a platform
  // concern, so the `online` reset lives in the host: drop every parked failure
  // (the editor caps automatic retries, so a sustained outage parks them) and
  // force a repaint, which re-attempts each broken image's load from scratch.
  useEffect(() => {
    const handleOnline = () => {
      clearFailedImageCache();
      mountedRef.current?.editor.view.updateViewport({});
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, []);

  const dismissMobileKeyboard = useCallback(() => {
    setKeyboardHeight(0);
    mountedRef.current?.editor?.blur();

    // Dismissing the keyboard via a toolbar tap makes the browser dispatch a
    // synthetic "ghost" click ~300ms later. It lands on the editor canvas, which
    // the engine treats as a request to focus — re-opening the keyboard we just
    // dismissed. Swallow that single click in the capture phase before it can
    // reach the canvas's listener. This is a host keyboard concern, so it lives
    // here rather than inside the host-agnostic editor engine.
    let timer = 0;
    const cleanup = () => {
      window.removeEventListener("click", swallowGhostClick, true);
      window.clearTimeout(timer);
    };
    const swallowGhostClick = (event: MouseEvent) => {
      if ((event.target as HTMLElement | null)?.tagName === "CANVAS") {
        event.stopPropagation();
      }
      cleanup();
    };
    timer = window.setTimeout(cleanup, 700);
    window.addEventListener("click", swallowGhostClick, true);
  }, []);

  const handleMobileToolbarAction = useCallback(
    (action: MobileToolbarAction) => {
      const editor = mountedRef.current?.editor;
      if (!editor) return;

      switch (action.type) {
        case "undo":
          editor.undo();
          break;
        case "redo":
          editor.redo();
          break;
        case "toggle-bold":
          editor.change((change) => change.setMark("strong"));
          break;
        case "toggle-italic":
          editor.change((change) => change.setMark("emphasis"));
          break;
        case "toggle-code":
          editor.change((change) => change.setMark("code"));
          break;
        case "toggle-math":
          // With a selection the chosen text becomes the chip's LaTeX; with an
          // empty caret this puts an empty formula box there, caret inside.
          editor.change((change) => change.setMark("math"));
          editor.focus();
          break;
        case "open-math-commands": {
          // Types a literal `/` — the element-name trigger. `\` stays the LaTeX
          // trigger for hardware keyboards, but the toolbar button offers `/`:
          // it reads as "insert a math element", searches localized names, and
          // is what the row's chips then filter on as you keep typing.
          const tree = activeTreeMath(editor);
          if (tree) {
            editor.dispatch(TEXT_INPUT, {
              text: "/",
              blockIndex: 0,
              textIndex: tree.sourceOffset,
            });
            editor.change((change) => change.insertText("/"));
            editor.focus();
            break;
          }
          const range = editor.state.selection.range;
          if (
            !range ||
            typeof range !== "object" ||
            !("offset" in range) ||
            !editor.state.selection.empty
          ) {
            break;
          }

          const block = editor.query.block(range);
          const caretOffset = range.offset ?? 0;
          // Inserting the trigger at either chip edge joins the chip via
          // MathNode's edge-join observer, so both edges open the menu.
          const insideInlineMath =
            block != null &&
            inlineMathChipAt(editor.query.marks, block.id, caretOffset) !==
              undefined;
          if (block?.type !== "math" && !insideInlineMath) break;

          // Match a typed `/`: notify command-menu observers before the edit
          // commits, then let the normal insertion pipeline update the equation
          // and trigger a subscription tick that opens the palette.
          editor.dispatch(TEXT_INPUT, {
            text: "/",
            blockIndex: 0,
            textIndex: caretOffset,
          });
          editor.change((change) => change.insertText("/"));
          editor.focus();
          break;
        }
        case "insert-math-command": {
          // Tapping a chip in the contextual math row. Mirror the `\` menu's
          // insert: when a `\command` is being typed, replace it; otherwise drop
          // the construct at the caret. Either way leave the caret in the first
          // `{}` slot. Works in both math contexts the row shows in: a block
          // equation, or an inline chip (its LaTeX lives in the block text, so
          // the offsets below are block-relative either way).
          const tree = activeTreeMath(editor);
          if (tree) {
            const insertion = mathCommandInsertion(
              action.latex,
              tree.source[tree.sourceOffset] ?? "",
            );
            // Pass the trigger that opened the run so the construct replaces
            // the typed `/query` (or `\query`) instead of landing after it.
            editor.dispatch(INSERT_MATH_COMMAND, {
              text: insertion.text,
              caretOffset: insertion.caretOffset,
              trigger: activeTreeMathCommandRun(tree)?.trigger,
            });
            editor.focus();
            break;
          }
          const range = editor.state.selection.range;
          if (
            !range ||
            typeof range !== "object" ||
            !("offset" in range) ||
            !editor.state.selection.empty
          ) {
            break;
          }
          const block = editor.query.block(range);
          if (!block) break;
          const caretOffset = range.offset ?? 0;
          if (block.type === "math") {
            const insertion = mathCommandInsertion(
              action.latex,
              block.text[caretOffset] ?? "",
            );
            editor.dispatch(INSERT_MATH_COMMAND, {
              text: insertion.text,
              caretOffset: insertion.caretOffset,
              trigger: activeBlockMathCommand(block.text, caretOffset)?.trigger,
            });
            editor.focus();
            break;
          }
          // The inline chip the caret rests in or abuts (either edge counts).
          // Display equations returned above through the structural action.
          const chip = inlineMathChipAt(
            editor.query.marks,
            block.id,
            caretOffset,
          );
          if (!chip) break;
          const active = activeBlockMathCommand(block.text, caretOffset);
          // The formula character right after the insertion point — the rest
          // of the block for an equation, but only up to the chip's end for
          // inline math (text past the chip is prose, which can't fuse with a
          // command). A letter there needs a separator space or committing
          // `\pi` in `a\pi|a` leaves the fused unknown `\pia`;
          // `mathCommandInsertion` appends it.
          const following =
            caretOffset < chip.to ? (block.text[caretOffset] ?? "") : "";
          const insertion = mathCommandInsertion(action.latex, following);
          editor.change((change) => {
            if (active) {
              change.insertText(insertion.text, {
                from: { block: block.id, offset: active.triggerIndex },
                to: { block: block.id, offset: caretOffset },
              });
            } else {
              change.insertText(insertion.text);
            }
            // Dropping a construct at a chip's edge (a single-char chip has no
            // interior caret stop, so the construct lands just outside the math
            // mark — raw LaTeX abutting the chip) leaves it unmarked. Re-mark the
            // chip's full grown extent so the construct joins it into one
            // formula. Idempotent for an interior drop already inside the mark.
            if (chip) {
              const delta = active
                ? insertion.text.length - (caretOffset - active.triggerIndex)
                : insertion.text.length;
              change.setMark("math", {
                active: true,
                range: {
                  from: { block: block.id, offset: chip.from },
                  to: { block: block.id, offset: chip.to + delta },
                },
              });
            }
            const caretBase = active ? active.triggerIndex : caretOffset;
            change.select({
              block: block.id,
              offset: caretBase + insertion.caretOffset,
            });
          });
          editor.focus();
          break;
        }
        case "toggle-strikethrough":
          editor.change((change) => change.setMark("strike"));
          break;
        case "set-block":
          editor.change((change) =>
            change.setBlock({ type: action.blockType as never }),
          );
          break;
        case "caret-left":
          // Pure caret step (the engine's left-arrow primitive). In math it snaps
          // over a whole construct and out to its edge — how you leave a `\dot`,
          // a script slot or a fraction when the soft keyboard has no arrow keys.
          editor.dispatch(MOVE_CURSOR_LEFT);
          editor.focus();
          break;
        case "caret-right":
          editor.dispatch(MOVE_CURSOR_RIGHT);
          editor.focus();
          break;
        case "indent-list":
          editor.dispatch(INDENT_LIST_ITEM);
          editor.focus();
          break;
        case "outdent-list":
          editor.dispatch(OUTDENT_LIST_ITEM);
          editor.focus();
          break;
        case "indent-code":
          // Indent the caret's line(s) in a code block (the soft-keyboard
          // counterpart to Tab). Line-based, like the list indent above.
          editor.dispatch(INDENT_CODE);
          editor.focus();
          break;
        case "outdent-code":
          editor.dispatch(OUTDENT_CODE);
          editor.focus();
          break;
        case "toggle-todo": {
          const block = editor.query.block();
          if (block?.type !== "todo_list") break;
          const checked = Boolean(block.attrs.checked);
          editor.change((change) =>
            change.setBlock({ checked: !checked }, { block: block.id }),
          );
          editor.focus();
          break;
        }
        case "edit-code": {
          // Open the code block's language picker as a drawer/sheet — the
          // in-webview counterpart to the floating language chip. Rendered on
          // mobile by the TasferCodeNode "code-language" overlay.
          const block = editor.query.block();
          if (block?.type !== "code") break;
          openCodeLanguageMenu(editor, block.id);
          break;
        }
        case "edit-link": {
          // The drawer's link control. Edit the link under the caret/selection
          // when one exists; otherwise turn the current text selection into a new
          // link. Mirrors the native accessory's link button
          // (handleFormatButtonClick). Rendered as a drawer on mobile by the
          // TasferLinkMark "link-edit" overlay.
          openLinkMenuForSelection(editor, 0, 0);
          break;
        }
        case "edit-image": {
          // Open the settings drawer for the selected image (replace/remove),
          // rendered on mobile by the TasferImageNode "image-upload" overlay.
          const block = editor.query.block();
          if (block?.type !== "image") break;
          openImageUploadMenu(editor, block.id, 0, 0);
          break;
        }
        case "reposition-image": {
          // Enter the mode on the selected image — the engine resolves which
          // block that is, since the toolbar has no hit-tested rect to name one
          // by. From here the pinned on-canvas chrome carries Done/Cancel.
          editor.dispatch(ENTER_IMAGE_REPOSITION, {});
          break;
        }
        case "open-matrix-editor":
          openMatrixEditor();
          break;
        // The table's structural commands, dispatched straight at the caret's
        // cell — the same actions the desktop table menu fires. The toolbar's
        // table menu is where they live on touch.
        case "table-insert-row":
          editor.dispatch(TABLE_INSERT_ROW, { side: action.side });
          break;
        case "table-delete-row":
          editor.dispatch(TABLE_DELETE_ROW, {});
          break;
        case "table-insert-column":
          editor.dispatch(TABLE_INSERT_COLUMN, { side: action.side });
          break;
        case "table-delete-column":
          editor.dispatch(TABLE_DELETE_COLUMN, {});
          break;
        case "table-move-column":
          editor.dispatch(TABLE_MOVE_COLUMN, { to: action.to });
          break;
        case "table-align":
          editor.dispatch(TABLE_SET_COLUMN_ALIGN, { align: action.align });
          break;
        case "table-select-row":
          editor.dispatch(TABLE_SELECT_ROW, {});
          break;
        case "table-select-column":
          editor.dispatch(TABLE_SELECT_COLUMN, {});
          break;
        case "dismiss":
          dismissMobileKeyboard();
          break;
      }
    },
    [dismissMobileKeyboard, openMatrixEditor],
  );

  useEffect(() => {
    if (!IS_IOS_NATIVE) return;
    const win = window as unknown as {
      __tasferKeyboardAction?: (action: MobileToolbarAction) => void;
    };
    win.__tasferKeyboardAction = handleMobileToolbarAction;
    return () => {
      delete win.__tasferKeyboardAction;
    };
  }, [handleMobileToolbarAction]);

  // Push the selected font family (serif/sans page setting) into the live
  // editor as a theme change — no full re-mount, no module global.
  useEffect(() => {
    mountedRef.current?.editor.setTheme({
      fontFamily: fontStyleToFamily(fontStyle),
    });
  }, [fontStyle]);

  // Track current toolbar icon type
  const currentIconTypeRef = useRef<"link" | "image" | "format" | "none">(
    "format",
  );

  // Tracks remote peers' full presence (caret/selection + identity); the editor
  // renders decorations from this. We keep the whole presence (not just the user)
  // so a name collision among peers can re-derive every peer's cursor label, not
  // only the one that just updated. Fed by the awareness channel from the hook.
  const remotePresenceRef = useRef<Map<string, CursorPresence>>(new Map());

  // This tab's identity + color, read from the hook that owns the room. Held in a
  // ref so the presence handlers and awareness broadcast read the latest without
  // re-running the mount effect.
  const localUserRef = useRef(collab.localUser);
  localUserRef.current = collab.localUser;

  // ── Mount via the shared EditorCore ──────────────────────────────────────
  // The shared CRDT `doc` (owned by useCollaborativeDoc above us) is the single
  // source of truth; we pass it in so this surface is a view over it. useEditorCore
  // (wrapping `useEditor`) owns the editor lifecycle and mounts the canvas into
  // `containerRef`. The doc outlives the editor: as our parent, the hook tears the
  // doc down only after this child editor has unmounted.
  const { containerRef, editor } = useEditorCore({
    doc,
    schema: appSchema,
    window: viewWindow,
    editable: !readonly,
    // Desktop squiggles come from our own checker (SpellcheckLayer); the
    // browser's spellcheck/autocorrect on the hidden input would waste CPU on
    // marks nobody sees and could rewrite words we flag. Phones keep it: the
    // OS keyboard's suggestion strip depends on it.
    nativeAutocomplete: isTouchDevice(),
    pageId,
    padding,
    blockStyleOverrides,
    placeholderOverrides,
    // Shared strings, base theme (CSS `--editor-*` tokens + font registry + node
    // strings), and live dark-mode/font re-theming all come from useEditorCore.
    // The only body-specific bit is the selected serif/sans family, passed as a
    // theme override; it also updates live via the setTheme effect below.
    theme: { fontFamily: fontStyleToFamily(fontStyleRef.current) },
  });

  // Keep the off-screen peer indicators clear of the platform safe area (notch,
  // home indicator). Reading env(safe-area-inset-*) is a host concern; we feed
  // the measured pixels into the indicator's themeable insets so the engine
  // never needs to know what a safe area is. Re-applied on mount and whenever
  // the insets change (orientation, etc.).
  //
  // The TOP inset is deliberately NOT fed here: the app header (`.appHeader`)
  // already reserves `safe-area-inset-top` in its own height and sits above the
  // editor in flow, so the canvas top is already below the status bar/notch.
  // Passing safeArea.top would double-count it and push the top ("above")
  // indicator visibly down the viewport (most obvious on mobile). The bottom and
  // leading edges get their insets because the canvas does reach the screen
  // bottom (home indicator) and leading edge.
  //
  // What does go into the top inset is `peerIndicatorInsetTop`: canvas the host
  // itself hides at the top (the phone page tucks a strip under the top bar).
  //
  // The bottom inset only applies while the canvas reaches the screen bottom.
  // With the keyboard up, or the find bar docked, the canvas already stops
  // above them (see the wrapper's height below), so the home-indicator gap
  // would only float the badge that much too high.
  const safeArea = useSafeAreaInsets();
  const canvasReachesScreenBottom =
    keyboardHeight === 0 && !keyboardOpen && findBarKeyboardInset === null;
  const indicatorInsetBottom = canvasReachesScreenBottom
    ? (peerIndicatorInsetBottom ?? safeArea.bottom)
    : 0;
  useEffect(() => {
    editor?.setTheme({
      styles: {
        remoteCursor: {
          outOfViewIndicator: {
            insetTop: peerIndicatorInsetTop,
            insetBottom: indicatorInsetBottom,
            insetInlineStart: safeArea.left,
          },
        },
      },
    });
  }, [editor, indicatorInsetBottom, safeArea.left, peerIndicatorInsetTop]);

  // Push the selected editor width (wide/narrow page setting) into the live
  // editor as canvas padding. The canvas is headless (no CSS max-width), so a
  // "narrow" reading column is expressed as symmetric horizontal padding
  // computed from the measured canvas width, recomputed on resize. The width
  // control is desktop-only; on mobile this falls through to the engine's
  // default gutter. setTheme reflows text without a re-mount. A host that sets
  // its own side padding (a compact panel, not a page) keeps it.
  const fixedHorizontalPadding =
    padding?.paddingLeft !== undefined || padding?.paddingRight !== undefined;
  useEffect(() => {
    const el = wrapperRef.current;
    if (!editor || !el || fixedHorizontalPadding) return;
    let previous: { left: number; right: number } | null = null;
    const apply = () => {
      const box = el.getBoundingClientRect();
      const next = paddingAroundFold(
        horizontalPaddingForWidth(
          editorWidth,
          el.clientWidth,
          window.innerWidth > 768,
        ),
        editorWidth,
        { left: box.left, right: box.left + el.clientWidth },
        readFold(),
      );
      if (previous?.left === next.left && previous.right === next.right) return;
      previous = next;
      editor.setTheme({
        styles: {
          canvas: { paddingLeft: next.left, paddingRight: next.right },
        },
      });
      onHorizontalPaddingChangeRef.current?.(next);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    const unsubscribe = subscribeToFold(apply);
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [editor, editorWidth, fixedHorizontalPadding]);

  // Push the display-density scale (line-spacing multiplier page setting) into
  // the live editor. It scales the flow-text line heights and inter-block gaps;
  // setTheme deep-merges, so this rides alongside the font/width/token patches
  // and reflows text without a re-mount.
  useEffect(() => {
    if (!editor) return;
    // The document's type differs between the phone and desktop layouts, so
    // re-apply it when the window crosses that width while a page is open.
    const narrow = window.matchMedia("(max-width: 768px)");
    const apply = () =>
      editor.setTheme(editorThemeForDensity(density, narrow.matches));
    apply();
    narrow.addEventListener("change", apply);
    return () => narrow.removeEventListener("change", apply);
  }, [editor, density]);

  // The existing native iOS accessory and the Android React toolbar consume the
  // exact same model. Only transport and rendering differ.
  const lastNativeToolbarRef = useRef("");
  const mobileToolbarModel = useMemo(
    () =>
      createMobileToolbarModel(
        {
          // The bar rides the soft keyboard and nothing else: it is a keyboard
          // accessory, so it must never stand on its own over a closed keyboard
          // (selecting an image used to do that, and left a bar with no keyboard
          // under it — the image controls live in the long-press menu instead).
          // iOS ignores `visible` — UIKit attaches the accessory only with the
          // keyboard.
          visible: !readonly && !toolbarSuppressed && keyboardOpen,
          bottomInset: keyboardHeight,
          ...mobileToolbar,
        },
        (key, fallback) => t(key, fallback ?? key),
      ),
    [
      keyboardHeight,
      keyboardOpen,
      mobileToolbar,
      readonly,
      t,
      toolbarSuppressed,
    ],
  );
  useEffect(() => {
    if (!IS_IOS_NATIVE) return;
    // The native accessory renders the flat `items` and ignores the in-webview
    // `layout` — except the math chip row, which it can't draw from `layout`'s
    // live SVG chips. So in math context we hand it a compact `mathRow` keyed to
    // the pre-rendered glyph assets; everywhere else `layout` is simply dropped.
    const { layout, ...rest } = mobileToolbarModel;
    const nativeModel: NativeMobileToolbarModel =
      layout.middle.kind === "math"
        ? {
            ...rest,
            mathRow: {
              query: layout.middle.query,
              chips: layout.middle.chips.map((chip) => ({
                asset: mathChipAssetName(chip.id),
                latex: chip.latex,
                name: chip.name,
              })),
              // The empty state names what was searched: element names for the
              // `/` trigger, the LaTeX catalog for `\`.
              noMatchLabel:
                layout.middle.trigger === "\\"
                  ? t(
                      "editor.math.noLatexCommands",
                      "No matching LaTeX commands",
                    )
                  : t("editor.math.noConstructs", "No matching math elements"),
            },
          }
        : rest;
    const serialized = JSON.stringify(nativeModel);
    if (serialized === lastNativeToolbarRef.current) return;
    lastNativeToolbarRef.current = serialized;
    postKeyboardToolbar(nativeModel);
  }, [mobileToolbarModel, t]);

  useEffect(() => {
    const offFocus = editor?.on("focus", () => {
      editorFocusedRef.current = true;
      if (IS_IOS_NATIVE) {
        // iOS native's WebView keeps the viewport full when the keyboard opens,
        // so focus is the keyboard signal. Enable the native accessory only while
        // the canvas surface holds focus, so other inputs don't inherit it.
        setKeyboardOpen(true);
        postKeyboardAccessoryFocus(true);
      } else {
        // Web/Android: re-evaluate visualViewport now that the editor is focused
        // (the keyboard may already be open). Android's native IME message, once
        // it reports, takes over via the precedence guard in the sync.
        syncWebKeyboardRef.current?.();
      }
    });
    const offBlur = editor?.on("blur", () => {
      editorFocusedRef.current = false;
      if (IS_IOS_NATIVE) {
        setKeyboardOpen(false);
        postKeyboardAccessoryFocus(false);
      } else if (!hasNativeKeyboardRef.current) {
        // Native IME messages own visibility once they report; otherwise losing
        // focus dismisses the keyboard, so hide the toolbar with it.
        setKeyboardOpen(false);
      }
    });
    // iOS native: the keyboard only re-reads the text around the caret after an
    // edit or move it made itself, so it never hears of the editor's own: a
    // caret move with no content change (a canvas tap, an arrow key), or a
    // Backspace/Delete, which the editor applies itself and then rewrites the
    // input surface. Backing into the previous word then shows no suggestions
    // for it. Tell native once the editor has written the new text and caret
    // into its input surface (two frames, then a task, so WebKit has also
    // handed them to the native side), coalescing a burst into one notice.
    let caretNotice = 0;
    const scheduleCaretNotice = () => {
      const token = ++caretNotice;
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            if (token === caretNotice) postKeyboardCaretMoved();
          }, 0),
        ),
      );
    };
    const offCaretMove = IS_IOS_NATIVE
      ? editor?.on("selectionchange", (s) => {
          if (s.isFocused && s.selection.empty) scheduleCaretNotice();
        })
      : undefined;
    // Capture phase: the editor stops the key's propagation at its surface.
    const wrapper = IS_IOS_NATIVE ? wrapperRef.current : null;
    const onDeleteKey = (e: KeyboardEvent) => {
      if (e.key === "Backspace" || e.key === "Delete") scheduleCaretNotice();
    };
    wrapper?.addEventListener("keydown", onDeleteKey, true);
    return () => {
      offFocus?.();
      offBlur?.();
      offCaretMove?.();
      wrapper?.removeEventListener("keydown", onDeleteKey, true);
      caretNotice++;
      // The editor is going away; never leave the accessory enabled for whatever
      // input gains focus next (e.g. on another page with no editor mounted).
      if (IS_IOS_NATIVE) postKeyboardAccessoryFocus(false);
    };
  }, [editor]);
  // Bridge the hook's TasferEditor into the MountedEditorInstance shape the
  // wiring effect + portals below were written against. Rebuilt only when the
  // editor identity changes (once per mount), so the reference stays stable.
  if (editor && mountedRef.current?.editor !== editor) {
    mountedRef.current = {
      editor,
      doc: editor.doc,
      portalContainer: editor.portalContainer,
      refocus: () => editor.focus(),
      blurInput: editor.blur,
      destroy: editor.destroy,
    };
  } else if (!editor) {
    mountedRef.current = null;
  }

  // Expose the live editor handle to host debug chrome (DevToolbar's Editor
  // tab). Read the callback through a ref so a changed callback identity doesn't
  // re-run the register/unregister cycle — only the editor's mount/unmount does.
  const onEditorReadyRef = useRef(onEditorReady);
  onEditorReadyRef.current = onEditorReady;
  useEffect(() => {
    if (!editor) return;
    onEditorReadyRef.current?.(editor);
    return () => onEditorReadyRef.current?.(null);
  }, [editor]);

  // Persist cursor position on unmount, while the editor is still alive. As a
  // layout-effect cleanup declared after the editor mount, it runs in the commit
  // phase before useEditor's own layout cleanup destroys the editor — so
  // editor.state / view still return live data here. (The doc's lifetime and the
  // HMR live-blocks stash are owned by useCollaborativeDoc, a level up.)
  //
  // Unmount alone is not enough: a full page reload/close tears the page down
  // without running React cleanups, so we also persist on pagehide and on
  // visibilitychange→hidden (the pair sync-lifecycle uses — mobile WebViews can
  // kill a hidden page without ever firing pagehide).
  const persistCursorRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (readonly) return;
    const persistCursor = () => {
      const editorApi = mountedRef.current?.editor;
      if (!editorApi) return;
      const content = editorApi.state.contentSelection;
      if (content) {
        saveCursorPosition(pageId, {
          block: content.focus.blockId,
          offset: 0,
          scrollY: editorApi.view.getScrollY(),
          viewportOffsetY: editorApi.view.coordsAtPos("caret")?.y,
          // Collapsed to its focus, as the flat path keeps only the caret.
          content: { anchor: content.focus, focus: content.focus },
        });
        return;
      }
      const range = editorApi.state.selection.range;
      const caret =
        range && typeof range === "object" && "offset" in range
          ? { block: range.block, offset: range.offset ?? 0 }
          : null;
      if (caret) {
        const caretCoords = editorApi.view.coordsAtPos("caret");
        saveCursorPosition(pageId, {
          block: caret.block,
          offset: caret.offset,
          scrollY: editorApi.view.getScrollY(),
          viewportOffsetY: caretCoords?.y,
        });
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") persistCursor();
    };
    persistCursorRef.current = persistCursor;
    window.addEventListener("pagehide", persistCursor);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", persistCursor);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      persistCursor();
      persistCursorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Also save once scrolling or a caret move settles, not only on the way out.
  // iOS can kill a backgrounded app before the write made on leaving reaches
  // disk, so the page reopened at an older spot (Simulator: killed 0.5s after
  // going home lost it; 5s later kept it). Saving while the app is in use
  // leaves that write long finished by the time the person switches away.
  useEffect(() => {
    if (!editor || readonly) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleSave = () => {
      clearTimeout(timer);
      timer = setTimeout(() => persistCursorRef.current?.(), 400);
    };
    const offScroll = editor.registerAction(SCROLL, ({ source }) => {
      if (source === "user") scheduleSave();
    });
    const offSelection = editor.on("selectionchange", scheduleSave);
    return () => {
      clearTimeout(timer);
      offScroll();
      offSelection();
    };
  }, [editor, readonly]);

  // Wire up editor subscriptions, sync, and native bridges once the editor is
  // ready. Gated on `editor`; reads stable per-mount values (pageId, readonly,
  // the room callbacks) captured once for this keyed surface.
  useEffect(() => {
    if (!editor) return;
    // Derive the bridged instance from `editor` rather than trusting the
    // render-phase assignment above. Under StrictMode/HMR, React re-runs passive
    // effects as setup→cleanup→setup with no intervening render, and this
    // effect's cleanup nulls mountedRef.current — so the second setup would
    // otherwise read a null ref. Rebuilding here keeps the ref in sync for the
    // imperative handlers (and matches the object the render phase builds).
    const mounted: MountedEditorInstance =
      mountedRef.current?.editor === editor
        ? mountedRef.current
        : {
            editor,
            doc: editor.doc,
            portalContainer: editor.portalContainer,
            refocus: () => editor.focus(),
            blurInput: editor.blur,
            destroy: editor.destroy,
          };
    mountedRef.current = mounted;
    const doc = editor.doc;
    const native = getBridge();

    // Route copy/cut/paste through the native clipboard bridge. `navigator.clipboard`
    // read/write is gated behind a transient user activation that a programmatic
    // clipboard op can't satisfy — notably a context-menu "Paste", whose action
    // runs in the native menu's resolution callback with no live gesture — so it
    // silently fails inside the WebView. The bridge talks to the platform clipboard
    // directly. It is text-only, so we stash the last copy's rich payload and return
    // its html on a read whose clipboard text still matches: in-app round-trips stay
    // lossless (bold/links survive) while external apps receive plain text.
    if (native) {
      // `setClipboard` is engine-internal wiring (EditorWiring), off the public
      // EditorApi the handle is typed as — reach it through the concrete class.
      const wiring = mounted.editor as unknown as EditorWiring;
      let lastCopy: { text: string; html: string } | null = null;
      wiring.setClipboard({
        async write(payload) {
          lastCopy = { text: payload.text, html: payload.html };
          await native.clipboard.copy(payload.text);
        },
        async read() {
          const text = await native.clipboard.paste();
          if (text && lastCopy && text === lastCopy.text) {
            return { text, html: lastCopy.html };
          }
          return { text };
        },
      });
    }

    // Haptics + native link-opening are editor actions now:
    // the engine dispatches semantic actions and we map them to the
    // native shell, falling back to the web Vibration API.
    const fireHaptic = (style: "light" | "medium" | "heavy") => {
      // Never let a haptic failure bubble into the editor's event loop.
      try {
        if (native) {
          void native.haptic.trigger(style);
          return;
        }
        if ("vibrate" in navigator) {
          navigator.vibrate(
            style === "light" ? 10 : style === "medium" ? 20 : 50,
          );
        }
      } catch (e) {
        console.debug("Haptic feedback not supported:", e);
      }
    };

    // Context menu is fully host-owned now: the engine emits OPEN_CONTEXT_MENU
    // (canvas coords + selection flag); we render our own <ContextMenu> and own
    // its hover/dismissal. The engine tracks "a host menu is capturing" itself
    // from the OPEN/CLOSE actions (to arbitrate focus + the long-press
    // drag/release it forwards via POINTER_MOVE / RELEASE) — we just dispatch
    // CLOSE_CONTEXT_MENU to dismiss. Registered for both readonly/editable mounts.
    const setMenu = (next: typeof contextMenuState) => {
      lastContextMenuStateRef.current = next;
      setContextMenuState(next);
    };
    // Hit-test the host menu's items by the raw client point (the menu renders in
    // a portal, so it's a normal DOM hit-test — the same one the engine used to
    // do inline before the menu moved fully host-side).
    const menuButtonAt = (
      clientX: number,
      clientY: number,
    ): HTMLElement | null => {
      const el = document.elementFromPoint(clientX, clientY);
      const button = el?.closest("button[data-context-menu-item-id]");
      return button instanceof HTMLElement ? button : null;
    };

    // Every action handler registered on this editor's bus, collected into one
    // disposer (Lexical's mergeRegister). The effect re-runs whenever `editor`
    // changes, and StrictMode double-invokes it — so dropping these disposers
    // would stack duplicate handlers (haptics firing twice, the menu opening
    // twice). Both cleanup paths (readonly early-return + the main one) call
    // disposeActions().
    const disposeActions = mergeRegister(
      mounted.editor.registerAction(CURSOR_DRAG_START, (info) => {
        fireHaptic("light");
        latestTouchRef.current = info;
        setMagnifierActive(true);
      }),
      mounted.editor.registerAction(CURSOR_DRAG_MOVE, (info) => {
        latestTouchRef.current = info;
      }),
      mounted.editor.registerAction(CURSOR_DRAG_BOUNDARY, () =>
        fireHaptic("light"),
      ),
      mounted.editor.registerAction(DRAG_DETENT, () => fireHaptic("light")),
      mounted.editor.registerAction(CURSOR_DRAG_END, () => {
        fireHaptic("medium");
        setMagnifierActive(false);
      }),
      mounted.editor.registerAction(REGION_DRAG_START, ({ intensity }) =>
        fireHaptic(intensity),
      ),
      // Take over the engine's window.open default on every platform: a link's
      // url is document content, so Ctrl+click confirms the destination first
      // (and native shells get their navigation) instead of opening straight
      // out of the canvas.
      mounted.editor.registerAction(OPEN_LINK, ({ url }) => {
        openExternalUrlRef.current(url);
        return true;
      }),
      mounted.editor.registerAction(
        OPEN_CONTEXT_MENU,
        ({ x, y, hasSelection, point }) => {
          const rect = wrapperRef.current?.getBoundingClientRect();
          if (!rect) return false;
          const vx = rect.left + x;
          const vy = rect.top + y;

          // Spelling group for the misspelled word the menu is about: the
          // point under the pointer when the engine resolved one (a held
          // selection keeps the caret put), else the caret word.
          const spell = spellLayerRef.current;
          const spellFlag = spell
            ? (point ? spell.flagAt(point) : null) ?? spell.flagAtCaret()
            : null;
          const spellT: SpellMenuT = (key, defaultValue, options) =>
            String(i18next.t(key, { defaultValue, ...options }));

          // Native path: present a platform menu instead of the Radix popover.
          // iOS/Android go through the unified bridge; desktop (Electron) routes
          // over its IPC bridge. Plain web has no presenter and falls through to
          // the popover below. We build the same host items, ship a serializable
          // model, then run the chosen item's action. `CLOSE_CONTEXT_MENU` (via
          // finally) clears the engine's host-capture flag whether or not an
          // item was picked.
          const presentNativeMenu = getNativeContextMenuPresenter();
          if (presentNativeMenu) {
            const present = (spellItems: ContextMenuItem[]) => {
              const { model, actions } = toNativeMenu(
                getContextMenuItemsRef.current(hasSelection, spellItems),
              );
              return presentNativeMenu({
                model,
                anchor: { x: vx, y: vy, width: 1, height: 1 },
              })
                .then((chosenId) => {
                  if (chosenId) actions.get(chosenId)?.();
                })
                .catch(() => {
                  // A presenter failure must not strand the engine in capture
                  // mode; the finally below still dispatches CLOSE_CONTEXT_MENU.
                })
                .finally(() => {
                  mounted.editor.dispatch(CLOSE_CONTEXT_MENU);
                });
            };
            // A native menu cannot change once shown, so wait (briefly) for
            // the suggestions — usually already prefetched — before presenting.
            if (spell && spellFlag) {
              void spellMenuItems(spell, spellT, {
                awaitSuggestionsMs: 150,
                flag: spellFlag,
              }).then(present, () => present([]));
            } else {
              void present([]);
            }
            return true;
          }

          // Web: open at once with a pending row; swap in the suggestions when
          // they arrive, if this same menu is still up.
          const token = ++spellMenuTokenRef.current;
          if (spell && spellFlag) {
            setSpellMenuGroup(buildSpellMenuItems(spell, spellFlag, null, spellT));
            void spellMenuItems(spell, spellT, {
              awaitSuggestionsMs: null,
              flag: spellFlag,
              onResolve: (items) => {
                if (token === spellMenuTokenRef.current) setSpellMenuGroup(items);
              },
            }).then((items) => {
              if (token === spellMenuTokenRef.current) setSpellMenuGroup(items);
            });
          } else {
            setSpellMenuGroup(null);
          }

          setMenu({
            x: vx,
            y: vy,
            hasSelection,
            hoveredItemId: null,
            openedByTouch: lastPressWasTouchRef.current,
          });
          return true;
        },
      ),
      mounted.editor.registerAction(
        CONTEXT_MENU_POINTER_MOVE,
        ({ clientX, clientY }) => {
          const hoveredItemId =
            menuButtonAt(clientX, clientY)?.getAttribute(
              "data-context-menu-item-id",
            ) ?? null;
          setContextMenuState((prev) => {
            if (!prev || prev.hoveredItemId === hoveredItemId) return prev;
            const next = { ...prev, hoveredItemId };
            lastContextMenuStateRef.current = next;
            return next;
          });
        },
      ),
      mounted.editor.registerAction(
        CONTEXT_MENU_RELEASE,
        ({ clientX, clientY }) => {
          // Released over an item → run it (its onClick fires the action and our
          // onClose, which clears the capture flag). Released elsewhere → keep
          // the menu open for tapping; a later tap dispatches CLOSE_CONTEXT_MENU.
          menuButtonAt(clientX, clientY)?.click();
        },
      ),
      mounted.editor.registerAction(CLOSE_CONTEXT_MENU, () => {
        spellMenuTokenRef.current++;
        setSpellMenuGroup(null);
        setMenu(null);
      }),
    );

    // Pre-rasterize native-menu icons for the current theme so the first
    // long-press / right-click already shows them (native hosts only; a no-op
    // cost on plain web since the menu is never requested natively there).
    prewarmMenuIcons();

    // Re-pushing the editor theme on dark-mode and font-registry changes is now
    // owned by useEditorCore (useLiveEditorTheme), shared with every surface.
    // The only theme-linked concern left here is host-specific: re-rasterize the
    // native context-menu icons in the new color when the root class flips.
    const menuIconThemeObserver = new MutationObserver(() => {
      prewarmMenuIcons();
    });
    menuIconThemeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    // True if snapshot has any block with actual text (not just the auto-generated empty init block).
    // Used to decide whether to show the spinner overlay until local ops are confirmed loaded.
    const snapshotHasContent = doc.getRawBlocks().some((b) => {
      if (isTextualBlock(b)) return b.charRuns.some((r) => r.text.length > 0);
      return true; // image and line blocks are always real content
    });

    if (snapshotHasContent) {
      // Content is already in the snapshot — reveal after the canvas renders its first frame.
      requestAnimationFrame(() => setReadyPageId(pageId));
    }

    // Reproduce vaul's native scroll-container behaviour for the canvas editor,
    // which scrolls itself and so exposes no `scrollTop` for vaul to read. When
    // the editor is at the top we leave the surface draggable so a downward drag
    // still closes the drawer; once scrolled we set `data-vaul-no-drag` so the
    // swipe scrolls the canvas instead of dragging the drawer. Inert outside a
    // drawer; only written when the state actually flips.
    //
    // One finger moves one thing. vaul remembers "drag the drawer" until the
    // finger lifts, but asks again on every move after a "no". So a swipe that
    // began as a scroll keeps the guard until the finger lifts: taking it off
    // the moment the page reached the top let the drawer grab that same swipe
    // and jump by the distance the finger had already travelled.
    //
    // At the top the finger could mean either, and vaul takes the drawer on the
    // first pixel of downward wobble, which made a scroll hard to start. So a
    // touch at the top starts guarded too, and the drawer only gets it once the
    // finger has pulled down a clear distance without the page scrolling.
    const DRAWER_PULL_SLOP = 10;
    let touching = false;
    let yielded = false;
    let touchStartY = 0;
    let lastScrollY = 0;
    const syncDrawerDragGuard = (scrollY: number) => {
      lastScrollY = scrollY;
      const el = wrapperRef.current;
      if (!el) return;
      const guarded = el.hasAttribute("data-vaul-no-drag");
      const suppressDrag = scrollY > 0 || (touching && guarded && !yielded);
      if (guarded !== suppressDrag) {
        el.toggleAttribute("data-vaul-no-drag", suppressDrag);
      }
    };
    const dragGuardTouches = new AbortController();
    const guardEl = wrapperRef.current;
    if (guardEl) {
      const touchOptions = { passive: true, signal: dragGuardTouches.signal };
      const onTouchEnd = (event: TouchEvent) => {
        if (event.touches.length > 0) return;
        touching = false;
        syncDrawerDragGuard(lastScrollY);
      };
      guardEl.addEventListener(
        "touchstart",
        (event) => {
          if (event.touches.length !== 1) return;
          touching = true;
          yielded = false;
          touchStartY = event.touches[0].clientY;
          if (guardEl.closest("[data-vaul-drawer]")) {
            guardEl.toggleAttribute("data-vaul-no-drag", true);
          }
        },
        touchOptions,
      );
      guardEl.addEventListener(
        "touchmove",
        (event) => {
          if (yielded || lastScrollY > 0) return;
          const pulled = event.touches[0].clientY - touchStartY;
          if (pulled < DRAWER_PULL_SLOP) return;
          yielded = true;
          syncDrawerDragGuard(lastScrollY);
        },
        touchOptions,
      );
      guardEl.addEventListener("touchend", onTouchEnd, touchOptions);
      guardEl.addEventListener("touchcancel", onTouchEnd, touchOptions);
    }
    // The other half: while the finger is dragging the drawer, the page stays
    // put. Scrolling it too would raise the guard mid-drag, and vaul then skips
    // its release step and leaves the drawer parked where the finger left it.
    const drawerIsDragging = () =>
      wrapperRef.current
        ?.closest("[data-vaul-drawer]")
        ?.classList.contains("vaul-dragging") ?? false;

    // Observe scroll position (a node could claim SCROLL to override page
    // scrolling; the host just tracks the offset to position floating UI).
    mounted.editor.registerAction(SCROLL, ({ scrollY, source }) => {
      if (source === "user" && drawerIsDragging()) return true;
      onScrollRef.current?.(scrollY);
      syncDrawerDragGuard(scrollY);
      return false;
    });

    // Skip offline store and sync setup in readonly mode
    if (readonly) {
      // In readonly mode, we only render the content - no sync, no offline store.
      // Subscribe only to re-collect node overlays (the context menu is wired via
      // the OPEN_CONTEXT_MENU action above, not derived from state here).
      const unsubscribe = mounted.editor.subscribe(() => {
        // Node-declared overlay slots (engine, framework-free) → host registry.
        // Recollected each tick; only pushed to React state when the set changes.
        const newOverlays = mounted.editor.host.collectOverlays();
        if (!nodeOverlaysEqual(newOverlays, lastNodeOverlaysRef.current)) {
          lastNodeOverlaysRef.current = newOverlays;
          setNodeOverlays(newOverlays);
        }
        // The context menu is host-owned via the OPEN_CONTEXT_MENU action
        // (registered above), no longer derived from editor state here.
      });

      // Readonly mode never receives sync updates, so reveal immediately if not already done.
      if (!snapshotHasContent) {
        setReadyPageId(pageId);
      }

      return () => {
        unsubscribe();
        disposeActions();
        dragGuardTouches.abort();
        // The loupe only hides on CURSOR_DRAG_END; dropping the handler with a
        // drag in flight would pin it on screen.
        setMagnifierActive(false);
        menuIconThemeObserver.disconnect();
        // The editor (useEditor) and the doc (our cleanup effects) are torn
        // down separately; here we only undo this effect's own wiring.
        if (mountedRef.current === mounted) {
          mountedRef.current = null;
        }
      };
    }

    // Ops sync + persistence (broadcast, apply-remote, ops load, FS snapshot) are
    // owned by useCollaborativeDoc above us — the doc fans local edits out to peers
    // + SQLite + the snapshot, and applies remote ops, all without the editor. Here
    // we wire only the editor-scoped half: revealing the canvas, restore, and
    // presence (rendering peers' cursors + publishing our own).

    // Reveal the canvas once the hook confirms persisted ops have loaded (the VV is
    // accurate). If the snapshot already had content we revealed above.
    collab.opsLoaded.then(() => {
      if (!snapshotHasContent) {
        requestAnimationFrame(() => setReadyPageId(pageId));
      }
    });

    // Expose restore function to parent
    if (onRestoreReady) {
      onRestoreReady((blocks: Block[]) => {
        mounted.editor.host.restoreFromSnapshot(blocks);
      });
    }

    // Publish our cursor/selection to the room whenever it moves. The editor
    // doesn't own awareness — it emits "selectionchange"; we convert the live
    // selection to this app's awareness wire shape and broadcast it through the
    // hook's channel. Guard: don't broadcast before P2P identity loads (localUser
    // starts as { peerId: "", color: "" }).
    const publishLocalAwareness = () => {
      if (!localUserRef.current.peerId) return;
      collab.awareness.broadcast(
        selectionToCursorPresence(
          mounted.editor.state.selection.range,
          localUserRef.current,
          mounted.editor.state.contentSelection,
          mounted.doc,
          mounted.editor.state.selection.block,
        ),
      );
    };

    // Caret label for a nameless peer: "You" when it's the local user's own
    // other tab (same device), otherwise a neutral "Anonymous".
    const presenceNameFallback = (state: CursorPresence) =>
      isSamePerson(state.user, localUserRef.current.deviceId)
        ? i18next.t("collaboration.you", "You")
        : i18next.t("collaboration.anonymous", "Anonymous");

    // Re-render every remote peer's cursor from the tracked presence. A peer's
    // label depends on the whole set (a device hint is appended only when another
    // connected peer shares its name), so any join/leave/update recomputes all of
    // them — not just the peer that changed.
    const refreshPresenceDecorations = () => {
      const entries = [...remotePresenceRef.current.entries()];
      const names = entries.map(([, state]) =>
        getDisplayName(state.user, presenceNameFallback(state)),
      );
      const colliding = collidingDisplayNames(names);
      entries.forEach(([peerId, state], i) => {
        // Only mark the device when another peer shares this name — the glyph's
        // only job is to tell same-named collaborators apart.
        const icon = isCollidingName(names[i], colliding)
          ? deviceIcon(state.user.deviceType)
          : undefined;
        mounted.editor.view.setDecorations(
          presenceLayer(peerId),
          cursorPresenceToDecorations(
            peerId,
            state,
            presenceNameFallback(state),
            icon,
          ),
        );
      });
      onAwarenessChange?.(entries.map(([, state]) => state.user));
    };

    // Connect this (primary) surface to the hook's awareness transport: render
    // incoming peer presence as cursors, and re-publish ours when a peer joins or
    // we (re)join a populated room so they see our cursor.
    const disconnectAwareness = collab.awareness.connect({
      onUpdate: (awarenessPeerId, state) => {
        if (state) {
          remotePresenceRef.current.set(awarenessPeerId, state);
        } else {
          mounted.editor.view.clearDecorations(presenceLayer(awarenessPeerId));
          remotePresenceRef.current.delete(awarenessPeerId);
        }
        refreshPresenceDecorations();
      },
      onStates: (states) => {
        for (const [awarenessPeerId, state] of Object.entries(states)) {
          remotePresenceRef.current.set(awarenessPeerId, state);
        }
        refreshPresenceDecorations();
      },
      onPeerJoined: () => publishLocalAwareness(),
      onRejoin: () => publishLocalAwareness(),
    });

    const offSelectionChange = mounted.editor.on(
      "selectionchange",
      publishLocalAwareness,
    );
    // Typing moves the caret too, but the engine classifies that as a "change"
    // (content) event — "selectionchange" fires only for caret/selection moves
    // with no content change. Without also publishing on "change", a peer's
    // cursor freezes while they type and only jumps on their next click or
    // selection. publishLocalAwareness ignores the ChangeTransaction arg and
    // re-reads the live selection, so it works for both local and remote edits
    // (a remote insert before our caret shifts our offset, which peers must see).
    const offChangeAwareness = mounted.editor.on(
      "change",
      publishLocalAwareness,
    );
    publishLocalAwareness();

    // Handle pasted image files (e.g. screenshots) — upload and update block URL.
    // Observe-only (returns void): a custom image node could register higher and
    // return true to claim IMAGE_PASTE and handle its own upload.
    mounted.editor.registerAction(IMAGE_PASTE, ({ file, blockId }) => {
      void (async () => {
        try {
          const imageData = await uploadImage(file);
          // Resolve the block by id — the index may have shifted during upload.
          const block = mounted.editor.query.block({ block: blockId });
          if (!block || block.type !== "image") return;
          // Revoke the temporary blob URL we were displaying.
          const displayedUrl = block.attrs.url;
          if (
            typeof displayedUrl === "string" &&
            displayedUrl.startsWith("blob:")
          ) {
            URL.revokeObjectURL(displayedUrl);
          }
          mounted.editor.change((c) =>
            c.setBlock(
              { url: imageData.url, alt: imageData.fileName },
              { block: block.id },
            ),
          );
        } catch (error) {
          console.error("Image paste upload failed:", error);
        }
      })();
    });

    // Handle format button clicks from native
    // Returns true if handled, false if native should open block menu
    const handleFormatButtonClick = (): boolean => {
      const containerRect = wrapperRef.current?.getBoundingClientRect();
      if (!containerRect) return false;

      const iconType = currentIconTypeRef.current;

      // Anchor in canvas/container space (the overlay shifts it into viewport
      // space). On mobile these render as full-screen drawers, so x/y are only a
      // rough origin.
      const menuX = containerRect.width / 2;
      const menuY = 100;

      const editorApi = mounted.editor;
      const range = editorApi.state.selection.range;
      const selection =
        range && typeof range === "object" && "from" in range ? range : null;

      if (iconType === "image") {
        // Open the image upload/edit menu for the selected image — rendered as a
        // drawer on mobile by the TasferImageNode "image-upload" overlay.
        if (selection) {
          const block = editorApi.query.block(selection.from);
          if (block && block.type === "image") {
            openImageUploadMenu(editorApi, block.id, menuX, menuY);
            return true;
          }
        }
        return false;
      } else if (iconType === "link") {
        // Open the link edit/create menu — rendered as a drawer on mobile by the
        // TasferLinkMark "link-edit" overlay.
        return openLinkMenuForSelection(editorApi, menuX, menuY);
      }

      // For "format" icon type, let native handle it (open block menu)
      return false;
    };

    // Expose editor methods to window for native bridges
    const editorMethods = {
      undo: () => mounted.editor.undo(),
      redo: () => mounted.editor.redo(),
      setBlockType: (type: string) =>
        mounted.editor.change((c) => c.setBlock({ type: type as any })),
      focus: () => {
        mounted.editor.focus();
        mounted.editor.setCaret("start", { onlyIfUnset: true });
      },
      onFormatButtonClick: handleFormatButtonClick,
      toggleStrong: () => mounted.editor.change((c) => c.setMark("strong")),
      toggleEmphasis: () => mounted.editor.change((c) => c.setMark("emphasis")),
      toggleCode: () => mounted.editor.change((c) => c.setMark("code")),
      toggleStrike: () => mounted.editor.change((c) => c.setMark("strike")),
    };

    window.TasferEditorCallbacks = editorMethods;

    // Content lifecycle rides the public `on("change")` op channel — `tx.isRemote`
    // tells local edits from sync, so no raw state is needed. `getRawBlocks()` is
    // the full CRDT array (incl. tombstones, matching the old `page.blocks`);
    // filtering tombstones yields the visible set word-count/export consumes.
    const emitContentUpdate = () => {
      onContentUpdateRef.current?.(
        doc.getRawBlocks().filter((b) => !b.deleted),
      );
    };
    // `on("change")` doesn't fire on mount, so seed the initial word count once.
    emitContentUpdate();
    const offContent = mounted.editor.on("change", (tx) => {
      emitContentUpdate();
      // Saves + find-bar close only for local edits; remote peers save their own.
      if (!tx.isRemote) {
        if (findBarOpenRef.current) handleFindCloseRef.current?.();
        // Hand the host a persistable snapshot: `onContentChange` is wired to the
        // debounced FS save, which crosses the platform's structured-clone
        // boundary, so the transient render cache must be stripped first (see
        // `saveSnapshot`).
        onContentChangeRef.current?.(cleanSnapshotForSave(doc.getRawBlocks()));
      }
    });

    // Per-tick UI chrome, derived purely from the public snapshot + query +
    // collected overlays. Fires on any state change — including scroll, so
    // overlay rects and the toolbar stay in sync as the document moves.
    const offUi = mounted.editor.subscribe((snapshot) => {
      // Node-declared overlay slots (engine, framework-free) → host registry.
      // Only pushed to React state when the set changes.
      const newOverlays = mounted.editor.host.collectOverlays();
      if (!nodeOverlaysEqual(newOverlays, lastNodeOverlaysRef.current)) {
        lastNodeOverlaysRef.current = newOverlays;
        setNodeOverlays(newOverlays);
      }
      // Suspend the canvas while a text-input popover (image upload or link
      // edit) is open. Those popovers surface as node/mark overlays, so detect
      // them by key here rather than reaching into the engine's active-menu
      // state. (link-tooltip / image-hover are non-modal and don't suspend.)
      setModalPopoverOpen(
        newOverlays.some(
          (o) => o.key === "image-upload" || o.key === "link-edit",
        ),
      );

      // Toolbar icon: image block selected → "image"; a link under the caret or
      // a single-block text selection → "link"; a selection spanning blocks →
      // "none"; otherwise "format".
      const range = snapshot.selection.range;
      const span =
        range && typeof range === "object" && "from" in range ? range : null;
      // A selection's endpoints are always absolute `{ block, offset }` points
      // (docSelection resolves them), but DocPoint's type also admits string
      // anchors — narrow to the object form before reading the block id.
      const blockOf = (p: typeof range): string | null =>
        p && typeof p === "object" && "block" in p ? p.block : null;
      let iconType: "link" | "image" | "format" | "none";
      if (span) {
        const fromBlock = blockOf(span.from);
        const toBlock = blockOf(span.to);
        if (fromBlock && toBlock && fromBlock !== toBlock) {
          iconType = "none";
        } else if (
          fromBlock &&
          mounted.editor.query.block({ block: fromBlock })?.type === "image"
        ) {
          iconType = "image";
        } else {
          iconType = "link";
        }
      } else if (
        mounted.editor.query.marks().some((m) => m.name === "link") ||
        // A range inside one table cell can become a link too.
        (!!snapshot.contentSelection && !!linkFromSelection(mounted.editor))
      ) {
        iconType = "link";
      } else {
        iconType = "format";
      }
      currentIconTypeRef.current = iconType;

      // An existing link under the caret/selection drives the contextual link
      // settings button in the mobile bar / iOS accessory (it opens the link
      // settings drawer). The image settings button is driven by the block type
      // ("image") directly, so it needs no separate flag here.
      const linkActive = mounted.editor.query
        .marks()
        .some((m) => m.name === "link");

      // Mobile toolbar — entirely from the snapshot/query. `activeMarks` is the
      // selection-aware (intersection across the span + pending caret toggles)
      // mark set, so it replaces the old per-char format scan.
      const activeBlock = mounted.editor.query.block();
      const treeMath = activeTreeMath(mounted.editor);
      const rawBlockType = activeBlock?.type ?? "paragraph";
      const blockType = toolbarBlockTypeFromQueryBlock(activeBlock);
      const selectionRange = snapshot.selection.range;
      const caretOffset =
        treeMath?.sourceOffset ??
        (selectionRange &&
        typeof selectionRange === "object" &&
        "offset" in selectionRange
          ? (selectionRange.offset ?? 0)
          : null);
      // A tree caret is in math by definition — a display equation, or an
      // inline chip's own formula. Its offset is formula-local, so it must not
      // be probed against the host block's flat marks: that only matched by
      // coincidence and lost the math row as the formula grew past one char.
      const inlineMathChip =
        treeMath === null && caretOffset !== null && activeBlock != null
          ? inlineMathChipAt(
              mounted.editor.query.marks,
              activeBlock.id,
              caretOffset,
            )
          : undefined;
      const insideInlineMath =
        treeMath !== null || inlineMathChip !== undefined;
      const canOpenMathCommands =
        (snapshot.selection.empty || treeMath !== null) &&
        (rawBlockType === "math" || insideInlineMath);

      // Contextual math row. Present whenever the caret rests in math — a block
      // equation or an inline chip (including its start edge, the only caret
      // stop a single-char chip has) — so it supersedes the touch drawer in
      // both. On the tree path the in-progress command is read from the
      // raw-text field at the caret (the projected source is not a faithful
      // echo of what was typed — a pending lone `\` projects as `\backslash`);
      // a flat chip's LaTeX lives literally in the block text. Either trigger
      // feeds the row — the `/` the toolbar button types, or a `\` from a
      // hardware keyboard — so the chips track what is typed after it and
      // `query` goes back to null once the run ends.
      let math: MobileToolbarMathContext | null = null;
      if (
        (snapshot.selection.empty || treeMath !== null) &&
        (rawBlockType === "math" || insideInlineMath) &&
        caretOffset !== null
      ) {
        const mathText =
          treeMath?.source ?? mounted.editor.query.block()?.text ?? "";
        const active = treeMath
          ? activeTreeMathCommandRun(treeMath)
          : activeBlockMathCommand(mathText, caretOffset);
        // Edge detection runs on the math *source* the caret sits in: a block
        // equation is the whole block text; an inline chip is its own LaTeX at a
        // chip-local offset. A step with no further caret stop in that direction
        // would leave the formula, so we disable the matching caret control
        // rather than let it silently exit the math.
        const edgeLatex = inlineMathChip ? inlineMathChip.text : mathText;
        const edgeOffset = inlineMathChip
          ? caretOffset - inlineMathChip.from
          : caretOffset;
        // An inline formula's edge steps out to the prose beside it (the outside
        // stop of that edge, as a hardware arrow does); only a block equation's
        // edge has nowhere to go.
        const isBlockEquation = rawBlockType === "math";
        // The grid the caret rests in (if any). `matrixContextForCaret` covers
        // every selection shape the desktop context menu resolves — a caret in
        // a cell, a whole-construct selection, a sweep across the parentheses —
        // so the grid controls stay available while the matrix is selected.
        math = {
          query: active ? active.query : null,
          trigger: active ? active.trigger : null,
          canCaretLeft:
            !isBlockEquation ||
            !mathSourceAtEdge(edgeLatex, edgeOffset, "left"),
          canCaretRight:
            !isBlockEquation ||
            !mathSourceAtEdge(edgeLatex, edgeOffset, "right"),
          matrix: matrixContextForCaret(mounted.editor),
        };
      }

      // A collapsed caret inside marked text, or on its edge (the run ending at
      // the caret counts — its end is a caret stop too). A run covers
      // `from <= offset < to`, so the character before the caret is probed for
      // the run that ends here. A caret in a table cell reads its own marks.
      const caretTouchesMark =
        snapshot.selection.empty &&
        (mounted.editor.query.marks().length > 0 ||
          (activeBlock != null &&
            caretOffset !== null &&
            treeMath === null &&
            !snapshot.contentSelection &&
            caretOffset > 0 &&
            mounted.editor.query.marks({
              block: activeBlock.id,
              offset: caretOffset - 1,
            }).length > 0));

      // Structural context for the list/code contextual rows. The fields are
      // read off the current block; they default to inert values off-context so
      // the layout builder simply falls back to the formatting row.
      const contextAttrs = (activeBlock?.attrs ?? {}) as Readonly<
        Record<string, unknown>
      >;
      const listIndent =
        typeof contextAttrs.indent === "number" ? contextAttrs.indent : 0;
      const todoChecked =
        rawBlockType === "todo_list" && Boolean(contextAttrs.checked);
      const codeLanguage =
        rawBlockType === "code" && typeof contextAttrs.language === "string"
          ? contextAttrs.language
          : "";

      // A non-empty text selection in a textual block can be turned into a link;
      // this enables the drawer's link control even when no link exists yet.
      const canCreateLink =
        (!snapshot.selection.empty &&
          activeBlock != null &&
          activeBlock.type !== "image") ||
        (!!snapshot.contentSelection && !!linkFromSelection(mounted.editor));

      // The reposition affordance for touch, where the on-canvas one never
      // appears (it is revealed by hover). `canRepositionImageAt` resolves the
      // drawn frame through the same geometry paint uses, so the toolbar and the
      // canvas agree on whether the crop has room to move. The mode itself is
      // read off the image's own overlay, which the engine pins for exactly as
      // long as the mode runs.
      const canRepositionImage =
        activeBlock?.type === "image" &&
        canRepositionImageAt(
          activeBlock.attrs,
          mounted.editor.view.getViewport(),
          mounted.editor.view.getStyles(),
        );
      const repositioningImage = newOverlays.some(
        (o) =>
          o.key === "image-hover" &&
          o.blockId === activeBlock?.id &&
          (o.data as { repositioning?: boolean } | undefined)?.repositioning ===
            true,
      );

      // The tools belong to the table the caret is in; carrying "expanded" out
      // of the grid would pop them straight back open on the next table entered.
      const tableShape = tableContextForCaret(mounted.editor);
      if (!tableShape) setTableToolsOpen(false);

      setMobileToolbar({
        canUndo: snapshot.canUndo,
        canRedo: snapshot.canRedo,
        isBold: snapshot.activeMarks.has("strong"),
        isItalic: snapshot.activeMarks.has("emphasis"),
        isCode: snapshot.activeMarks.has("code"),
        isMath: snapshot.activeMarks.has("math"),
        canOpenMathCommands,
        // Only what the toolbar's table menu reads: which commands the grid
        // can still offer, and the alignment it check-marks.
        table: tableShape
          ? {
              rows: tableShape.rows,
              columns: tableShape.columns,
              columnIndex: tableShape.columnIndex,
              align: tableShape.align,
            }
          : null,
        isStrikethrough: snapshot.activeMarks.has("strike"),
        blockType,
        codeLanguage,
        listIndent,
        todoChecked,
        math,
        linkActive,
        canCreateLink,
        canRepositionImage,
        caretTouchesMark,
        repositioningImage,
      });
    });

    // Auto-focus the editor when requested
    if (autoFocus) {
      // ...unless something else is already taking typing. This effect runs
      // once the document resolves, which can be long after mount: tapping
      // Search in the mobile sidebar remounts this editor at the same moment
      // the palette focuses its input, and grabbing focus back would route the
      // keystrokes into the canvas hidden behind the palette. Only DOM focus is
      // conceded — the caret and scroll are still restored below, so the page
      // is where it was left when focus does come back.
      const active = document.activeElement;
      if (!holdsTypedInput(active) && !isFocusedPageRow(active)) {
        mounted.editor.focus();
      }

      // Restore by stable block id and viewport-relative anchor. The height
      // index can jump to this block using estimates, so opening near the end
      // no longer requires measuring every preceding block first. Older saved
      // entries fall back to their raw scroll offset.
      const saved = loadCursorPosition(pageId);
      if (saved) {
        const content = saved.content;
        if (content) {
          // Content that has since been deleted normalizes to no selection;
          // its block is the fallback below.
          mounted.editor.change((change) =>
            change.selectContent({ ...content, lastUpdate: Date.now() }),
          );
        }
        const inContent = !!mounted.editor.state.contentSelection;
        if (!inContent) {
          mounted.editor.setCaret({ block: saved.block, offset: saved.offset });
        }
        if (saved.viewportOffsetY !== undefined) {
          mounted.editor.view.scrollToPosition(
            inContent ? "caret" : { block: saved.block, offset: saved.offset },
            { viewportOffsetY: saved.viewportOffsetY },
          );
        } else if (saved.scrollY > 0) {
          mounted.editor.view.updateViewport({ scrollY: saved.scrollY });
        }
      }
      mounted.editor.setCaret("start", { onlyIfUnset: true });
    }

    // Programmatic cursor restoration updates the viewport directly and does
    // not dispatch SCROLL. Seed host overlays with the restored offset so they
    // do not flash at the top of an already-scrolled document on first paint,
    // and seed the drawer drag guard so a restored mid-document scroll doesn't
    // start out closable.
    const initialScrollY = mounted.editor.view.getScrollY();
    onScrollRef.current?.(initialScrollY);
    syncDrawerDragGuard(initialScrollY);

    return () => {
      offContent();
      offUi();
      disposeActions();
      dragGuardTouches.abort();
      setMagnifierActive(false);
      offSelectionChange();
      offChangeAwareness();
      disconnectAwareness();
      // The avatar list lives above this editor and only changes on presence
      // events, so a page nobody else is on would keep the last page's peers.
      onAwarenessChange?.([]);
      menuIconThemeObserver.disconnect();

      // The editor (useEditor) is destroyed in the commit phase; the doc + its
      // sync/persistence are owned and torn down by useCollaborativeDoc a level
      // up; the cursor is saved by the layout-effect above (while the editor is
      // still alive). Here we only undo this effect's own wiring.
      delete window.TasferEditorCallbacks;
      if (mountedRef.current === mounted) {
        mountedRef.current = null;
      }
    };
    // Runs once when the editor becomes available. The surface is remounted per
    // page (keyed wrapper), so pageId/readonly/snapshot are constant here, and
    // the awareness channel is stable — all captured once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Re-publish our awareness when localUser becomes available, so connected
  // peers overwrite any stale entry they stored before our identity finished
  // loading (color: ""). The ongoing broadcast is driven by the editor's
  // "selectionchange" + "change" subscriptions wired in the mount effect above.
  const localUser = collab.localUser;
  const broadcastAwareness = collab.awareness.broadcast;
  useEffect(() => {
    if (mountedRef.current && localUser.peerId) {
      broadcastAwareness(
        selectionToCursorPresence(
          mountedRef.current.editor.state.selection.range,
          localUser,
          mountedRef.current.editor.state.contentSelection,
          mountedRef.current.doc,
          mountedRef.current.editor.state.selection.block,
        ),
      );
    }
  }, [localUser, broadcastAwareness]);

  // Global keyboard shortcuts for find — listen on document so they work even
  // when the editor canvas doesn't have focus, but skip when a dialog or drawer is open.
  const handleFindCloseRef = useRef<() => void>(null);
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when a dialog or drawer is open
      if (document.querySelector('[role="dialog"]')) return;

      // ⌘F on Apple, Ctrl+F elsewhere — not either-or: bare ⌃F is the caret's
      // forward-character move on macOS, which the editor now honors. Matched on
      // `code` so a non-Latin layout still reaches find.
      const isCmd = isApplePlatform() ? e.metaKey : e.ctrlKey;
      if (isCmd && e.code === "KeyF") {
        e.preventDefault();
        setFindBarOpen(true);
      } else if (isCmd && e.code === "KeyS" && !e.shiftKey && !e.altKey) {
        // ⌘S downloads the page as Markdown. The engine lets the chord
        // through — what saving means is the host's call — and the browser's
        // own "save page" dialog is never what was meant here. Held down, it
        // still saves once; only the editing instance answers, or a readonly
        // preview on the same page would download a copy too.
        e.preventDefault();
        if (e.repeat || readonly) return;
        const mounted = mountedRef.current;
        if (!mounted?.doc) return;
        const markdown = mounted.editor.getMarkdown();
        const name = exportBaseName(
          mounted.doc.getRawBlocks().filter((b) => !b.deleted),
        );
        void downloadFile(
          new Blob([markdown], { type: "text/markdown" }),
          `${name}.md`,
          "text/markdown",
        );
      } else if (e.key === "Escape" && findBarOpenRef.current) {
        e.preventDefault();
        handleFindCloseRef.current?.();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Search logic — compute matches when the find query changes.
  const performSearch = useCallback((text: string) => {
    if (!text || !mountedRef.current?.doc) {
      setFindMatches([]);
      setFindActiveIndex(0);
      mountedRef.current?.editor.view.clearDecorations("search");
      return;
    }

    const { editor } = mountedRef.current;
    const matches = findDocumentMatches(
      mountedRef.current.doc.getRawBlocks(),
      text,
      (block) => editor.query.textFields(block.id),
    );

    setFindMatches(matches);
    const newActiveIndex = matches.length > 0 ? 0 : -1;
    setFindActiveIndex(newActiveIndex >= 0 ? newActiveIndex : 0);
    mountedRef.current.editor.view.setDecorations(
      "search",
      searchDecorations(matches, newActiveIndex >= 0 ? newActiveIndex : -1),
    );
    // Scroll to first match
    if (matches.length > 0) {
      mountedRef.current.editor.view.scrollToPosition(
        matches[0].scrollTarget,
      );
    }
  }, []);

  const handleFindSearchChange = useCallback(
    (text: string) => {
      setFindSearchText(text);
      performSearch(text);
    },
    [performSearch],
  );

  const navigateToMatch = useCallback(
    (index: number) => {
      if (findMatches.length === 0 || !mountedRef.current) return;
      setFindActiveIndex(index);
      mountedRef.current.editor.view.setDecorations(
        "search",
        searchDecorations(findMatches, index),
      );
      const match = findMatches[index];
      if (match) {
        if (match.selection.kind === "content") {
          const selection = match.selection.selection;
          mountedRef.current.editor.change((change) =>
            change.selectContent({ ...selection, lastUpdate: Date.now() }),
          );
        } else {
          mountedRef.current.editor.setSelection({
            from: {
              block: match.blockId,
              offset: match.selection.startIndex,
            },
            to: {
              block: match.blockId,
              offset: match.selection.endIndex,
            },
          });
        }
        mountedRef.current.editor.view.scrollToPosition(match.scrollTarget);
      }
    },
    [findMatches],
  );

  const handleFindNext = useCallback(() => {
    if (findMatches.length === 0) return;
    navigateToMatch((findActiveIndex + 1) % findMatches.length);
  }, [findMatches, findActiveIndex, navigateToMatch]);

  const handleFindPrevious = useCallback(() => {
    if (findMatches.length === 0) return;
    navigateToMatch(
      (findActiveIndex - 1 + findMatches.length) % findMatches.length,
    );
  }, [findMatches, findActiveIndex, navigateToMatch]);

  const handleFindClose = useCallback(() => {
    setFindBarOpen(false);
    setFindSearchText("");
    setFindMatches([]);
    setFindActiveIndex(0);
    mountedRef.current?.editor.view.clearDecorations("search");
    // Refocus editor

    mountedRef.current?.editor.focus();
  }, []);
  handleFindCloseRef.current = handleFindClose;

  // Stable so the always-mounted SlashActionMenu doesn't re-register its engine
  // listeners on every render (wrapperRef is itself stable).
  const getSlashContainerRect = useCallback(
    () => wrapperRef.current?.getBoundingClientRect(),
    [],
  );

  const handleContextMenuAction = async (action: string) => {
    if (!mountedRef.current) return;

    const editor = mountedRef.current.editor;
    switch (action) {
      case "copy":
        await editor.copy();
        break;
      case "copyMarkdown":
        await editor.copy(undefined, false, { asMarkdown: true });
        break;
      case "cut":
        await editor.cut();
        break;
      case "paste":
        await editor.paste();
        break;
      case "selectAll":
        editor.change((c) => c.select({ from: "start", to: "end" }));
        break;
    }
    // The menu's own onClose (fired right after the item action) clears the
    // host-capture flag and dismisses the popover.
  };

  const getContextMenuItems = (
    hasSelectionOverride?: boolean,
    spellGroupOverride?: ContextMenuItem[],
  ): ContextMenuItem[] => {
    const hasSelection =
      hasSelectionOverride ?? contextMenuState?.hasSelection ?? false;
    // The spelling group leads: the web menu reads it from state (it updates
    // in place when suggestions land); native presenters pass it in built.
    const spellGroup = spellGroupOverride ?? spellMenuGroup ?? [];

    // When the cursor sits on an image block we can copy the image bytes
    // themselves. The async clipboard write API is unavailable in some WebViews
    // (and the native bridge clipboard is text-only), so only treat this as a
    // copyable image where the write can actually succeed.
    const block = mountedRef.current?.editor.query.block();
    const imageUrl =
      block?.type === "image" && block.attrs.url
        ? (block.attrs.url as string)
        : null;
    const imageAlt =
      block?.type === "image"
        ? (block.attrs.alt as string | undefined)
        : undefined;
    const canCopyImage =
      imageUrl !== null &&
      typeof ClipboardItem !== "undefined" &&
      typeof navigator.clipboard?.write === "function";

    const items: ContextMenuItem[] = [
      ...spellGroup,
      {
        id: "selectAll",
        label: t("contextMenu.selectAll", "Select All"),
        icon: <Type size={16} />,
        action: () => handleContextMenuAction("selectAll"),
      },
      // A single "Copy" entry: on an image block it copies the image and shows
      // the image icon; otherwise it copies the current text selection.
      canCopyImage
        ? {
            id: "copyImage",
            label: t("contextMenu.copyImage", "Copy image"),
            icon: <ImageIcon size={16} />,
            action: () => {
              void copyImageToClipboard(imageUrl!);
            },
          }
        : {
            id: "copy",
            label: t("contextMenu.copy", "Copy"),
            icon: <Copy size={16} />,
            action: () => handleContextMenuAction("copy"),
            disabled: !hasSelection,
          },
    ];

    // Copy as Markdown (also Cmd/Ctrl+Shift+C): the plain Copy above gives the
    // words alone, this one the `**bold**` / `- ` source. Text only, so it
    // stays off an image block, where Copy copies the image.
    if (!canCopyImage) {
      items.push({
        id: "copyMarkdown",
        label: t("contextMenu.copyAsMarkdown", "Copy as Markdown"),
        icon: <Hash size={16} />,
        action: () => handleContextMenuAction("copyMarkdown"),
        disabled: !hasSelection,
      });
    }

    // Hide edit-related items in readonly mode
    if (!readonly) {
      // On an image block, Cut copies the image bytes then removes the block;
      // otherwise it cuts the current text selection.
      items.push(
        canCopyImage
          ? {
              id: "cut",
              label: t("contextMenu.cut", "Cut"),
              icon: <Scissors size={16} />,
              action: () => {
                // Only remove the block once the image is safely on the
                // clipboard — a failed copy must not destroy the image.
                void copyImageToClipboard(imageUrl!).then(() => {
                  mountedRef.current?.editor.change((c) =>
                    c.deleteBlock({ block: block!.id }),
                  );
                });
              },
            }
          : {
              id: "cut",
              label: t("contextMenu.cut", "Cut"),
              icon: <Scissors size={16} />,
              action: () => handleContextMenuAction("cut"),
              disabled: !hasSelection,
            },
      );

      // Paste reads the system clipboard through `editor.paste`. On the web that
      // is `navigator.clipboard`, gated by the browser: Chromium/Safari
      // prompt-then-allow on this click gesture, Firefox restricts it for pages
      // (the action no-ops gracefully). Native shells instead read via the
      // clipboard bridge wired in the mount effect — `navigator.clipboard` can't
      // run from the native menu's async callback, which has no user activation.
      items.push({
        id: "paste",
        label: t("contextMenu.paste", "Paste"),
        icon: <Clipboard size={16} />,
        action: () => handleContextMenuAction("paste"),
      });
    }

    // Add Download item when cursor is on an image block with a url. (Copying
    // the image is folded into the "Copy" entry above.)
    if (imageUrl) {
      items.push({
        id: "downloadImage",
        label: t("contextMenu.downloadImage", "Download image"),
        icon: <Download size={16} />,
        action: () => {
          void downloadImage(imageUrl, imageAlt);
        },
      });
    }

    // The image's own settings, on the same terms as matrix/table below: a
    // selected image needs no text selection. This is the touch entry point —
    // the on-canvas edit/reposition chrome is revealed by hover, which a finger
    // never produces, and the keyboard toolbar exists only while the keyboard
    // is open, which selecting an image does not do.
    if (!readonly && block?.type === "image") {
      const imageBlockId = block.id;
      items.push({
        id: "editImage",
        label: t("editor.image.editImage", "Edit Image"),
        icon: <ImageIcon size={16} />,
        action: () => {
          const editorApi = mountedRef.current?.editor;
          if (!editorApi) return;
          // Anchor in canvas/container space (the overlay shifts it back into
          // viewport space). On touch this renders as a full-screen drawer, so
          // the point is only a rough origin; on desktop it opens under the
          // right-click. Mirrors the format-button path above.
          const container = wrapperRef.current?.getBoundingClientRect();
          const menu = contextMenuState;
          const x =
            container && menu
              ? menu.x - container.left
              : (container?.width ?? 0) / 2;
          const y = container && menu ? menu.y - container.top : 100;
          openImageUploadMenu(editorApi, imageBlockId, x, y);
        },
      });
      // Offered only for a crop with room to move, and never while the mode is
      // already running — re-entering would re-stamp the origin Cancel restores
      // to. Same test the keyboard toolbar's button uses.
      if (
        mobileToolbar.canRepositionImage &&
        !mobileToolbar.repositioningImage
      ) {
        items.push({
          id: "repositionImage",
          label: t("image.reposition", "Reposition"),
          icon: <Move size={16} />,
          action: () => {
            // From here the pinned on-canvas chrome carries Done/Cancel.
            mountedRef.current?.editor.dispatch(ENTER_IMAGE_REPOSITION, {});
          },
        });
      }
    }

    // "Edit matrix" when the caret sits in a grid construct. Unlike Format this
    // doesn't require a selection — a bare caret in a cell is the primary case —
    // and it opens the same row/column editor the mobile toolbar's matrix button
    // does (a dialog here on desktop, a drawer on touch).
    const matrixMenuCtx =
      !readonly && mountedRef.current
        ? matrixContextForCaret(mountedRef.current.editor)
        : null;
    if (matrixMenuCtx) {
      items.push({
        id: "matrix",
        label: t("editor.math.matrix.title", "Edit matrix"),
        icon: <Grid3x3 size={16} />,
        action: () => openMatrixEditor(),
      });
    }

    // "Edit table" on the same terms: a bare caret in a cell is the primary
    // case, so it needs no selection either, and it opens the grid's own menu at
    // the caret's cell. Pointer devices only — on touch that menu is not
    // rendered on the canvas at all; the keyboard toolbar's table menu is where
    // a table's commands live there, and this entry would open nothing.
    const tableMenuCtx =
      !readonly && !isTouchOnlyDevice() && mountedRef.current
        ? tableContextForCaret(mountedRef.current.editor)
        : null;
    if (tableMenuCtx) {
      items.push({
        id: "table",
        label: t("editor.table.title", "Edit table"),
        icon: <TableIcon size={16} />,
        action: () => openTableEditor(),
      });
    }

    // Add Format submenu for desktop when text is selected (not in readonly
    // mode). Blocks that can't carry inline marks — math and code, per the block
    // registry's `hasFormats: false` — never offer formatting, matching the
    // mobile toolbar, which drops the mark buttons in those contexts.
    // The marks active across the selection (the canonical "all chars carry it"
    // reading, with explicit/caret-inherited formats folded in).
    const marks = mountedRef.current?.editor.state.activeMarks;
    // A table's own `hasFormats` is false — the BLOCK carries no marks — but its
    // cells hold ordinary prose that does, so the caret being in one allows
    // formatting. Same conclusion the mobile toolbar already reached when it
    // keeps its mark buttons in a cell.
    const blockAllowsFormats = block
      ? canHaveFormats(block.type) || tableMenuCtx !== null
      : true;
    // A selection whose every character carries the math mark is an inline-math
    // run; formatting doesn't apply there either, mirroring the mobile toolbar.
    const selectionIsInlineMath = marks?.has("math") ?? false;
    // Math becomes one formula from one piece of text, so it is offered in a
    // table cell but not over a selection that runs across cells.
    const spansCells =
      mountedRef.current !== null &&
      selectionSpansTableCells(mountedRef.current.editor);
    if (
      hasSelection &&
      !isTouchOnlyDevice() &&
      !readonly &&
      blockAllowsFormats &&
      !selectionIsInlineMath
    ) {
      const isBold = marks?.has("strong") ?? false;
      const isItalic = marks?.has("emphasis") ?? false;
      const isCode = marks?.has("code") ?? false;
      const isStrikethrough = marks?.has("strike") ?? false;
      const isMath = marks?.has("math") ?? false;
      const isLink = marks?.has("link") ?? false;

      items.push({
        id: "format",
        label: t("contextMenu.format", "Format"),
        icon: <Type size={16} />,
        children: [
          {
            id: "format-bold",
            label: t("contextMenu.bold", "Bold"),
            icon: <Bold size={16} />,
            action: () =>
              mountedRef.current?.editor.change((c) => c.setMark("strong")),
            active: isBold,
          },
          {
            id: "format-italic",
            label: t("contextMenu.italic", "Italic"),
            icon: <Italic size={16} />,
            action: () =>
              mountedRef.current?.editor.change((c) => c.setMark("emphasis")),
            active: isItalic,
          },
          {
            id: "format-code",
            label: t("contextMenu.code", "Code"),
            icon: <Code size={16} />,
            action: () =>
              mountedRef.current?.editor.change((c) => c.setMark("code")),
            active: isCode,
          },
          {
            id: "format-strikethrough",
            label: t("contextMenu.strikethrough", "Strikethrough"),
            icon: <Strikethrough size={16} />,
            action: () =>
              mountedRef.current?.editor.change((c) => c.setMark("strike")),
            active: isStrikethrough,
          },
          // A togglable mark: over a selection this wraps it as an inline math
          // chip (the chip's visible chars are its LaTeX), mirroring the mobile
          // toolbar's "toggle-math". In a table cell it works inside the one
          // cell; a selection across cells has no single text to become the
          // formula, so the entry is not offered there.
          ...(!spansCells
            ? [
                {
                  id: "format-math",
                  label: t("contextMenu.math", "Math"),
                  icon: <Sigma size={16} />,
                  action: () =>
                    mountedRef.current?.editor.change((c) => c.setMark("math")),
                  active: isMath,
                },
              ]
            : []),
          {
            id: "format-link",
            label: t("contextMenu.link", "Link"),
            icon: <Link size={16} />,
            action: () => {
              const mountedEditor = mountedRef.current?.editor;
              if (!mountedEditor) return;
              const containerRect = wrapperRef.current?.getBoundingClientRect();
              if (!containerRect) return;
              // Edit the link the selection already carries, so it can be
              // changed or removed; otherwise create one from the selection
              // (a text range, or a range inside one table cell).
              openLinkMenuForSelection(
                mountedEditor,
                containerRect.width / 2,
                100,
              );
            },
            active: isLink,
          },
        ],
      });
    }

    return items;
  };

  // The OPEN_CONTEXT_MENU handler is registered once at mount, so it can't close
  // over the per-render `getContextMenuItems` (that would read stale `readonly`,
  // `t`, etc.). Keep a ref pointing at the latest builder for the native path.
  const getContextMenuItemsRef = useRef(getContextMenuItems);
  getContextMenuItemsRef.current = getContextMenuItems;

  // Lock the editor (canvas stops capturing input) while a text-input popover
  // (image upload/edit or link edit) is open — see `modalPopoverOpen`.
  useEffect(() => {
    if (!mountedRef.current?.editor) return;

    const mode = mountedRef.current.editor.state.mode;

    if (modalPopoverOpen) {
      // Set editor to suspended mode when popover opens (only if not already suspended)
      if (mode !== "suspended") {
        mountedRef.current.editor.host.setMode("suspended");
      }
    } else {
      // Restore to edit mode when popover closes (only if currently suspended)
      if (mode === "suspended") {
        mountedRef.current.editor.host.setMode("edit");
      }
    }
  }, [modalPopoverOpen]);

  return (
    <TableToolsContext.Provider value={tableTools}>
      <div
        // The hook owns `containerRef` (it mounts the canvas here); we keep
        // `wrapperRef` for the existing layout/positioning reads. One element,
        // both refs.
        ref={(el) => {
          wrapperRef.current = el;
          containerRef.current = el;
        }}
        onPointerDownCapture={(event) => {
          lastPressWasTouchRef.current = event.pointerType === "touch";
        }}
        // `data-vaul-no-drag` is toggled on this element by scroll position (see
        // the SCROLL handler): absent at the top so a downward drag closes a host
        // drawer, present once scrolled so the swipe scrolls the canvas instead.
        className={cn(
          "relative w-full h-full overflow-hidden focus:outline-none",
          className,
        )}
        // Cap the canvas above the mobile toolbar and the Android IME inset. The
        // toolbar publishes its live full height (persistent bar + any open drawer
        // panel) as `--keyboard-toolbar-height` while mounted, 0px otherwise — so
        // this shrinks the canvas by the real toolbar height, growing when the
        // drawer opens. Keeping `viewport.height` accurate is what lets the engine
        // pin bottom chrome (out-of-view peer indicators, the caret) above the
        // toolbar instead of behind it. Both terms collapse to 0 when the keyboard
        // and toolbar are gone, leaving the plain `h-full` height.
        // The phone find bar docks in the same place and stays up after the
        // keyboard closes, where it floats above the home bar instead.
        // All of that stands at the bottom of the window, and only an editor
        // that reaches down there loses height to it: the room under this one
        // (see useRoomBelow) comes off first. Without that a card near the top
        // of a sheet, nowhere near the keyboard, shrank to the 100px floor.
        style={{
          height: `max(100px, calc(100% - max(0px, max(${Math.max(keyboardHeight, findBarKeyboardInset ?? 0)}px, ${findBarKeyboardInset === null ? "0px" : "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))"}) + var(--keyboard-toolbar-height, 0px) - var(${ROOM_BELOW_VAR}, 0px))))`,
        }}
        // The editable surface and its ARIA semantics (role="textbox",
        // aria-label, aria-multiline) now live on the engine's contenteditable
        // input element; this wrapper is just a layout container.
      >
        {/* Spinner overlay — visible until local storage state is confirmed.
          Absolutely positioned so it overlays the canvas regardless of DOM order,
          preventing the skeleton from pushing the canvas below the viewport
          (which would block mousedown events from reaching the canvas).
          Opaque background: the canvas mounts and paints underneath while this
          is still up (the reveal intentionally waits for the first canvas
          frame), so a transparent overlay would show both at once. */}
        {!isContentReady && (
          <div className="absolute inset-0 z-10 bg-background">
            <EditorLoadingState />
          </div>
        )}
        {/* Slash menu — self-contained, always mounted: it observes the engine's
          TEXT_INPUT command to open and drives CONVERT_BLOCK to apply. */}
        {mountedRef.current?.portalContainer &&
          mountedRef.current.editor &&
          createPortal(
            <SlashActionMenu
              editor={mountedRef.current.editor}
              getContainerRect={getSlashContainerRect}
            />,
            mountedRef.current.portalContainer,
          )}

        {/* Math `\` command menu — Corca-style autocomplete inside math chips. */}
        {mountedRef.current?.portalContainer &&
          mountedRef.current.editor &&
          createPortal(
            <MathCommandMenu
              editor={mountedRef.current.editor}
              getContainerRect={getSlashContainerRect}
            />,
            mountedRef.current.portalContainer,
          )}

        {/* Spellcheck — squiggles, ⌘./Ctrl+. fix-or-next and the suggestion
          popover. Editable mounts only: a
          readonly preview never flags anything. */}
        {!readonly &&
          mountedRef.current?.portalContainer &&
          mountedRef.current.editor &&
          mountedRef.current.doc &&
          createPortal(
            <SpellcheckLayer
              ref={spellLayerRef}
              editor={mountedRef.current.editor}
              doc={mountedRef.current.doc}
              pageId={pageId}
              readonly={readonly}
              getContainerRect={getSlashContainerRect}
              portalContainer={mountedRef.current.portalContainer}
            />,
            mountedRef.current.portalContainer,
          )}

        {/* Context menu portal */}
        {contextMenuState && (
          <ContextMenu
            x={contextMenuState.x}
            y={contextMenuState.y}
            items={getContextMenuItems()}
            onClose={() => {
              // Clears the engine's capture flag (observer) and dismisses the menu
              // (our CLOSE_CONTEXT_MENU handler calls setMenu(null)).
              mountedRef.current?.editor.dispatch(CLOSE_CONTEXT_MENU);
            }}
            collisionBoundary={mountedRef.current?.portalContainer}
            container={mountedRef.current?.portalContainer}
            hoveredItemId={contextMenuState.hoveredItemId}
            openedByTouch={contextMenuState.openedByTouch}
          />
        )}

        {/* Link tooltip + link edit/create popover render via the mark-overlay
          registry below (TasferLinkMark.overlays → "link-tooltip" /
          "link-edit"). */}

        {/* Node-declared overlay slots — located by the engine
          (editor.collectOverlays), rendered here via the NODE_OVERLAYS
          registry. The engine stays framework-free; this is where a node's
          declared `key` becomes a React component, positioned at its rect. */}
        {(() => {
          const mounted = mountedRef.current;
          if (!mounted?.portalContainer) return null;
          return nodeOverlays.map((overlay) => {
            const Component = NODE_OVERLAYS[overlay.key];
            if (!Component) return null;
            return createPortal(
              <div
                key={`${overlay.key}:${overlay.blockId}`}
                // Marks this layer as host-rendered editor chrome. The engine's
                // canvas `mouseleave` handler reads the event's relatedTarget and,
                // when the pointer is crossing onto an element inside this layer
                // (e.g. the image hover toolbar's buttons), keeps the backing hover
                // state alive instead of tearing the overlay down mid-traversal.
                data-editor-overlay=""
                style={{
                  position: "absolute",
                  left: `${overlay.rect.x}px`,
                  top: `${overlay.rect.y}px`,
                  width: `${overlay.rect.width}px`,
                  height: `${overlay.rect.height}px`,
                  pointerEvents: "none",
                }}
              >
                <Component
                  overlay={overlay}
                  editor={mounted.editor}
                  portalContainer={mounted.portalContainer}
                  refocus={mounted.refocus}
                />
              </div>,
              mounted.portalContainer,
            );
          });
        })()}

        {/* Image upload/edit popover + hover buttons render via the node-overlay
          registry above (TasferImageNode.overlays → "image-upload" /
          "image-hover"). The suspended-mode signal is the `modalPopoverOpen`
          mirror, derived from the engine's active menu. */}

        {/* Inline math is edited in place on the canvas — the chip itself renders
          large enough to read/edit (see MathMark's INLINE_MATH_SCALE), so there
          is no separate mirror popover. */}

        {/* Image hover buttons + native image drawer render via the
          node-overlay registry above (TasferImageNode.overlays → "image-hover"
          / "image-upload"). The native link drawer renders via the mark-overlay
          registry (TasferLinkMark → "link-edit"). */}

        {/* Find bar — rendered last so it sits above the canvas container in DOM order */}
        {findBarOpen && (
          <FindBar
            searchText={findSearchText}
            onSearchChange={handleFindSearchChange}
            onNext={handleFindNext}
            onPrevious={handleFindPrevious}
            onClose={handleFindClose}
            currentMatch={findActiveIndex}
            totalMatches={findMatches.length}
            onDockedInsetChange={setFindBarKeyboardInset}
          />
        )}

        {/* Matrix editor — grid preview + row/column steppers. Opened by the
          context-menu "Edit matrix" and the mobile toolbar's matrix button;
          renders as a modal dialog on desktop and a bottom drawer on touch. */}
        {matrixEditor && (
          <MatrixEditor
            open={true}
            rows={matrixEditor.rows}
            cols={matrixEditor.cols}
            onResize={handleMatrixResize}
            onClose={closeMatrixEditor}
          />
        )}

        {/* Rides the soft keyboard: shown while it is open, gone the instant it
          closes (incl. external dismissals), regardless of editor focus.
          Android uses the reported IME inset; iOS resizes the native WebView.
          On iOS this is replaced by the native inputAccessoryView toolbar, so the
          React bar renders on Android/web only. */}
        {mobileToolbarModel.visible &&
          isTouchDevice() &&
          !IS_IOS_NATIVE &&
          // Decided from the same render that mounts the find bar, so this
          // bar's cleanup runs before the find bar publishes its own height.
          !(findBarOpen && isPhoneLayout) && (
          <MobileKeyboardToolbar
            model={mobileToolbarModel}
            onAction={handleMobileToolbarAction}
          />
        )}

        {/* Cursor magnifier for mobile cursor drag repositioning */}
        {magnifierActive &&
          createPortal(
            <CursorMagnifier
              active={magnifierActive}
              getCaretCoords={() =>
                mountedRef.current?.editor.view.coordsAtPos("caret") ?? null
              }
              getTouch={() => latestTouchRef.current}
              contentCanvas={
                wrapperRef.current?.querySelector<HTMLCanvasElement>(
                  "#content-layer",
                ) ?? null
              }
              cursorCanvas={
                wrapperRef.current?.querySelector<HTMLCanvasElement>(
                  "#cursor-layer",
                ) ?? null
              }
              containerRect={
                wrapperRef.current?.getBoundingClientRect() ?? null
              }
            />,
            document.body,
          )}
      </div>
    </TableToolsContext.Provider>
  );
}
