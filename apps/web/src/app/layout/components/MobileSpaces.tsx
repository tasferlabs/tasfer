import { useDndMonitor, useDraggable } from "@dnd-kit/core";
import clsx from "clsx";
import {
  Archive,
  ArrowDownToLine,
  Calendar,
  ChevronRight,
  Plus,
  Settings,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useNavigate } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { hasNativeMenus } from "@/native/nativeUi";
import useResponsive from "@/app/hooks/useResponsive";
import usePhoneLook from "@/app/hooks/usePhoneLook";
import {
  useGetCalendarPages,
  useSearchPages,
  type ISearchPage,
} from "../../api/pages.api";
import type { ISpace } from "../../api/spaces.api";
import { useImportDialog } from "../../components/ImportDialogProvider";
import { TimelineIcon } from "../../components/TimelineIcon";
import Icons from "../../components/uiKit/Icons/Icons";
import { useIsSpaceSyncing } from "../../contexts/SyncActivityContext";
import {
  getDayRange,
  wallMsToInstantMs,
  wallNow,
} from "../../pages/CalendarPage/utils";
import { TitlePreview } from "../../TitlePreview";
import style from "../Layout.module.css";
import { LiftedMenu, OptionsSheet } from "./PageLink";
import liftStyle from "./PagesLinks.module.css";
import { SpaceDropZone } from "./SpaceDropZone";
import { SpaceMenuItems } from "./SpaceSection";
import { useSpaceOnlineCount, useSpacePagesFlat } from "./spaceSummary";

/** How many pages the Recent card lists. */
const RECENT_LIMIT = 3;

/**
 * The phone drawer's first screen: where to go (Calendar, Timeline), the
 * spaces, and the pages touched last. Tapping a space opens its pages;
 * holding one opens its options.
 */
export function MobileHome({
  spaces,
  open,
  onOpenSpace,
  onAddSpace,
  onSpaceSettings,
  onInviteMembers,
  onArchive,
}: {
  spaces: ISpace[];
  /** Whether the drawer is on screen; the day's count is re-read as it opens. */
  open: boolean;
  onOpenSpace: (spaceId: string) => void;
  /** Material only: the add-space button sits beside the "Spaces" label. */
  onAddSpace: () => void;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  onArchive: (spaceId: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const material = usePhoneLook() === "material";

  // Today, in the calendar's own time zone. Re-read each time the drawer
  // opens, so a drawer left mounted overnight does not count yesterday.
  const today = useMemo(() => {
    const range = getDayRange(wallNow());
    return {
      start: wallMsToInstantMs(range.start),
      end: wallMsToInstantMs(range.end),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const { data: todayPages } = useGetCalendarPages(today.start, today.end);
  const todayCount = todayPages?.length ?? 0;

  const { data: recent } = useSearchPages("", { limit: RECENT_LIMIT });
  const spaceNames = useMemo(
    () => new Map(spaces.map((space) => [space.id, space.name])),
    [spaces],
  );

  return (
    <>
      <nav className={clsx("list-card", style.mobileCard)}>
        {/* Not draggable: a held link would otherwise lift as a bare web
            address, the system's own drag for any link. */}
        <NavLink
          to="/calendar"
          className="list-row"
          data-icon
          draggable={false}
        >
          <Calendar aria-hidden />
          <span className={style.mobileRowLabel}>
            {t("calendar.title", "Calendar")}
          </span>
          {todayCount > 0 && (
            <span className={style.mobileRowNote}>
              {t("calendar.todayCount", {
                count: todayCount,
                defaultValue_one: "{{count, number}} today",
                defaultValue_other: "{{count, number}} today",
              })}
            </span>
          )}
          <ChevronRight aria-hidden className={style.mobileRowChevron} />
        </NavLink>
        <NavLink
          to="/timeline"
          className="list-row"
          data-icon
          draggable={false}
        >
          <TimelineIcon aria-hidden />
          <span className={style.mobileRowLabel}>
            {t("timeline.title", "Timeline")}
          </span>
          <ChevronRight aria-hidden className={style.mobileRowChevron} />
        </NavLink>
      </nav>

      <section className={style.mobileSection}>
        {/* Material names the list and keeps "add space" beside the name;
            glass has the screen's big title and a round button in the bar. */}
        {material && (
          <div className={style.mobileSectionHead}>
            <h2 className={style.mobileSectionTitle}>
              {t("sidebar.spaces", "Spaces")}
            </h2>
            <button
              type="button"
              className="glass-button"
              aria-label={t("space.addSpace", "Add space")}
              onClick={onAddSpace}
            >
              <Plus aria-hidden />
            </button>
          </div>
        )}
        <div className={clsx("list-card", style.mobileCard)}>
          {spaces.map((space) => (
            <MobileSpaceRow
              key={space.id}
              space={space}
              material={material}
              onOpen={() => onOpenSpace(space.id)}
              onSpaceSettings={onSpaceSettings}
              onInviteMembers={onInviteMembers}
              onArchive={onArchive}
            />
          ))}
          {/* Under the last space, so one can be dragged to the end without
              reaching past the cards below for the sidebar's catch-all. */}
          <SpaceDropZone beforeSpaceId={null} />
        </div>
      </section>

      {recent && recent.length > 0 && (
        <section className={style.mobileSection}>
          <h2 className={style.mobileSectionTitle}>
            {t("common.recent", "Recent")}
          </h2>
          <div className={clsx("list-card", style.mobileCard)}>
            {recent.map((page) => (
              <RecentRow
                key={page.id}
                page={page}
                spaceName={
                  (page.spaceId && spaceNames.get(page.spaceId)) ||
                  t("common.untitled", "Untitled")
                }
                onOpen={() => navigate(`/page/${page.id}`)}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/**
 * One space in the spaces card: who is online, how many pages, and the way in.
 * Holding the row without moving it opens the space's options.
 */
function MobileSpaceRow({
  space,
  material,
  onOpen,
  onSpaceSettings,
  onInviteMembers,
  onArchive,
}: {
  space: ISpace;
  /** The Material look: the options are a bottom sheet, not a lifted row. */
  material: boolean;
  onOpen: () => void;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  onArchive: (spaceId: string) => void;
}) {
  const { t } = useTranslation();
  const { openImport } = useImportDialog();
  const isCoarse = useResponsive("(pointer: coarse)");
  const [menuOpen, setMenuOpen] = useState(false);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const name = space.name || t("common.untitled", "Untitled");
  const online = useSpaceOnlineCount(space);
  const syncing = useIsSpaceSyncing(space.id);

  // Holding the row and dragging reorders the spaces, as the header did.
  const dragId = `space-${space.id}`;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    disabled: menuOpen,
    data: { type: "spaceLink", spaceId: space.id, name },
  });

  // Holding the row and letting go without moving it opens its options, as a
  // page row does. A row carried away and brought back was a drag, not a hold.
  const dragMovedRef = useRef(false);
  useDndMonitor({
    onDragStart(event) {
      if (event.active.id === dragId) dragMovedRef.current = false;
    },
    onDragMove(event) {
      if (event.active.id !== dragId) return;
      if (Math.hypot(event.delta.x, event.delta.y) > 8) {
        dragMovedRef.current = true;
      }
    },
    onDragEnd(event) {
      if (!isCoarse || event.active.id !== dragId) return;
      if (dragMovedRef.current) return;
      if (Math.hypot(event.delta.x, event.delta.y) > 8) return;
      setMenuOpen(true);
    },
  });

  // A reorder ends with a click on the row; it must not also open the space.
  const wasDraggingRef = useRef(false);
  useEffect(() => {
    if (isDragging) {
      wasDraggingRef.current = true;
      return;
    }
    if (!wasDraggingRef.current) return;
    // A touch drag ends with no click, so the flag must not wait for one: it
    // would swallow the next real tap on this space.
    const timer = setTimeout(() => {
      wasDraggingRef.current = false;
    }, 300);
    return () => clearTimeout(timer);
  }, [isDragging]);

  // In the iOS app the system draws the menu; with a mouse it is a plain
  // dropdown. A finger elsewhere lifts the row with its menu under it, or on
  // Material brings the same rows up in a bottom sheet.
  const touchMenu = isCoarse && !hasNativeMenus();
  const lifted = touchMenu && !material;
  const sheet = touchMenu && material;
  const menuTitle = t("space.options", "Space options");
  // The sheet's second line. Counted only once the sheet is asked for.
  const { data: sheetPages } = useSpacePagesFlat(
    sheet && menuOpen ? space.id : null,
  );
  const onlineLabel =
    online > 0
      ? t("space.onlineCount", {
          count: online,
          defaultValue_one: "{{count, number}} online",
          defaultValue_other: "{{count, number}} online",
        })
      : null;
  const sheetNote = [
    sheetPages &&
      t("page.pagesCount", {
        count: sheetPages.length,
        defaultValue_one: "{{count, number}} page",
        defaultValue_other: "{{count, number}} pages",
      }),
    onlineLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const liftItem = (
    label: string,
    icon: ReactNode,
    run: () => void,
    destructive = false,
  ) => (
    <button
      type="button"
      className={clsx(
        liftStyle.liftItem,
        destructive && liftStyle.liftItemDestructive,
      )}
      onClick={() => {
        setMenuOpen(false);
        run();
      }}
    >
      <span>{label}</span>
      {icon}
    </button>
  );

  // The same rows under the lifted row (glass) and in the sheet (Material).
  const touchItems = touchMenu && (
    <>
      {liftItem(
        t("space.settings", "Space settings"),
        <Settings aria-hidden />,
        () => onSpaceSettings(space.id),
      )}
      {!space.personal &&
        liftItem(
          t("share.inviteMembers", "Invite members"),
          <UserPlus aria-hidden />,
          () => onInviteMembers(space.id),
        )}
      {liftItem(
        t("space.import", "Import"),
        <ArrowDownToLine aria-hidden />,
        () => openImport(space.id),
      )}
      <hr className={liftStyle.liftBand} />
      {liftItem(
        t("space.archiveSpace", "Archive space"),
        <Archive aria-hidden />,
        () => onArchive(space.id),
        true,
      )}
    </>
  );

  return (
    <>
      <SpaceDropZone beforeSpaceId={space.id} />
      <button
        type="button"
        ref={(el) => {
          setNodeRef(el);
          rowRef.current = el;
        }}
        className={clsx("list-row", isDragging && style.appSidebarSectionDragging)}
        data-icon
        aria-haspopup="menu"
        {...listeners}
        {...attributes}
        onContextMenu={(e) => {
          // A touch hold is answered when the finger lifts (see above); the
          // browser's own menu must not open over it.
          e.preventDefault();
          if (!isCoarse) setMenuOpen(true);
        }}
        onClick={() => {
          if (wasDraggingRef.current) {
            wasDraggingRef.current = false;
            return;
          }
          onOpen();
        }}
      >
        <Icons.Box aria-hidden />
        <span className={style.mobileRowLabel}>{name}</span>
        {onlineLabel ? (
          <span className={style.mobileLive}>
            <i aria-hidden />
            {onlineLabel}
          </span>
        ) : (
          syncing && (
            <>
              <span className={style.appSidebarSectionSync} aria-hidden />
              <span role="status" className="sr-only">
                {t("space.syncing", "Syncing changes")}
              </span>
            </>
          )
        )}
        <ChevronRight aria-hidden className={style.mobileRowChevron} />
        {!touchMenu && (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            {/* Never pressed itself: it only says where the menu hangs. */}
            <DropdownMenuTrigger asChild>
              <span
                aria-hidden
                tabIndex={-1}
                className="pointer-events-none absolute inset-0"
              />
            </DropdownMenuTrigger>
            {/* The menu is drawn elsewhere but still sits inside the row for
                React: a pick must not also open the space or start a drag. */}
            <DropdownMenuContent
              align="end"
              aria-label={menuTitle}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <SpaceMenuItems
                space={space}
                onSpaceSettings={onSpaceSettings}
                onInviteMembers={onInviteMembers}
                onArchive={onArchive}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </button>
      {lifted && (
        <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className={liftStyle.liftScrim} />
            <LiftedMenu
              anchorRef={rowRef}
              title={menuTitle}
              listRow
              t={t}
              preview={
                <>
                  <Icons.Box aria-hidden />
                  <span className={style.mobileRowLabel}>{name}</span>
                </>
              }
            >
              {touchItems}
            </LiftedMenu>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
      {sheet && (
        <OptionsSheet
          open={menuOpen}
          onOpenChange={setMenuOpen}
          label={menuTitle}
          lead={<Icons.Box aria-hidden />}
          title={name}
          note={sheetNote}
        >
          {touchItems}
        </OptionsSheet>
      )}
    </>
  );
}

/** A recently touched page: its title over where it lives. */
function RecentRow({
  page,
  spaceName,
  onOpen,
}: {
  page: ISearchPage;
  spaceName: string;
  onOpen: () => void;
}) {
  const parent = page.path?.[page.path.length - 1];
  const color =
    page.color ||
    (page.path && [...page.path].reverse().find((p) => p.color)?.color) ||
    "var(--page-color-default)";

  return (
    <button
      type="button"
      className={clsx("list-row", style.mobileRecentRow)}
      onClick={onOpen}
    >
      <span
        aria-hidden
        className={style.mobileRecentDot}
        style={{ backgroundColor: color }}
      />
      <span className={style.mobileRecentText}>
        <b>
          <TitlePreview title={page.title} titleMd={page.titleMd} />
        </b>
        <span>
          {spaceName}
          {parent && (
            <>
              {" · "}
              <TitlePreview title={parent.title} titleMd={parent.titleMd} />
            </>
          )}
        </span>
      </span>
    </button>
  );
}
