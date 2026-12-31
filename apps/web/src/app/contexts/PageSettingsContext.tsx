import React, {
  createContext,
  useContext,
  useMemo,
  useState,
  useCallback,
  useEffect,
} from "react";
import { invariant } from "@shared/invariant";
import { resolveTheme, type EditorTheme, type FontFamily } from "@tasfer/editor";
import {
  computeSelectionStats,
  type DocumentStats,
  type SelectionSpan,
} from "@/lib/documentStats";
import useLocalStorage from "../hooks/useLocalStorage";
import { isPhoneLayout } from "../../editorTheme";
import type { CursorUser } from "@tasfer/provider-core/cursors";
import type { Block } from "@tasfer/editor";

export type FontStyle = "default" | "serif";

export type EditorWidth = "wide" | "narrow";

/**
 * Display-density scale — a global UI scale factor. It resizes the whole app by
 * rescaling the root `rem` (see {@link applyDensityToRoot}), and rescales the
 * headless editor canvas (which sizes in px, not rem) by the same factor (see
 * {@link editorThemeForDensity}). The seven stops mirror the settings slider:
 * 0.7× (dense) … 1.0× (default) … 1.3× (spacious). Stored as the raw multiplier
 * so the readout ("1.0×"), the root rem, and the canvas scale share one value.
 */
export const DENSITY_STOPS = [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3] as const;
export const DEFAULT_DENSITY = 1;

// The browser default root font size (px) that `rem` resolves against. Density
// scales this so every rem-based dimension in the app grows/shrinks in step.
const BASE_ROOT_FONT_SIZE = 16;

/**
 * Drive the app-wide layout scale by setting the root `font-size` (the px value
 * `rem` is relative to). This is a document-level appearance toggle — like the
 * `.dark` class the theme puts on `<html>` — not per-editor state, so it lives
 * on `document.documentElement`. At 1× we clear the override so the browser /
 * user default wins.
 */
export const applyDensityToRoot = (density: number): void => {
  const root = document.documentElement;
  if (density === DEFAULT_DENSITY) {
    root.style.removeProperty("font-size");
  } else {
    root.style.fontSize = `${BASE_ROOT_FONT_SIZE * density}px`;
  }
};

// The engine's default block styles, resolved once. Only the code block still
// scales from these; the prose blocks use the document type below.
const BASE_BLOCK_STYLES = resolveTheme().blocks;

/** One prose block's type, in px at 1.0× density. */
interface BlockType {
  fontSize: number;
  /** Line box in px (the engine takes a multiple of `fontSize`). */
  line: number;
  fontWeight: string;
  /** Space above the block; the engine skips it on the document's first block. */
  paddingTop: number;
  /** Space below the block. */
  paddingBottom: number;
}

interface DocumentType {
  heading1: BlockType;
  heading2: BlockType;
  heading3: BlockType;
  paragraph: BlockType;
  bulletList: BlockType;
  numberedList: BlockType;
  todoList: BlockType;
  quote: {
    /** Above the quote, on top of the previous block's own space below. */
    marginTop: number;
    /** Below the quote; the next block adds nothing of its own. */
    marginBottom: number;
    /** Rule to text. */
    accentGap: number;
  };
}

const BODY: BlockType = {
  fontSize: 16,
  line: 26,
  fontWeight: "normal",
  paddingTop: 0,
  paddingBottom: 12,
};
// Items of one list sit 4px apart; to-dos keep the flat 12px between blocks.
const LIST_ITEM: BlockType = { ...BODY, paddingBottom: 4 };

/**
 * The document's type: a bold title, semibold section headings, and body text
 * at 16 on a 26 line with a flat 12px between blocks. Headings follow the
 * redesign drawing. The body is looser than the drawing's 16 on 24 with 8px
 * between blocks, to suit IBM Plex Sans, the default document face. Desktop and
 * phone differ only in heading sizes and the space around headings and quotes.
 * Heading 3 is not in the drawing; it continues the scale one step down.
 *
 * The title's space below is 2px under the drawn 18 / 14.
 */
const DESKTOP_TYPE: DocumentType = {
  heading1: { fontSize: 34, line: 44, fontWeight: "700", paddingTop: 26, paddingBottom: 16 },
  heading2: { fontSize: 22, line: 32, fontWeight: "600", paddingTop: 18, paddingBottom: 8 },
  heading3: { fontSize: 18, line: 28, fontWeight: "600", paddingTop: 12, paddingBottom: 8 },
  paragraph: BODY,
  bulletList: LIST_ITEM,
  numberedList: LIST_ITEM,
  todoList: BODY,
  quote: { marginTop: 8, marginBottom: 16, accentGap: 16 },
};

const PHONE_TYPE: DocumentType = {
  heading1: { fontSize: 28, line: 36, fontWeight: "700", paddingTop: 20, paddingBottom: 12 },
  heading2: { fontSize: 20, line: 28, fontWeight: "600", paddingTop: 12, paddingBottom: 8 },
  heading3: { fontSize: 17, line: 24, fontWeight: "600", paddingTop: 10, paddingBottom: 8 },
  paragraph: BODY,
  bulletList: LIST_ITEM,
  numberedList: LIST_ITEM,
  todoList: BODY,
  quote: { marginTop: 6, marginBottom: 14, accentGap: 14 },
};

const TEXT_BLOCKS = [
  "heading1",
  "heading2",
  "heading3",
  "paragraph",
  "bulletList",
  "numberedList",
  "todoList",
] as const;

/**
 * The document's type (sizes, weights, line heights and the space between
 * blocks) as a theme patch, scaled by `density` to match the rem scale applied
 * to the rest of the app. The canvas is headless and sizes in px, so rem changes
 * don't reach it — instead every size and gap is multiplied here (unitless
 * `lineHeight` rides on `fontSize`). Applied per editor instance via
 * `editor.setTheme(...)`, the same headless path used for font family and width;
 * `setTheme` deep-merges, so this rides alongside those patches and reflows the
 * canvas without a re-mount.
 *
 * `phone` picks the phone type; it defaults to the current window, by the same
 * rule as the page gutter.
 */
export const editorThemeForDensity = (
  density: number,
  phone: boolean = isPhoneLayout(),
): EditorTheme => {
  const type = phone ? PHONE_TYPE : DESKTOP_TYPE;
  const blocks: Record<string, Record<string, number | string>> = {};
  for (const key of TEXT_BLOCKS) {
    const block = type[key];
    blocks[key] = {
      fontSize: block.fontSize * density,
      fontWeight: block.fontWeight,
      lineHeight: block.line / block.fontSize,
      paddingTop: block.paddingTop * density,
      paddingBottom: block.paddingBottom * density,
    };
  }
  // The quote is body text behind a rule: no inner padding, so the rule is
  // exactly as tall as the text and the margins carry all the space around it.
  blocks.quote = {
    fontSize: BODY.fontSize * density,
    lineHeight: BODY.line / BODY.fontSize,
    paddingY: 0,
    paddingBottom: 0,
    joinedPaddingY: 2 * density,
    marginTop: type.quote.marginTop * density,
    marginBottom: type.quote.marginBottom * density,
    accentGap: type.quote.accentGap * density,
  };
  blocks.code = {
    fontSize: BASE_BLOCK_STYLES.code.fontSize * density,
    paddingBottom: BASE_BLOCK_STYLES.code.paddingBottom * density,
  };
  // `blocks` is a DeepPartial<BlockStyles>; the Record shape widens the keys, so
  // assert back to the theme's partial style tree.
  return { styles: { blocks } } as EditorTheme;
};

export type PagePermission = "view" | "edit" | "owner";

interface PageSettingsContextType {
  fontStyle: FontStyle;
  setFontStyle: (style: FontStyle) => void;
  editorWidth: EditorWidth;
  setEditorWidth: (width: EditorWidth) => void;
  density: number;
  setDensity: (density: number) => void;
  isSaving: boolean;
  setIsSaving: (isSaving: boolean) => void;
  showWordCount: boolean;
  setShowWordCount: (show: boolean) => void;
  wordCount: number;
  setWordCount: (count: number) => void;
  /**
   * The text span the active editor has selected, or `null` for a bare caret.
   * Statistics follow it: a selection asks "how long is this part", not "how
   * long is the document" (see {@link selectionStats}).
   */
  selectionSpan: SelectionSpan | null;
  setSelectionSpan: (span: SelectionSpan | null) => void;
  /** Statistics for {@link selectionSpan}, or `null` when nothing is selected. */
  selectionStats: DocumentStats | null;
  activeUsers: CursorUser[];
  setActiveUsers: (users: CursorUser[]) => void;
  // Snapshot restore
  pageId: string | null;
  setPageId: (pageId: string | null) => void;
  currentBlocks: Block[];
  setCurrentBlocks: (blocks: Block[]) => void;
  onRestoreSnapshot: ((blocks: Block[]) => void) | null;
  setOnRestoreSnapshot: (callback: ((blocks: Block[]) => void) | null) => void;
  // Permission
  permission: PagePermission;
  setPermission: (permission: PagePermission) => void;
  /**
   * The open page is hidden from the app — archived, or inside an archived
   * space — and shown read-only. The top action bar reads this to wash itself
   * as the archived banner's surface; EditorPage portals the banner into it in
   * place of the breadcrumb.
   */
  isPageArchived: boolean;
  setIsPageArchived: (archived: boolean) => void;
  // Find in document
  onOpenFind: (() => void) | null;
  setOnOpenFind: (callback: (() => void) | null) => void;
  /**
   * The find bar is open on the page. On phone it takes the place of the
   * page's bottom bar, which reads this to step aside.
   */
  isFindOpen: boolean;
  setIsFindOpen: (open: boolean) => void;
  /**
   * Starts the cover flow on the open page: adds an image at the top and opens
   * its upload picker. Null when the page already has a cover or cannot be
   * edited, so the page menu knows to leave its row out.
   */
  onAddCover: (() => void) | null;
  setOnAddCover: (callback: (() => void) | null) => void;
}

const PageSettingsContext = createContext<PageSettingsContextType | undefined>(
  undefined
);

export const fontStyleToFamily = (style: FontStyle): FontFamily => {
  return style === "serif" ? "libre-baskerville" : "ibm-plex-sans";
};

// Target reading-column width (px) for the "narrow" editor-width setting. The
// canvas is headless, so width is expressed as horizontal padding rather than a
// CSS max-width (see horizontalPaddingForWidth).
export const NARROW_CONTENT_WIDTH = 720;
// Mirrors the engine's default desktop gutter (packages/editor styles.ts).
const WIDE_HORIZONTAL_PADDING = 40;
// The phone page gutter in the redesign (the engine's own default is 16).
const MOBILE_HORIZONTAL_PADDING = 20;

/**
 * Symmetric horizontal canvas padding (px) for the selected editor width. The
 * width control is desktop-only, so on narrow (mobile) screens we use the
 * phone gutter and ignore the setting. On wide screens "wide"
 * keeps the default gutter while "narrow" centers a fixed reading column,
 * clamped so it never shrinks below the default gutter on smaller containers.
 */
export const horizontalPaddingForWidth = (
  editorWidth: EditorWidth,
  containerWidth: number,
  isWideScreen: boolean,
): number => {
  if (!isWideScreen) return MOBILE_HORIZONTAL_PADDING;
  if (editorWidth === "wide") return WIDE_HORIZONTAL_PADDING;
  return Math.max(
    WIDE_HORIZONTAL_PADDING,
    (containerWidth - NARROW_CONTENT_WIDTH) / 2,
  );
};

// A little room beside the strip along the crease, which has a margin itself.
const FOLD_GAP = 4;

/**
 * Side padding that keeps the text column out of a folding phone's crease. A
 * column that would run across it moves to the roomier side; "wide" is the
 * person asking for the whole page, so it still spans. `container` and `fold`
 * are both measured from the window's left.
 */
export const paddingAroundFold = (
  padding: number,
  editorWidth: EditorWidth,
  container: { left: number; right: number },
  fold: { left: number; right: number } | null,
): { left: number; right: number } => {
  const even = { left: padding, right: padding };
  if (!fold) return even;
  // The sidebar ends at the crease and the page fills the other half. That is
  // about a phone's width, so it takes the phone's gutter.
  if (container.left >= fold.left || container.right <= fold.right) {
    const gutter = Math.min(padding, MOBILE_HORIZONTAL_PADDING);
    return container.left >= fold.left
      ? { left: Math.max(gutter, fold.right - container.left), right: gutter }
      : { left: gutter, right: Math.max(gutter, container.right - fold.left) };
  }
  const start = container.left + padding;
  const end = container.right - padding;
  if (editorWidth === "wide" || end <= fold.left || start >= fold.right) {
    return even;
  }
  return fold.left - start >= end - fold.right
    ? { left: padding, right: container.right - fold.left + FOLD_GAP }
    : { left: fold.right + FOLD_GAP - container.left, right: padding };
};

export const PageSettingsProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [fontStyle, setFontStyleState] = useLocalStorage<FontStyle>("pageSettings.fontStyle", "default");
  const [editorWidth, setEditorWidthState] = useLocalStorage<EditorWidth>("pageSettings.editorWidth", "narrow");
  const [density, setDensityState] = useLocalStorage<number>("pageSettings.density", DEFAULT_DENSITY);
  const [isSaving, setIsSaving] = useState(false);
  const [showWordCount, setShowWordCountState] = useLocalStorage<boolean>("pageSettings.showWordCount", false);
  const [wordCount, setWordCount] = useState(0);
  const [selectionSpan, setSelectionSpan] = useState<SelectionSpan | null>(null);
  const [activeUsers, setActiveUsers] = useState<CursorUser[]>([]);
  // Snapshot restore state
  const [pageId, setPageId] = useState<string | null>(null);
  const [currentBlocks, setCurrentBlocks] = useState<Block[]>([]);
  const [onRestoreSnapshot, setOnRestoreSnapshotState] = useState<((blocks: Block[]) => void) | null>(null);
  const [permission, setPermission] = useState<PagePermission>("owner");
  const [isPageArchived, setIsPageArchived] = useState(false);
  const [onOpenFind, setOnOpenFindState] = useState<(() => void) | null>(null);
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [onAddCover, setOnAddCoverState] = useState<(() => void) | null>(null);

  // The selected family is applied per editor instance: MountedEditor reads
  // `fontStyle` and pushes it via `editor.setTheme({ fontFamily })` (no global).
  const setFontStyle = useCallback((style: FontStyle) => {
    setFontStyleState(style);
  }, [setFontStyleState]);

  // Applied per editor instance: MountedEditor reads `editorWidth` and pushes
  // canvas padding via `editor.setTheme({ styles: { canvas } })` (no global).
  const setEditorWidth = useCallback((width: EditorWidth) => {
    setEditorWidthState(width);
  }, [setEditorWidthState]);

  // Two sinks read `density`: the root rem (applied here, app-wide) and each
  // MountedEditor (which rescales its headless canvas via setTheme).
  const setDensity = useCallback((value: number) => {
    setDensityState(value);
  }, [setDensityState]);

  // Rescale the whole layout by driving the root rem. Runs on mount (restoring a
  // persisted density) and on every change. Document-level, so it's applied here
  // once rather than per editor.
  useEffect(() => {
    applyDensityToRoot(density ?? DEFAULT_DENSITY);
  }, [density]);

  // Derived here rather than at each read so the pill and the details surface
  // share one computation, and so an edit under a held selection re-counts it.
  const selectionStats = useMemo(
    () =>
      selectionSpan ? computeSelectionStats(currentBlocks, selectionSpan) : null,
    [selectionSpan, currentBlocks],
  );

  const setShowWordCount = useCallback((show: boolean) => {
    setShowWordCountState(show);
  }, [setShowWordCountState]);

  // Wrap setOnRestoreSnapshot to handle function state properly
  const setOnRestoreSnapshot = useCallback((callback: ((blocks: Block[]) => void) | null) => {
    setOnRestoreSnapshotState(() => callback);
  }, []);

  const setOnOpenFind = useCallback((callback: (() => void) | null) => {
    setOnOpenFindState(() => callback);
  }, []);

  const setOnAddCover = useCallback((callback: (() => void) | null) => {
    setOnAddCoverState(() => callback);
  }, []);

  return (
    <PageSettingsContext.Provider
      value={{
        fontStyle: fontStyle ?? "default",
        setFontStyle,
        editorWidth: editorWidth ?? "narrow",
        setEditorWidth,
        density: density ?? DEFAULT_DENSITY,
        setDensity,
        isSaving,
        setIsSaving,
        showWordCount: showWordCount ?? false,
        setShowWordCount,
        wordCount,
        setWordCount,
        selectionSpan,
        setSelectionSpan,
        selectionStats,
        activeUsers,
        setActiveUsers,
        pageId,
        setPageId,
        currentBlocks,
        setCurrentBlocks,
        onRestoreSnapshot,
        setOnRestoreSnapshot,
        permission,
        setPermission,
        isPageArchived,
        setIsPageArchived,
        onOpenFind,
        setOnOpenFind,
        isFindOpen,
        setIsFindOpen,
        onAddCover,
        setOnAddCover,
      }}
    >
      {children}
    </PageSettingsContext.Provider>
  );
};

export const usePageSettings = (): PageSettingsContextType => {
  const context = useContext(PageSettingsContext);
  invariant(context, "usePageSettings must be used within a PageSettingsProvider");
  return context;
};

