import { useDraggable } from "@dnd-kit/core";
import clsx from "clsx";
import {
  Archive,
  ArrowDownToLine,
  Ellipsis,
  Plus,
  Settings,
  UserPlus,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { Button } from "../../../components/ui/button";
import Icons from "../../components/uiKit/Icons/Icons";
import { useImportDialog } from "../../components/ImportDialogProvider";
import type { ISpace } from "../../api/spaces.api";
import {
  useIsSpaceCollapsed,
  useSpacePrefs,
} from "../../contexts/SpacePrefsContext";
import { useIsSpaceSyncing } from "../../contexts/SyncActivityContext";
import style from "../Layout.module.css";
import { PagesArea } from "./PagesArea";
import { SpaceDropZone } from "./SpaceDropZone";
import { useSpaceOnlineCount } from "./spaceSummary";

/**
 * A menu row's leading icon. Material menus start every row with one; the
 * Apple and desktop menus are text only, so there it is not drawn.
 */
const materialMenuIcon = "hidden material:block";

/**
 * What a space's "…" menu offers. Shared by the sidebar's space header and the
 * phone's pages screen, so the two never drift apart.
 */
export function SpaceMenuItems({
  space,
  onSpaceSettings,
  onInviteMembers,
  onArchive,
}: {
  space: ISpace;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  onArchive: (spaceId: string) => void;
}) {
  const { t } = useTranslation();
  const { openImport } = useImportDialog();
  return (
    <>
      <DropdownMenuItem
        data-native-icon="settings"
        onSelect={() => onSpaceSettings(space.id)}
      >
        <Settings aria-hidden className={materialMenuIcon} />
        {t("space.settings", "Space settings")}
      </DropdownMenuItem>
      {!space.personal && (
        <DropdownMenuItem
          data-native-icon="user-plus"
          onSelect={() => onInviteMembers(space.id)}
        >
          <UserPlus aria-hidden className={materialMenuIcon} />
          {t("share.inviteMembers", "Invite members")}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        data-native-icon="arrow-down-to-line"
        onSelect={() => openImport(space.id)}
      >
        <ArrowDownToLine aria-hidden className={materialMenuIcon} />
        {t("space.import", "Import")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        data-native-icon="archive"
        onClick={() => onArchive(space.id)}
      >
        <Archive aria-hidden className={materialMenuIcon} />
        {t("space.archiveSpace", "Archive space")}
      </DropdownMenuItem>
    </>
  );
}

/**
 * One space in the sidebar: a draggable, collapsible header followed by its
 * pages. Dragging the header reorders spaces (handled in SidebarContent);
 * clicking it collapses/expands the space. Both behaviours are per-device.
 */
export function SpaceSection({
  space,
  isCreating,
  onSpaceSettings,
  onInviteMembers,
  onArchive,
  onAddPage,
}: {
  space: ISpace;
  isCreating: boolean;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  onArchive: (spaceId: string) => void;
  onAddPage: (spaceId: string) => void;
}) {
  const { t } = useTranslation();
  const prefs = useSpacePrefs();
  const online = useSpaceOnlineCount(space);
  const collapsed = useIsSpaceCollapsed(space.id);
  const syncing = useIsSpaceSyncing(space.id);
  const name = space.name || t("common.untitled", "Untitled");

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `space-${space.id}`,
    data: { type: "spaceLink", spaceId: space.id, name },
  });

  // A reorder ends with a synthetic click on the handle; suppress the toggle
  // so dragging a space doesn't also collapse/expand it (mirrors PageLink).
  const wasDraggingRef = useRef(false);
  useEffect(() => {
    if (isDragging) wasDraggingRef.current = true;
  }, [isDragging]);

  function handleToggle() {
    if (wasDraggingRef.current) {
      wasDraggingRef.current = false;
      return;
    }
    prefs.toggleCollapsed(space.id);
  }

  return (
    <>
      <SpaceDropZone beforeSpaceId={space.id} />
      <div
        className={clsx(
          style.appSidebarSection,
          isDragging && style.appSidebarSectionDragging,
        )}
      >
        <Button
          type="button"
          variant="unstyled"
          size="unstyled"
          ref={setNodeRef}
          className={style.appSidebarSectionHandle}
          onClick={handleToggle}
          aria-expanded={!collapsed}
          {...listeners}
          {...attributes}
        >
          <span className={style.appSidebarSectionTitle}>
            <Icons.ChevronRight
              aria-hidden
              className={clsx(
                style.appSidebarCollapseIcon,
                !collapsed && style.appSidebarCollapseIconOpen,
              )}
            />
            <span className="truncate">{name}</span>
          </span>
        </Button>
        {online > 0 && (
          <span className={style.appSidebarSectionOnline}>
            <i aria-hidden />
            {t("space.onlineCount", {
              count: online,
              defaultValue_one: "{{count, number}} online",
              defaultValue_other: "{{count, number}} online",
            })}
          </span>
        )}
        {syncing && online === 0 && (
          <>
            <span className={style.appSidebarSectionSync} aria-hidden />
            <span role="status" className="sr-only">
              {t("space.syncing", "Syncing changes")}
            </span>
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="unstyled"
              size="unstyled"
              className={style.appSidebarSectionButton}
            >
              <Ellipsis />
              <span className="sr-only">
                {t("space.settings", "Space settings")}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <SpaceMenuItems
              space={space}
              onSpaceSettings={onSpaceSettings}
              onInviteMembers={onInviteMembers}
              onArchive={onArchive}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="unstyled"
          size="unstyled"
          className={style.appSidebarSectionButton}
          onClick={() => onAddPage(space.id)}
          disabled={isCreating}
        >
          <Plus />
          <span className="sr-only">{t("page.addPage", "Add page")}</span>
        </Button>
      </div>
      {!collapsed && <PagesArea parentId={null} spaceId={space.id} />}
    </>
  );
}
