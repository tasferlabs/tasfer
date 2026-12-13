import { useDndMonitor, useDraggable } from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ColorSwatchGrid, ColorSwatchRow } from "@/app/components/ColorPicker";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  type IListPage,
  useCreatePage,
  useDeletePage,
  restorePage,
  useUpdatePage,
} from "../../api/pages.api";
import { useConfirmation } from "../../components/ConfirmationDialog";
import { useExportDialog } from "../../components/ExportDialogProvider";
import { useImportDialog } from "../../components/ImportDialogProvider";
import { MovePageDialog } from "../../components/MovePageDialog";
import { RenameDialog } from "../../components/RenameDialog";
import { useToast } from "../../components/Toast";
import { TitlePreview } from "../../TitlePreview";
import Icons from "../../components/uiKit/Icons/Icons";
import VisuallyHidden from "../../components/uiKit/VisuallyHidden/VisuallyHidden";
import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { hasNativeMenus } from "@/native/nativeUi";
import { getClientPlatform } from "@/platform";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "../../../components/ui/drawer";
import {
  Archive,
  ArrowDownToLine,
  Download,
  Ellipsis,
  FilePlus,
  Folder,
  Pencil,
  Share,
  Upload,
  FolderInput,
  LoaderCircle,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import usePhoneLook from "@/app/hooks/usePhoneLook";
import { useSpacePagesFlat } from "./spaceSummary";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { liftMotionVars } from "./DragLift";
import { DropZone } from "./DropZone";
import { PagesArea } from "./PagesArea";
import { SUBTREE_EASE, SUBTREE_MOTION_MS } from "./subtreeMotion";
import {
  logicalTreeKey,
  readTreeRows,
  resolveTreeKey,
  visibleTreeRows,
} from "./treeKeyboard";
import { type IParentsStack } from "./PagesLinks";
import style from "./PagesLinks.module.css";
import useResponsive from "@/app/hooks/useResponsive";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useIsExpanded, useTreeExpand } from "../../contexts/TreeExpandContext";
import {
  selectionRoots,
  useIsPageSelected,
  usePageSelection,
  usePageSelectionRow,
  type SelectedPage,
} from "../../contexts/PageSelectionContext";
import { isApplePlatform } from "@tasfer/editor";

/** Rows of the page context menu: 30px on desktop with grey icons, 46px on
    phone with icons in the text colour, as the canvas draws its menus. */
const menuItemClass =
  "h-(--menu-row-h) w-full justify-start gap-2 rounded-(--radius-control) px-2 text-start font-normal hover:bg-hover press-fill mobile:gap-3 mobile:px-4 desktop:[&_svg]:text-muted-foreground [&_svg:not([class*='size-'])]:size-4 mobile:[&_svg:not([class*='size-'])]:size-[22px]";

/** The key hint at the end of a menu row. A keycap, so it is not translated. */
function MenuKey({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden
      className="chrome-text-xs ms-auto uppercase text-muted-foreground"
    >
      {children}
    </kbd>
  );
}

/**
 * The letter a key press stands for, lower-cased. On a layout that types
 * another script (Arabic, say) the letter comes from the key's position
 * instead, so the hints shown in the menu still work.
 */
function shortcutLetter(e: globalThis.KeyboardEvent): string | null {
  const key = e.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key;
  const match = /^Key([A-Z])$/.exec(e.code);
  return match ? match[1].toLowerCase() : null;
}

// Global flag to track recent drag - module level to avoid React timing issues
let recentDragEnd = false;
export function setRecentDragEnd() {
  recentDragEnd = true;
  setTimeout(() => {
    recentDragEnd = false;
  }, 100);
}

/**
 * Whether a click is asking to change the selection rather than open the page.
 * macOS reserves Ctrl-click for the context menu, so the additive modifier is
 * Cmd there and Ctrl everywhere else; Shift extends a range on both.
 */
function isMultiSelectClick(e: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}) {
  if (e.shiftKey) return true;
  return isApplePlatform() ? e.metaKey : e.ctrlKey;
}

export function PageLink({
  data,
  spaceId,
  parentsStack = [],
  color,
}: {
  data: IListPage;
  spaceId?: string;
  parentsStack?: IParentsStack;
  color?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const isCoarse = useResponsive("(pointer: coarse)");
  const { isMobile } = useMobileLayout();
  // A phone held in the hand: the row shows how many subpages it has, and its
  // options open by holding the row, as the phone screens are drawn.
  const isPhoneTouch = isCoarse && isMobile;
  const queryClient = useQueryClient();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { data: spacePages } = useSpacePagesFlat(isPhoneTouch ? spaceId : null);
  const kidsCount =
    spacePages?.filter((page) => page.parentId === data.id).length ?? 0;

  const { getConfirmation } = useConfirmation();
  const { toast } = useToast();
  const { openImport } = useImportDialog();
  const { openExport } = useExportDialog();
  const navigate = useNavigate();
  const { id: currentPageId } = useParams<{ id: string }>();
  const wasDraggingRef = useRef(false);
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [showMoveDialog, setShowMoveDialog] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextPos, setContextPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const treeExpand = useTreeExpand();
  const isExpanded = useIsExpanded(data.id);
  const selection = usePageSelection();
  const isSelected = useIsPageSelected(data.id);
  usePageSelectionRow({ page: data, spaceId, parentsStack });
  // The selection this row's menu acts on, frozen when the menu opens. A menu
  // is a still moment, so freezing keeps every label and every action in it
  // agreeing on one list. Fewer than two rows means the plain single-page menu.
  const [menuBatch, setMenuBatch] = useState<SelectedPage[]>([]);
  const batchCount = menuBatch.length;
  const isBatch = batchCount > 1;

  /**
   * The pages the menu's actions run on. Descendants of another selected page
   * are dropped: archiving or moving the ancestor already takes them.
   */
  const menuTargets: SelectedPage[] = isBatch
    ? selectionRoots(menuBatch)
    : [{ page: data, spaceId, parentsStack }];

  /** Snapshot what is selected as the menu opens. */
  const captureMenuBatch = useCallback(() => {
    const selected = selection.has(data.id) ? selection.getSelection() : [];
    setMenuBatch(selected.length > 1 ? selected : []);
  }, [selection, data.id]);
  const reduceMotion = useReducedMotion();
  const setIsExpanded = useCallback(
    (value: boolean | ((old: boolean) => boolean)) => {
      const newValue = typeof value === "function" ? value(isExpanded) : value;
      if (newValue) treeExpand.expand(data.id);
      else treeExpand.collapse(data.id);
    },
    [treeExpand, data.id, isExpanded],
  );

  const { mutate: updatePage } = useUpdatePage<{
    previousPages: IListPage[] | undefined;
  }>({
    onMutate: async (variables) => {
      // Cancel any outgoing refetches to avoid overwriting our optimistic update
      await queryClient.cancelQueries({
        queryKey: [
          "pages",
          { spaceId: spaceId ?? null, parentId: data.parentId },
        ],
      });

      // Snapshot the previous value
      const previousPages = queryClient.getQueryData<IListPage[]>([
        "pages",
        { parentId: data.parentId },
      ]);

      // Optimistically update to the new value
      queryClient.setQueryData<IListPage[]>(
        ["pages", { spaceId: spaceId ?? null, parentId: data.parentId }],
        (old) => {
          return old?.map((page) => {
            if (page.id === variables.id) {
              return { ...page, title: variables.title || page.title };
            }
            return page;
          });
        },
      );

      // Return a context object with the snapshotted value
      return { previousPages };
    },
    onError: (_err, _variables, context) => {
      // If the mutation fails, use the context returned from onMutate to roll back
      if (context?.previousPages) {
        queryClient.setQueryData<IListPage[]>(
          ["pages", { spaceId: spaceId ?? null, parentId: data.parentId }],
          context.previousPages,
        );
      }
    },
    onSettled: () => {
      // Always refetch after error or success to ensure we're in sync with the server
      queryClient.invalidateQueries({
        queryKey: [
          "pages",
          { spaceId: spaceId ?? null, parentId: data.parentId },
        ],
      });
      // Also invalidate all individual page queries to update breadcrumbs
      // This ensures that if any child page is currently open, its breadcrumb will update
      queryClient.invalidateQueries({
        queryKey: ["page"],
      });
    },
  });

  // A menu action can now run over a whole selection, whose pages sit under
  // different parents, so the optimistic update sweeps every cached page list
  // rather than this row's own.
  const { mutate: deletePage, isPending: isDeleting } = useDeletePage<{
    previousData: [readonly unknown[], IListPage[] | undefined][];
  }>({
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["pages"] });
      const previousData = queryClient.getQueriesData<IListPage[]>({
        queryKey: ["pages"],
      });

      queryClient.setQueriesData<IListPage[]>({ queryKey: ["pages"] }, (old) =>
        old ? old.filter((page) => page.id !== variables.id) : old,
      );

      return { previousData };
    },
    onError: (_err, _variables, context) => {
      if (context?.previousData) {
        for (const [key, cached] of context.previousData) {
          queryClient.setQueryData(key, cached);
        }
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
    },
  });

  const { mutate: createPage, isPending: isCreating } = useCreatePage({
    onSuccess: (newPage) => {
      queryClient.invalidateQueries({
        queryKey: ["pages", { spaceId: spaceId ?? null, parentId: data.id }],
      });
      // The phone screens count pages from the space's flat list.
      queryClient.invalidateQueries({
        queryKey: ["pages", { spaceId: spaceId ?? null, flat: true }],
      });
      queryClient.setQueryData<IListPage[]>(
        ["pages", { spaceId: spaceId ?? null, parentId: data.parentId }],
        (old) => {
          return old?.map((page) => {
            if (page.id === data.id) {
              return { ...page, hasChildren: true };
            }
            return page;
          });
        },
      );
      setIsExpanded(true);
      // Navigate to the newly created page
      navigate(`/page/${newPage.id}`);
    },
  });

  // Use draggable for maximum flexibility
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: data.id,
    disabled: menuOpen || !!contextPos,
    data: {
      type: "pageLink",
      ...data,
      spaceId,
      parentsStack,
      // For the lifted copy that follows the finger: the dot's colour as this
      // row shows it, which may come from a parent. Never saved.
      liftColor: data.color ?? color ?? null,
    },
  });

  // Phone: holding a row and letting go without moving it opens its options.
  // The hold is the same one that starts a drag, so a row that is dragged
  // moves and a row that is only held shows its menu.
  // "Without moving" means never, not "ended where it began": a row carried
  // away and brought back was a drag that changed its mind, not a hold.
  const dragMovedRef = useRef(false);

  useDndMonitor({
    onDragStart(event) {
      if (event.active.id !== data.id) return;
      dragMovedRef.current = false;
    },
    onDragMove(event) {
      if (event.active.id !== data.id) return;
      if (Math.hypot(event.delta.x, event.delta.y) > 8) {
        dragMovedRef.current = true;
      }
    },
    onDragEnd(event) {
      if (!isPhoneTouch || event.active.id !== data.id) return;
      if (dragMovedRef.current) return;
      if (Math.hypot(event.delta.x, event.delta.y) > 8) return;
      if (!selection.has(data.id)) selection.selectOnly(data.id);
      captureMenuBatch();
      setMenuOpen(true);
    },
  });

  // Track isDragging in a ref so we can check it at pointerup time
  useEffect(() => {
    if (isDragging) {
      wasDraggingRef.current = true;
      return;
    }
    if (!wasDraggingRef.current) return;
    // The flag is there to swallow the click that ends a mouse drag. A touch
    // drag ends with no click at all, so without this the flag would wait and
    // swallow the next real tap on the row instead.
    const timer = setTimeout(() => {
      wasDraggingRef.current = false;
    }, 300);
    return () => clearTimeout(timer);
  }, [isDragging]);

  /** Bring back a page the Undo button was pressed for. */
  async function undoArchive(id: string, wasOpen: boolean) {
    try {
      await restorePage({ id });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      if (wasOpen) navigate(`/page/${id}`);
    } catch (error) {
      console.error("Failed to undo archive:", error);
      toast.error(t("archive.restoreFailed", "Couldn't restore the page"));
    }
  }

  function archiveTargets(targets: SelectedPage[]) {
    const ids = new Set(targets.map((x) => x.page.id));
    // Leave the open page before it is archived, but open nothing in its
    // place. The phone drawer stays up: its list is where the next pick is.
    if (currentPageId && ids.has(currentPageId)) {
      navigate("/page", { state: { keepDrawer: true } });
    }
    for (const x of targets) deletePage({ id: x.page.id });
    selection.clear();
  }

  /** Archive from the menu, which may be aimed at a whole selection. */
  async function handleDelete() {
    const single = !isBatch;
    const targets: SelectedPage[] = single
      ? [{ page: data, spaceId, parentsStack }]
      : menuTargets;

    // One page with nothing under it is a small, easily reversed step, so it
    // goes at once and leaves an Undo behind. A selection or a page with
    // subpages takes more out of view, and still asks first.
    if (single && !data.hasChildren) {
      const id = data.id;
      const wasOpen = currentPageId === id;
      archiveTargets(targets);
      toast({
        message: t("page.archived", "Page archived"),
        duration: 6000,
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => void undoArchive(id, wasOpen),
        },
      });
      return;
    }

    // The dialog counts the highlighted rows, not the pruned targets: a
    // subpage archived along with its parent still disappears from view.
    const count = single ? 1 : batchCount;
    const confirmed = await getConfirmation({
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
      // The button says how many pages go, and starts focused: archiving is
      // easy to take back, so Enter can confirm it.
      confirmText: t("page.archiveCountPages", {
        count,
        defaultValue_one: "Archive page",
        defaultValue_other: "Archive {{count, number}} pages",
      }),
      focusConfirm: true,
    });

    if (confirmed) archiveTargets(targets);
  }

  function handleAdd() {
    if (!spaceId) return;
    createPage({
      title: "",
      parentId: data.id,
      spaceId,
    });
  }

  function handleImport() {
    if (!spaceId) return;
    // Expand now so the imported children are visible once they arrive.
    setIsExpanded(true);
    openImport(spaceId, {
      id: data.id,
      title: data.title,
      titleMd: data.titleMd,
    });
  }

  function handleExport() {
    if (!spaceId) return;
    openExport(spaceId, data);
  }

  function handleColorChange(newColor: string | null) {
    for (const x of menuTargets) updatePage({ id: x.page.id, color: newColor });
    // Optimistically update cache
    queryClient.setQueryData<IListPage[]>(
      ["pages", { spaceId: spaceId ?? null, parentId: data.parentId }],
      (old) =>
        old?.map((page) =>
          page.id === data.id ? { ...page, color: newColor } : page,
        ),
    );
    // A batch reaches pages in lists this row's own mutation never invalidates.
    if (isBatch) queryClient.invalidateQueries({ queryKey: ["pages"] });
    // Invalidate calendar queries
    queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
  }

  /** Open this page the way a plain click on its title does. */
  function openPage() {
    selection.selectOnly(data.id);
    setIsExpanded(true);
    navigate(`/page/${data.id}`);
  }

  /**
   * Arrow keys walk the tree from this row, opening each page they land on
   * the way a notes list does. The handler sits on the row, so it also hears
   * keys from the focusable title inside; keys from the row's buttons and
   * menu are left alone, or Enter on the menu would open the page.
   */
  function handleRowKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target !== e.currentTarget && target.getAttribute("role") !== "link") {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const rowEl = e.currentTarget;
    const rtl = getComputedStyle(rowEl).direction === "rtl";
    const key = logicalTreeKey(e.key, rtl);
    if (!key) return;

    const scope = rowEl.closest("[data-page-tree]") ?? document.body;
    const rows = visibleTreeRows(readTreeRows(scope));
    const index = rows.findIndex((r) => r.id === data.id);
    const move = resolveTreeKey(key, rows, index);
    if (!move) return;
    e.preventDefault();

    switch (move.type) {
      case "focus": {
        const next = rows[move.index];
        // Focus first: the editor concedes its auto-focus to a focused row,
        // so the next arrow still reaches the tree.
        next.element.focus();
        next.element.scrollIntoView({ block: "nearest" });
        if (e.shiftKey && (key === "next" || key === "prev")) {
          // Shift extends the selection the way shift-click does, from this
          // row if nothing was picked yet, without opening anything.
          if (!selection.has(data.id)) selection.selectOnly(data.id);
          selection.extendTo(next.id);
          return;
        }
        // Stepping into a child is a move within the open page's subtree, so
        // Right only focuses; Up, Down, Home and End open what they land on.
        // Unlike Enter they leave the page's subtree as it was.
        if (key === "expand") return;
        selection.selectOnly(next.id);
        navigate(`/page/${next.id}`);
        return;
      }
      case "expand":
        setIsExpanded(true);
        return;
      case "collapse":
        setIsExpanded(false);
        return;
      case "open":
        openPage();
        return;
      case "select":
        selection.toggle(data.id);
        return;
    }
  }

  const resolvedColor = data.color ?? color ?? null;

  return (
    <div className={style.pageWrapper}>
      {/* Row wrapper: drop zones are absolutely positioned against THIS box so
          they measure the row only, never the expanded children below it. */}
      <div className={style.pageRow}>
        {/* Drop zone BEFORE this item - insert above */}
        <DropZone
          id={`before-${data.id}`}
          parentId={data.parentId}
          targetPageId={data.id}
          position="before"
          parentsStack={parentsStack}
          spaceId={spaceId}
        />

        {/* Drop zone INSIDE this item - for nesting */}
        <DropZone
          id={`inside-${data.id}`}
          parentId={data.id}
          targetPageId={data.id}
          position="inside"
          parentsStack={[...parentsStack, { id: data.id, order: data.order }]}
          spaceId={spaceId}
          hasChildren={data.hasChildren}
        />

        <div
          ref={(el) => {
            setNodeRef(el);
            rowRef.current = el;
          }}
          data-page-row={data.id}
          data-page-parent={data.parentId ?? undefined}
          data-page-expanded={isExpanded}
          data-page-has-children={data.hasChildren}
          className={clsx(style.link, {
            [style.isDragging]: isDragging,
            [style.active]: currentPageId === data.id,
            [style.selected]: isSelected,
          })}
          style={{ opacity: isDragging ? 0.4 : 1 }}
          {...attributes}
          {...listeners}
          onPointerDown={(e) => {
            // The options menu is drawn elsewhere but still sits inside the
            // row for React. A press on its backdrop is not a press on the
            // row, and stopping it here would hide it from the menu, which
            // then never learns it was tapped outside and stays open.
            if (!e.currentTarget.contains(e.target as Node)) return;
            // Stop propagation to prevent Vaul drawer from capturing the drag
            e.stopPropagation();
            // Call the original listener from dnd-kit
            listeners?.onPointerDown?.(e);
          }}
          onDragStart={(e) => e.preventDefault()}
          onKeyDown={handleRowKeyDown}
          // Captured, so a modified click picks the row instead of reaching the
          // chevron or the title underneath and navigating away.
          onClickCapture={(e) => {
            if (!isMultiSelectClick(e)) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey) selection.extendTo(data.id);
            else selection.toggle(data.id);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            // Right-clicking outside the selection starts over on this row;
            // inside it, the menu takes aim at the whole selection.
            if (!selection.has(data.id)) selection.selectOnly(data.id);
            captureMenuBatch();
            if (!isCoarse) {
              setContextPos({ x: e.clientX, y: e.clientY });
            }
          }}
        >
          <Button
            variant="unstyled"
            size="unstyled"
            onClick={() => setIsExpanded((old) => !old)}
            aria-expanded={isExpanded}
            className={clsx(
              style.action,
              style.collapseAction,
              style.hasChildren,
            )}
            style={
              {
                "--page-blob-color":
                  resolvedColor || "var(--page-color-default)",
              } as CSSProperties
            }
          >
            <span
              className={clsx(
                style.collapseBlob,
                !resolvedColor && style.collapseBlobDefault,
              )}
            />
            {isPhoneTouch && kidsCount > 0 && (
              <span aria-hidden className={style.kids}>
                {kidsCount.toLocaleString(i18n.language)}
              </span>
            )}
            <Icons.ChevronRight
              width={20}
              height={20}
              className={clsx(
                style.collapseIcon,
                isExpanded && style.collapseIconExpanded,
              )}
            />
            <VisuallyHidden>
              {t("page.openSubPages", "Open sub pages")}
            </VisuallyHidden>
          </Button>
          <span
            className={clsx(
              style.touchBlob,
              !resolvedColor && style.collapseBlobDefault,
            )}
            style={{
              backgroundColor: resolvedColor || "var(--page-color-default)",
            }}
          />
          <div className={style.linkTitle}>
            <span
              role="link"
              tabIndex={0}
              onClick={() => {
                if (wasDraggingRef.current || recentDragEnd) {
                  wasDraggingRef.current = false;
                  return;
                }
                openPage();
              }}
            >
              <TitlePreview title={data.title} titleMd={data.titleMd} />
            </span>
          </div>
          <PageLinkMenu
            open={menuOpen}
            onOpenChange={(open) => {
              if (open) {
                if (!selection.has(data.id)) selection.selectOnly(data.id);
                captureMenuBatch();
              }
              setMenuOpen(open);
            }}
            isCoarse={isCoarse}
            isPhoneTouch={isPhoneTouch}
            anchorRef={rowRef}
            preview={
              <>
                <span
                  className={clsx(
                    style.touchBlob,
                    !resolvedColor && style.collapseBlobDefault,
                  )}
                  style={{
                    backgroundColor:
                      resolvedColor || "var(--page-color-default)",
                  }}
                />
                <div className={style.linkTitle}>
                  <span>
                    <TitlePreview title={data.title} titleMd={data.titleMd} />
                  </span>
                </div>
                {kidsCount > 0 && (
                  <span className={style.liftKids}>
                    <span className={style.kids}>
                      {kidsCount.toLocaleString(i18n.language)}
                    </span>
                    <Icons.ChevronRight
                      className={clsx(
                        style.collapseIcon,
                        isExpanded && style.collapseIconExpanded,
                      )}
                    />
                  </span>
                )}
              </>
            }
            sheetLead={
              <span
                className={style.sheetDot}
                style={{
                  backgroundColor: resolvedColor || "var(--page-color-default)",
                }}
              />
            }
            sheetTitle={
              <TitlePreview title={data.title} titleMd={data.titleMd} />
            }
            sheetNote={
              kidsCount > 0
                ? t("page.subpagesCount", {
                    count: kidsCount,
                    defaultValue_one: "{{count, number}} subpage",
                    defaultValue_other: "{{count, number}} subpages",
                  })
                : undefined
            }
            color={data.color}
            onColorChange={handleColorChange}
            onRename={() => setShowRenameDialog(true)}
            onMove={spaceId ? () => setShowMoveDialog(true) : undefined}
            onDelete={() => void handleDelete()}
            isDeleting={isDeleting}
            onAdd={handleAdd}
            onImport={handleImport}
            onExport={handleExport}
            isCreating={isCreating}
            batchCount={batchCount}
            t={t}
          />
        </div>

        {/* Right-click / long-press context menu positioned at cursor */}
        {contextPos && (
          <PopoverPrimitive.Root
            open={true}
            onOpenChange={(open) => {
              if (!open) setContextPos(null);
            }}
          >
            <PopoverPrimitive.Anchor
              style={{
                position: "fixed",
                left: contextPos.x,
                top: contextPos.y,
                width: 1,
                height: 1,
              }}
            />
            <PopoverPrimitive.Portal>
              <PopoverPrimitive.Content
                className="surface-popup rounded-popup min-w-64 z-50 select-none animate-in fade-in zoom-in-95 duration-100"
                side="bottom"
                align="start"
                sideOffset={2}
                collisionPadding={10}
                onOpenAutoFocus={(e) => e.preventDefault()}
                onCloseAutoFocus={(e) => e.preventDefault()}
                onPointerDownOutside={() => setContextPos(null)}
                onEscapeKeyDown={() => setContextPos(null)}
                onClick={(e) => e.stopPropagation()}
              >
                <PageLinkMenuContent
                  onClose={() => setContextPos(null)}
                  onColorChange={handleColorChange}
                  onRename={() => setShowRenameDialog(true)}
                  onMove={spaceId ? () => setShowMoveDialog(true) : undefined}
                  onDelete={() => void handleDelete()}
                  isDeleting={isDeleting}
                  onAdd={handleAdd}
                  onImport={handleImport}
                  onExport={handleExport}
                  isCreating={isCreating}
                  color={data.color}
                  batchCount={batchCount}
                  shortcuts
                  t={t}
                />
              </PopoverPrimitive.Content>
            </PopoverPrimitive.Portal>
          </PopoverPrimitive.Root>
        )}

        {/* Drop zone AFTER this item - insert below */}
        <DropZone
          id={`after-${data.id}`}
          parentId={data.parentId}
          targetPageId={data.id}
          position="after"
          parentsStack={parentsStack}
          spaceId={spaceId}
        />
      </div>

      {/* The subtree grows and shrinks so it reads as one motion with the
          chevron beside it. `initial={false}` keeps expansion state restored on
          mount from animating, and the subtree still unmounts when collapsed —
          its children each run their own page queries. */}
      <AnimatePresence initial={false}>
        {/* On a phone a page with no subpages has no arrow to close it with,
            so it never opens onto an empty list either. */}
        {isExpanded && (!isPhoneTouch || data.hasChildren) ? (
          <motion.div
            key="subtree"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : {
                    height: {
                      duration: SUBTREE_MOTION_MS / 1000,
                      ease: SUBTREE_EASE,
                    },
                    opacity: { duration: 0.12 },
                  }
            }
            style={{ overflow: "hidden" }}
          >
            <div className={style.accordion}>
              <PagesArea
                parentId={data.id}
                spaceId={spaceId}
                parentsStack={parentsStack}
                handleAdd={handleAdd}
                isCreating={isCreating}
                color={resolvedColor}
              />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <RenameDialog
        pageId={data.id}
        spaceId={spaceId}
        open={showRenameDialog}
        onOpenChange={setShowRenameDialog}
      />
      {spaceId && (
        <MovePageDialog
          pages={menuTargets.map((x) => ({
            id: x.page.id,
            parentId: x.page.parentId,
          }))}
          sourceSpaceId={spaceId}
          open={showMoveDialog}
          onOpenChange={setShowMoveDialog}
        />
      )}
    </div>
  );
}

function PageLinkMenuContent({
  onClose,
  onColorChange,
  onRename,
  onMove,
  onDelete,
  isDeleting,
  onAdd,
  onImport,
  onExport,
  isCreating,
  color,
  batchCount,
  shortcuts = false,
  phone = false,
  t,
}: {
  /** The phone's menu: label first, icon at the end, colours as one row. */
  phone?: boolean;
  onClose: () => void;
  onColorChange: (color: string | null) => void;
  onRename: () => void;
  onMove?: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  onAdd: () => void;
  onImport: () => void;
  onExport: () => void;
  isCreating: boolean;
  color: string | null | undefined;
  /** Rows the menu was opened on; 0 or 1 means the plain single-page menu. */
  batchCount: number;
  /**
   * Show a letter beside each row and run the row when that letter is pressed
   * while the menu is open. Off for the touch drawer, which has no keyboard.
   */
  shortcuts?: boolean;
  t: TFunction;
}) {
  // Rename, Add subpage, Import and Export each need one page to aim at — a
  // title to edit, a parent to nest under, a destination to import into, a
  // subtree to export — so they step aside for a selection rather than
  // silently picking one row out of it.
  const isBatch = batchCount > 1;
  const count = batchCount || 1;

  // One letter per row; a row that is hidden or busy has no action.
  const actions: Record<string, (() => void) | undefined> = {
    r: isBatch ? undefined : onRename,
    m: onMove,
    n: isBatch || isCreating ? undefined : onAdd,
    i: isBatch ? undefined : onImport,
    e: isBatch ? undefined : onExport,
    a: isDeleting ? undefined : onDelete,
  };
  const latest = useRef({ actions, onClose });
  useEffect(() => {
    latest.current = { actions, onClose };
  });

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shortcuts) return;
    const doc = rootRef.current?.ownerDocument;
    if (!doc) return;
    // The right-click menu leaves focus where it was, so the keys are heard
    // on the document, ahead of the editor and the page tree.
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.repeat || e.isComposing) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const letter = shortcutLetter(e);
      const run = letter ? latest.current.actions[letter] : undefined;
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.onClose();
      run();
    };
    doc.addEventListener("keydown", onKeyDown, true);
    return () => doc.removeEventListener("keydown", onKeyDown, true);
  }, [shortcuts]);

  if (phone) {
    const item = (
      label: string,
      icon: ReactNode,
      run: () => void,
      options?: { disabled?: boolean; destructive?: boolean },
    ) => (
      <button
        type="button"
        className={clsx(
          style.liftItem,
          options?.destructive && style.liftItemDestructive,
        )}
        disabled={options?.disabled}
        onClick={() => {
          onClose();
          run();
        }}
      >
        <span>{label}</span>
        {icon}
      </button>
    );
    return (
      <>
        {isBatch && (
          <div className={style.liftNote}>
            {t("page.pagesCount", {
              count,
              defaultValue_one: "{{count, number}} page",
              defaultValue_other: "{{count, number}} pages",
            })}
          </div>
        )}
        {!isBatch &&
          item(t("common.rename", "Rename"), <Pencil aria-hidden />, onRename)}
        {onMove &&
          item(
            t("page.movePages", {
              count,
              defaultValue_one: "Move page",
              defaultValue_other: "Move pages",
            }),
            <Folder aria-hidden />,
            onMove,
          )}
        {!isBatch && (
          <>
            {item(
              t("page.addSubpage", "Add subpage"),
              isCreating ? (
                <LoaderCircle aria-hidden className="spin" />
              ) : (
                <FilePlus aria-hidden />
              ),
              onAdd,
              { disabled: isCreating },
            )}
            {item(
              t("import.title", "Import"),
              <ArrowDownToLine aria-hidden />,
              onImport,
            )}
            {item(t("export.title", "Export"), <Share aria-hidden />, onExport)}
          </>
        )}
        <hr className={style.liftBand} />
        <div className={style.liftSwatches}>
          <ColorSwatchRow
            color={color}
            onChange={(c) => {
              onColorChange(c);
              onClose();
            }}
          />
        </div>
        <hr className={style.liftBand} />
        {item(
          isBatch
            ? t("page.archivePages", {
                count,
                defaultValue_one: "Archive page",
                defaultValue_other: "Archive pages",
              })
            : t("common.archive", "Archive"),
          isDeleting ? (
            <LoaderCircle aria-hidden className="spin" />
          ) : (
            <Archive aria-hidden />
          ),
          onDelete,
          { disabled: isDeleting, destructive: true },
        )}
      </>
    );
  }

  return (
    <>
      <div ref={rootRef} className="flex flex-col gap-px p-1 mobile:px-2">
        {isBatch && (
          <div className="chrome-text-xs px-2 pb-1 pt-1 text-muted-foreground mobile:px-4">
            {t("page.pagesCount", {
              count,
              defaultValue_one: "{{count, number}} page",
              defaultValue_other: "{{count, number}} pages",
            })}
          </div>
        )}
        {!isBatch && (
          <Button
            variant="unstyled"
            size="unstyled"
            className={menuItemClass}
            aria-keyshortcuts={shortcuts ? "R" : undefined}
            onClick={() => {
              onClose();
              onRename();
            }}
          >
            <Icons.Edit width={18} height={18} />
            {t("common.rename", "Rename")}
            {shortcuts && <MenuKey>r</MenuKey>}
          </Button>
        )}
        {onMove && (
          <Button
            variant="unstyled"
            size="unstyled"
            className={menuItemClass}
            aria-keyshortcuts={shortcuts ? "M" : undefined}
            onClick={() => {
              onClose();
              onMove();
            }}
          >
            <FolderInput size={18} />
            {t("page.movePages", {
              count,
              defaultValue_one: "Move page",
              defaultValue_other: "Move pages",
            })}
            {shortcuts && <MenuKey>m</MenuKey>}
          </Button>
        )}
        {!isBatch && (
          <>
            <Button
              variant="unstyled"
              size="unstyled"
              className={menuItemClass}
              aria-keyshortcuts={shortcuts ? "N" : undefined}
              onClick={() => {
                onClose();
                onAdd();
              }}
              disabled={isCreating}
            >
              {isCreating ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <Icons.Plus width={18} height={18} />
              )}
              {t("page.addSubpage", "Add subpage")}
              {shortcuts && <MenuKey>n</MenuKey>}
            </Button>
            <Button
              variant="unstyled"
              size="unstyled"
              className={menuItemClass}
              aria-keyshortcuts={shortcuts ? "I" : undefined}
              onClick={() => {
                onClose();
                onImport();
              }}
            >
              <Download size={18} />
              {t("import.title", "Import")}
              {shortcuts && <MenuKey>i</MenuKey>}
            </Button>
            <Button
              variant="unstyled"
              size="unstyled"
              className={menuItemClass}
              aria-keyshortcuts={shortcuts ? "E" : undefined}
              onClick={() => {
                onClose();
                onExport();
              }}
            >
              <Upload size={18} />
              {t("export.title", "Export")}
              {shortcuts && <MenuKey>e</MenuKey>}
            </Button>
          </>
        )}
        <Button
          variant="unstyled"
          size="unstyled"
          className={menuItemClass}
          aria-keyshortcuts={shortcuts ? "A" : undefined}
          onClick={() => {
            onClose();
            onDelete();
          }}
          disabled={isDeleting}
        >
          {isDeleting ? (
            <LoaderCircle className="spin" size={18} />
          ) : (
            <Archive size={18} />
          )}
          {isBatch
            ? t("page.archivePages", {
                count,
                defaultValue_one: "Archive page",
                defaultValue_other: "Archive pages",
              })
            : t("common.archive", "Archive")}
          {shortcuts && <MenuKey>a</MenuKey>}
        </Button>
      </div>
      <div className="px-3 pb-3 pt-1 mobile:px-6 mobile:pb-5">
        <div className="chrome-text-xs mb-2 text-muted-foreground">
          {t("common.color", "Color")}
        </div>
        <ColorSwatchGrid
          color={color}
          onChange={(c) => {
            onColorChange(c);
            onClose();
          }}
        />
      </div>
    </>
  );
}

function PageLinkMenu({
  open,
  onOpenChange,
  isCoarse,
  isPhoneTouch,
  anchorRef,
  preview,
  sheetLead,
  sheetTitle,
  sheetNote,
  color,
  onColorChange,
  onRename,
  onMove,
  onDelete,
  isDeleting,
  onAdd,
  onImport,
  onExport,
  isCreating,
  batchCount,
  t,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isCoarse: boolean;
  /**
   * Phone in the hand: the menu floats under a lifted copy of the row, or on
   * Material comes up as a bottom sheet.
   */
  isPhoneTouch: boolean;
  /** The row the menu belongs to; the lifted copy is drawn where it sits. */
  anchorRef: RefObject<HTMLDivElement | null>;
  /** What the lifted copy of the row shows. */
  preview: ReactNode;
  /** Material's sheet opens on the page: its dot, its title, a quiet line. */
  sheetLead: ReactNode;
  sheetTitle: ReactNode;
  sheetNote?: string;
  color: string | null | undefined;
  onColorChange: (color: string | null) => void;
  onRename: () => void;
  onMove?: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  onAdd: () => void;
  onImport: () => void;
  onExport: () => void;
  isCreating: boolean;
  batchCount: number;
  t: TFunction;
}) {
  const triggerButton = (
    <Button
      variant="unstyled"
      size="unstyled"
      className={clsx(style.menuTrigger, open && style.menuTriggerOpen)}
      aria-label={t("page.options", "Page options")}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <Ellipsis />
    </Button>
  );

  const contentProps = {
    onClose: () => onOpenChange(false),
    onColorChange,
    onRename,
    onMove,
    onDelete,
    isDeleting,
    onAdd,
    onImport,
    onExport,
    isCreating,
    color,
    batchCount,
    t,
  };

  // In the iOS app the system draws this menu, through the dropdown below.
  const systemMenu = hasNativeMenus();
  const material = usePhoneLook() === "material";

  if (isPhoneTouch && !systemMenu && material) {
    // A selection has no one title; the sheet names how many pages it holds.
    const isBatch = batchCount > 1;
    return (
      <OptionsSheet
        open={open}
        onOpenChange={onOpenChange}
        trigger={triggerButton}
        label={t("page.options", "Page options")}
        lead={sheetLead}
        title={
          isBatch
            ? t("page.pagesCount", {
                count: batchCount,
                defaultValue_one: "{{count, number}} page",
                defaultValue_other: "{{count, number}} pages",
              })
            : sheetTitle
        }
        note={isBatch ? undefined : sheetNote}
      >
        <PageLinkMenuContent {...contentProps} phone />
      </OptionsSheet>
    );
  }

  if (isPhoneTouch && !systemMenu) {
    return (
      <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger asChild>
          {triggerButton}
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={style.liftScrim} />
          <LiftedMenu anchorRef={anchorRef} preview={preview} t={t}>
            <PageLinkMenuContent {...contentProps} phone />
          </LiftedMenu>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  if (isCoarse && !systemMenu) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerTrigger asChild>{triggerButton}</DrawerTrigger>
        <DrawerContent>
          <DrawerHeader className="sr-only">
            <DrawerTitle>{t("page.options", "Page options")}</DrawerTitle>
          </DrawerHeader>
          <PageLinkMenuContent {...contentProps} />
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{triggerButton}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-64 p-0"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <PageLinkMenuContent
          {...contentProps}
          shortcuts={!systemMenu}
          phone={systemMenu}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Material's options for a held row: a sheet docked to the bottom edge. It
 * opens on a header naming what was held, with the actions listed under it,
 * each led by its icon. Apple lifts the row instead (see `LiftedMenu`); both
 * are given the same rows.
 */
export function OptionsSheet({
  open,
  onOpenChange,
  trigger,
  label,
  lead,
  title,
  note,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A button that also opens the sheet, for a keyboard or a screen reader. */
  trigger?: ReactNode;
  /** What a screen reader calls the sheet. */
  label: string;
  /** The held row's mark: a page's colour dot, a space's icon. */
  lead: ReactNode;
  title: ReactNode;
  /** A quiet second line under the title. */
  note?: string;
  children: ReactNode;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {trigger && <DrawerTrigger asChild>{trigger}</DrawerTrigger>}
      <DrawerContent
        fit
        aria-describedby={undefined}
        // The sheet is drawn elsewhere but still sits inside the row for
        // React: a pick must not also open the row.
        onClick={(e) => e.stopPropagation()}
      >
        <DrawerHeader className="sr-only">
          <DrawerTitle>{label}</DrawerTitle>
        </DrawerHeader>
        <div className={style.sheetHead}>
          <span aria-hidden className={style.sheetLead}>
            {lead}
          </span>
          <span className={style.sheetHeadText}>
            <b>{title}</b>
            {note && <span>{note}</span>}
          </span>
        </div>
        <div className={style.sheetItems}>{children}</div>
      </DrawerContent>
    </Drawer>
  );
}

/**
 * The phone's page options: the row lifts off the list where it sits, the rest
 * of the screen blurs behind it, and the menu hangs under it. Near the bottom
 * of the screen the pair slides up far enough for the whole menu to show.
 */
export function LiftedMenu({
  anchorRef,
  preview,
  children,
  title,
  listRow = false,
  t,
  ref,
}: {
  /**
   * Passed on to the layer. The dialog reads the layer through it to wait for
   * the closing motion; without it the menu is gone before it can fade.
   */
  ref?: Ref<HTMLDivElement>;
  anchorRef: RefObject<HTMLElement | null>;
  preview: ReactNode;
  children: ReactNode;
  /** What a screen reader calls the menu; "Page options" when left out. */
  title?: string;
  /** The lifted row is one of the shared `list-row`s, not a page row. */
  listRow?: boolean;
  t: TFunction;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const setLayer = useCallback(
    (el: HTMLDivElement | null) => {
      layerRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const [place, setPlace] = useState<{ top: number; height: number } | null>(
    null,
  );

  useLayoutEffect(() => {
    const row = anchorRef.current;
    const layer = layerRef.current;
    if (!row || !layer) return;
    const update = () => {
      const rect = row.getBoundingClientRect();
      const margin = 16;
      const lowest = window.innerHeight - layer.offsetHeight - margin;
      setPlace({
        top: Math.max(margin, Math.min(rect.top, lowest)),
        height: rect.height,
      });
    };
    update();
    // The colour row can open the full grid, which makes the menu taller.
    const observer = new ResizeObserver(update);
    observer.observe(layer);
    return () => observer.disconnect();
  }, [anchorRef]);

  return (
    <DialogPrimitive.Content
      ref={setLayer}
      className={style.liftLayer}
      style={{
        // The pace of the row and the menu coming in, for this platform.
        ...liftMotionVars(getClientPlatform()),
        top: place?.top ?? 0,
        visibility: place ? "visible" : "hidden",
        // The layer is a wide box around the row and the menu. Its empty
        // parts let a tap fall through to the backdrop, which closes the menu;
        // the row and the menu take taps again in the stylesheet.
        pointerEvents: "none",
      }}
      aria-describedby={undefined}
      onOpenAutoFocus={(e) => e.preventDefault()}
      // Presses are not stopped here: the dialog has to see every press to
      // tell inside from outside, and one it misses makes it ignore the next
      // tap outside. The page row ignores presses from the menu on its own.
      onClick={(e) => e.stopPropagation()}
    >
      <DialogPrimitive.Title className="sr-only">
        {title ?? t("page.options", "Page options")}
      </DialogPrimitive.Title>
      <div
        aria-hidden
        className={clsx(style.liftRow, listRow && "list-row")}
        style={{ minHeight: place?.height }}
      >
        {preview}
      </div>
      <div className={clsx("surface-bar", style.liftMenu)}>{children}</div>
    </DialogPrimitive.Content>
  );
}
