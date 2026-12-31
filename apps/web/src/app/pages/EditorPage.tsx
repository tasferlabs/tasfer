import type { SyncState } from "@/app/hooks/useP2PRoom";
import {
  formatRecurrence,
  parseRecurrence,
  shiftRule,
} from "@/platform/recurrence";
import { RepeatRow } from "./CalendarPage/RepeatRow";
import DateTimePicker from "@/components/datetimepickers/DateTimePicker";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatDatePreferred,
  formatTimePreferred,
  getResolvedTimezone,
} from "@/lib/dateTimePreferences";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import {
  contentSelectionSpan,
  countWordsFromBlocks,
  selectionSpanFromRange,
  type SelectionSpan,
} from "@/lib/documentStats";
import { deriveTitles } from "@/lib/pageTitle";
import { buildEnvTable, buildIssueUrl, useReportPath } from "@/lib/reportIssue";
import {
  DURATION_OPTIONS,
  formatDurationLabel,
  type TFunction,
} from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useQueryClient } from "@tanstack/react-query";
import { type Block } from "@tasfer/editor";
import type { CursorUser } from "@tasfer/provider-core/cursors";
import { debounce } from "lodash-es";
import {
  Calendar,
  CalendarX,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Github,
  History,
  Image as ImageIcon,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  Minus,
  Plus,
  Quote,
  Search,
  Sigma,
  Table,
  Trash,
  TriangleAlert,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import {
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ActiveUsersAvatars } from "../components/ActiveUsersAvatars";
import { PhoneSheet } from "../components/PageDialogShell";
import { PageSettings } from "../components/PageSettings";
import { TopActionBarPortal } from "../layout/TopActionBarSlot";
import { MountedEditor } from "../MountedEditor";
import { TitlePreview } from "../TitlePreview";

import { useP2PPageEvents } from "@/app/hooks/useP2PPageEvents";
import { PagePicker } from "@/components/PagePicker";
import clsx from "clsx";
import {
  getArchivedPage,
  getPage,
  rebuildPageBlocks,
  useCreatePage,
  useGetPage,
  useGetPages,
  useMovePage,
  useRestorePage,
  useUpdatePage,
  type ArchivedPageRef,
} from "../api/pages.api";
import { useUnarchiveSpace } from "../api/spaces.api";
import { ArchivedPageBanner } from "../components/ArchivedPageBanner";
import { useToast } from "../components/Toast";
import CorruptionErrorState from "../components/illustrations/corruption-state";
import EmptyStateIllustration from "../components/illustrations/empty-state";

import { openImageUploadMenu } from "@/editorSchema";
import { imageBleedHeight } from "@tasfer/editor/internal";
import NotFoundStateIllustration from "../components/illustrations/not-found-state";
import { useActiveEditor } from "../contexts/ActiveEditorContext";
import {
  NARROW_CONTENT_WIDTH,
  usePageSettings,
} from "../contexts/PageSettingsContext";
import { useSpaces } from "../contexts/SpaceContext";
import { useTreeExpand } from "../contexts/TreeExpandContext";
import { useSpacePrefs } from "../contexts/SpacePrefsContext";
import { useDebouncedSave } from "../hooks/useDebouncedSave";
import useSidebar from "../hooks/useSidebar";
import { useNavigationPrompt } from "../hooks/useNavigationPrompt";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { useSafeAreaInsets } from "../hooks/useSafeAreaInsets";
import useKeyboardInset from "../hooks/useKeyboardInset";
import type { PageFrontier } from "@/platform/types";
import style from "./EditorPage.module.css";

const SnapshotRestore = lazy(() =>
  import("../components/SnapshotRestore").then((module) => ({
    default: module.SnapshotRestore,
  })),
);

// Height of the desktop page tag row (Schedule / Add cover): a fixed 36px strip
// (`h-9` below) with its 28px buttons centred in it. Reserved as canvas top
// padding so document content starts below the row, which puts the title where
// the redesign draws it. When the page opens with a cover image (a first
// full-width image bleeds to the very top of the canvas), the same-size strip
// re-emerges below the cover and the row is translated down onto it — see the
// tag-row effect below.
const SCHEDULE_TAG_HEIGHT = 36;
const SCHEDULE_TAG_PADDING = { paddingTop: SCHEDULE_TAG_HEIGHT } as const;
// Phone: no tag row (Schedule is in the bottom bar and Add cover in the page
// menu), so the title starts a short step under the top bar, and the last lines
// can scroll clear of the floating bottom buttons.
const PHONE_CANVAS_PADDING = { paddingTop: 10, paddingBottom: 110 } as const;
// A touch selection handle on the first line stands 20px above it, and the
// 10px step cut its knob off at the canvas edge. So the phone canvas slides
// this far up under the see-through top bar and takes the same amount as extra
// top padding: the title stays where it was, and the knob has room. Not done
// when the page opens with a cover image, which is drawn from the canvas top
// and would move with it.
const PHONE_CANVAS_LIFT = 12;
const PHONE_LIFTED_CANVAS_PADDING = {
  ...PHONE_CANVAS_PADDING,
  paddingTop: PHONE_CANVAS_PADDING.paddingTop + PHONE_CANVAS_LIFT,
} as const;
// Apple: where the floating bottom bar's top edge sits above the screen's
// bottom edge. Mirrors `.phoneBar` in EditorPage.module.css (48px tall, 6px
// into the home-indicator area, never closer than 10px to the edge).
const PHONE_BAR_HEIGHT = 48;
function floatingPhoneBarTop(safeAreaBottom: number): number {
  return Math.max(10, safeAreaBottom - 6) + PHONE_BAR_HEIGHT;
}
// Material: the bottom bar is docked under the page instead of floating over
// it, so the last lines only have to clear the word-count chip above the bar.
const MATERIAL_CANVAS_PADDING_BOTTOM = 64;
const MATERIAL_CANVAS_PADDING = {
  ...PHONE_CANVAS_PADDING,
  paddingBottom: MATERIAL_CANVAS_PADDING_BOTTOM,
} as const;
const MATERIAL_LIFTED_CANVAS_PADDING = {
  ...PHONE_LIFTED_CANVAS_PADDING,
  paddingBottom: MATERIAL_CANVAS_PADDING_BOTTOM,
} as const;

// Quiet text-button styling shared by the page-top tag row (schedule, add
// cover): muted icon + label that brighten on hover, like inline page
// controls rather than pill badges.
const PAGE_TAG_CLASS =
  "text-muted-foreground hover:text-foreground gap-1.5 tabular-nums mobile:h-11";

export default function EditorPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const isNewPageDeepLink = !id && searchParams.has("new");
  const queryClient = useQueryClient();
  const {
    setIsSaving: setGlobalIsSaving,
    setWordCount,
    setSelectionSpan,
    setActiveUsers,
    setPageId,
    setCurrentBlocks,
    setOnRestoreSnapshot,
    setPermission,
    setIsPageArchived,
  } = usePageSettings();
  const { mutateAsync: updatePage } = useUpdatePage();
  // Permission level from the API - determines if editor is readonly
  const [permission, setLocalPermission] = useState<"view" | "edit" | "owner">(
    "owner",
  );
  // State for loading page blocks once on mount
  const [pageSnapshot, setPageSnapshot] = useState<Block[] | null>(null);
  const [pageFrontier, setPageFrontier] = useState<PageFrontier>();
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  // Track if page was deleted by another user (via WebSocket)
  const [isDeletedByOther, setIsDeletedByOther] = useState(false);
  // Set when the URL points at a page the app no longer shows — archived
  // itself, or live inside an archived space. It opens read-only behind a
  // restore banner instead of looking like a page that never existed.
  const [archivedPage, setArchivedPage] = useState<ArchivedPageRef | null>(
    null,
  );
  // Bumped after a restore so the load effect re-runs against the live page.
  const [reloadToken, setReloadToken] = useState(0);
  // Persisted editor state - once entered, stays until user takes action
  const [persistedState, setPersistedState] = useState<
    "empty" | "not-found" | "error" | "corrupted" | null
  >(null);
  // The page's title always mirrors its heading: it is auto-derived from the
  // document content on every local edit (see handleSave). This tracks the last
  // derived value so we only write the record string when it actually changes.
  const [currentTitle, setCurrentTitle] = useState<string>("");
  // The page's actual space_id (from DB), used for P2P sync routing
  const [pageSpaceId, setPageSpaceId] = useState<string | null>(null);
  // Live sync state
  const [_syncState, setSyncState] = useState<SyncState>({
    status: "disconnected",
  });
  // Track editor canvas scroll position for scrolling overlay elements (ref to avoid re-renders)
  const scheduleTagRef = useRef<HTMLDivElement>(null);
  // Tag-row geometry, mutated imperatively (no re-render per scroll frame): the
  // row sits at the top of the page, or directly below the cover image when the
  // document starts with one. Cover bottom is in document space; the transform
  // combines it with the live scroll offset.
  const tagRowCoverBottomRef = useRef(0);
  const tagRowScrollYRef = useRef(0);
  const applyTagRowTransform = useCallback(() => {
    if (scheduleTagRef.current) {
      scheduleTagRef.current.style.transform = `translateY(${
        tagRowCoverBottomRef.current - tagRowScrollYRef.current
      }px)`;
    }
  }, []);
  // Restore function ref from MountedEditor
  const restoreFnRef = useRef<((blocks: Block[]) => void) | null>(null);

  const { editor: activeEditor, setEditor: setActiveEditor } =
    useActiveEditor();
  const { isMobile } = useMobileLayout();
  // Material docks the page's bottom bar under the page; Apple floats it over.
  const dockedBottomBar = usePhoneLook() === "material";
  const [hasCover, setHasCover] = useState(false);
  const canvasLift = isMobile && !hasCover ? PHONE_CANVAS_LIFT : 0;
  // The badge for a collaborator further down the page sits at the canvas
  // bottom. While the phone bar is up that is not the home-indicator line:
  // Apple floats the bar over the page, so the badge goes just above it;
  // Material docks it under the page, so the canvas already ends clear.
  const safeArea = useSafeAreaInsets();
  const [phoneBarVisible, setPhoneBarVisible] = useState(false);
  const peerIndicatorInsetBottom = !phoneBarVisible
    ? undefined
    : dockedBottomBar
      ? 0
      : floatingPhoneBarTop(safeArea.bottom);
  const canvasPadding = !isMobile
    ? SCHEDULE_TAG_PADDING
    : canvasLift > 0
      ? dockedBottomBar
        ? MATERIAL_LIFTED_CANVAS_PADDING
        : PHONE_LIFTED_CANVAS_PADDING
      : dockedBottomBar
        ? MATERIAL_CANVAS_PADDING
        : PHONE_CANVAS_PADDING;
  // The lifted strip is only for what stands above the first line. Once the
  // page scrolls, hide it again so text still stops at the bar's bottom edge.
  const editorAreaRef = useRef<HTMLDivElement>(null);
  const applyCanvasLiftClip = useCallback(() => {
    const area = editorAreaRef.current;
    if (!area) return;
    const hidden = Math.min(canvasLift, Math.max(0, tagRowScrollYRef.current));
    area.style.clipPath = hidden > 0 ? `inset(${hidden}px 0 0 0)` : "";
  }, [canvasLift]);
  useEffect(applyCanvasLiftClip, [applyCanvasLiftClip]);
  // The padding prop is read when the editor mounts; push a later change
  // (window resized across the phone breakpoint) into the live editor.
  useEffect(() => {
    activeEditor?.setTheme({ styles: { canvas: canvasPadding } });
  }, [activeEditor, canvasPadding]);
  const navigate = useNavigate();
  const { firstSpaceId, setLastSpaceId } = useSpaces();
  // Remembered so a later screen with no page of its own, such as "Page not
  // found", carries on in the space the person was in.
  useEffect(() => {
    if (pageSpaceId) setLastSpaceId(pageSpaceId);
  }, [pageSpaceId, setLastSpaceId]);
  const treeExpand = useTreeExpand();
  const spacePrefs = useSpacePrefs();
  // Only consulted on the bare /page route, to tell "no pages" from loading.
  const { data: pages, isLoading: isLoadingPages } = useGetPages(
    firstSpaceId,
    null,
  );

  // Create debounced word count updater (500ms delay for performance)
  const debouncedWordCountUpdate = useRef(
    debounce((blocks: Block[]) => {
      const count = countWordsFromBlocks(blocks);
      setWordCount(count);
    }, 500),
  ).current;

  // Follow the selection so the word-count pill and the statistics surface
  // report the selected text instead of the whole document. Debounced because a
  // drag-select emits a span per pointer move, and each one re-counts.
  const debouncedSelectionUpdate = useRef(
    debounce((span: SelectionSpan | null) => {
      setSelectionSpan(span);
    }, 200),
  ).current;

  // Ref for the last derived title to avoid stale closures in the save callback.
  const currentTitleRef = useRef(currentTitle);
  useEffect(() => {
    currentTitleRef.current = currentTitle;
  }, [currentTitle]);
  // The title's rich (markdown) projection, tracked the same way. A ref only —
  // nothing renders it here; it exists so marks-only edits to the heading
  // (bolding a word changes no visible text) still persist a fresh titleMd.
  const currentTitleMdRef = useRef<string>("");

  useEffect(() => {
    if (id) {
      setPageId(id);
      // Reset deleted state when navigating to a new page
      setIsDeletedByOther(false);
    }
    // Reset persisted state and scroll position when ID changes (user navigated)
    setPersistedState(null);
    tagRowCoverBottomRef.current = 0;
    tagRowScrollYRef.current = 0;
    applyTagRowTransform();
    // Reset permission to owner (will be updated after page load)
    setLocalPermission("owner");
    setPermission("owner");
    return () => {
      setPageId(null);
    };
  }, [id, setPageId, setPermission, applyTagRowTransform]);

  // Keep the tag row out of the cover image: when the document starts with a
  // full-width image it bleeds to the very top of the canvas, and the strip
  // reserved by SCHEDULE_TAG_PADDING re-emerges below it (see ImageNode) — so
  // drop the row onto that strip. Re-read on every editor tick so
  // the row follows cover add/remove, image resize, and upload placeholder →
  // real image transitions; scroll-follow shares the transform via onScroll.
  useEffect(() => {
    if (!activeEditor) return;
    const recompute = () => {
      const first = activeEditor.query.block("start");
      tagRowCoverBottomRef.current =
        (first?.type === "image"
          ? imageBleedHeight(first.attrs, activeEditor.view.getStyles())
          : null) ?? 0;
      tagRowScrollYRef.current = activeEditor.view.getScrollY();
      applyTagRowTransform();
      setHasCover(tagRowCoverBottomRef.current > 0);
      applyCanvasLiftClip();
    };
    recompute();
    return activeEditor.subscribe(recompute);
  }, [activeEditor, applyTagRowTransform, applyCanvasLiftClip]);

  // Publish the active editor's selected span. `change` is subscribed alongside
  // `selectionchange` because the engine reports a tick that also edited content
  // as a change only — typing inside a selection replaces it, and the pill has
  // to drop back to the document count when it does.
  useEffect(() => {
    if (!activeEditor) return;
    const sync = () => {
      const span =
        selectionSpanFromRange(activeEditor.state.selection.range) ??
        contentSelectionSpan(activeEditor);
      // Losing the selection applies at once — it costs no counting, and
      // deferring it would leave a stale span over freshly edited blocks (typing
      // over a selection is exactly that case).
      if (!span) {
        debouncedSelectionUpdate.cancel();
        setSelectionSpan(null);
        return;
      }
      debouncedSelectionUpdate(span);
    };
    sync();
    const offSelection = activeEditor.on("selectionchange", sync);
    const offChange = activeEditor.on("change", sync);
    return () => {
      offSelection();
      offChange();
      debouncedSelectionUpdate.cancel();
      setSelectionSpan(null);
    };
  }, [activeEditor, debouncedSelectionUpdate, setSelectionSpan]);

  // Listen for page deletion events (both local and remote)
  useP2PPageEvents({
    onPageDeleted: (deletedPageId) => {
      if (deletedPageId === id) {
        setIsDeletedByOther(true);
        // Leave the deleted page, but open nothing in its place: which page
        // comes next is the person's call.
        navigate("/page", { replace: true });
      }
    },
  });

  // Set persisted state when entering error/empty conditions
  // Once set, this state persists until user navigates (id changes)
  useEffect(() => {
    if (persistedState !== null) return; // Already in a persisted state

    if (!id) {
      // No page ID - check if we should show empty state
      if (firstSpaceId && !isLoadingPages && (!pages || pages.length === 0)) {
        setPersistedState("empty");
      }
    } else {
      // Have page ID - check if we should show not-found state
      if (
        !isLoading &&
        !archivedPage &&
        (isError || pageSnapshot === null || isDeletedByOther)
      ) {
        setPersistedState("not-found");
        // Forget the dead page so "/" doesn't redirect back to it
        localStorage.removeItem("lastRoute");
      }
    }
  }, [
    id,
    firstSpaceId,
    isLoadingPages,
    pages,
    isLoading,
    isError,
    pageSnapshot,
    isDeletedByOther,
    archivedPage,
    persistedState,
  ]);

  // Cleanup debounced word count on unmount
  useEffect(() => {
    return () => {
      debouncedWordCountUpdate.cancel();
    };
  }, [debouncedWordCountUpdate]);

  // Fetch page snapshot once on mount or when ID changes
  useEffect(() => {
    if (!id) return;

    let cancelled = false;

    async function loadPageData() {
      setIsLoading(true);
      setIsError(false);
      setArchivedPage(null);

      try {
        const page = await getPage(id!);
        if (!cancelled) {
          const blocks = page.blocks || [];
          // The page is live but its space is archived, so it loads while being
          // absent from the sidebar. Show it read-only behind the banner rather
          // than let edits go into a space nothing can see.
          if (page.spaceArchivedAt && (await showArchived(blocks))) return;
          // Detect corrupted/empty page data — a valid page must have at least one visible block
          const hasVisibleBlocks = blocks.some((b) => !b.deleted);
          if (!hasVisibleBlocks) {
            // Page exists but has no content — mark as corrupted so user can recover from snapshots
            setPageSnapshot(blocks);
            setPageFrontier(page.frontier);
            setCurrentTitle(page.title || "");
            currentTitleMdRef.current = page.titleMd || "";
            setPageSpaceId(page.spaceId ?? null);
            setLocalPermission("owner");
            setPermission("owner");
            setIsLoading(false);
            setPersistedState("corrupted");
            return;
          }
          setPageSnapshot(blocks);
          setPageFrontier(page.frontier);
          setCurrentTitle(page.title || "");
          currentTitleMdRef.current = page.titleMd || "";
          // Store the page's actual space ID for P2P sync routing
          setPageSpaceId(page.spaceId ?? null);
          // Track permission
          const perm = "owner";
          setLocalPermission(perm);
          setPermission(perm);
          setIsLoading(false);
          // Word count is intentionally deferred through the existing
          // debounced update path. Large documents should become interactive
          // before this full-content scan runs.
          debouncedWordCountUpdate(blocks);
          // Reveal the page in the sidebar: open its space and every
          // ancestor page.
          if (page.spaceId) spacePrefs.expand(page.spaceId);
          if (page.parents && page.parents.length > 0) {
            treeExpand.expandMany(page.parents.map((p) => p.id));
          }
        }
      } catch (error) {
        // `pages.get` filters archived rows, so a link saved before the page
        // was archived lands here rather than on a missing id. Rebuild it
        // read-only from the op log instead of claiming it never existed.
        if (!cancelled && (await showArchived())) return;
        console.error("Failed to load page:", error);
        if (!cancelled) {
          setIsError(true);
          setIsLoading(false);
        }
      }
    }

    // Mount the page read-only behind the archived banner. `blocks` is passed
    // when the page still loaded normally; otherwise the content is rebuilt
    // from the op log, which `pages.rebuild` reads with no archived filter.
    async function showArchived(blocks?: Block[]): Promise<boolean> {
      try {
        const ref = await getArchivedPage(id!);
        if (!ref || cancelled) return false;
        const content =
          blocks ?? (await rebuildPageBlocks(id!));
        if (cancelled) return true;
        setArchivedPage(ref);
        setPageSnapshot(content);
        setCurrentTitle(ref.title || "");
        currentTitleMdRef.current = ref.titleMd || "";
        setPageSpaceId(ref.spaceId ?? null);
        setLocalPermission("view");
        setPermission("view");
        setIsLoading(false);
        // Don't let "/" bounce back into a page the user deleted.
        localStorage.removeItem("lastRoute");
        return true;
      } catch {
        return false;
      }
    }

    loadPageData();

    return () => {
      cancelled = true;
    };
    // reloadToken re-runs the load after a restore, against the live page.
  }, [id, reloadToken, debouncedWordCountUpdate]);

  // Debounced save callback - only called for local user-initiated changes
  // Remote peer updates are NOT persisted by this user; peers handle saving their own changes
  // IMPORTANT: pageId is passed with the data to avoid race conditions when switching pages
  const handleSave = useCallback(
    async ({ pageId, blocks }: { pageId: string; blocks: Block[] }) => {
      if (!pageId) return;

      try {
        const updateData: { id: string; title?: string; titleMd?: string } = {
          id: pageId,
        };

        let titleChanged = false;
        // The title always mirrors the heading — derive it from content and save
        // whenever it changes (only while we're still on the same page). Both
        // projections are checked independently: a marks-only edit changes the
        // markdown but not the visible text.
        if (pageId === id) {
          const { title: extractedTitle, titleMd: extractedTitleMd } =
            deriveTitles(blocks);
          if (extractedTitle !== currentTitleRef.current) {
            updateData.title = extractedTitle;
            setCurrentTitle(extractedTitle);
            titleChanged = true;
          }
          if (extractedTitleMd !== currentTitleMdRef.current) {
            updateData.titleMd = extractedTitleMd;
            currentTitleMdRef.current = extractedTitleMd;
            titleChanged = true;
          }
        }

        await updatePage(updateData);

        // Invalidate page list queries AFTER save completes so sidebar gets updated title
        if (titleChanged) {
          queryClient.invalidateQueries({ queryKey: ["pages"] });
          queryClient.invalidateQueries({ queryKey: ["page"] });
        }
      } catch (error) {
        console.error("Failed to save content:", error);
      }
    },
    [id, updatePage, queryClient],
  );

  const {
    save: debouncedSave,
    flush,
    isSaving,
  } = useDebouncedSave(handleSave, 1000);

  // Sync local isSaving state with global context
  useEffect(() => {
    setGlobalIsSaving(isSaving);
  }, [isSaving, setGlobalIsSaving]);

  // Handle content changes from editor (local changes only - for saving)
  // Captures current page ID to ensure save targets the correct page
  const handleContentChange = useCallback(
    (blocks: Block[]) => {
      if (!id) return;
      debouncedSave({ pageId: id, blocks });
    },
    [id, debouncedSave],
  );

  // Handle all content updates (local and remote - for word count)
  const handleContentUpdate = useCallback(
    (blocks: Block[]) => {
      debouncedWordCountUpdate(blocks);
      setCurrentBlocks(blocks);
    },
    [debouncedWordCountUpdate, setCurrentBlocks],
  );

  // Handle snapshot restoration
  const handleRestoreSnapshot = useCallback(
    (blocks: Block[]) => {
      if (!id) return;
      // Restore only works through a mounted editor, where it emits CRDT ops
      // against the live op-log. Without one (e.g. a corrupted page) an
      // in-memory swap would not persist and the page would rebuild to the same
      // broken state on reopen — that flow forks instead. See EditorCorruptedState.
      if (!restoreFnRef.current) return;
      restoreFnRef.current(blocks);
    },
    [id],
  );

  // Expose restore callback to context (not in readonly mode)
  useEffect(() => {
    if (permission === "view") return;
    setOnRestoreSnapshot(handleRestoreSnapshot);
    return () => {
      setOnRestoreSnapshot(null);
    };
  }, [handleRestoreSnapshot, setOnRestoreSnapshot, permission]);

  // Bring an archived page back and hand the editor over to the live page.
  const handleRestored = useCallback(() => {
    if (!id) return;
    setArchivedPage(null);
    setLocalPermission("owner");
    setPermission("owner");
    // Showing it archived forgot the route; it is a live page again.
    localStorage.setItem("lastRoute", `/page/${id}`);
    queryClient.invalidateQueries({ queryKey: ["page", id] });
    setReloadToken((token) => token + 1);
  }, [id, queryClient, setPermission]);

  const { mutateAsync: restorePage } = useRestorePage();
  const { mutateAsync: unarchiveSpace } = useUnarchiveSpace();
  const [isRestoringArchived, setIsRestoringArchived] = useState(false);

  const handleRestoreArchived = useCallback(async () => {
    if (!archivedPage) return;
    setIsRestoringArchived(true);
    try {
      // An archived space has to come back first, or the page is restored into
      // a space nothing can see. When only the space was archived the page is
      // already live and there is nothing to restore at the page level.
      if (archivedPage.archivedSpaceId) {
        await unarchiveSpace(archivedPage.archivedSpaceId);
      }
      if (archivedPage.restoreRootId) {
        await restorePage({ id: archivedPage.restoreRootId });
      }
      handleRestored();
    } catch (error) {
      console.error("Failed to restore archived page:", error);
      toast.error(t("archive.restoreFailed", "Couldn't restore the page"));
    } finally {
      setIsRestoringArchived(false);
    }
  }, [archivedPage, restorePage, unarchiveSpace, handleRestored, toast, t]);

  // Let the top action bar carry the banner's tint while an archived page is
  // open, and drop it when the editor goes away.
  useEffect(() => {
    setIsPageArchived(archivedPage !== null);
    return () => setIsPageArchived(false);
  }, [archivedPage, setIsPageArchived]);

  // Prompt user before in-app navigation if saving
  useNavigationPrompt(isSaving);

  // Flush pending saves and reset saving state before unmount
  useEffect(() => {
    return () => {
      flush();
      setGlobalIsSaving(false);
    };
  }, [flush, setGlobalIsSaving]);

  // Handle awareness changes from collaborators
  const handleAwarenessChange = useCallback(
    (users: CursorUser[]) => {
      setActiveUsers(users);
    },
    [setActiveUsers],
  );

  // For testing corrupted state.
  // return <EditorCorruptedState />;

  // For testing error state.
  // return <EditorErrorState />;

  if (isNewPageDeepLink) {
    return <NewPageDeepLink />;
  }

  // Check persisted state first - once entered, stay until user navigates
  if (persistedState === "empty") {
    return <EditorEmptyState />;
  }
  if (persistedState === "not-found") {
    return <EditorNotFoundState />;
  }
  if (persistedState === "error") {
    return <EditorErrorState />;
  }
  if (persistedState === "corrupted") {
    return <EditorCorruptedState />;
  }

  // If no ID in URL
  if (!id) {
    // No space at all — onboarding is running on top of this. The pages query
    // is disabled without a space, so a skeleton here would never resolve; the
    // state is deliberately not persisted, so creating the first space falls
    // straight through to it.
    if (!firstSpaceId) {
      return <EditorEmptyState />;
    }

    if (isLoadingPages) {
      return <EditorLoadingState />;
    }

    // No page is opened here on the person's behalf, not even the one they
    // had open last: after archiving a page, "the next one" is theirs to pick.
    return <EditorEmptyState />;
  }

  if (isLoading) {
    return <EditorLoadingState />;
  }

  if (isError || pageSnapshot === null || isDeletedByOther) {
    // Will trigger persistedState effect on next render
    return <EditorNotFoundState />;
  }

  const readonly = permission === "view";

  // Phone: Find, Schedule and Insert, shown while the keyboard is closed.
  const phoneBar =
    isMobile && !archivedPage ? (
      <PhoneEditorBar
        pageId={id}
        readonly={readonly}
        onVisibleChange={setPhoneBarVisible}
      />
    ) : null;

  // Pass snapshot blocks to the editor
  // Snapshot is loaded once on mount, editor manages state from there
  return (
    <div className="flex flex-col w-full h-full">
      <TopActionBarPortal>
        {/* The breadcrumb has nothing useful to say about a page the app no
            longer shows, so the banner takes the bar instead of stacking
            under it. */}
        {archivedPage ? (
          <ArchivedPageBanner
            page={archivedPage}
            onRestore={handleRestoreArchived}
            restoring={isRestoringArchived}
          />
        ) : (
          <PageActionBar pageId={id} />
        )}
      </TopActionBarPortal>
      <div
        ref={editorAreaRef}
        className="relative flex-1 min-h-0 overflow-hidden"
        style={canvasLift > 0 ? { marginTop: -canvasLift } : undefined}
      >
        {/* Schedule tag overlaid on editor, scrolls with canvas content.
            Desktop only: on phone Schedule is in the bottom bar and Add cover
            in the page menu. */}
        {!isMobile && (
          <div
            ref={scheduleTagRef}
            className="pointer-events-none absolute inset-x-0 top-0 z-10 flex h-9 items-center gap-1 px-4 md:px-[40px]"
          >
            {/* Ghost buttons carry internal padding; pull the first one back so
                its label stays flush with the text column. */}
            <div className="pointer-events-auto -ms-2.5">
              <ScheduleTag pageId={id} readonly={readonly} />
            </div>
            {!readonly && (
              <div className="pointer-events-auto">
                <AddCoverTag
                  getContainerRect={() =>
                    scheduleTagRef.current?.parentElement?.getBoundingClientRect() ??
                    null
                  }
                />
              </div>
            )}
          </div>
        )}
        <MountedEditor
          snapshot={pageSnapshot}
          frontier={pageFrontier}
          className="w-full h-full"
          onContentChange={readonly ? undefined : handleContentChange}
          onContentUpdate={handleContentUpdate}
          autoFocus={!readonly}
          pageId={id}
          spaceId={pageSpaceId ?? firstSpaceId ?? undefined}
          onSyncStateChange={setSyncState}
          onAwarenessChange={handleAwarenessChange}
          onRestoreReady={
            readonly
              ? undefined
              : (restoreFn) => {
                  restoreFnRef.current = restoreFn;
                }
          }
          onEditorReady={setActiveEditor}
          readonly={readonly}
          padding={canvasPadding}
          // A collaborator is only ever "further up" once the page has
          // scrolled, and by then the lifted strip is hidden.
          peerIndicatorInsetTop={canvasLift}
          peerIndicatorInsetBottom={peerIndicatorInsetBottom}
          onScroll={(scrollY) => {
            tagRowScrollYRef.current = scrollY;
            applyTagRowTransform();
            applyCanvasLiftClip();
          }}
          onHorizontalPaddingChange={(padding) => {
            // Keep the schedule tag aligned with the (possibly narrowed,
            // centered) text column. Mutated imperatively like the scroll
            // transform to avoid re-rendering on resize; overrides the
            // default px-4 md:px-[40px] gutter classes.
            if (scheduleTagRef.current) {
              scheduleTagRef.current.style.paddingLeft = `${padding.left}px`;
              scheduleTagRef.current.style.paddingRight = `${padding.right}px`;
            }
          }}
        />
        {/* Apple: the bar floats over the end of the page. */}
        {!dockedBottomBar && phoneBar}
      </div>
      {/* Material: the bar is docked under the page, so the page ends above
          it. */}
      {dockedBottomBar && phoneBar}
    </div>
  );
}

// ── Page Tags Bar ──

function formatScheduleLabel(
  iso: string,
  duration: number | null,
  t: TFunction,
): string {
  const d = new Date(iso);
  const timeZone = getResolvedTimezone();
  const date = formatDatePreferred(d, {
    month: "short",
    day: "numeric",
    timeZone,
  });
  const time = formatTimePreferred(d, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  if (duration) {
    return t("format.dateTimeDuration", {
      defaultValue: "{{date}}, {{time}} ({{duration}})",
      date,
      time,
      duration: formatDurationLabel(duration, t),
    });
  }
  return t("format.dateTime", {
    defaultValue: "{{date}}, {{time}}",
    date,
    time,
  });
}

// The small grey label above a schedule field. On phone it lines up with the
// text inside the rounded field under it.
const SCHEDULE_LABEL_CLASS =
  "chrome-text-sm font-medium text-muted-foreground mobile:px-4";

interface ScheduleFormValues {
  scheduledAt: string | null;
  duration: number;
}

function ScheduleContent({
  pageId,
  scheduledAt,
  duration,
  recurrence,
  readonly,
}: {
  pageId: string;
  scheduledAt: string | null;
  duration: number | null;
  /** The page's repeat rule, when it repeats. */
  recurrence: string | null;
  readonly: boolean;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const queryClient = useQueryClient();
  const { mutate: update } = useUpdatePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["page", pageId] });
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
    },
  });

  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const tz = getResolvedTimezone();

  const { control } = useForm<ScheduleFormValues>({
    defaultValues: {
      scheduledAt: scheduledAt ?? null,
      duration: duration ?? 60,
    },
  });

  const durationLabels = useMemo(
    () => DURATION_OPTIONS.map((d) => formatDurationLabel(d, t)),
    [t],
  );

  const handleRemoveSchedule = () => {
    update({
      id: pageId,
      scheduledAt: null,
      duration: null,
      allDay: null,
      // Without a date there is nothing for a rule to repeat from.
      ...(recurrence && { recurrence: null }),
    });
  };

  // A repeating event's start moving moves the whole series: its weekdays or
  // day of the month go along with the new date.
  const moveStart = (value: string | null) => {
    const rule = parseRecurrence(recurrence);
    if (!value || !scheduledAt || !rule) {
      update({ id: pageId, scheduledAt: value });
      return;
    }
    update({
      id: pageId,
      scheduledAt: value,
      recurrence: formatRecurrence(shiftRule(rule, scheduledAt, value)),
    });
  };

  // Phone: two rows, each showing its value at the end and opening its picker
  // on a tap, then the row that removes the date. Apple draws the two in one
  // curved card and removing in a card of its own. Material draws plain rows
  // with a grey icon at the start and a rule above the red one.
  if (isMobile) {
    return (
      // Material: no gap between the groups, and the rows line up with the
      // sheet's title, 24px in.
      <div className="flex flex-col gap-[18px] material:-mx-1 material:gap-0">
        <ul className={clsx("list-card", style.scheduleRows)}>
          <li>
            {/* The date row is drawn by the picker, which has no icon slot, so
                Material's icon is laid over the room the row leaves for it. */}
            <Calendar
              aria-hidden="true"
              className="pointer-events-none absolute start-4 top-1/2 z-1 size-6 -translate-y-1/2 text-muted-foreground apple-phone:hidden"
            />
            <Controller
              control={control}
              name="scheduledAt"
              render={({ field }) => (
                <DateTimePicker
                  variant="row"
                  type="datetime"
                  className="material:ps-14"
                  label={t("settings.dateTime.title", "Date & Time")}
                  value={field.value}
                  onChange={(value) => {
                    field.onChange(value);
                    moveStart(value);
                  }}
                  disabled={readonly}
                  timezone={tz}
                />
              )}
            />
          </li>
          <li>
            <Controller
              control={control}
              name="duration"
              render={({ field }) => (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={readonly}>
                    <button type="button" className="list-row">
                      <Clock aria-hidden="true" className="apple-phone:hidden" />
                      <span className="min-w-0 flex-1 truncate">
                        {t("calendar.duration", "Duration")}
                      </span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {formatDurationLabel(field.value, t)}
                      </span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-80 w-auto">
                    {/* A list to pick one from: the current length is ticked. */}
                    <DropdownMenuRadioGroup
                      value={formatDurationLabel(field.value, t)}
                      onValueChange={(label) => {
                        const idx = durationLabels.indexOf(label);
                        if (idx === -1) return;
                        field.onChange(DURATION_OPTIONS[idx]);
                        update({ id: pageId, duration: DURATION_OPTIONS[idx] });
                      }}
                    >
                      {durationLabels.map((label) => (
                        <DropdownMenuRadioItem key={label} value={label}>
                          {label}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            />
          </li>
        </ul>
        {!readonly && scheduledAt && (
          <>
            <div role="separator" className={style.scheduleRule} />
            <div className="list-card">
              <button
                type="button"
                onClick={handleRemoveSchedule}
                className="list-row text-destructive"
              >
                <CalendarX aria-hidden="true" className="apple-phone:hidden" />
                {t("calendar.removeFromSchedule", "Remove from Schedule")}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 mobile:gap-4">
      <div className="flex flex-col gap-1.5">
        <label className={SCHEDULE_LABEL_CLASS}>
          {t("settings.dateTime.title", "Date & Time")}
        </label>
        <Controller
          control={control}
          name="scheduledAt"
          render={({ field }) => (
            <DateTimePicker
              type="datetime"
              value={field.value}
              onChange={(value) => {
                field.onChange(value);
                moveStart(value);
              }}
              disabled={readonly}
              timezone={tz}
              fullWidth
            />
          )}
        />
      </div>

      {scheduledAt && !readonly && (
        <div className="flex flex-col gap-1.5">
          <label className={SCHEDULE_LABEL_CLASS}>
            {t("calendar.repeat.label", "Repeat")}
          </label>
          <RepeatRow
            value={recurrence}
            start={scheduledAt}
            timezone={tz}
            onChange={(rule) => update({ id: pageId, recurrence: rule })}
            className="flex items-center gap-2"
            iconClassName="text-muted-foreground shrink-0"
          />
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label className={SCHEDULE_LABEL_CLASS}>
          {t("calendar.duration", "Duration")}
        </label>
        <Controller
          control={control}
          name="duration"
          render={({ field }) => (
            <Combobox
              items={durationLabels}
              value={formatDurationLabel(field.value, t)}
              onValueChange={(val) => {
                if (val == null) return;
                const idx = durationLabels.indexOf(val);
                if (idx !== -1) {
                  field.onChange(DURATION_OPTIONS[idx]);
                  update({ id: pageId, duration: DURATION_OPTIONS[idx] });
                }
              }}
              disabled={readonly}
            >
              <ComboboxInput
                placeholder={formatDurationLabel(field.value, t)}
              />
              <ComboboxContent>
                <ComboboxList>
                  {(item) => (
                    <ComboboxItem key={item} value={item}>
                      {item}
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          )}
        />
      </div>

      {!readonly && scheduledAt && (
        <div className="-mx-3 -mb-3 mt-1 flex border-t border-hairline px-2 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleRemoveSchedule}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash />
            {t("calendar.removeFromSchedule", "Remove from Schedule")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Quick "Add cover" chip next to the schedule tag. Inserts a placeholder image
 * block at the very top of the page and immediately opens the existing image
 * upload popover for it — the same overlay a placeholder image opens on click
 * (see `TasferImageNode.activate`). Hidden while the page already starts with
 * an image, so the cover slot can't be stacked from here.
 */
function AddCoverTag({
  getContainerRect,
  variant = "tag",
}: {
  /** Where the upload popover is measured from. Phone opens a drawer instead. */
  getContainerRect?: () => DOMRect | null;
  /**
   * `tag`: the desktop text button. `menu`: draws nothing and hands the action
   * to the page menu, where the phone shows it as a row.
   */
  variant?: "tag" | "menu";
}) {
  const { t } = useTranslation();
  const { editor } = useActiveEditor();
  const { setOnAddCover } = usePageSettings();
  const [hasCover, setHasCover] = useState(true);

  useEffect(() => {
    if (!editor) return;
    const recompute = () =>
      setHasCover(editor.query.block("start")?.type === "image");
    recompute();
    return editor.subscribe(recompute);
  }, [editor]);

  // Phone: the page menu's "Add cover" row runs this. Offered only while there
  // is no cover to add to.
  const inMenu = variant === "menu";
  useEffect(() => {
    if (!inMenu || !editor || hasCover) return;
    setOnAddCover(() => {
      const first = editor.query.block("start");
      editor.change((c) =>
        c.insertBlock(
          { type: "image" },
          first ? { block: first.id, side: "before" } : undefined,
        ),
      );
      const inserted = editor.query.block("start");
      if (inserted?.type !== "image") return;
      // The phone opens the upload picker as a sheet, so it needs no anchor.
      openImageUploadMenu(editor, inserted.id, 0, 0);
    });
    return () => setOnAddCover(null);
  }, [inMenu, editor, hasCover, setOnAddCover]);

  if (!editor || hasCover || inMenu) return null;

  const addCover = (e: React.MouseEvent<HTMLElement>) => {
    const first = editor.query.block("start");
    editor.change((c) =>
      c.insertBlock(
        { type: "image" },
        first ? { block: first.id, side: "before" } : undefined,
      ),
    );
    const inserted = editor.query.block("start");
    if (inserted?.type !== "image") return;
    // Anchor the upload popover under the chip, in canvas/container space (the
    // overlay shifts it back into viewport space — see ImageUploadOverlay).
    const chip = e.currentTarget.getBoundingClientRect();
    const container = getContainerRect?.() ?? null;
    openImageUploadMenu(
      editor,
      inserted.id,
      container ? chip.left - container.left : 0,
      container ? chip.bottom - container.top : 0,
    );
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      className={PAGE_TAG_CLASS}
      onClick={addCover}
    >
      <ImageIcon />
      {t("image.addCover", "Add cover")}
    </Button>
  );
}

function ScheduleTag({
  pageId,
  readonly,
}: {
  pageId: string;
  readonly: boolean;
}) {
  const { t } = useTranslation();
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const { data: page } = useGetPage(pageId);
  const [open, setOpen] = useState(false);

  const isScheduled = !!page?.scheduledAt;
  // Nothing to offer a viewer on an unscheduled page — the tag only earns its
  // slot once it has a date to report.
  if (readonly && !isScheduled) return null;

  const label = isScheduled
    ? formatScheduleLabel(page.scheduledAt!, page.duration || null, t)
    : t("calendar.schedule", "Schedule");

  const content = (
    <ScheduleContent
      pageId={pageId}
      scheduledAt={page?.scheduledAt ?? null}
      duration={page?.duration ?? null}
      recurrence={page?.recurrence ?? null}
      readonly={readonly}
    />
  );

  // Desktop only: the phone's Schedule button and sheet are in PhoneEditorBar.
  // Shared wrapper (modal + Escape containment) per the layered-surface
  // contract; it also keeps dismissal off Radix's outside-click detection,
  // which the canvas focus hack breaks (see mouseEvents.handleMouseDown).
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className={PAGE_TAG_CLASS}>
          <Calendar />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-80 gap-0 p-3">
        <h3 className="mb-3 font-semibold">
          {t("calendar.schedule", "Schedule")}
        </h3>
        {content}
      </PopoverContent>
    </Popover>
  );
}

function MovePageButton({
  pageId,
  spaceId,
  currentParentId,
  children,
}: {
  pageId: string;
  /** The page's own space — a parent can only come from there. */
  spaceId: string | null;
  currentParentId: string | null;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const { mutate: move } = useMovePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["page", pageId] });
    },
  });

  return (
    <PagePicker
      spaceId={spaceId}
      excludeIds={[pageId]}
      showNoneOption={!!currentParentId}
      currentId={currentParentId}
      searchPlaceholder={t("page.moveToPlaceholder", "Move page to...")}
      onChange={(page) => move({ id: pageId, parentId: page?.id ?? null })}
    >
      {children}
    </PagePicker>
  );
}

function PageActionBar({ pageId }: { pageId: string }) {
  const {
    data: page,
    isLoading: isPageLoading,
    isError: isPageError,
  } = useGetPage(pageId);
  const { activeUsers, permission } = usePageSettings();
  const { isMobile } = useMobileLayout();

  // Effective color: page's own color, or inherit from closest ancestor that has one
  const effectiveColor =
    page?.color ??
    [...(page?.parents ?? [])].reverse().find((p) => p.color)?.color ??
    null;

  // Phone: back (from the layout), then at the end the people here and the
  // page menu. Apple floats them over the page as a pill and a round button;
  // Material sets plain avatars and a bare icon button in its docked bar.
  // The breadcrumb's job (move the page) is in the menu, and Schedule is in
  // the bottom bar.
  if (isMobile) {
    return (
      <div className="ms-auto flex items-center gap-2 material:gap-0">
        <span className={clsx("surface-bar", style.navPeers)}>
          <ActiveUsersAvatars users={activeUsers} />
        </span>
        {/* Draws nothing: it hands "Add cover" to the page menu. */}
        {permission !== "view" && <AddCoverTag variant="menu" />}
        {!isPageLoading && !isPageError && <PageSettings />}
      </div>
    );
  }

  return (
    <>
      {permission !== "view" && page ? (
        <MovePageButton
          pageId={pageId}
          spaceId={page.spaceId ?? null}
          currentParentId={page.parentId}
        >
          <button type="button" className={style.breadcrumbs}>
            {page.parents &&
              page.parents.length >= 1 &&
              (() => {
                const parentIdx = page.parents!.length - 1;
                const parent = page.parents![parentIdx];
                const parentColor =
                  parent.color ??
                  [...page.parents!.slice(0, parentIdx)]
                    .reverse()
                    .find((p) => p.color)?.color ??
                  null;
                return (
                  <>
                    <span
                      className={clsx(
                        style.breadcrumbLink,
                        style.breadcrumbParent,
                        "inline-flex! items-center",
                      )}
                    >
                      <span
                        className={style.breadcrumbDot}
                        style={{
                          backgroundColor:
                            parentColor || "var(--page-color-default)",
                          opacity: parentColor ? 1 : 0.3,
                        }}
                      />
                      <span className="truncate">
                        <TitlePreview
                          title={parent.title}
                          titleMd={parent.titleMd}
                        />
                      </span>
                    </span>
                    <span className={style.breadcrumbSeparator}>
                      <ChevronRight size={11} strokeWidth={2.4} />
                    </span>
                  </>
                );
              })()}
            <span
              className={clsx(
                style.breadcrumbLink,
                "inline-flex! items-center",
              )}
            >
              <span
                className={style.breadcrumbDot}
                style={{
                  backgroundColor:
                    effectiveColor || "var(--page-color-default)",
                  opacity: effectiveColor ? 1 : 0.3,
                }}
              />
              <span className="truncate">
                <TitlePreview title={page.title} titleMd={page.titleMd} />
              </span>
            </span>
            {/* The breadcrumb opens the move-page picker. */}
            <ChevronDown
              aria-hidden="true"
              size={11}
              strokeWidth={2.4}
              className={style.breadcrumbSeparator}
            />
          </button>
        </MovePageButton>
      ) : (
        <div className={style.breadcrumbs}>
          {page?.parents &&
            page.parents.length >= 1 &&
            (() => {
              const parentIdx = page.parents!.length - 1;
              const parent = page.parents![parentIdx];
              const parentColor =
                parent.color ??
                [...page.parents!.slice(0, parentIdx)]
                  .reverse()
                  .find((p) => p.color)?.color ??
                null;
              return (
                <>
                  <span
                    className={clsx(
                      style.breadcrumbLink,
                      style.breadcrumbParent,
                      "inline-flex! items-center",
                    )}
                  >
                    <span
                      className={style.breadcrumbDot}
                      style={{
                        backgroundColor:
                          parentColor || "var(--page-color-default)",
                        opacity: parentColor ? 1 : 0.3,
                      }}
                    />
                    <TitlePreview
                      title={parent.title}
                      titleMd={parent.titleMd}
                    />
                  </span>
                  <span className={style.breadcrumbSeparator}>
                    <ChevronRight size={11} strokeWidth={2.4} />
                  </span>
                </>
              );
            })()}
          <span
            className={clsx(
              style.breadcrumbLink,
              "inline-flex! items-center",
            )}
          >
            <span
              className={style.breadcrumbDot}
              style={{
                backgroundColor: effectiveColor || "var(--page-color-default)",
                opacity: effectiveColor ? 1 : 0.3,
              }}
            />
            <TitlePreview title={page?.title} titleMd={page?.titleMd} />
          </span>
        </div>
      )}

      <div className="ms-auto flex items-center gap-1.5">
        <ActiveUsersAvatars users={activeUsers} />
        {!isPageLoading && !isPageError && <PageSettings />}
      </div>
    </>
  );
}

/** A block the phone's Insert menu can add to the end of the page. */
type InsertBlockType =
  | "todo_list"
  | "bullet_list"
  | "numbered_list"
  | "image"
  | "table"
  | "code"
  | "math"
  | "quote"
  | "line";

/** The Insert menu's rows, in the order drawn. Labels reuse the block names. */
const INSERT_BLOCKS: ReadonlyArray<{
  type: InsertBlockType;
  Icon: LucideIcon;
  labelKey: string;
  fallback: string;
}> = [
  { type: "todo_list", Icon: ListTodo, labelKey: "blocks.todoList", fallback: "To-do List" },
  { type: "bullet_list", Icon: List, labelKey: "blocks.bulletList", fallback: "Bullet List" },
  { type: "numbered_list", Icon: ListOrdered, labelKey: "blocks.numberedList", fallback: "Numbered List" },
  { type: "image", Icon: ImageIcon, labelKey: "blocks.image", fallback: "Image" },
  { type: "table", Icon: Table, labelKey: "blocks.table", fallback: "Table" },
  { type: "code", Icon: Code2, labelKey: "blocks.code", fallback: "Code" },
  { type: "math", Icon: Sigma, labelKey: "blocks.math", fallback: "Math Equation" },
  { type: "quote", Icon: Quote, labelKey: "blocks.quote", fallback: "Quote" },
  { type: "line", Icon: Minus, labelKey: "blocks.divider", fallback: "Divider" },
];

/**
 * Phone: the page's bottom controls while the keyboard is closed. Find and
 * Schedule at the start, and Insert at the end, which offers the blocks to
 * add at the end of the page. The keyboard toolbar takes their place while
 * typing.
 *
 * Apple: a capsule and a round button floating over a fade, so the text does
 * not run into them; Insert opens a menu. Material: a bottom app bar docked
 * under the page, with Insert as its action button, which opens a bottom
 * sheet.
 */
function PhoneEditorBar({
  pageId,
  readonly,
  onVisibleChange,
}: {
  pageId: string;
  readonly: boolean;
  /** Told when the bar shows or steps aside, and `false` when it goes away. */
  onVisibleChange?: (visible: boolean) => void;
}) {
  const { t } = useTranslation();
  const { editor } = useActiveEditor();
  const { onOpenFind, isFindOpen } = usePageSettings();
  const keyboardInset = useKeyboardInset();
  const material = usePhoneLook() === "material";
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const { data: page } = useGetPage(pageId);
  // The sheets are kept here, outside the bar, so they stay up when the bar
  // steps aside for a keyboard one of their fields opens.
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);

  // Some browsers resize the window for the keyboard and report no inset, so a
  // focused editor counts as "typing" too.
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!editor) return;
    const offFocus = editor.on("focus", () => setFocused(true));
    const offBlur = editor.on("blur", () => setFocused(false));
    return () => {
      offFocus();
      offBlur();
      setFocused(false);
    };
  }, [editor]);

  // The find bar sits in the same spot, so it replaces this bar while open.
  const visible = !focused && keyboardInset === 0 && !isFindOpen;

  // Other bottom chrome (the word count in BottomToolDock, toasts) stacks
  // above the bar. Apple: its 48px plus the 10px it floats above the screen
  // edge. Material: the docked bar's 80px. The safe area is added by readers.
  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    root.style.setProperty(
      "--editor-bottom-bar-height",
      material ? "80px" : "58px",
    );
    return () => {
      root.style.removeProperty("--editor-bottom-bar-height");
    };
  }, [visible, material]);

  useEffect(() => {
    onVisibleChange?.(visible);
    return () => onVisibleChange?.(false);
  }, [visible, onVisibleChange]);

  // Set when a pick should leave the caret in the new block: the menu would
  // otherwise hand focus back to the + button as it closes.
  const focusEditorOnClose = useRef(false);
  const focusEditorAfterInsert = (e: Event) => {
    if (!focusEditorOnClose.current) return;
    focusEditorOnClose.current = false;
    e.preventDefault();
    editor?.focus();
  };

  // Add the block at the end of the page, the way the slash menu makes one:
  // an empty line turned into the block. A page that already ends in an empty
  // line reuses it, so no blank line is left above the new block.
  const insert = (type: InsertBlockType) => {
    if (!editor) return;
    const last = editor.query.block("end");
    const reuseLast = last?.type === "paragraph" && last.text === "";
    const wholePage = { from: "start", to: "end" } as const;
    const before = new Set(editor.query.blocks(wholePage).map((b) => b.id));
    editor.change((c) => {
      if (!reuseLast) c.insertBlock({ type: "paragraph" }, "end");
      c.select("end").setBlock({ type });
    });
    if (type === "image") {
      // An image is followed by a fresh empty line, so it is not the last
      // block: it is the one that was not an image before.
      const image = editor.query
        .blocks(wholePage)
        .find(
          (b) => b.type === "image" && (!before.has(b.id) || b.id === last?.id),
        );
      // The phone opens the upload picker as a sheet, so it needs no anchor.
      if (image) openImageUploadMenu(editor, image.id, 0, 0);
      return;
    }
    // A divider has nothing to type into; everything else is ready for text.
    if (type !== "line") {
      focusEditorOnClose.current = true;
      // The Apple menu lets go of focus at once. The Material sheet holds it
      // until it has closed, so there the caret is placed as it closes.
      if (!material) editor.focus();
    }
  };

  const isScheduled = !!page?.scheduledAt;
  // Nothing to offer a viewer on an unscheduled page: the button only earns
  // its slot once it has a date to report.
  const showSchedule = !readonly || isScheduled;
  const scheduleTitle = t("calendar.schedule", "Schedule");
  const insertButtonClass = clsx("bar-button fab", style.phoneBarButton);
  const insertLabel = t("page.insert", "Insert");

  return (
    <>
      {visible && (
        <>
          <div aria-hidden="true" className={style.phoneBarFade} />
          <div className={style.phoneBar}>
            {/* Apple: one capsule holding both. Material: two bare icon
                buttons. */}
            <span className={clsx("surface-bar", style.phoneBarTools)}>
              <button
                type="button"
                className="bar-button"
                onClick={() => onOpenFind?.()}
                aria-label={t("page.find", "Find")}
              >
                <Search aria-hidden="true" />
              </button>
              {showSchedule && (
                // The date itself is in the sheet; a scheduled page shows the
                // icon in green.
                <button
                  type="button"
                  className="bar-button"
                  onClick={() => setScheduleOpen(true)}
                  aria-label={
                    isScheduled
                      ? formatScheduleLabel(
                          page.scheduledAt!,
                          page.duration || null,
                          t,
                        )
                      : scheduleTitle
                  }
                  aria-haspopup="dialog"
                  data-on={isScheduled ? "" : undefined}
                >
                  <Calendar aria-hidden="true" />
                </button>
              )}
            </span>
            <span className="flex-1" />
            {!readonly &&
              (material ? (
                <button
                  type="button"
                  className={insertButtonClass}
                  onClick={() => setInsertOpen(true)}
                  aria-label={insertLabel}
                  aria-haspopup="dialog"
                >
                  <Plus aria-hidden="true" />
                </button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className={insertButtonClass}
                      aria-label={insertLabel}
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="end"
                    sideOffset={12}
                    collisionPadding={16}
                    className="surface-bar w-[232px] p-0"
                    onCloseAutoFocus={focusEditorAfterInsert}
                  >
                    <DropdownMenuLabel className="sr-only">
                      {insertLabel}
                    </DropdownMenuLabel>
                    {INSERT_BLOCKS.map(({ type, Icon, labelKey, fallback }) => (
                      <DropdownMenuItem
                        key={type}
                        onSelect={() => insert(type)}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {t(labelKey, fallback)}
                        </span>
                        {/* Green, like the block type menu above the keyboard. */}
                        <Icon aria-hidden="true" className="text-primary" />
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
          </div>
        </>
      )}

      {/* Changes save as they are made, so Done only closes the sheet. The
          sheet draws it as the pill in its header on Apple, and as a text
          button at its end, under the rows, on Material. */}
      {showSchedule && (
        <PhoneSheet
          open={scheduleOpen}
          onOpenChange={setScheduleOpen}
          title={scheduleTitle}
          action={
            <Button onClick={() => setScheduleOpen(false)}>
              {t("common.done", "Done")}
            </Button>
          }
        >
          <ScheduleContent
            pageId={pageId}
            scheduledAt={page?.scheduledAt ?? null}
            duration={page?.duration ?? null}
            recurrence={page?.recurrence ?? null}
            readonly={readonly}
          />
        </PhoneSheet>
      )}

      {/* Material: Insert is a docked bottom sheet of rows, each led by its
          icon. The sheet has no title to show, only one to read out. */}
      {material && !readonly && (
        <Drawer open={insertOpen} onOpenChange={setInsertOpen}>
          <DrawerContent
            fit
            aria-describedby={undefined}
            onCloseAutoFocus={focusEditorAfterInsert}
          >
            <DrawerTitle className="sr-only">{insertLabel}</DrawerTitle>
            {/* The drawer's grabber leaves the room above; rows sit 24px in. */}
            <div className="list-card rounded-none px-2 pb-2">
              {INSERT_BLOCKS.map(({ type, Icon, labelKey, fallback }) => (
                <button
                  key={type}
                  type="button"
                  data-icon
                  className="list-row"
                  onClick={() => {
                    insert(type);
                    setInsertOpen(false);
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">
                    {t(labelKey, fallback)}
                  </span>
                </button>
              ))}
            </div>
          </DrawerContent>
        </Drawer>
      )}
    </>
  );
}

function NewPageDeepLink() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { firstSpaceId } = useSpaces();
  const creationStartedRef = useRef(false);
  const { mutate: createPage, isError } = useCreatePage({
    onSuccess: (newPage) => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      navigate(`/page/${newPage.id}`, { replace: true });
    },
  });

  useEffect(() => {
    if (!firstSpaceId || creationStartedRef.current) return;
    creationStartedRef.current = true;
    createPage({ title: "", parentId: null, spaceId: firstSpaceId });
  }, [firstSpaceId, createPage]);

  if (isError) {
    return (
      <div className={style.appErrorState}>
        <TriangleAlert
          aria-hidden="true"
          strokeWidth={1.5}
          className="size-12 text-muted-foreground"
        />
        <div className={style.appError}>
          {t("error.failedToCreatePage", "Failed to create new page")}
        </div>
        <div className={style.buttonContainer}>
          <Button onClick={() => window.location.reload()}>
            {t("error.boundary.reload", "Reload")}
          </Button>
        </div>
      </div>
    );
  }

  return <EditorLoadingState />;
}

export function EditorLoadingState({ padding = true }: { padding?: boolean }) {
  const { editorWidth } = usePageSettings();
  return (
    <div className={clsx("w-full h-full", padding && "p-6 md:p-10")}>
      {/* Mirror the mounted editor's width setting so the skeleton doesn't
          jump when the canvas takes over: "narrow" centers the same reading
          column the engine gets via horizontalPaddingForWidth (the outer
          md:p-10 matches its minimum 40px gutter), "wide" spans the canvas. */}
      <div
        className={clsx(editorWidth === "narrow" && "mx-auto")}
        style={
          editorWidth === "narrow"
            ? { maxWidth: NARROW_CONTENT_WIDTH }
            : undefined
        }
      >
        <Skeleton className="h-12 w-3/4 mb-8" />
        <Skeleton className="h-6 w-full mb-4" />
        <Skeleton className="h-6 w-full mb-4" />
        <Skeleton className="h-6 w-5/6 mb-4" />
        <Skeleton className="h-6 w-full mb-8" />
        <Skeleton className="h-6 w-full mb-4" />
        <Skeleton className="h-6 w-4/5 mb-4" />
      </div>
    </div>
  );
}

function EditorEmptyState() {
  const { t } = useTranslation();
  const { sidebarOpen, openSidebar } = useSidebar();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { spaces, firstSpaceId, lastSpaceId } = useSpaces();
  // Where the person was, not wherever happens to be listed first.
  const spaceId = lastSpaceId ?? firstSpaceId;
  const { data: pages } = useGetPages(spaceId, null);
  const hasPages = !!pages && pages.length > 0;
  // With several spaces a new page has no obvious home, so creating is left
  // to each space's own add button in the sidebar.
  const canCreate = spaces.length === 1;
  const { mutate: createPage, isPending: isCreating } = useCreatePage({
    onSuccess: (newPage, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["pages", { parentId: variables.parentId }],
      });
      // Navigate to the newly created page
      navigate(`/page/${newPage.id}`);
    },
  });

  function handleAdd() {
    if (!spaceId) return;
    createPage({ title: "", parentId: null, spaceId });
  }
  // With the sidebar already showing, the pages are right there.
  const showGoToPages = (hasPages || !canCreate) && !sidebarOpen;
  return (
    <div className={style.appErrorState}>
      <EmptyStateIllustration />
      <div className={style.appError}>
        {hasPages || !canCreate
          ? t("page.noPageOpen", "No page open")
          : t("page.noPagesFound", "No pages found")}
      </div>
      <p className={style.appErrorDescription}>
        {!canCreate
          ? t(
              "page.noPageOpenBodySpaces",
              "Choose a page from the sidebar, or add one to a space there.",
            )
          : hasPages
            ? t(
                "page.noPageOpenBody",
                "Choose one of your pages, or create a new one.",
              )
            : t(
                "page.noWorriesCreate",
                "No worries. You can create your first page right away",
              )}
      </p>
      {(canCreate || showGoToPages) && (
        <div className={style.buttonContainer}>
          {canCreate && (
            <Button onClick={() => handleAdd()} disabled={isCreating}>
              {t("page.createNewPage", "Create new page")}
            </Button>
          )}
          {showGoToPages && (
            <Button
              variant={canCreate ? "outline" : undefined}
              onClick={openSidebar}
            >
              {t("error.goToMyPages", "Go to my pages")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function EditorNotFoundState() {
  const { t } = useTranslation();
  const { sidebarOpen, openSidebar } = useSidebar();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { spaces, firstSpaceId, lastSpaceId } = useSpaces();
  // Where the person was, not wherever happens to be listed first.
  const spaceId = lastSpaceId ?? firstSpaceId;
  const { data: pages } = useGetPages(spaceId, null);
  // With several spaces a new page has no obvious home, so the sidebar is
  // the way out even when the last space is empty.
  const hasPages = (!!pages && pages.length > 0) || spaces.length > 1;
  const { mutate: createPage, isPending: isCreating } = useCreatePage({
    onSuccess: (newPage, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["pages", { parentId: variables.parentId }],
      });
      navigate(`/page/${newPage.id}`);
    },
  });

  function handleAdd() {
    if (!spaceId) return;
    createPage({ title: "", parentId: null, spaceId });
  }

  return (
    <div className={style.appErrorState}>
      <NotFoundStateIllustration className="w-39" />
      <div className={style.appError}>
        {t("error.pageNotFound", "Page not found")}
      </div>
      <p className={style.appErrorDescription}>
        {hasPages
          ? t(
              "error.pageNotFoundBody",
              "It may have been deleted, or the link may be wrong. Your other pages are in the sidebar.",
            )
          : t(
              "error.pageNotFoundBodyEmpty",
              "It may have been deleted, or the link may be wrong. Create a new page to get started.",
            )}
      </p>
      <div className={style.buttonContainer}>
        {hasPages ? (
          // With the sidebar already showing, the pages are right there.
          !sidebarOpen && (
            <Button onClick={openSidebar}>
              {t("error.goToMyPages", "Go to my pages")}
            </Button>
          )
        ) : (
          <Button onClick={() => handleAdd()} disabled={isCreating}>
            {t("page.createNewPage", "Create new page")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function EditorErrorState() {
  const { t } = useTranslation();
  const reportPath = useReportPath();

  const reportUrl = buildIssueUrl(
    "[Bug] Page failed to load",
    [
      t(
        "error.pageLoadFailedReportIntro",
        "A page failed to load. Add anything that might help us reproduce it:",
      ),
      "",
      "---",
      "",
      buildEnvTable(reportPath),
    ].join("\n"),
  );

  return (
    <div className={style.appErrorState}>
      <TriangleAlert
          aria-hidden="true"
          strokeWidth={1.5}
          className="size-12 text-muted-foreground"
        />
      <div className={style.appError}>
        {t("error.pageLoadFailed", "This page couldn't load")}
      </div>
      <p className={style.appErrorDescription}>
        {t(
          "error.pageLoadFailedBody",
          "Something unexpected went wrong while opening it. Try reloading — if that doesn't help, report the issue so we can track it down.",
        )}
      </p>
      <div className={style.buttonContainer}>
        <Button onClick={() => window.location.reload()}>
          {t("error.boundary.reload", "Reload")}
        </Button>
        <Button variant="secondary" asChild>
          <a href={reportUrl} target="_blank" rel="noreferrer noopener">
            <Github />
            {t("error.boundary.reportIssue", "Report issue")}
          </a>
        </Button>
      </div>
    </div>
  );
}

function EditorCorruptedState() {
  const { t } = useTranslation();
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const reportPath = useReportPath();

  const reportUrl = buildIssueUrl(
    "[Bug] Corrupted page",
    [
      t(
        "error.pageCorruptedReportIntro",
        "A page couldn't load because its saved content is corrupted. Add anything that might help us reproduce it:",
      ),
      "",
      "---",
      "",
      buildEnvTable(reportPath),
    ].join("\n"),
  );

  return (
    <div className={style.appErrorState}>
      <CorruptionErrorState className="w-50" />
      <div className={style.appError}>
        {t("error.pageCorrupted", "This page is corrupted")}
      </div>
      <p className={style.appErrorDescription}>
        {t(
          "error.pageCorruptedDescription",
          "Its saved content can't be read, but your earlier versions are safe — open version history to bring one back as a new page.",
        )}
      </p>
      <div className={style.buttonContainer}>
        <Button onClick={() => setShowVersionHistory(true)}>
          <History />
          {t("snapshot.versionHistory", "Version history")}
        </Button>
        <Button variant="secondary" asChild>
          <a href={reportUrl} target="_blank" rel="noreferrer noopener">
            <Github />
            {t("error.boundary.reportIssue", "Report issue")}
          </a>
        </Button>
      </div>
      {showVersionHistory && (
        <Suspense fallback={null}>
          <SnapshotRestore open onOpenChange={setShowVersionHistory} forkOnly />
        </Suspense>
      )}
    </div>
  );
}
