import { triggerHaptic } from "@/platform/bridge";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import {
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronUp,
  createLucideIcon,
  Ellipsis,
  FileText,
  MoreVertical,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
  SquarePen,
  User,
} from "lucide-react";
import { TimelineIcon } from "../components/TimelineIcon";
import React, { useState } from "react";
import { flushSync } from "react-dom";
import { NavLink, useMatch, useNavigate, useParams } from "react-router-dom";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ScrollArea } from "../../components/ui/scroll-area";
import {
  useCreatePage,
  useGetPage,
  useDeletePage,
  useMovePage,
  useReorderPage,
  type IListPage,
} from "../api/pages.api";
// import { useGetSharedByMe, useGetSharedWithMe } from "../api/shares.api";
import { useAssetUrl } from "../api/images.api";
import { useArchiveSpace } from "../api/spaces.api";
import { AvatarPreviewDialog } from "../components/AvatarPreviewDialog";
import { NewPageSpaceSheet } from "../components/NewPageSpaceSheet";
import { DesktopUpdateBanner } from "../components/DesktopUpdateBanner";
import { MobileUpdateBanner } from "../components/MobileUpdateBanner";
import { PeerVersionBanner } from "../components/PeerVersionBanner";
import { StorageProtectionBanner } from "../components/StorageProtectionBanner";
import { useConfirmation } from "../components/ConfirmationDialog";
import { useToast, type ToastHandle } from "../components/Toast";
import { useArchivedToast } from "../hooks/useArchivedToast";
import { movePageAcrossSpaces } from "@/lib/spaceMove";
import Icons from "../components/uiKit/Icons/Icons";
import { useActionCenter } from "../contexts/ActionCenterContext";
import { useAuth } from "../contexts/AuthContext";
import { useSpaces } from "../contexts/SpaceContext";
import { useOrderedSpaces, useSpacePrefs } from "../contexts/SpacePrefsContext";
import {
  selectionRoots,
  usePageSelection,
  type SelectedPage,
} from "../contexts/PageSelectionContext";
import { setRecentDragEnd } from "./components/PageLink";
import { TitlePreview } from "../TitlePreview";
import { SpaceMenuItems, SpaceSection } from "./components/SpaceSection";
import { MobileHome } from "./components/MobileSpaces";
import { PagesArea } from "./components/PagesArea";
import { useSpacePagesFlat } from "./components/spaceSummary";
import { isApplePlatform } from "@tasfer/editor";
import { SidebarTailDrop } from "./components/SidebarTailDrop";
import type { IParentsStack } from "./components/PagesLinks";
import pageLinkStyle from "./components/PagesLinks.module.css";
import { DragLift, DropSettle, SlideApart } from "./components/DragLift";
import { detectAdapterDetailed } from "@/platform";
import { ShortcutTooltip } from "../components/ShortcutTooltip";
import {
  logicalTreeKey,
  readTreeRows,
  treeEntryIndex,
  visibleTreeRows,
} from "./components/treeKeyboard";
import { useTranslation } from "react-i18next";
import { useSidebarPanel } from "../contexts/SidebarPanelContext";
import useResponsive from "../hooks/useResponsive";
import usePhoneLook from "../hooks/usePhoneLook";
import {
  releaseScreen,
  slideScreen,
  type DrawerBack,
} from "../hooks/useDrawerSwipe";
import style from "./Layout.module.css";
import EmptyStateIllustration from "../components/illustrations/empty-state";

/**
 * Resolve overlapping page drop zones by pointer position. The `before`/`after`
 * insertion bands and the full-row `inside` (nest) zone deliberately overlap, so
 * we pick by priority: a sibling-insertion band wins over the nest zone, and any
 * specific zone wins over the broad pages-area container. This is what lets a
 * page be dropped after the last item — previously the full-height nest zone
 * always won the closest-center contest, so pages could only ever nest.
 */
const pageCollisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  const hits = pointerHits.length > 0 ? pointerHits : rectIntersection(args);

  const dataFor = (id: string | number) =>
    args.droppableContainers.find((c) => c.id === id)?.data.current as
      { type?: string; position?: string } | undefined;

  // Spaces and pages share one DndContext. When a space is being dragged, only
  // the space insertion zones are valid targets — ignore page drop zones.
  if (args.active.data.current?.type === "spaceLink") {
    return hits.filter((h) => dataFor(h.id)?.type === "space-drop-zone");
  }

  // The Timeline nav link never overlaps a page drop zone, but resolve it first so
  // a drop on it can't lose to any broader container hit.
  const archive = hits.find((h) => dataFor(h.id)?.type === "archive-drop-zone");
  if (archive) return [archive];

  const insertion = hits.find((h) => {
    const d = dataFor(h.id);
    return d?.type === "drop-zone" && d.position !== "inside";
  });
  if (insertion) return [insertion];

  const nest = hits.find((h) => dataFor(h.id)?.type === "drop-zone");
  if (nest) return [nest];

  // The middle of the dragged page's own row. Its nest zone is switched off
  // (a page cannot go into itself), so without this the list behind the row
  // would answer, and letting go there — or holding the row for its menu and
  // never moving — would send the page to the end of its list. Answer with the
  // row's own "before" zone instead, which is a drop that changes nothing.
  const ownBefore = `before-${args.active.id}`;
  const top = args.droppableRects.get(ownBefore);
  const bottom = args.droppableRects.get(`after-${args.active.id}`);
  const pointer = args.pointerCoordinates;
  if (
    top &&
    bottom &&
    pointer &&
    pointer.x >= top.left &&
    pointer.x <= top.right &&
    pointer.y >= top.top &&
    pointer.y <= bottom.bottom
  ) {
    return [{ id: ownBefore }];
  }

  return hits;
};

/**
 * "Add space" as the sidebar draws it: a rounded box with a plus beside it.
 * Built with Lucide's factory so it takes the same props as the other icons.
 */
const AddSpaceIcon = createLucideIcon("add-space", [
  [
    "rect",
    { x: "3.5", y: "6", width: "12", height: "12", rx: "3", key: "box" },
  ],
  ["path", { d: "M19 9v6M16 12h6", key: "plus" }],
]);

/** The `data.current` of an in-progress drag — a page or a space header. */
type ActiveDrag =
  | (IListPage & { type?: "pageLink"; liftColor?: string | null })
  | { type: "spaceLink"; spaceId: string; name: string };

/**
 * Nav rows keep their CSS-module look and borrow the shared Button base for the
 * press ripple and focus ring.
 */
const navLinkClass = style.appNavigationLink;

/** Sort by order, tiebroken by id to match the server's deterministic order. */
const byOrder = (a: IListPage, b: IListPage) =>
  a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Pick `count` ascending order values strictly between two neighbours (null =
 * open end), so a whole batch lands in one gap without disturbing the pages
 * already there. With `count` 1 this is just the midpoint.
 */
function spreadOrders(
  lower: number | null,
  upper: number | null,
  count: number,
): number[] {
  if (lower === null && upper === null)
    return Array.from({ length: count }, (_, i) => i + 1);
  if (lower === null)
    return Array.from({ length: count }, (_, i) => upper! - (count - i));
  if (upper === null)
    return Array.from({ length: count }, (_, i) => lower + i + 1);
  const step = (upper - lower) / (count + 1);
  return Array.from({ length: count }, (_, i) => lower + step * (i + 1));
}

// Its own chunk, like the Settings page it stands in for on a phone.
const loadSettingsPhone = () => import("../pages/SettingsPage/SettingsPhone");
const SettingsPhone = React.lazy(loadSettingsPhone);

export function SidebarContent({
  setOpen,
  onAddSpace,
  onSpaceSettings,
  onInviteMembers,
  isMobile,
  open = true,
  settingsRequest = 0,
  backRef,
}: {
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onAddSpace: () => void;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  isMobile?: boolean;
  /** Phone drawer only: whether the drawer is on screen. */
  open?: boolean;
  /**
   * Phone drawer only: goes up by one each time something outside the drawer
   * (the command palette, a link to Settings) asks for the Settings screen.
   */
  settingsRequest?: number;
  /** Phone drawer only: how the drawer's swipe goes back a screen. */
  backRef?: React.Ref<DrawerBack | null>;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isFine = useResponsive("(pointer: fine)");
  // The phone drawer on a device that is not Apple's: search is a bar at the
  // top, the bars dock to the screen edges and the new-page button is a FAB.
  // Everything else about the two looks is in the stylesheet.
  const material = usePhoneLook() === "material" && !!isMobile;
  const { getConfirmation } = useConfirmation();
  const { toast } = useToast();
  const showArchivedToast = useArchivedToast();
  const { panelRef, hasPanel, setSlotMounted } = useSidebarPanel();
  const { setOpen: setActionCenterOpen } = useActionCenter();
  const [activeId, setActiveId] = useState<string | null>(null);
  // Holds the `data.current` of whatever is being dragged — a page (IListPage)
  // or a space ({ type: "spaceLink", ... }). Read `.type` to distinguish.
  const [activeDragData, setActiveDragData] = useState<ActiveDrag | null>(null);
  // How many pages the in-progress drag carries, frozen at drag start so the
  // overlay keeps its label even as the lists update underneath.
  const [dragCount, setDragCount] = useState(1);
  const selection = usePageSelection();

  // Escape drops a multi-page selection, the way it does in a file browser.
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") selection.clear();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection]);

  // Dialog states
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  // const [sharedCollapsed, setSharedCollapsed] = useState(false);

  const { id: currentPageId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { spaces } = useSpaces();
  const spacePrefs = useSpacePrefs();
  const orderedSpaces = useOrderedSpaces(spaces);
  // const { data: sharedWithMe } = useGetSharedWithMe();
  // const { data: sharedByMe } = useGetSharedByMe();

  const { mutate: createPage, isPending: isCreating } = useCreatePage({
    onSuccess: (newPage, variables) => {
      queryClient.invalidateQueries({
        queryKey: [
          "pages",
          { spaceId: variables.spaceId, parentId: variables.parentId },
        ],
      });
      // The phone screens count a space's pages from their own flat list.
      queryClient.invalidateQueries({
        queryKey: ["pages", { spaceId: variables.spaceId, flat: true }],
      });
      // Navigate to the newly created page
      navigate(`/page/${newPage.id}`);
    },
  });

  const { mutate: movePage, mutateAsync: movePageAsync } = useMovePage({
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["pages"] });
      const previousData = queryClient.getQueriesData<IListPage[]>({
        queryKey: ["pages"],
      });

      // Remove the page from whichever list it currently lives in
      queryClient.setQueriesData<IListPage[]>({ queryKey: ["pages"] }, (old) =>
        old ? old.filter((p) => p.id !== variables.id) : old,
      );

      return { previousData };
    },
    onError: (_err, _variables, context) => {
      if (context?.previousData) {
        for (const [key, data] of context.previousData) {
          queryClient.setQueryData(key, data);
        }
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
    },
  });

  const { mutate: reorderPage } = useReorderPage({
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["pages"] });
      const previousData = queryClient.getQueriesData<IListPage[]>({
        queryKey: ["pages"],
      });

      // Update the order in-place and re-sort the list
      queryClient.setQueriesData<IListPage[]>(
        { queryKey: ["pages"] },
        (old) => {
          if (!old) return old;
          const idx = old.findIndex((p) => p.id === variables.id);
          if (idx === -1) return old;
          const updated = [...old];
          updated[idx] = { ...updated[idx], order: variables.order };
          updated.sort((a, b) => a.order - b.order);
          return updated;
        },
      );

      return { previousData };
    },
    onError: (_err, _variables, context) => {
      if (context?.previousData) {
        for (const [key, data] of context.previousData) {
          queryClient.setQueryData(key, data);
        }
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
    },
  });

  // Soft-delete for drag-to-Archive. The dragged page can come from any list, so
  // the optimistic update sweeps every cached pages query, like movePage.
  const { mutate: deletePage } = useDeletePage({
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["pages"] });
      const previousData = queryClient.getQueriesData<IListPage[]>({
        queryKey: ["pages"],
      });

      queryClient.setQueriesData<IListPage[]>({ queryKey: ["pages"] }, (old) =>
        old ? old.filter((p) => p.id !== variables.id) : old,
      );

      return { previousData };
    },
    onError: (_err, _variables, context) => {
      if (context?.previousData) {
        for (const [key, data] of context.previousData) {
          queryClient.setQueryData(key, data);
        }
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
    },
  });

  // Cache invalidation (spaces + pages, including the Timeline) is handled inside
  // useArchiveSpace so every caller stays consistent.
  const { mutate: requestArchiveSpace } = useArchiveSpace();

  // Configure sensors with better mobile support and prevent accidental drags during scrolling
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 15,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 300,
        tolerance: 5,
      },
    }),
  );

  function handleAdd(parentId: string | null, spaceId: string) {
    createPage({
      title: "",
      parentId,
      spaceId,
    });
  }

  function openSearch() {
    // The mobile sidebar stays open under the full-screen palette, so closing
    // the palette lands back here. Picking a result is what closes it.
    setActionCenterOpen(true);
  }

  async function archiveGroup(groupId: string) {
    const confirmed = await getConfirmation({
      title: t("space.archiveSpace", "Archive space"),
      description: t(
        "space.confirmArchiveSpace",
        "Archiving deletes nothing. It hides this space on all your devices and stops syncing it — your copy and every member's stay put. Restore it anytime.",
      ),
      confirmText: t("common.archive", "Archive"),
      cancelText: t("common.cancel", "Cancel"),
    });

    if (confirmed) {
      requestArchiveSpace(groupId);
    }
  }

  function handleDragStart(event: DragStartEvent) {
    const id = event.active.id as string;
    const data = event.active.data.current as ActiveDrag;
    // Grabbing a row outside the selection abandons it: this is a new, single
    // page gesture. Grabbing one inside it carries the whole selection along.
    if (data?.type !== "spaceLink" && !selection.has(id)) selection.clear();
    setDragCount(selection.has(id) ? selection.getSelection().length : 1);
    setActiveId(id);
    setActiveDragData(data);
    triggerHaptic("medium");
  }

  function getSpaceName(spaceId: string): string {
    const space = spaces.find((s) => s.id === spaceId);
    return space?.name || t("common.untitled", "Untitled");
  }

  /** Read a (sorted) sibling list straight from the query cache. */
  function getSiblings(
    siblingSpaceId: string | undefined,
    parentId: string | null,
  ): IListPage[] {
    const data = queryClient.getQueryData<IListPage[]>([
      "pages",
      { spaceId: siblingSpaceId ?? null, parentId, includeTasks: false },
    ]);
    return data ? [...data].sort(byOrder) : [];
  }

  /**
   * Locate the gap that inserting before/after `targetPageId` opens up, within
   * a sibling list that does NOT contain the dragged pages. Returns the pages
   * bracketing the gap — their ids for no-op detection, their orders to spread
   * the batch across.
   */
  function placeRelative(
    others: IListPage[],
    targetPageId: string,
    position: "before" | "after",
  ): {
    lowerId: string | null;
    upperId: string | null;
    lowerOrder: number | null;
    upperOrder: number | null;
  } | null {
    const ti = others.findIndex((p) => p.id === targetPageId);
    if (ti === -1) return null;
    const insertIdx = position === "after" ? ti + 1 : ti;
    const lower = others[insertIdx - 1] ?? null;
    const upper = others[insertIdx] ?? null;
    return {
      lowerId: lower?.id ?? null,
      upperId: upper?.id ?? null,
      lowerOrder: lower?.order ?? null,
      upperOrder: upper?.order ?? null,
    };
  }

  /**
   * A cross-space move recreates the dragged subtree in the target space and
   * removes the originals (src/lib/spaceMove). It bypasses react-query, so we
   * refresh the page lists by hand and follow a moved-open page to its new id.
   * Progress is surfaced only for a large subtree; small moves stay silent.
   */
  async function moveAcrossSpaces(
    activeData: IListPage,
    targetSpaceId: string,
    targetParentId: string | null,
    order?: number,
  ) {
    const LARGE_MOVE_THRESHOLD = 20;
    const label = (done: number, total: number) =>
      t("page.movingProgress", "Moving {{done}}/{{total}}…", { done, total });
    // Held in an object so the onProgress closure can lazily create it without
    // the control-flow analysis narrowing a captured `let` to `never`.
    const progress: { toast: ToastHandle | null } = { toast: null };
    try {
      const { idMap } = await movePageAcrossSpaces(
        activeData.id,
        targetSpaceId,
        {
          targetParentId,
          order,
          onProgress: ({ done, total }) => {
            if (total <= LARGE_MOVE_THRESHOLD) return;
            if (progress.toast) {
              progress.toast.update({ message: label(done, total) });
            } else {
              progress.toast = toast.loading(label(done, total));
            }
          },
        },
      );
      progress.toast?.update({
        variant: "success",
        message: t("page.moveDone", "Moved"),
      });
      // The orchestrator writes outside react-query — the source subtree is now
      // archived and the target gained new pages, so refresh both lists.
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
      // If the open page was in the moved subtree its old id is gone — follow
      // it to the recreated page so the editor doesn't land on a dead route.
      if (currentPageId && idMap.has(currentPageId)) {
        navigate(`/page/${idMap.get(currentPageId)}`);
      }
    } catch (err) {
      console.error("[SidebarContent] cross-space move failed", err);
      const message = t("page.moveFailed", "Move failed");
      if (progress.toast) {
        progress.toast.update({ variant: "error", message });
      } else {
        toast.error(message);
      }
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    setActiveDragData(null);
    setRecentDragEnd();

    const { active, over } = event;

    if (!over) return;

    const activeData = active.data.current as IListPage & {
      type?: string;
      spaceId?: string;
      parentsStack?: IParentsStack;
    };
    const overData = over.data.current as any;

    // Space reorder: dragging a space header onto a space insertion zone. The
    // order is a per-device preference, so this never touches the CRDT.
    if (activeData?.type === "spaceLink") {
      if (overData?.type === "space-drop-zone") {
        spacePrefs.reorder(
          orderedSpaces.map((s) => s.id),
          activeData.spaceId!,
          overData.beforeSpaceId ?? null,
        );
      }
      return;
    }

    // What this drag carries. handleDragStart has already made sure a grab
    // outside the selection cleared it, so a selection containing the grabbed
    // row means the whole selection travels. Pages nested under another page
    // in the batch are dropped: moving the ancestor already takes them.
    const selected = selection.has(activeData.id)
      ? selection.getSelection()
      : [];
    const moving: SelectedPage[] =
      selected.length > 1
        ? selectionRoots(selected)
        : [
            {
              page: activeData,
              spaceId: activeData.spaceId,
              parentsStack: activeData.parentsStack ?? [],
            },
          ];
    if (moving.length === 0) return;
    const movingIds = new Set(moving.map((m) => m.page.id));
    const movingCount = moving.length;
    // What the dialogs say. The rows the person highlighted, not the pruned
    // set: a subpage swept along with its parent still disappears from view.
    const count = Math.max(selected.length, 1);

    // Drop on the Timeline nav link: soft-delete the pages (restorable from
    // /timeline). Same confirmation and navigate-away behavior as the
    // context-menu delete.
    if (overData?.type === "archive-drop-zone") {
      // Same rule as the page menu: one page with nothing under it goes at
      // once and leaves an Undo behind. More than that still asks first.
      const lone =
        moving.length === 1 && count === 1 && !moving[0].page.hasChildren
          ? moving[0].page
          : null;
      const confirmed =
        lone !== null ||
        (await getConfirmation({
          title: t("page.archivePages", {
            count,
            defaultValue_one: "Archive page",
            defaultValue_other: "Archive pages",
          }),
          description: t("page.confirmArchivePages", {
            count,
            defaultValue_one:
              "Archiving deletes nothing. This page and its subpages move to the Timeline, where you can restore them anytime.",
            defaultValue_other:
              "Archiving deletes nothing. These {{count, number}} pages and their subpages move to the Timeline, where you can restore them anytime.",
          }),
          cancelText: t("common.cancel", "Cancel"),
          confirmText: t("common.archive", "Archive"),
        }));
      if (!confirmed) return;

      // Leave the archived page, but open nothing in its place.
      const wasOpen = !!currentPageId && movingIds.has(currentPageId);
      if (wasOpen) navigate("/page", { state: { keepDrawer: true } });
      for (const m of moving) deletePage({ id: m.page.id });
      selection.clear();
      if (lone) showArchivedToast(lone.id, { reopen: wasOpen });
      return;
    }

    // Prevent dropping on the exact same dropzone
    if (active.id === over.id) {
      return;
    }

    // Whether the drop target is one of the pages on the move, or sits inside
    // one of them — either way the drop would fold a page into itself.
    const isInsideMovingSet = (targetId: string | null): boolean => {
      if (targetId && movingIds.has(targetId)) return true;

      // Check using parentsStack if available
      if (overData?.parentsStack) {
        return overData.parentsStack.some(
          (parent: any) => parent.id && movingIds.has(parent.id),
        );
      }

      return false;
    };

    // Prevent dropping a page into itself or its descendants
    if (overData?.type === "drop-zone" && overData.position === "inside") {
      if (isInsideMovingSet(overData.parentId)) {
        return;
      }
    }

    // For other drop zones, check if the parent is a descendant
    if (
      overData?.type === "drop-zone" &&
      (overData.position === "before" || overData.position === "after")
    ) {
      if (isInsideMovingSet(overData.targetPageId)) {
        return;
      }
      if (isInsideMovingSet(overData.parentId)) {
        return;
      }
    }

    // Detect cross-space move
    const sourceSpaceId = moving[0].spaceId;
    const targetSpaceId = overData?.spaceId;
    const isCrossSpace = !!(
      sourceSpaceId &&
      targetSpaceId &&
      sourceSpaceId !== targetSpaceId
    );

    // If moving between spaces, ask for confirmation
    if (isCrossSpace) {
      const targetName = getSpaceName(targetSpaceId);
      const confirmed = await getConfirmation({
        title: t("page.movePages", {
          count,
          defaultValue_one: "Move page",
          defaultValue_other: "Move pages",
        }),
        description: t("page.confirmMovePagesToSpace", {
          count,
          targetName,
          defaultValue_one:
            'Move this page to "{{targetName}}"? All sub-pages will also be moved.',
          defaultValue_other:
            'Move {{count, number}} pages to "{{targetName}}"? All sub-pages will also be moved.',
        }),
        confirmText: t("common.move", "Move"),
        cancelText: t("common.cancel", "Cancel"),
      });
      if (!confirmed) return;
    }

    /**
     * Hand the batch to its destination, in the order the rows are painted.
     * Cross-space moves run one at a time: each one recreates a subtree and
     * reports progress, and they must not interleave.
     */
    async function applyMove(
      targetParentId: string | null,
      orders: (number | undefined)[],
    ) {
      if (isCrossSpace) {
        for (const [i, m] of moving.entries()) {
          await moveAcrossSpaces(
            m.page,
            targetSpaceId!,
            targetParentId,
            orders[i],
          );
        }
        // The pages were recreated under new ids; the old selection is gone.
        selection.clear();
      } else {
        for (const [i, m] of moving.entries()) {
          movePage({
            id: m.page.id,
            parentId: targetParentId,
            order: orders[i],
          });
        }
      }
    }

    // Scenarios 1 & 2: Drop on a "before"/"after" insertion zone.
    if (
      overData?.type === "drop-zone" &&
      (overData.position === "before" || overData.position === "after")
    ) {
      const targetParentId = overData.parentId as string | null;
      // A plain reorder only when every page on the move already lives in the
      // destination list; a mixed batch takes the reparenting path for all.
      const sameParent =
        !isCrossSpace &&
        moving.every((m) => m.page.parentId === targetParentId);

      const siblings = getSiblings(overData.spaceId, targetParentId);
      const others = siblings.filter((p) => !movingIds.has(p.id));
      // Null only if the row the pointer is on is missing from the cached
      // destination list, which leaves nothing to insert relative to — fall
      // back to the end of the list, as omitting the order used to.
      const placement = placeRelative(
        others,
        overData.targetPageId,
        overData.position,
      );

      if (sameParent && placement) {
        // No-op: the batch already sits, in one unbroken run, in the very gap
        // it was dropped into.
        const runStart = siblings.findIndex((p) => movingIds.has(p.id));
        const isUnbrokenRun =
          runStart !== -1 &&
          moving.every((m, i) => siblings[runStart + i]?.id === m.page.id);
        if (
          isUnbrokenRun &&
          (siblings[runStart - 1]?.id ?? null) === placement.lowerId &&
          (siblings[runStart + movingCount]?.id ?? null) === placement.upperId
        ) {
          return;
        }
      }

      const orders = placement
        ? spreadOrders(placement.lowerOrder, placement.upperOrder, movingCount)
        : spreadOrders(
            others[others.length - 1]?.order ?? null,
            null,
            movingCount,
          );

      if (sameParent) {
        moving.forEach((m, i) =>
          reorderPage({ id: m.page.id, order: orders[i] }),
        );
      } else {
        await applyMove(targetParentId, orders);
      }
    }
    // Scenario 3: Drop on "inside" zone (nest under the hovered page).
    else if (overData?.type === "drop-zone" && overData.position === "inside") {
      const newParentId = overData.parentId as string | null;

      // Nesting into itself, or pages already sitting there: nothing to do.
      if (newParentId && movingIds.has(newParentId)) return;
      const landing = moving.filter(
        (m) => isCrossSpace || m.page.parentId !== newParentId,
      );
      if (landing.length === 0) return;

      // The destination may be collapsed, in which case its children were
      // never queried and no order can be computed here. Leave the order out
      // and let the engine append — awaited one by one, so a batch keeps its
      // running order instead of every move racing for the same slot.
      if (isCrossSpace) {
        for (const m of landing) {
          await moveAcrossSpaces(m.page, targetSpaceId!, newParentId);
        }
        selection.clear();
      } else {
        for (const m of landing) {
          await movePageAsync({ id: m.page.id, parentId: newParentId });
        }
      }
    }
    // Scenario 4: Drop on the pages area (append to the end of that list).
    else if (overData?.type === "pages-area") {
      const targetParentId = overData.parentId as string | null;

      if (isInsideMovingSet(targetParentId)) {
        return;
      }

      const sameParent =
        !isCrossSpace &&
        moving.every((m) => m.page.parentId === targetParentId);
      const siblings = getSiblings(overData.spaceId, targetParentId);
      const others = siblings.filter((p) => !movingIds.has(p.id));
      const last = others[others.length - 1] ?? null;
      const orders = spreadOrders(last?.order ?? null, null, movingCount);

      if (sameParent) {
        // No-op: the batch is already the tail of this list, in order.
        const tail = siblings.slice(siblings.length - movingCount);
        if (
          tail.length === movingCount &&
          tail.every((p, i) => p.id === moving[i].page.id)
        ) {
          return;
        }
        moving.forEach((m, i) =>
          reorderPage({ id: m.page.id, order: orders[i] }),
        );
      } else {
        await applyMove(targetParentId, orders);
      }
    }
  }

  const displayName = user?.name.trim() ?? "";
  const hasSidebarProfile = Boolean(displayName);
  const initials = displayName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const avatarUrl = useAssetUrl(user?.avatar);
  const adapter = detectAdapterDetailed();
  // On the macOS app the sidebar header is the traffic-light strip, so an
  // account row there sits right next to the window buttons. The footer row
  // carries the identity instead — and, being the only one, the menu with it.
  const isMacApp = adapter === "electron-macos";
  const shouldShowTheProfileAtTop = hasSidebarProfile && !isMacApp;
  const hasAccountMenuInFooter = isMacApp && hasSidebarProfile;
  const avatarMark = (
    <span className={style.avatar}>
      {avatarUrl ? (
        <img src={avatarUrl} alt="" />
      ) : (
        initials || <User aria-hidden />
      )}
    </span>
  );

  // ── Phone drawer: which of its screens is showing ──
  // The spaces screen, with one space's pages or Settings pushed over it. The
  // drawer comes back on the screen it was closed on. It moves to the open
  // page's space only when there is nothing to come back to: the first time it
  // opens, and when the page changed while it was shut (a link, the palette),
  // the way going back from a page lands on the list it came from.
  const { data: openPage, isPending: openPagePending } = useGetPage(
    isMobile ? currentPageId : undefined,
  );
  const openPageSpaceId = openPage?.spaceId ?? null;
  const [viewSpaceId, setViewSpaceId] = useState<string | null>(null);
  // A page that cannot be found has no space of its own, so the drawer opened
  // from there shows the space the person was last in.
  const { lastSpaceId, setLastSpaceId } = useSpaces();
  const followedOpen = React.useRef(false);
  /** The page that was open when the drawer last showed. Undefined before
   * its first opening. */
  const seenPageId = React.useRef<string | null | undefined>(undefined);
  React.useEffect(() => {
    if (!isMobile) return;
    if (!open) {
      followedOpen.current = false;
      return;
    }
    const pageId = currentPageId ?? null;
    if (!followedOpen.current) {
      const pageChanged = seenPageId.current !== pageId;
      if (pageChanged && currentPageId && openPagePending) return; // still loading
      followedOpen.current = true;
      if (pageChanged) {
        setViewSpaceId(
          currentPageId ? (openPageSpaceId ?? lastSpaceId ?? null) : null,
        );
      }
      // The Recent card is a search with no query, which nothing else refreshes.
      queryClient.invalidateQueries({ queryKey: ["pages-search"] });
    }
    // A page picked in the drawer is one it has seen, so it stays put.
    seenPageId.current = pageId;
  }, [
    isMobile,
    open,
    currentPageId,
    openPagePending,
    openPageSpaceId,
    lastSpaceId,
    queryClient,
  ]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const showSettings = !!isMobile && settingsOpen;
  const viewSpace =
    isMobile && !showSettings
      ? (orderedSpaces.find((s) => s.id === viewSpaceId) ?? null)
      : null;
  /** A screen is showing over the spaces screen, and has a way back. */
  const pushed = showSettings || !!viewSpace;

  const seenSettingsRequest = React.useRef(settingsRequest);
  React.useEffect(() => {
    if (settingsRequest === seenSettingsRequest.current) return;
    seenSettingsRequest.current = settingsRequest;
    setSettingsOpen(true);
  }, [settingsRequest]);
  // Settings does not wait for the next visit the way a space's pages do. It
  // goes once the drawer has slid away, not while it is still on its way out.
  React.useEffect(() => {
    if (open || !settingsOpen) return;
    const timer = window.setTimeout(() => setSettingsOpen(false), 600);
    return () => window.clearTimeout(timer);
  }, [open, settingsOpen]);
  // Fetched as the drawer opens, so the screen has its rows when it slides in.
  React.useEffect(() => {
    if (isMobile && open) void loadSettingsPhone();
  }, [isMobile, open]);

  // ── Phone drawer: moving between its screens ──
  // A pushed screen slides in over the spaces screen and slides away again,
  // under the back button or under a finger (useDrawerSwipe). The spaces
  // screen is drawn beneath it only for as long as it can be seen.
  const screenRef = React.useRef<HTMLDivElement | null>(null);
  const [homeBeneath, setHomeBeneath] = useState(false);
  const isRtl = i18n.dir() === "rtl";
  const slideEnd = React.useRef<{ timer: number; finish: () => void } | null>(
    null,
  );
  React.useEffect(
    () => () => {
      if (slideEnd.current) window.clearTimeout(slideEnd.current.timer);
    },
    [],
  );
  // A second tap does not wait for the first slide: that one lands at once.
  const finishSlide = () => {
    if (!slideEnd.current) return;
    window.clearTimeout(slideEnd.current.timer);
    slideEnd.current.finish();
  };
  const slideTo = (away: number, from: number, done: () => void) => {
    const finish = () => {
      slideEnd.current = null;
      flushSync(done);
      if (screenRef.current) releaseScreen(screenRef.current);
    };
    const screen = screenRef.current;
    const durationMs = screen ? slideScreen(screen, away, isRtl, { from }) : 0;
    if (!durationMs) {
      finish();
      return;
    }
    slideEnd.current = { timer: window.setTimeout(finish, durationMs), finish };
  };
  const popScreen = () => {
    setSettingsOpen(false);
    setViewSpaceId(null);
  };
  const pushScreen = (show: () => void) => {
    finishSlide();
    flushSync(() => {
      show();
      setHomeBeneath(true);
    });
    const screen = screenRef.current;
    if (screen) {
      slideScreen(screen, 1, isRtl);
      // Read back so the slide starts from off screen, not from in place.
      void screen.offsetWidth;
    }
    slideTo(0, 1, () => setHomeBeneath(false));
  };
  const goBack = () => {
    finishSlide();
    flushSync(() => setHomeBeneath(true));
    slideTo(1, 0, () => {
      popScreen();
      setHomeBeneath(false);
    });
  };
  React.useImperativeHandle<DrawerBack | null, DrawerBack | null>(
    backRef,
    () =>
      pushed
        ? {
            screen: () => screenRef.current,
            onStart: () => {
              finishSlide();
              flushSync(() => setHomeBeneath(true));
            },
            onEnd: (wentBack) => {
              flushSync(() => {
                if (wentBack) popScreen();
                setHomeBeneath(false);
              });
              if (screenRef.current) releaseScreen(screenRef.current);
            },
          }
        : null,
    // The handlers only reach for refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pushed],
  );
  const { data: viewSpacePages } = useSpacePagesFlat(viewSpace?.id);
  // The round button at the bottom: a sheet that asks where the new page
  // goes. It starts inside the space on screen, or the only space there is;
  // on the spaces screen with several, it asks which one first.
  const [newPageSheetOpen, setNewPageSheetOpen] = useState(false);
  const newPageSpaceId =
    viewSpace?.id ?? (orderedSpaces.length === 1 ? orderedSpaces[0].id : null);

  const banners = (
    <div className={style.appSidebarBanners}>
      <PeerVersionBanner />

      <DesktopUpdateBanner />

      <MobileUpdateBanner />

      <StorageProtectionBanner />
    </div>
  );

  const closeSidebarButton = (
    <ShortcutTooltip label={t("sidebar.close", "Close sidebar")} commandKey=";">
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(false)}
      >
        <PanelLeft className="rtl:-scale-x-100" />
        <span className="sr-only">{t("sidebar.close", "Close sidebar")}</span>
      </Button>
    </ShortcutTooltip>
  );

  // Whichever row carries the account menu shows the same items. A Material
  // menu starts every row with its icon; the Apple and desktop ones are text
  // only (and in the iOS app the system would pick the icons up).
  const accountMenuItems = (
    <>
      {avatarUrl && (
        <>
          <DropdownMenuItem onSelect={() => setAvatarPreviewOpen(true)}>
            {material && <User aria-hidden />}
            {t("profile.viewAvatar", "View avatar")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem
        onSelect={() =>
          isMobile
            ? pushScreen(() => setSettingsOpen(true))
            : navigate("/settings")
        }
      >
        {material && <Settings aria-hidden />}
        {t("settings.title", "Settings")}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => navigate("/timeline")}>
        {material && <TimelineIcon aria-hidden />}
        {t("timeline.title", "Timeline")}
      </DropdownMenuItem>
    </>
  );

  // A phone picks the row itself up, the way its own lists do; a mouse keeps
  // the small chip that follows the pointer.
  const liftsRow = !!isMobile && !isFine;
  const dragPreview =
    activeId && activeDragData ? (
      activeDragData.type === "spaceLink" ? (
        liftsRow ? (
          <DragLift listRow>
            <Icons.Box aria-hidden />
            <span className={style.mobileRowLabel}>
              {activeDragData.name || t("common.untitled", "Untitled")}
            </span>
          </DragLift>
        ) : (
          <div className={style.dragOverlay}>
            <Icons.Box width={16} height={16} />
            <span>
              {activeDragData.name || t("common.untitled", "Untitled")}
            </span>
          </div>
        )
      ) : dragCount > 1 ? (
        /* A batch has no one title to show, so it is counted. */
        <div className={style.dragOverlay}>
          <FileText size={16} />
          <span>
            {t("page.pagesCount", {
              count: dragCount,
              defaultValue_one: "{{count, number}} page",
              defaultValue_other: "{{count, number}} pages",
            })}
          </span>
        </div>
      ) : liftsRow ? (
        <DragLift>
          <span
            className={pageLinkStyle.touchBlob}
            style={{
              backgroundColor:
                activeDragData.liftColor || "var(--page-color-default)",
            }}
          />
          <div className={pageLinkStyle.linkTitle}>
            <span>
              <TitlePreview
                title={activeDragData.title}
                titleMd={activeDragData.titleMd}
              />
            </span>
          </div>
        </DragLift>
      ) : (
        <div className={style.dragOverlay}>
          <FileText size={16} />
          <span>
            <TitlePreview
              title={activeDragData.title}
              titleMd={activeDragData.titleMd}
            />
          </span>
        </div>
      )
    ) : null;

  // The spaces screen's parts, named so the copy drawn beneath a pushed screen
  // is made of the very same pieces.
  const accountMenu = !hasAccountMenuInFooter && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="unstyled"
          size="unstyled"
          className="bar-button"
          aria-label={t("sidebar.accountMenu", "Account menu")}
        >
          {avatarMark}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={material ? "end" : "start"}>
        {accountMenuItems}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const mobileHomeHeader = material ? (
    /* Material: search is the bar itself, with the account at its end. Adding
       a space moves down to the "Spaces" label (see MobileHome). */
    <div className={style.mobileSearchBar}>
      <Button
        type="button"
        variant="unstyled"
        size="unstyled"
        className={style.mobileSearchField}
        onClick={openSearch}
      >
        <Search aria-hidden />
        <span>{t("editor.searchPages", "Search pages...")}</span>
      </Button>
      {accountMenu}
    </div>
  ) : (
    <>
      {/* The macOS app moves this menu to the footer row, leaving
                      the traffic lights alone in the strip they share with the
                      header. */}
      {accountMenu}
      <span className={style.appSidebarHeaderSpacer} />
      <Button
        type="button"
        variant="unstyled"
        size="unstyled"
        className="bar-button"
        aria-label={t("space.addSpace", "Add space")}
        onClick={() => onAddSpace()}
      >
        <Plus aria-hidden />
      </Button>
    </>
  );
  // Back from a pushed screen: an arrow on Material, a chevron on Apple.
  const mobileBackButton = (
    <Button
      type="button"
      variant="unstyled"
      size="unstyled"
      className="bar-button"
      aria-label={t("common.back", "Back")}
      onClick={goBack}
    >
      {material ? (
        <ArrowLeft aria-hidden className="rtl:-scale-x-100" />
      ) : (
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      )}
    </Button>
  );
  const mobileHome = (
    <MobileHome
      spaces={orderedSpaces}
      open={open}
      onOpenSpace={(id) =>
        pushScreen(() => {
          setViewSpaceId(id);
          setLastSpaceId(id);
        })
      }
      onAddSpace={onAddSpace}
      onSpaceSettings={onSpaceSettings}
      onInviteMembers={onInviteMembers}
      onArchive={archiveGroup}
    />
  );
  const mobileNoSpaces = (
    <div className={style.appSidebarNoSpaces}>
      <EmptyStateIllustration
        className={style.appSidebarNoSpacesIllustration}
      />
      <Button
        className={style.appSidebarNoSpacesButton}
        onClick={() => onAddSpace()}
      >
        <Plus className="size-4" />
        {t("space.createSpace", "Create space")}
      </Button>
    </div>
  );
  const mobileBottomBar = (
    <div className={style.mobileBottomBar}>
      {/* Material has its search in the top bar. */}
      {!material && (
        <Button
          type="button"
          variant="unstyled"
          size="unstyled"
          className={clsx("bar-button", style.mobileSearch)}
          onClick={openSearch}
        >
          <Search aria-hidden />
          {t("sidebar.search", "Search")}
        </Button>
      )}
      {(viewSpace || orderedSpaces.length > 0) && (
        <Button
          type="button"
          variant="unstyled"
          size="unstyled"
          className={clsx("bar-button fab", style.mobileNewPage)}
          aria-label={t("page.newPage", "New page")}
          aria-haspopup="dialog"
          disabled={isCreating}
          onClick={() => setNewPageSheetOpen(true)}
        >
          {material ? <Pencil aria-hidden /> : <SquarePen aria-hidden />}
        </Button>
      )}
    </div>
  );

  return (
    <>
      {/* Portal target for page panels (e.g. calendar event preview) — replaces entire sidebar */}
      <div
        ref={(el) => {
          panelRef.current = el;
          setSlotMounted(!!el);
        }}
        className={style.sidebarPanelSlot}
        style={{ display: hasPanel ? "flex" : "none" }}
      />

      {!hasPanel && (
        /* The DndContext wraps the nav links too, so the Timeline link can act
           as a drop target for pages dragged out of the spaces tree. */
        <DndContext
          sensors={sensors}
          collisionDetection={pageCollisionDetection}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className={style.sidebarStack}>
            {isMobile && pushed && homeBeneath && (
              /* The spaces screen, shown while the screen over it is moving. */
              <div
                className={style.sidebarScreenUnder}
                data-screen="home"
                aria-hidden
                inert={true as unknown as boolean}
              >
                <div
                  className={clsx(
                    style.appSidebarHeader,
                    style.appSidebarHeaderMobile,
                  )}
                >
                  {mobileHomeHeader}
                </div>
                <div className={style.appSidebarMain}>
                  <ScrollArea
                    className={style.appSidebarScrollArea}
                    type="scroll"
                  >
                    {!material && (
                      <h1 className={style.mobileTitle}>
                        {t("sidebar.spaces", "Spaces")}
                      </h1>
                    )}
                    {orderedSpaces.length > 0 ? mobileHome : mobileNoSpaces}
                    {/* Stands in for the drop area that fills the real
                        screen, so the notices sit at the bottom here too. */}
                    {orderedSpaces.length > 0 && (
                      <div className={style.appSidebarTail} />
                    )}
                    {banners}
                  </ScrollArea>
                  {mobileBottomBar}
                </div>
              </div>
            )}
            <div
              className={style.sidebarScreen}
              ref={screenRef}
              // Which of the drawer's screens this is; the Material top bar is
              // taller on the spaces screen, where it holds the search bar.
              data-screen={
                !isMobile
                  ? undefined
                  : showSettings
                    ? "settings"
                    : viewSpace
                      ? "pages"
                      : "home"
              }
            >
              {isMobile ? (
                /* The phone drawer's top bar. Apple: round buttons floating
               over the list; the avatar opens a menu holding Settings and
               Timeline, Add space stays one tap away, and search is the
               capsule at the bottom of the drawer. Material: a bar docked to
               the top edge; search on the spaces screen, a back arrow and the
               title on the others. */
                <div
                  className={clsx(
                    style.appSidebarHeader,
                    style.appSidebarHeaderMobile,
                  )}
                >
                  {showSettings ? (
                    <>
                      {mobileBackButton}
                      {/* Material names the screen in its bar; Apple opens the
                          list on a big title instead (below). */}
                      {material && (
                        <h1 className={style.mobileBarTitle}>
                          <b className="truncate">
                            {t("settings.title", "Settings")}
                          </b>
                        </h1>
                      )}
                    </>
                  ) : viewSpace ? (
                    <>
                      {mobileBackButton}
                      <div className={style.mobileBarTitle}>
                        <b className="truncate">
                          {viewSpace.name || t("common.untitled", "Untitled")}
                        </b>
                        {viewSpacePages && (
                          <span>
                            {t("page.pagesCount", {
                              count: viewSpacePages.length,
                              defaultValue_one: "{{count, number}} page",
                              defaultValue_other: "{{count, number}} pages",
                            })}
                          </span>
                        )}
                      </div>
                      {material && (
                        <Button
                          type="button"
                          variant="unstyled"
                          size="unstyled"
                          className="bar-button"
                          aria-label={t("sidebar.search", "Search")}
                          onClick={openSearch}
                        >
                          <Search aria-hidden />
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="unstyled"
                            size="unstyled"
                            className="bar-button"
                            aria-label={t("space.settings", "Space settings")}
                          >
                            {material ? (
                              <MoreVertical aria-hidden />
                            ) : (
                              <Ellipsis aria-hidden />
                            )}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <SpaceMenuItems
                            space={viewSpace}
                            onSpaceSettings={onSpaceSettings}
                            onInviteMembers={onInviteMembers}
                            onArchive={archiveGroup}
                          />
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  ) : (
                    mobileHomeHeader
                  )}
                </div>
              ) : shouldShowTheProfileAtTop ? (
                <div className={style.appSidebarHeader}>
                  <Button
                    variant="unstyled"
                    size="unstyled"
                    className={style.appSidebarProfile}
                    onClick={() => setAvatarPreviewOpen(true)}
                  >
                    {avatarMark}
                    <span className="truncate">{displayName}</span>
                  </Button>
                  {closeSidebarButton}
                </div>
              ) : (
                <div className={style.appSidebarHeader}>
                  {closeSidebarButton}
                </div>
              )}
              {/* Mobile folds these into the header toolbar above. */}
              {!isMobile && (
                <nav className={style.appNavigationLinks}>
                  <Button
                    type="button"
                    variant="unstyled"
                    size="unstyled"
                    className={navLinkClass}
                    onClick={openSearch}
                  >
                    <Search
                      aria-hidden
                      className={style.appNavigationLinkIcon}
                    />
                    <span className={style.appNavigationLinkLabel}>
                      {t("sidebar.search", "Search")}
                    </span>
                    {isFine && (
                      // A key name, so it is not translated.
                      <kbd aria-hidden className={style.appNavigationLinkKeys}>
                        {isApplePlatform() ? "⌘K" : "Ctrl+K"}
                      </kbd>
                    )}
                  </Button>
                  <SidebarNavLink to="/settings">
                    <Settings
                      aria-hidden
                      className={style.appNavigationLinkIcon}
                    />
                    <span className={style.appNavigationLinkLabel}>
                      {t("settings.title", "Settings")}
                    </span>
                  </SidebarNavLink>
                  <SidebarNavLink to="/calendar">
                    <Calendar
                      aria-hidden
                      className={style.appNavigationLinkIcon}
                    />
                    <span className={style.appNavigationLinkLabel}>
                      {t("calendar.title", "Calendar")}
                    </span>
                  </SidebarNavLink>
                  <TimelineNavLink />

                  <Button
                    variant="unstyled"
                    size="unstyled"
                    className={navLinkClass}
                    onClick={() => {
                      onAddSpace();
                    }}
                  >
                    <AddSpaceIcon
                      aria-hidden
                      className={style.appNavigationLinkIcon}
                    />
                    <span className={style.appNavigationLinkLabel}>
                      {t("space.addSpace", "Add space")}
                    </span>
                  </Button>
                </nav>
              )}

              <div className={style.appSidebarMain}>
                <ScrollArea
                  className={style.appSidebarScrollArea}
                  // A phone shows the scrollbar only while the list moves.
                  type={isMobile ? "scroll" : "hover"}
                  // Scope for arrow-key navigation between page rows. The value
                  // tells the editor whether a click here keeps focus in the
                  // tree (docked) or hands it over once the drawer closes.
                  data-page-tree={isMobile ? "drawer" : "docked"}
                  // Focusable by click, not by Tab: a click on the tree's
                  // background keeps the keyboard in the tree instead of
                  // dropping it on the document, where the arrows would only
                  // scroll. Tab still lands on the rows themselves.
                  tabIndex={-1}
                  onKeyDown={(e) => {
                    // Keys from the rows and buttons inside are theirs; this is
                    // only the tree itself, which steps into the open page's
                    // row the way a file explorer does.
                    if (e.target !== e.currentTarget) return;
                    if (e.metaKey || e.ctrlKey || e.altKey) return;
                    const rtl =
                      getComputedStyle(e.currentTarget).direction === "rtl";
                    const rows = visibleTreeRows(readTreeRows(e.currentTarget));
                    const index = treeEntryIndex(
                      logicalTreeKey(e.key, rtl),
                      rows,
                      currentPageId,
                    );
                    if (index === null) return;
                    e.preventDefault();
                    rows[index].element.focus();
                    rows[index].element.scrollIntoView({ block: "nearest" });
                  }}
                  // Anywhere in the tree that is not a page row is a way out of
                  // a selection, the same as clicking the desktop.
                  onPointerDownCapture={(e) => {
                    if (!(e.target as HTMLElement).closest("[data-page-row]")) {
                      selection.clear();
                    }
                  }}
                >
                  {/* The phone drawer opens on a big title, the way the phone's
                    own lists do. */}
                  {isMobile && !viewSpace && !material && (
                    <h1 className={style.mobileTitle}>
                      {showSettings
                        ? t("settings.title", "Settings")
                        : t("sidebar.spaces", "Spaces")}
                    </h1>
                  )}
                  {showSettings ? (
                    <React.Suspense fallback={null}>
                      <SettingsPhone />
                    </React.Suspense>
                  ) : isMobile && viewSpace ? (
                    /* One space's pages, in one card. */
                    <>
                      <PagesArea parentId={null} spaceId={viewSpace.id} />
                      <SidebarTailDrop lastSpaceId={viewSpace.id} />
                    </>
                  ) : isMobile && orderedSpaces.length > 0 ? (
                    <>
                      {mobileHome}
                      <SidebarTailDrop
                        lastSpaceId={orderedSpaces[orderedSpaces.length - 1].id}
                      />
                    </>
                  ) : orderedSpaces.length === 0 ? (
                    /* Every space archived. Nothing here is droppable and no tree
                     can be drawn. On desktop a line of text is all this column
                     owes — the content area beside it already shows the
                     illustration and the way back, so repeating them here would
                     only double the same offer. On mobile that content area is
                     hidden behind the sidebar, so this column carries it. */
                    isMobile ? (
                      mobileNoSpaces
                    ) : (
                      <p className={style.appSidebarNoSpacesText}>
                        {t("space.noSpacesYet", "No spaces yet")}
                      </p>
                    )
                  ) : (
                    <>
                      {orderedSpaces.map((space) => (
                        <SpaceSection
                          key={space.id}
                          space={space}
                          isCreating={isCreating}
                          onSpaceSettings={onSpaceSettings}
                          onInviteMembers={onInviteMembers}
                          onArchive={archiveGroup}
                          onAddPage={(spaceId) => handleAdd(null, spaceId)}
                        />
                      ))}
                      {/* Fills the space below the last space and stays droppable:
                        append a page to the last space, or move a space to the
                        end. */}
                      <SidebarTailDrop
                        lastSpaceId={orderedSpaces[orderedSpaces.length - 1].id}
                      />
                    </>
                  )}
                  {/* Phone: the notices close the list instead of standing
                    under it, so the search capsule and the new-page button
                    stay at the bottom of the screen. */}
                  {isMobile && !showSettings && banners}
                </ScrollArea>
                {/* The phone drawer's bottom bar: search as a capsule
                  floating over the end of the list. */}
                {isMobile && !showSettings && mobileBottomBar}
                {/* On a phone the row itself lifts and DropSettle lands it;
                  dnd-kit's own drop animation only knows the way back. */}
                <DragOverlay dropAnimation={liftsRow ? null : undefined}>
                  {dragPreview}
                </DragOverlay>
                <DropSettle enabled={liftsRow} preview={dragPreview} />
                <SlideApart enabled={liftsRow} />
              </div>

              {!isMobile && banners}

              {hasAccountMenuInFooter && (
                <div className={style.appSidebarFooter}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="unstyled"
                        size="unstyled"
                        className={style.appSidebarAccount}
                      >
                        {avatarMark}
                        <span className="truncate">{displayName}</span>
                        <ChevronUp
                          aria-hidden
                          className={style.appSidebarAccountChevron}
                        />
                        <span className="sr-only">
                          {t("sidebar.accountMenu", "Account menu")}
                        </span>
                      </Button>
                    </DropdownMenuTrigger>
                    {/* The row is the last thing in the sidebar, so the menu opens
                    upward over the spaces tree. */}
                    <DropdownMenuContent side="top" align="start">
                      {accountMenuItems}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          </div>
        </DndContext>
      )}

      {isMobile && (
        <NewPageSpaceSheet
          open={newPageSheetOpen}
          onOpenChange={setNewPageSheetOpen}
          spaces={orderedSpaces}
          spaceId={newPageSpaceId}
          onSelect={(spaceId, parentId) => {
            setNewPageSheetOpen(false);
            handleAdd(parentId, spaceId);
          }}
        />
      )}

      <AvatarPreviewDialog
        open={avatarPreviewOpen}
        onOpenChange={setAvatarPreviewOpen}
        imageUrl={avatarUrl}
        name={displayName}
        initials={user?.avatar ? null : initials}
      />
    </>
  );
}

/**
 * A nav row that navigates. `asChild` cannot merge NavLink's render-prop
 * className, so the active state is resolved with `useMatch` instead — `end:
 * false` keeps NavLink's default behaviour of staying active on child routes.
 */
function SidebarNavLink({
  to,
  className,
  ref,
  children,
}: {
  to: string;
  className?: string;
  ref?: React.Ref<HTMLAnchorElement>;
  children: React.ReactNode;
}) {
  const isActive = !!useMatch({ path: to, end: false });

  return (
    <Button
      asChild
      variant="unstyled"
      size="unstyled"
      className={clsx(navLinkClass, isActive && style.active, className)}
    >
      {/* Not draggable: the system would lift it as a bare web address. */}
      <NavLink to={to} ref={ref} draggable={false}>
        {children}
      </NavLink>
    </Button>
  );
}

/**
 * The Timeline nav link doubles as a drop target: dropping a page on it archives
 * the page, which then shows up in the Timeline. Lives in its own component because `useDroppable` must run
 * under the sidebar's DndContext, which SidebarContent itself renders.
 */
function TimelineNavLink() {
  const { t } = useTranslation();
  const { active } = useDndContext();
  const isPageDrag = active?.data.current?.type === "pageLink";
  const { isOver, setNodeRef } = useDroppable({
    id: "archive-drop",
    disabled: !isPageDrag,
    data: { type: "archive-drop-zone" },
  });

  return (
    <SidebarNavLink
      to="/timeline"
      ref={setNodeRef}
      className={clsx(isOver && isPageDrag && style.archiveDropTarget)}
    >
      <TimelineIcon aria-hidden className={style.appNavigationLinkIcon} />
      <span className={style.appNavigationLinkLabel}>
        {t("timeline.title", "Timeline")}
      </span>
    </SidebarNavLink>
  );
}
