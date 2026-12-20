import DateTimePicker from "@/components/datetimepickers/DateTimePicker";
import { useConfirmation } from "@/app/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  createDoc,
  titleBlockIndex,
  type Block,
  type Doc,
  type EditorTheme,
} from "@tasfer/editor";
import {
  cleanSnapshotForSave,
  extractTitleFromBlocks,
  getBlockTextLength,
  isTextualBlock,
} from "@tasfer/editor/internal";
import { deriveTitles } from "@/lib/pageTitle";
import {
  formatDatePreferred,
  formatTimePreferred,
  getResolvedTimezone,
} from "@/lib/dateTimePreferences";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import {
  OWN_PREF_KEYS,
  useOwnPrefsStore,
} from "@/app/contexts/OwnPrefsContext";
import {
  forgetParent,
  getLastParent,
  recordParentUse,
  type RecentParent,
} from "@/lib/parentUsage";
import { cn, DURATION_OPTIONS, formatDurationLabel } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  Bell,
  ArrowLeft,
  ArrowRightLeft,
  Calendar,
  CalendarDays,
  Box,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  Copy,
  ExternalLink,
  File,
  FileText,
  Folder,
  FolderOpen,
  GripVertical,
  Info,
  ListTodo,
  Repeat,
  Search,
  Sun,
  Type,
  Unlink2,
  X,
} from "lucide-react";
import { DateTime } from "luxon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { Link } from "react-router-dom";
import {
  useDeletePage,
  updatePage as updatePageApi,
  useGetPage,
  useGetPages,
  useMovePage,
  useUpdatePage,
  type ICalendarPage,
  type ISearchPage,
} from "../../api/pages.api";
import { SpaceSelect } from "../../components/SpaceSelect";
import { useSidebarPanel } from "../../contexts/SidebarPanelContext";
import { useSpaces } from "../../contexts/SpaceContext";
import { useDebouncedSave } from "../../hooks/useDebouncedSave";
import { useOwnNotes } from "./useOwnNotes";
import useMobileLayout from "../../hooks/useMobileLayout";
import usePhoneLook from "../../hooks/usePhoneLook";
import useResponsive from "../../hooks/useResponsive";
import useSidebar from "../../hooks/useSidebar";
import { MountedEditor } from "../../MountedEditor";
import { TitleEditor } from "../../TitleEditor";
import { appSchema, type AppTasferEditor } from "../../../editorSchema";
import { DraftParentSearch, DraftTagPicker } from "./DraftTagPicker";
import type { PageFrontier } from "@/platform/types";
import type { DraftEvent } from "./CalendarPage";
import {
  KEYBOARD_CREATE_MINUTES,
  KEYBOARD_CREATE_START_MINUTES,
  MINUTES_PER_DAY,
  formatEventTime,
  zonedWallDate,
} from "./utils";
import { remindersSupported } from "@/reminders/delivery";
import { DraftReminderRow, ReminderRow } from "@/reminders/ReminderRow";
import { reminderPrefKey, type ReminderSetting } from "@/reminders/reminders";
import { RepeatRow } from "./RepeatRow";
import { seriesWording } from "./recurrenceLabels";
import { ScopeMenu } from "./ScopeMenu";
import {
  isFirstOccurrence,
  isOccurrence,
  isOnItsOwn,
  type ChangeMessages,
  type EntryScheduleChange,
  type RescheduleOptions,
  type SeriesScope,
} from "./useOccurrenceActions";
import { DoneBox } from "./EventCard";
import { readEditorTokens } from "../../../editorTheme";
import style from "./CalendarPage.module.css";

const DEFAULT_WIDTH = 340;
const DEFAULT_HEIGHT = 460;
const MIN_WIDTH = 300;
const MIN_HEIGHT = 300;
const GAP = 8;
// How far the popover stands from the event it belongs to: the event's own
// 6px gutter, then 8px past the column's edge.
const ANCHOR_GAP = 14;
const POPOVER_AUTO_TOP_GAP = 72;
// Phone task sheet: where the text card's text starts, past the tick box (16px,
// the box, then a gap).
const SHEET_TICK_GUTTER = 50;
// Phone task sheet: how far a scroll takes the title's first line out of view.
const SHEET_TITLE_GONE = 44;
const DRAG_OUT_BUFFER = 40;

/** Whether the title is empty, and no other line of the page is. */
function isOnlyTitleBlank(doc: Pick<Doc, "getRawBlocks">): boolean {
  const blocks = doc.getRawBlocks();
  const blank = blocks.filter(
    (b) => !b.deleted && isTextualBlock(b) && getBlockTextLength(b) === 0,
  );
  return blank.length === 1 && blank[0] === blocks[titleBlockIndex(blocks)];
}

/** Makes a phone drawer as tall as what is in it (see `PhoneSheet`). */
const DRAWER_FIT_CONTENT =
  "data-[vaul-drawer-direction=bottom]:top-auto data-[vaul-drawer-direction=bottom]:max-h-[calc(100dvh-var(--drawer-top,0px))]";

function clampPopoverTop(top: number, height: number, topGap = GAP) {
  const maxTop = window.innerHeight - height - GAP;
  const minTop = Math.min(topGap, Math.max(GAP, maxTop));
  return Math.max(minTop, Math.min(top, Math.max(minTop, maxTop)));
}

function computePosition(
  anchor: DOMRect | null,
  width: number,
  height: number,
) {
  const maxH = window.innerHeight - POPOVER_AUTO_TOP_GAP - GAP;
  const clampedH = Math.min(height, maxH);
  const isRtl = i18next.dir() === "rtl";

  if (!anchor) {
    const clampedW = Math.min(width, window.innerWidth - 2 * GAP);
    return {
      top: clampPopoverTop(
        (window.innerHeight - clampedH) / 2,
        clampedH,
        POPOVER_AUTO_TOP_GAP,
      ),
      left: Math.max(GAP, (window.innerWidth - clampedW) / 2),
      width: clampedW,
      height: clampedH,
    };
  }

  let left: number;
  let top: number;
  let clampedW = width;

  // Available space on each side of the anchor
  const spaceRight = window.innerWidth - anchor.right - ANCHOR_GAP - GAP;
  const spaceLeft = anchor.left - ANCHOR_GAP - GAP;

  // In RTL, prefer placing the popover to the left (inline-start) of the anchor
  const spaceInlineEnd = isRtl ? spaceLeft : spaceRight;
  const spaceInlineStart = isRtl ? spaceRight : spaceLeft;

  // Try inline-end of event first
  if (clampedW <= spaceInlineEnd) {
    left = isRtl
      ? anchor.left - ANCHOR_GAP - clampedW
      : anchor.right + ANCHOR_GAP;
  }
  // Try inline-start of event
  else if (clampedW <= spaceInlineStart) {
    left = isRtl
      ? anchor.right + ANCHOR_GAP
      : anchor.left - ANCHOR_GAP - clampedW;
  }
  // Pick the larger side and shrink to fit if MIN_WIDTH fits
  else if (spaceInlineEnd >= MIN_WIDTH || spaceInlineStart >= MIN_WIDTH) {
    if (spaceInlineEnd >= spaceInlineStart) {
      clampedW = Math.max(MIN_WIDTH, spaceInlineEnd);
      left = isRtl
        ? anchor.left - ANCHOR_GAP - clampedW
        : anchor.right + ANCHOR_GAP;
    } else {
      clampedW = Math.max(MIN_WIDTH, spaceInlineStart);
      left = isRtl
        ? anchor.right + ANCHOR_GAP
        : anchor.left - ANCHOR_GAP - clampedW;
    }
  }
  // Neither side fits MIN_WIDTH — position above or below the anchor instead
  else {
    clampedW = Math.min(width, window.innerWidth - 2 * GAP);
    left = isRtl ? window.innerWidth - GAP - clampedW : GAP;

    const spaceBelow = window.innerHeight - anchor.bottom - GAP;
    const spaceAbove = anchor.top - GAP;

    if (spaceBelow >= clampedH) {
      top = anchor.bottom + GAP;
    } else if (spaceAbove >= clampedH) {
      top = anchor.top - GAP - clampedH;
    } else {
      // Not enough room above or below either — center in viewport
      top = clampPopoverTop(
        (window.innerHeight - clampedH) / 2,
        clampedH,
        POPOVER_AUTO_TOP_GAP,
      );
      left = Math.max(GAP, (window.innerWidth - clampedW) / 2);
    }

    top ??= 0;
    top = clampPopoverTop(top, clampedH, POPOVER_AUTO_TOP_GAP);
    return { top, left, width: clampedW, height: clampedH };
  }

  // Vertically center relative to anchor, clamped to viewport
  top = anchor.top + anchor.height / 2 - clampedH / 2;
  top = clampPopoverTop(top, clampedH, POPOVER_AUTO_TOP_GAP);

  return { top, left, width: clampedW, height: clampedH };
}

/** The schedule an edit changes; the host keeps both sides for undo. */
export interface ScheduleFields {
  scheduledAt: string | null;
  duration: number | null;
  allDay?: boolean | null;
}

/**
 * The convert row while it is off. With a mouse, the whole row says why on
 * hover; a touch tablet has no hover, so there an info button says it on tap.
 * The phone sheet does not use this: it writes the reason under the label.
 */
function BlockedConvertRow({
  label,
  reason,
}: {
  label: string;
  reason: string;
}) {
  const isCoarse = useResponsive("(pointer: coarse)");
  const [open, setOpen] = useState(false);

  // A press closes a tooltip by default. Here it is what asks for the reason.
  const handlePress = (e: React.MouseEvent) => {
    e.preventDefault();
    setOpen(true);
  };

  return (
    <TooltipProvider delayDuration={isCoarse ? 0 : 300}>
      <Tooltip open={open} onOpenChange={setOpen}>
        {isCoarse ? (
          <div className={style.previewRow}>
            <ArrowRightLeft className={style.previewRowIcon} aria-hidden />
            <button type="button" className={style.previewRowText} disabled>
              {label}
            </button>
            <TooltipTrigger onClick={handlePress} asChild>
              <button
                type="button"
                className={style.previewTaskInfoIcon}
                aria-label={reason}
              >
                <Info aria-hidden />
              </button>
            </TooltipTrigger>
          </div>
        ) : (
          <TooltipTrigger onClick={handlePress} asChild>
            {/* Not `disabled`: that would also take away hover and focus. */}
            <button
              type="button"
              className={cn(style.previewRow, style.previewRowBlocked)}
              aria-disabled
            >
              <ArrowRightLeft className={style.previewRowIcon} aria-hidden />
              <span className={style.previewRowText}>{label}</span>
            </button>
          </TooltipTrigger>
        )}
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function EventPreview({
  pageId,
  occurrence = null,
  onOccurrenceReschedule,
  onOccurrenceArchive,
  onOccurrenceLeave,
  onOccurrenceRejoin,
  onOccurrenceSplit,
  anchor,
  onClose,
  sidebarMode,
  onSidebarModeChange,
  notesElsewhere = false,
  overGrid = false,
  onDuplicate,
  draft,
  onDraftSave,
  onDraftScheduleChange,
  onDraftContentChange,
  onArchived,
  onScheduleEdited,
  onTaskToggled,
  onToggleDone,
  calendarInteractionActive = false,
}: {
  pageId: string | null;
  /**
   * Set when the preview shows one occurrence of a repeating event. `pageId`
   * is then the page holding its notes: its own, or the series' until someone
   * writes into it. Schedule edits and archiving go to the host, with what
   * the panel's scope menu says they cover.
   */
  occurrence?: ICalendarPage | null;
  onOccurrenceReschedule?: (
    entry: ICalendarPage,
    change: EntryScheduleChange,
    messages: ChangeMessages,
    options?: RescheduleOptions,
  ) => Promise<void>;
  onOccurrenceArchive?: (entry: ICalendarPage) => Promise<void>;
  /** Take the previewed occurrence out of its series, or put it back. */
  onOccurrenceLeave?: (entry: ICalendarPage) => Promise<void>;
  onOccurrenceRejoin?: (entry: ICalendarPage) => Promise<void>;
  /** Make it and the later ones a series of their own. Returns its id. */
  onOccurrenceSplit?: (entry: ICalendarPage) => Promise<string>;
  anchor: DOMRect | null;
  // Requests a close. The host confirms before dropping an in-progress draft, so
  // every dismissal affordance here can call it unconditionally.
  onClose: () => void;
  sidebarMode: boolean;
  onSidebarModeChange: (mode: boolean) => void;
  /**
   * The entry's notes are already open somewhere else on screen (the agenda's
   * side page), so the desktop preview is only its rows: one page is never
   * open in two editors at once.
   */
  notesElsewhere?: boolean;
  /**
   * Phone: the sheet stands over the hour grid, with the event drawn on it. It
   * opens half way and leaves the grid usable, so the event can be moved and
   * resized there while its sheet is open.
   */
  overGrid?: boolean;
  // Duplicate the currently-previewed event into a new page and select it.
  onDuplicate?: (pageId: string) => void;
  draft?: DraftEvent | null;
  onDraftSave?: (
    blocks?: Block[],
    clock?: unknown,
    parentId?: string | null,
    task?: boolean,
    spaceId?: string,
    // The reminder picked before saving; `undefined` keeps the default.
    reminder?: ReminderSetting,
    // The repeat rule picked before saving, if any.
    recurrence?: string,
  ) => void;
  // Draft schedule edits flow up so the grid's `__draft__` card stays in sync
  // with the sheet's date/duration fields (two-way with grid drag/resize).
  onDraftScheduleChange?: (
    scheduledAt: string,
    duration: number,
    allDay?: boolean,
  ) => void;
  // Reports whether anything has been filled in on the draft (a title or any
  // other field), so the host can ask before it is dropped.
  onDraftContentChange?: (hasContent: boolean) => void;
  // The three edits below are reported to the host so it can put them on the
  // calendar's undo stack — it owns that history, and holds the mutations that
  // reverse them.
  /** `askedFirst` says a dialog was confirmed, so no Undo toast is owed. */
  onArchived?: (pageId: string, options?: { askedFirst?: boolean }) => void;
  onScheduleEdited?: (
    pageId: string,
    before: ScheduleFields,
    after: ScheduleFields,
  ) => void;
  onTaskToggled?: (pageId: string, previousTask: boolean) => void;
  /** Tick the previewed task (or occurrence, by entry id) off, or back on. */
  onToggleDone?: (entryId: string) => void;
  // Lets the active calendar move, resize, or creation gesture own Escape.
  calendarInteractionActive?: boolean;
}) {
  const { t } = useTranslation();
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const isRtl = i18next.dir() === "rtl";
  const { isMobile } = useMobileLayout();
  // On a phone the open sidebar is a drawer over the whole page, sheet included.
  const { sidebarOpen } = useSidebar();
  const drawerOver = isMobile && sidebarOpen;
  // Only to swap one control: the new-page sheet's Cancel is a round X button
  // on Apple and a text button on Material.
  const material = usePhoneLook() === "material";
  // const isFinePointer = useResponsive("(pointer: fine)");
  const queryClient = useQueryClient();
  const popoverRef = useRef<HTMLDivElement>(null);
  const { panelRef, setHasPanel, slotMounted } = useSidebarPanel();
  const { firstSpaceId, spaces } = useSpaces();
  const { getConfirmation } = useConfirmation();
  const ownPrefs = useOwnPrefsStore();
  const calendarInteractionActiveRef = useRef(calendarInteractionActive);
  calendarInteractionActiveRef.current = calendarInteractionActive;

  // Parent page selection
  const [draftParent, setDraftParent] = useState<ISearchPage | null>(null);
  // Whether the user has answered the parent question for this draft. Once they
  // have, the pre-fill stays out of the way — including when the answer was to
  // clear it.
  const draftParentTouchedRef = useRef(false);
  // The parent a new draft opens tagged with, before it has been checked
  // against the live rows. See the pre-fill block further down.
  const [prefillParent, setPrefillParent] = useState<RecentParent | null>(null);
  // Pre-fill candidates found to point at a deleted page. This device can only
  // drop them from its own stats; another device may still list them.
  const prefillGoneRef = useRef(new Set<string>());
  // Whether the user has picked this draft's space themselves.
  const draftSpaceTouchedRef = useRef(false);
  // The clock time and length an event had when it was switched to all day,
  // so switching back returns them. Kept for the last one switched only.
  const timeBeforeAllDayRef = useRef<{
    key: string | null;
    allDayAt: number;
    hour: number;
    minute: number;
    duration: number | null;
  } | null>(null);
  const [draftIsTask, setDraftIsTask] = useState(true);
  const [draftSpaceId, setDraftSpaceId] = useState<string | null>(firstSpaceId);
  const [draftReminder, setDraftReminder] = useState<
    ReminderSetting | undefined
  >(undefined);
  const [draftRecurrence, setDraftRecurrence] = useState<string | null>(null);
  // Desktop draft parent picker: search mode swaps in for the drill-down rows.
  const [parentSearchOpen, setParentSearchOpen] = useState(false);
  // Phone sheet of an existing event: the cards, or the parent picker that
  // the "Parent page" row opens in their place. Reset whenever a different
  // preview opens.
  const [mobileView, setMobileView] = useState<"main" | "parent">("main");
  // Phone sheet of a task: the mounted text card, and what its scrolling moves.
  const [readyEditor, setReadyEditor] = useState<AppTasferEditor | null>(null);
  const [titleGone, setTitleGone] = useState(false);
  const sheetBodyRef = useRef<HTMLDivElement>(null);
  const editorTickRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef(0);

  // The draft edits a lightweight, local-only CRDT doc through the compact
  // TitleEditor (a single-heading window) instead of mounting the full page
  // editor for what is only an event title. Created when a draft opens and
  // destroyed on close; existing events still use the full MountedEditor.
  const [draftTitle, setDraftTitle] = useState<{
    draftId: number;
    doc: Doc;
  } | null>(null);
  const draftDoc = draftTitle?.doc ?? null;
  // What has been filled in on the draft: its title, and any of its other
  // fields. Reported to the host together; see `onDraftContentChange`.
  const draftFilledRef = useRef({ title: false, fields: false });
  const reportDraftFilled = useCallback(
    (part: "title" | "fields", filled: boolean) => {
      draftFilledRef.current[part] = filled;
      const { title, fields } = draftFilledRef.current;
      onDraftContentChange?.(title || fields);
    },
    [onDraftContentChange],
  );

  // Remember the last user-resized dimensions across event switches
  const lastSizeRef = useRef({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });

  const [size, setSize] = useState({
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  });
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startTop: number;
    startLeft: number;
  } | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startTop: number;
    startLeft: number;
    mode: "both" | "x" | "y";
    invertX: boolean;
    invertY: boolean;
  } | null>(null);

  // Refs to avoid stale closures in pointer handlers
  const sidebarModeRef = useRef(sidebarMode);
  sidebarModeRef.current = sidebarMode;
  const onSidebarModeChangeRef = useRef(onSidebarModeChange);
  onSidebarModeChangeRef.current = onSidebarModeChange;
  const setHasPanelRef = useRef(setHasPanel);
  setHasPanelRef.current = setHasPanel;

  const [showSnapZone, setShowSnapZone] = useState(false);
  const [snapZoneWidth, setSnapZoneWidth] = useState(0);
  const snapZoneActiveRef = useRef(false);

  const isActive = !!(pageId || draft);

  // Sync hasPanel with sidebar mode, pageId, and whether the slot is mounted.
  // When sidebar closes (slotMounted=false), hasPanel clears so the sidebar
  // shows normal content. When it reopens, hasPanel is restored automatically.
  // When closing (isActive becomes false), delay clearing hasPanel so the exit
  // animation has time to play before the portal target unmounts.
  const hasPanelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (hasPanelTimerRef.current) {
      clearTimeout(hasPanelTimerRef.current);
      hasPanelTimerRef.current = null;
    }
    if (sidebarMode && isActive && slotMounted) {
      setHasPanel(true);
    } else if (!isActive && sidebarMode) {
      hasPanelTimerRef.current = setTimeout(() => setHasPanel(false), 250);
    } else {
      setHasPanel(false);
    }
  }, [sidebarMode, isActive, slotMounted, setHasPanel]);
  // Clean up timer and panel on unmount only
  useEffect(() => {
    return () => {
      if (hasPanelTimerRef.current) clearTimeout(hasPanelTimerRef.current);
      setHasPanel(false);
    };
  }, [setHasPanel]);

  // When opening a new preview, restore the last user-resized dimensions
  // but recompute position from anchor so the active event stays visible.
  // Keyed on the draft's id, not the draft object: editing the draft's
  // schedule mints a new draft object every change, and re-running this would
  // wipe the space picker / collapse the details mid-edit. Its presence alone
  // is not enough: docked in the sidebar, one draft can replace another.
  const draftId = draft?.id ?? null;
  const draftActive = draftId !== null;
  // Spaces change identity as their query settles, so they reach the reset
  // below through a ref: in its deps they would re-run it mid-draft, which is
  // exactly what the comment above rules out.
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  // What the preview shows. An occurrence keeps its identity when it gets
  // notes of its own and `pageId` moves from the series to them, so the panel
  // stays put instead of resetting as if another event opened.
  const shownKey = occurrence
    ? `${occurrence.seriesId}|${occurrence.occurrenceStart}`
    : pageId;

  // ── What a change made here covers ──
  //
  // For a page still in its series, picked in the card over the rows: every
  // page of it, or this one and the later ones. The series is only split once
  // something is changed. "Only this page" is not a scope to keep: picking it
  // takes the page out of its series there and then (see `seriesCard`).
  // Kept with what it was picked for, so it never carries over to another.
  const [pickedScope, setPickedScope] = useState<{
    key: string | null;
    scope: SeriesScope;
  } | null>(null);
  const canFollow =
    isOccurrence(occurrence) &&
    !isOnItsOwn(occurrence) &&
    !isFirstOccurrence(occurrence);
  const scope: SeriesScope =
    canFollow && pickedScope?.key === shownKey ? pickedScope.scope : "all";
  useEffect(() => {
    if (shownKey || draftActive) {
      setSize({ ...lastSizeRef.current });
      setPos(null); // will be computed from anchor
      setDraftParent(null);
      draftParentTouchedRef.current = false;
      setDraftIsTask(true);
      setDraftReminder(undefined);
      setDraftRecurrence(null);
      draftFilledRef.current.fields = false;
      draftSpaceTouchedRef.current = false;
      // A new draft has no earlier time of its own to go back to.
      if (!shownKey) timeBeforeAllDayRef.current = null;
      const pickSpace = () => {
        // A draft opens in the space the last one was filed under — on any of
        // the person's devices — not in whichever space the sidebar happens
        // to be showing. A space since deleted or left falls back to the
        // first.
        const remembered = ownPrefs.get<string | null>(
          OWN_PREF_KEYS.calendarEventSpace,
          null,
        );
        const targetSpaceId =
          remembered && spacesRef.current.some((sp) => sp.id === remembered)
            ? remembered
            : firstSpaceId;
        setDraftSpaceId(targetSpaceId);
        // Read the pre-fill candidate here, as the draft opens, rather than
        // deriving it: every draft in a run has to ask again, and only a draft
        // asks at all.
        setPrefillParent(
          pageId
            ? null
            : getLastParent(ownPrefs, targetSpaceId, {
                skip: prefillGoneRef.current,
              }),
        );
      };
      pickSpace();
      setParentSearchOpen(false);
      setMobileView("main");
      // Right after launch the preferences may not have been read yet, and
      // the remembered space and stats read as absent until they are. Choose
      // again once they land, unless the person has already chosen.
      if (!ownPrefs.getSnapshot().loaded) {
        let cancelled = false;
        void ownPrefs.whenLoaded().then(() => {
          if (
            cancelled ||
            draftSpaceTouchedRef.current ||
            draftParentTouchedRef.current
          ) {
            return;
          }
          pickSpace();
        });
        return () => {
          cancelled = true;
        };
      }
    }
    // Keyed on what is shown (shownKey), not on pageId: see above.
  }, [shownKey, draftActive, draftId, firstSpaceId, ownPrefs]);

  // Compute initial position from anchor (only when pos is null)
  const computed = useMemo(
    () => computePosition(anchor, size.width, size.height),
    [anchor, size],
  );
  const currentPos = pos ?? computed;
  // Use clamped size when position is anchor-computed (no manual pos yet)
  const currentSize = pos
    ? size
    : { width: computed.width, height: computed.height };

  // Drag + resize pointer handling (single effect)
  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      if (dragRef.current) {
        const panelEl = panelRef.current;
        const isRtl = i18next.dir() === "rtl";
        if (sidebarModeRef.current && panelEl) {
          // Sidebar mode: detect drag-out (drag away from sidebar edge to detach)
          const rect = panelEl.getBoundingClientRect();
          const draggedOut = isRtl
            ? e.clientX < rect.left - DRAG_OUT_BUFFER
            : e.clientX > rect.right + DRAG_OUT_BUFFER;
          if (draggedOut) {
            // Switch to popover mode
            sidebarModeRef.current = false;
            onSidebarModeChangeRef.current(false);
            setHasPanelRef.current(false);
            const newTop = e.clientY - 20;
            const newLeft = e.clientX - DEFAULT_WIDTH / 2;
            setSize({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
            setPos({
              top: clampPopoverTop(newTop, DEFAULT_HEIGHT),
              left: Math.max(GAP, newLeft),
            });
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              startTop: clampPopoverTop(newTop, DEFAULT_HEIGHT),
              startLeft: newLeft,
            };
          }
        } else {
          // Popover mode: update position + snap zone detection (sidebar edge)
          const dx = e.clientX - dragRef.current.startX;
          const dy = e.clientY - dragRef.current.startY;
          const el = popoverRef.current;
          const w = el?.offsetWidth ?? DEFAULT_WIDTH;
          const h = el?.offsetHeight ?? DEFAULT_HEIGHT;
          setPos({
            top: clampPopoverTop(dragRef.current.startTop + dy, h),
            left: Math.max(
              GAP,
              Math.min(
                dragRef.current.startLeft + dx,
                window.innerWidth - w - GAP,
              ),
            ),
          });

          // Only allow snapping if sidebar panel slot exists (sidebar is open)
          // Use the sidebar container's actual bounds for snap detection
          const sidebarEl = panelRef.current?.closest(
            "[class*='appSidebar']",
          ) as HTMLElement | null;
          if (sidebarEl) {
            const sidebarRect = sidebarEl.getBoundingClientRect();
            const nearSidebar = isRtl
              ? e.clientX > sidebarRect.left
              : e.clientX < sidebarRect.right;
            snapZoneActiveRef.current = nearSidebar;
            setShowSnapZone(nearSidebar);
            if (nearSidebar) {
              setSnapZoneWidth(
                isRtl
                  ? window.innerWidth - sidebarRect.left
                  : sidebarRect.right,
              );
            }
          } else {
            snapZoneActiveRef.current = false;
            setShowSnapZone(false);
          }
        }
      }
      if (resizeRef.current) {
        const {
          startX,
          startY,
          startW,
          startH,
          startTop,
          startLeft,
          mode,
          invertX,
          invertY,
        } = resizeRef.current;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        let newW =
          mode === "y"
            ? startW
            : Math.max(MIN_WIDTH, startW + (invertX ? -1 : 1) * dx);
        let newH =
          mode === "x"
            ? startH
            : Math.max(MIN_HEIGHT, startH + (invertY ? -1 : 1) * dy);
        let newTop = invertY ? startTop + (startH - newH) : startTop;
        let newLeft = invertX ? startLeft + (startW - newW) : startLeft;
        // Clamp so the popover stays within the viewport
        const minTop = Math.min(
          GAP,
          Math.max(GAP, window.innerHeight - MIN_HEIGHT - GAP),
        );
        if (newTop < minTop) {
          newH = newH + (newTop - minTop);
          newTop = minTop;
          if (newH < MIN_HEIGHT) newH = MIN_HEIGHT;
        }
        if (newLeft < GAP) {
          newW = newW + (newLeft - GAP);
          newLeft = GAP;
          if (newW < MIN_WIDTH) newW = MIN_WIDTH;
        }
        if (newTop + newH > window.innerHeight - GAP) {
          newH = window.innerHeight - GAP - newTop;
          if (newH < MIN_HEIGHT) newH = MIN_HEIGHT;
        }
        if (newLeft + newW > window.innerWidth - GAP) {
          newW = window.innerWidth - GAP - newLeft;
          if (newW < MIN_WIDTH) newW = MIN_WIDTH;
        }
        setSize({ width: newW, height: newH });
        lastSizeRef.current = { width: newW, height: newH };
        setPos({ top: newTop, left: newLeft });
      }
    }
    function handlePointerUp() {
      if (
        dragRef.current &&
        snapZoneActiveRef.current &&
        !sidebarModeRef.current
      ) {
        // Snap to sidebar
        sidebarModeRef.current = true;
        onSidebarModeChangeRef.current(true);
        setHasPanelRef.current(true);
      }
      snapZoneActiveRef.current = false;
      setShowSnapZone(false);
      dragRef.current = null;
      resizeRef.current = null;
    }
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [panelRef]);

  const handleDragPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Don't drag if clicking a button or link inside the header
      if ((e.target as HTMLElement).closest("a, button")) return;
      e.preventDefault();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startTop: currentPos.top,
        startLeft: currentPos.left,
      };
    },
    [currentPos],
  );

  const handleResizePointerDown = useCallback(
    (
      e: React.PointerEvent,
      mode: "both" | "x" | "y" = "both",
      invertX = false,
      invertY = false,
    ) => {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      setPos(currentPos);
      resizeRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startW: size.width,
        startH: size.height,
        startTop: currentPos.top,
        startLeft: currentPos.left,
        mode,
        invertX,
        invertY,
      };
    },
    [size, currentPos],
  );

  const { data: previewPage, isLoading } = useGetPage(pageId || undefined);

  // Stabilize the snapshot so the editor doesn't remount on every react-query
  // refetch. The editor manages its own state via CRDT ops after the initial
  // mount — we only need the snapshot once per pageId.
  const [pageSnapshot, setPageSnapshot] = useState<Block[] | null>(null);
  const [pageFrontier, setPageFrontier] = useState<PageFrontier>();
  const snapshotPageIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (pageId !== snapshotPageIdRef.current) {
      snapshotPageIdRef.current = pageId;
      setPageSnapshot(null);
    }
  }, [pageId]);

  useEffect(() => {
    if (
      previewPage?.blocks &&
      snapshotPageIdRef.current === pageId &&
      !pageSnapshot
    ) {
      setPageSnapshot(previewPage.blocks);
      setPageFrontier(previewPage.frontier);
    }
  }, [previewPage?.blocks, previewPage?.frontier, pageId, pageSnapshot]);

  const { mutate: updatePage } = useUpdatePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["page", pageId] });
    },
  });

  const { mutate: movePage } = useMovePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["page", pageId] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
    },
  });

  const isDraft = !!draft && !pageId;
  const draftTargetSpaceId = draftSpaceId ?? firstSpaceId;
  // The calendar draws every space's events, so everything space-scoped here —
  // the parent candidates above all — has to follow the page's own space.
  const eventSpaceId = isDraft
    ? draftTargetSpaceId
    : (previewPage?.spaceId ?? firstSpaceId);
  const eventSpaceName = eventSpaceId
    ? spaces.find((space) => space.id === eventSpaceId)?.name?.trim() ||
      t("space.untitled", "Untitled space")
    : null;

  // A space whose only pages are none — or just this one — offers no parent to
  // pick, so the whole picker (header included) stays out of the sheet.
  const { data: rootPages } = useGetPages(eventSpaceId, null);
  const hasParentCandidates = !!rootPages?.some((p) => p.id !== pageId);

  const handleDraftSpaceChange = useCallback(
    (spaceId: string) => {
      setDraftSpaceId(spaceId);
      reportDraftFilled("fields", true);
      draftSpaceTouchedRef.current = true;
      ownPrefs.set(OWN_PREF_KEYS.calendarEventSpace, spaceId);
      // Parent pages cannot cross space boundaries, so the choice — and the
      // pre-fill that would have made it — starts over in the new space.
      setDraftParent(null);
      draftParentTouchedRef.current = false;
      setPrefillParent(
        getLastParent(ownPrefs, spaceId, { skip: prefillGoneRef.current }),
      );
      setParentSearchOpen(false);
    },
    [ownPrefs, reportDraftFilled],
  );

  const handleTaskToggle = useCallback(() => {
    if (isDraft) {
      reportDraftFilled("fields", true);
      setDraftIsTask((v) => !v);
      return;
    }
    if (!pageId || !previewPage) return;
    updatePage({ id: pageId, task: !previewPage.task });
    onTaskToggled?.(pageId, !!previewPage.task);
    // Optimistically update the cached page
    queryClient.setQueryData(["page", pageId], (old: any) =>
      old ? { ...old, task: !old.task } : old,
    );
    queryClient.invalidateQueries({ queryKey: ["pages"] });
  }, [
    isDraft,
    pageId,
    previewPage,
    updatePage,
    onTaskToggled,
    queryClient,
    reportDraftFilled,
  ]);

  // ── Pre-filling the parent of a new draft ──
  //
  // A run of events usually belongs under one page, so a fresh draft opens
  // already tagged with the parent this space was last filing under — for as
  // long as that choice is fresh (see PREFILL_FRESH_MS). The tag is visibly
  // selected in the picker and one tap clears it, so nothing is filed anywhere
  // the user can't see before saving.
  // Resolved against the live rows rather than trusted: a parent deleted since
  // it was last used must not quietly adopt a new page. Its own children row is
  // the one the picker loads anyway, so this is usually already in cache.
  const { data: prefillSiblings } = useGetPages(
    prefillParent ? draftTargetSpaceId : null,
    prefillParent?.parentId ?? null,
  );
  useEffect(() => {
    if (!isDraft || !prefillParent || draftParentTouchedRef.current) return;
    if (!prefillSiblings) return;
    const live = prefillSiblings.find((p) => p.id === prefillParent.id);
    if (!live) {
      // Its row has loaded and it is not there: deleted since. Another device
      // may still list it as the latest, so fall back to the one used before.
      prefillGoneRef.current.add(prefillParent.id);
      forgetParent(ownPrefs, draftTargetSpaceId, prefillParent.id);
      setPrefillParent(
        getLastParent(ownPrefs, draftTargetSpaceId, {
          skip: prefillGoneRef.current,
        }),
      );
      return;
    }
    setDraftParent({
      id: live.id,
      title: live.title,
      titleMd: live.titleMd,
      parentId: live.parentId,
      spaceId: live.spaceId ?? null,
      color: live.color ?? null,
      path: prefillParent.path,
    });
  }, [isDraft, prefillParent, prefillSiblings, ownPrefs, draftTargetSpaceId]);

  // Derive current parent for existing pages. `parents` is the page's own
  // ancestor chain, root first, so everything above the parent is the parent's
  // path — which is what the drill-down picker opens itself to.
  const ancestors = previewPage?.parents;
  const parentIndex =
    ancestors?.findIndex((p) => p.id === previewPage?.parentId) ?? -1;
  const parentSegment = parentIndex >= 0 ? ancestors![parentIndex] : undefined;
  const currentParent: ISearchPage | null = isDraft
    ? draftParent
    : previewPage?.parentId
      ? {
          id: previewPage.parentId,
          title: parentSegment?.title ?? null,
          titleMd: parentSegment?.titleMd ?? null,
          parentId: null,
          spaceId: previewPage.spaceId ?? null,
          color: parentSegment?.color ?? null,
          path: parentIndex > 0 ? ancestors!.slice(0, parentIndex) : null,
        }
      : null;

  // Save edits from preview editor
  const handleSave = useCallback(
    async (data: { pageId: string; blocks: Block[] }) => {
      await updatePageApi({
        id: data.pageId,
        ...deriveTitles(data.blocks),
      });
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
    },
    [queryClient],
  );

  const { save: debouncedSave, flush } = useDebouncedSave(handleSave, 1000);

  // "From here on": a change first makes this page and the later ones a series
  // of their own, and then goes to that series. Null for any other scope.
  const laterRef = useRef<{
    key: string | null;
    id: Promise<string>;
  } | null>(null);
  const changeLater = useMemo(() => {
    if (scope !== "following" || !occurrence || !onOccurrenceSplit) return null;
    return () => {
      // One split, however many changes ask for it before the panel has moved
      // over to the new series.
      if (laterRef.current?.key === shownKey) return laterRef.current.id;
      // What was typed so far belongs to the whole series: save it there first.
      const id = flush().then(() => onOccurrenceSplit(occurrence));
      laterRef.current = { key: shownKey, id };
      const done = () => {
        laterRef.current = null;
      };
      id.then(done, done);
      return id;
    };
  }, [scope, occurrence, shownKey, onOccurrenceSplit, flush]);

  const handleParentChange = useCallback(
    (page: ISearchPage | null) => {
      if (isDraft) {
        // The user has answered the parent question themselves; the pre-fill
        // must not answer it again over the top of them.
        draftParentTouchedRef.current = true;
        reportDraftFilled("fields", true);
        setDraftParent(page);
        return;
      }
      if (!pageId) return;
      // Filing an existing page under a parent counts as using that parent,
      // same as drafting an event under it.
      if (page) recordParentUse(ownPrefs, eventSpaceId, page);
      // The picker keeps the chosen tag lit from `previewPage`, so paint the
      // move into the cache now rather than waiting out the round trip. Not
      // when it is for the later pages: those are about to be another page.
      if (!changeLater)
        queryClient.setQueryData(["page", pageId], (old: any) =>
          old
            ? {
                ...old,
                parentId: page?.id ?? null,
                parents: page
                  ? [
                      ...(page.path ?? []),
                      {
                        id: page.id,
                        title: page.title ?? "",
                        titleMd: page.titleMd ?? undefined,
                        color: page.color ?? null,
                      },
                    ]
                  : [],
              }
            : old,
        );
      const parentId = page?.id ?? null;
      if (!changeLater) {
        movePage({ id: pageId, parentId });
        return;
      }
      void changeLater().then((id) =>
        movePage(
          { id, parentId },
          {
            onSuccess: () => {
              queryClient.invalidateQueries({ queryKey: ["page", id] });
            },
          },
        ),
      );
    },
    [
      isDraft,
      pageId,
      eventSpaceId,
      movePage,
      queryClient,
      ownPrefs,
      reportDraftFilled,
      changeLater,
    ],
  );

  // Store latest draft content so we can pass it when saving
  const draftContentRef = useRef<{
    blocks: Block[];
  } | null>(null);

  const handleContentChange = useCallback(
    (blocks: Block[]) => {
      if (isDraft) {
        draftContentRef.current = { blocks };
        reportDraftFilled(
          "title",
          extractTitleFromBlocks(blocks).trim().length > 0,
        );
        return;
      }
      if (!pageId) return;
      debouncedSave({ pageId, blocks });
    },
    [pageId, isDraft, debouncedSave, reportDraftFilled],
  );

  // Create the draft's doc during the render that opens it (render-phase state
  // adjustment) rather than in an effect: an effect-created doc mounted the
  // TitleEditor one commit after the sheet, so the title field popped in and
  // the editor's synchronous canvas mount hitched the entrance animation.
  // `createDoc` is pure construction (no external registration), so it is safe
  // to call while rendering.
  if (draftId !== null && draftTitle?.draftId !== draftId) {
    setDraftTitle({
      draftId,
      doc: createDoc({
        blocks: [
          { id: "draft-1", type: "heading1", charRuns: [], formats: [] },
        ],
        pageId: "__draft__",
        peerId: "draft-local",
        schema: appSchema.data,
      }),
    });
  }

  // Mirror every draft edit to the host (title presence + latest blocks for
  // save) while the draft is open, and let go of the doc when it closes.
  // `handleContentChange`'s draft branch stores the blocks and reports whether
  // a title has been typed — the same path the old editor used.
  useEffect(() => {
    if (!draftActive) {
      setDraftTitle(null);
      return;
    }
    if (!draftDoc) return;
    handleContentChange(cleanSnapshotForSave(draftDoc.getRawBlocks()));
    return draftDoc.on("update", () => {
      handleContentChange(cleanSnapshotForSave(draftDoc.getRawBlocks()));
    });
  }, [draftActive, draftDoc, handleContentChange]);

  // Destroy a draft's doc once nothing shows it: the draft closed, another took
  // its place, or the preview unmounted mid-draft.
  const draftDocRef = useRef<Doc | null>(null);
  useEffect(() => {
    if (draftDocRef.current !== draftDoc) draftDocRef.current?.destroy();
    draftDocRef.current = draftDoc;
  }, [draftDoc]);
  useEffect(() => () => draftDocRef.current?.destroy(), []);

  const handleClose = useCallback(() => {
    flush();
    onClose();
  }, [flush, onClose]);

  // Close on click outside (popover mode only).
  // Listens in the CAPTURE phase: when a modal Radix layer (date picker,
  // timezone picker, combobox, ...) is dismissed by an outside pointerdown,
  // Radix closes it synchronously (flushSync) from a document-level listener
  // and restores <body>'s pointer-events before the event would reach a
  // bubble listener. Capture runs first, while <body> still has
  // pointer-events: none, so the dismissing click is reliably attributed to
  // the modal layer instead of closing this popover too.
  useEffect(() => {
    if (!isActive || sidebarMode || isMobile) return;
    function handlePointerDown(e: PointerEvent) {
      // A modal Radix layer is open; this click belongs to that layer.
      if (document.body.style.pointerEvents === "none") return;
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest(
          '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [data-slot="combobox-content"]',
        )
      ) {
        return;
      }
      // A toast's button acts on what was just done here (Undo, after the
      // page went back into its series); pressing it is not a dismissal.
      if (
        target instanceof Element &&
        target.closest('[role="region"][aria-live]')
      ) {
        return;
      }
      // A pointerdown on an event card (the resize handle is inside one) starts a
      // move or resize on the grid behind the popover — not a dismissal. This
      // covers the open event's own card and the draft's, both of which stay
      // draggable while the preview is up. A genuine card *click* is separated
      // from a drag by the card itself and routes through the host's event-click
      // path, so nothing is lost by not closing here.
      if (target instanceof Element && target.closest(`.${style.eventCard}`)) {
        return;
      }
      handleClose();
    }
    // Delay listener to avoid closing on the same click that opened it
    const timer = setTimeout(() => {
      window.addEventListener("pointerdown", handlePointerDown, true);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [isActive, handleClose, sidebarMode, isMobile]);

  // Close on Escape.
  // CAPTURE phase: the editor forwards Escape into its own key queue with
  // `stopPropagation`, so a bubble-phase listener never sees it while the title
  // or body canvas has focus — which is most of the time this preview is open.
  useEffect(() => {
    if (!isActive || drawerOver) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (calendarInteractionActiveRef.current) return;
      // Escape during IME composition cancels the composition; that one is the
      // editor's to handle.
      if (e.isComposing) return;
      // A modal Radix layer (date picker, combobox, or the discard confirmation
      // this close can raise) owns this Escape — dismissing that layer must not
      // also close the preview, and must not re-raise the confirmation.
      if (document.body.style.pointerEvents === "none") return;
      // The parent search is the innermost layer while it is open, so Escape
      // backs out of search mode and leaves the draft up. It has to be decided
      // here: this capture listener sits ahead of the search input's own key
      // handler, and stopping the event below would never let it run.
      if (parentSearchOpen) {
        e.preventDefault();
        e.stopPropagation();
        setParentSearchOpen(false);
        return;
      }
      // This Escape is ours: stop it here, at the earliest point in the
      // propagation path. Closing can raise the discard confirmation
      // synchronously, and a Radix layer that mounts mid-dispatch registers its
      // own document-level Escape handler in time to receive this very event and
      // dismiss itself again. Stopping also keeps the editor from treating it as
      // a selection-clear on the way out.
      e.preventDefault();
      e.stopPropagation();
      handleClose();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isActive, drawerOver, handleClose, parentSearchOpen]);

  const { mutate: deletePage, isPending: isDeleting } = useDeletePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.removeQueries({ queryKey: ["page", pageId] });
      handleClose();
    },
  });

  const handleDelete = useCallback(async () => {
    if (occurrence) {
      await onOccurrenceArchive?.(occurrence);
      return;
    }
    if (!pageId || !previewPage || isDeleting) return;

    // Same rule as the sidebar: one page with nothing under it goes at once
    // and leaves an Undo behind. A page with subpages still asks first.
    if (!previewPage.hasChildren) {
      deletePage({ id: pageId }, { onSuccess: () => onArchived?.(pageId) });
      return;
    }

    const confirmed = await getConfirmation({
      title: t("calendar.archiveEvent", "Archive page"),
      description: t(
        "calendar.eventHasSubPagesArchive",
        "This page has sub-pages. Archiving it moves them to the Timeline too, where you can restore them anytime.",
      ),
      cancelText: t("common.cancel", "Cancel"),
      confirmText: t("common.archive", "Archive"),
    });
    if (!confirmed) return;

    deletePage(
      { id: pageId },
      { onSuccess: () => onArchived?.(pageId, { askedFirst: true }) },
    );
  }, [
    deletePage,
    getConfirmation,
    isDeleting,
    onArchived,
    pageId,
    previewPage,
    t,
    occurrence,
    onOccurrenceArchive,
  ]);

  const handleDuplicate = useCallback(async () => {
    if (!pageId || !onDuplicate) return;
    // Persist any pending debounced edits so the copy reflects the latest
    // content rather than the last-saved snapshot.
    await flush();
    onDuplicate(pageId);
  }, [flush, onDuplicate, pageId]);

  const handleScheduleChange = useCallback(
    (scheduledAt: string, duration: number | null, allDay?: boolean) => {
      if (occurrence) {
        // Only what moved, so "all events" doesn't rewrite the rest.
        const change: EntryScheduleChange = {};
        if (scheduledAt !== occurrence.scheduledAt) {
          change.scheduledAt = scheduledAt;
        }
        if (duration !== occurrence.duration) change.duration = duration;
        if (allDay !== undefined && allDay !== !!occurrence.allDay) {
          change.allDay = allDay;
        }
        if (Object.keys(change).length === 0) return;
        const messages = {
          undoMessage: t(
            "calendar.undo.rescheduleUndone",
            "Previous time restored",
          ),
          redoMessage: t(
            "calendar.undo.rescheduleRedone",
            "Time changed again",
          ),
        };
        // The panel says what it covers (see `seriesCard`), so nothing is
        // offered afterwards. A split copies the notes: save them first.
        void (scope === "following" ? flush() : Promise.resolve()).then(() =>
          onOccurrenceReschedule?.(occurrence, change, messages, { scope }),
        );
        return;
      }
      if (!pageId) return;
      updatePage({
        id: pageId,
        scheduledAt,
        duration,
        ...(allDay !== undefined && { allDay }),
      });
      if (previewPage) {
        onScheduleEdited?.(
          pageId,
          {
            scheduledAt: previewPage.scheduledAt ?? null,
            duration: previewPage.duration ?? null,
            allDay: previewPage.allDay ?? null,
          },
          {
            scheduledAt,
            duration,
            allDay: allDay ?? previewPage.allDay ?? null,
          },
        );
      }
    },
    [
      pageId,
      previewPage,
      updatePage,
      onScheduleEdited,
      occurrence,
      onOccurrenceReschedule,
      scope,
      flush,
      t,
    ],
  );

  // An occurrence is a task when its series is; the page holding its notes
  // may be the series or its own.
  const isTask = isDraft
    ? draftIsTask
    : occurrence
      ? occurrence.task
      : previewPage?.task;
  // The rule a repeating event follows: the series' (an occurrence's own notes
  // page holds none), or the draft's pick.
  const repeatValue = isDraft
    ? draftRecurrence
    : (occurrence?.recurrence ?? previewPage?.recurrence ?? null);
  const isRepeating = !!repeatValue;
  // An occurrence is either still in its series or, with a time or notes of
  // its own, on its own (see `seriesCard`).
  const onItsOwn = isOnItsOwn(occurrence);

  // Why the convert row is off, if it is. Switching a repeating one would
  // switch the whole series, and a page with sub-pages cannot become a task.
  // Repeating is checked first: an occurrence's `previewPage` may not be the
  // series' page, so its sub-pages say nothing here.
  const convertBlockedReason = isDraft
    ? null
    : isRepeating
      ? isTask
        ? t(
            "calendar.repeat.cannotConvertTask",
            "Repeating tasks can't be converted to pages",
          )
        : t(
            "calendar.repeat.cannotConvertPage",
            "Repeating pages can't be converted to tasks",
          )
      : !isTask && previewPage?.hasChildren
        ? t(
            "calendar.moveSubPagesToConvert",
            "Move sub-pages to convert to task",
          )
        : null;
  const convertLabel = isTask
    ? t("calendar.convertToEvent", "Convert to page")
    : t("calendar.convertToTask", "Convert to Task");

  const handleDraftReminderChange = (next: ReminderSetting) => {
    reportDraftFilled("fields", true);
    setDraftReminder(next);
  };
  const handleDraftScheduleChange: typeof onDraftScheduleChange = (
    ...change
  ) => {
    reportDraftFilled("fields", true);
    onDraftScheduleChange?.(...change);
  };

  const taskEventRow = isDraft ? (
    <div className={style.previewRow}>
      <CalendarDays className={style.previewRowIcon} aria-hidden />

      <div
        role="group"
        aria-label={t("calendar.eventType", "Page type")}
        className={style.previewTypeToggleGroup}
      >
        <button
          type="button"
          className={`${style.previewTypeToggleButton} ${draftIsTask ? style.previewTypeToggleActive : ""}`}
          aria-pressed={draftIsTask}
          onClick={() => !draftIsTask && handleTaskToggle()}
        >
          {t("calendar.task", "Task")}
        </button>
        <button
          type="button"
          className={`${style.previewTypeToggleButton} ${!draftIsTask ? style.previewTypeToggleActive : ""}`}
          aria-pressed={!draftIsTask}
          onClick={() => draftIsTask && handleTaskToggle()}
        >
          {t("calendar.event", "Page")}
        </button>
      </div>
    </div>
  ) : convertBlockedReason ? (
    <BlockedConvertRow label={convertLabel} reason={convertBlockedReason} />
  ) : (
    <button
      type="button"
      className={cn(style.previewRow, style.previewRowButton)}
      onClick={handleTaskToggle}
    >
      <ArrowRightLeft className={style.previewRowIcon} aria-hidden />
      <span className={style.previewRowText}>{convertLabel}</span>
    </button>
  );

  // Display time zone from Settings: the stored instant is unchanged, it is
  // just displayed and edited in the preferred zone.
  const tz = getResolvedTimezone();
  // An occurrence's own time comes from the calendar entry: its notes page
  // (the series, or its own) does not hold it.
  const savedStart = occurrence
    ? occurrence.scheduledAt
    : (previewPage?.scheduledAt ?? null);
  const savedDuration = occurrence
    ? occurrence.duration
    : (previewPage?.duration ?? null);
  const dateValue = isDraft ? (draft?.scheduledAt ?? null) : savedStart;
  const currentDuration = isDraft
    ? (draft?.duration ?? 60)
    : (savedDuration ?? 60);

  // Where the rule counts from: the series' first start.
  const repeatStart =
    // From here on, the rule starts with this page: "every week on" its day.
    (scope === "following" ? occurrence?.occurrenceStart : null) ??
    occurrence?.seriesStart ??
    dateValue;
  const isAllDay = isDraft
    ? !!draft?.allDay
    : occurrence
      ? !!occurrence.allDay
      : !!previewPage?.allDay;

  const durationLabels = useMemo(
    () => DURATION_OPTIONS.map((d) => formatDurationLabel(d, t)),
    [t],
  );

  const handleDateChange = (picked: string | null) => {
    if (!picked) return;
    // An all-day page picks a date, and is stored from the start of that day.
    const value = isAllDay
      ? DateTime.fromISO(picked, { zone: tz }).startOf("day").toUTC().toISO()
      : DateTime.fromISO(picked).toUTC().toISO();
    if (!value) return;
    // The picker reports its time again when it switches between a date and a
    // date with a time. Nothing moved, so there is nothing to save or undo.
    if (dateValue && Date.parse(value) === Date.parse(dateValue)) return;
    if (isDraft) {
      handleDraftScheduleChange(value, currentDuration);
      return;
    }
    if (!savedStart) return;
    handleScheduleChange(value, savedDuration || null);
  };

  const handleDurationChange = (val: string) => {
    const idx = durationLabels.indexOf(val);
    if (idx === -1) return;
    if (isDraft) {
      if (dateValue)
        handleDraftScheduleChange(dateValue, DURATION_OPTIONS[idx]);
      return;
    }
    if (savedStart) {
      handleScheduleChange(savedStart, DURATION_OPTIONS[idx]);
    }
  };

  // Switching to all day keeps the day and takes all of it. Switching back
  // returns the time and length it had before; one that was all day from the
  // start gets an hour at the start of the working day, as "c" does.
  const handleAllDayChange = (allDay: boolean) => {
    const base = dateValue
      ? DateTime.fromISO(dateValue).setZone(tz)
      : DateTime.now().setZone(tz);
    if (!base.isValid) return;
    const dayStart = base.startOf("day");
    const key = shownKey ?? (isDraft ? "draft" : null);
    if (allDay && !isAllDay) {
      timeBeforeAllDayRef.current = {
        key,
        allDayAt: dayStart.toMillis(),
        hour: base.hour,
        minute: base.minute,
        duration: isDraft ? currentDuration : savedDuration,
      };
    }
    // A repeating event can come back under another identity once the change
    // went to its whole series, so it is also known by the day it was put on.
    const kept = timeBeforeAllDayRef.current;
    const before =
      !allDay &&
      kept &&
      (kept.key === key || (!!occurrence && kept.allDayAt === base.toMillis()))
        ? kept
        : null;
    const scheduledAt = (
      allDay
        ? dayStart
        : before
          ? dayStart.set({ hour: before.hour, minute: before.minute })
          : dayStart.plus({ minutes: KEYBOARD_CREATE_START_MINUTES })
    )
      .toUTC()
      .toISO();
    if (!scheduledAt) return;
    const duration = allDay
      ? MINUTES_PER_DAY
      : before
        ? before.duration
        : KEYBOARD_CREATE_MINUTES;
    if (isDraft) {
      handleDraftScheduleChange(
        scheduledAt,
        duration ?? KEYBOARD_CREATE_MINUTES,
        allDay,
      );
      return;
    }
    if (savedStart) {
      handleScheduleChange(scheduledAt, duration, allDay);
    }
  };

  // A saved task has a tick box: in the desktop panel's header, and on a phone
  // in the text card, before the title. There the whole text column starts
  // after it, notes included.
  const hasTick = !isDraft && !!isTask && !!pageId && !!onToggleDone;
  const cardHasTick = hasTick && isMobile;

  // The page inside its card: 14px above and below, 16px at the sides.
  const editorPadding = useMemo(() => {
    const start = cardHasTick ? SHEET_TICK_GUTTER : 16;
    return {
      paddingTop: 14,
      paddingBottom: 14,
      paddingLeft: isRtl ? 16 : start,
      paddingRight: isRtl ? start : 16,
    };
  }, [cardHasTick, isRtl]);

  // The page in its card is set a step under the page's own type: a 20px
  // title, then 14 on a 21 line.
  const editorBlockStyleOverrides = useMemo(
    () => ({
      // heading1 is the event title sitting at the very top, so it takes no
      // space above.
      heading1: {
        fontSize: 20,
        lineHeight: 1.4,
        paddingTop: 0,
        paddingBottom: 10,
      },
      heading2: {
        fontSize: 17,
        lineHeight: 24 / 17,
        paddingTop: 6,
        paddingBottom: 6,
      },
      heading3: {
        fontSize: 15,
        lineHeight: 22 / 15,
        paddingTop: 4,
        paddingBottom: 6,
      },
      paragraph: { fontSize: 14, lineHeight: 1.5 },
      bulletList: { fontSize: 14, lineHeight: 1.5 },
      numberedList: { fontSize: 14, lineHeight: 1.5 },
      todoList: { fontSize: 14, lineHeight: 1.5 },
      quote: { fontSize: 14, lineHeight: 1.5 },
    }),
    [],
  );

  // MountedEditor pushes the page's own type and gutter into every editor it
  // mounts, on top of the two options above, so the card puts its compact
  // ones back once the editor is up.
  const applyPreviewTheme = useCallback(
    (previewEditor: AppTasferEditor | null) => {
      previewEditor?.setTheme({
        styles: { canvas: editorPadding, blocks: editorBlockStyleOverrides },
      } as EditorTheme);
    },
    [editorPadding, editorBlockStyleOverrides],
  );

  const titlePlaceholder = isTask
    ? t("calendar.taskTitle", "Task title")
    : t("common.title", "Title");
  const previewPlaceholderOverrides = useMemo(
    () => ({ heading1: { text: titlePlaceholder } }),
    [titlePlaceholder],
  );

  // The engine shows a placeholder only in the caret's line, and a half-open
  // sheet has no caret yet: an untitled task was a tick box in an empty card.
  // So an empty title shows its placeholder without one, as a text field does.
  // With more blank lines below, each would show its own, so then it waits for
  // the caret. Set on the live editor: a page can turn into a task while open.
  useEffect(() => {
    if (!readyEditor) return;
    const { doc } = readyEditor;
    let shown: boolean | null = null;
    const sync = () => {
      const showUnfocused = isOnlyTitleBlank(doc);
      if (showUnfocused === shown) return;
      shown = showUnfocused;
      readyEditor.setTheme({
        styles: {
          placeholder: { heading1: { text: titlePlaceholder }, showUnfocused },
        },
      });
    };
    sync();
    return doc.on("update", sync);
  }, [readyEditor, titlePlaceholder]);

  const handleDraftSaveClick = useCallback(() => {
    const content = draftContentRef.current;
    if (!draftTargetSpaceId) return;
    // Record the filing, not the browsing: the ranking that feeds the picker's
    // shortcut row (and the pre-fill above) counts events actually saved under
    // a parent, so tapping through tags to look around doesn't skew it.
    if (draftParent) recordParentUse(ownPrefs, draftTargetSpaceId, draftParent);
    onDraftSave?.(
      content?.blocks,
      null,
      draftParent?.id ?? null,
      draftIsTask,
      draftTargetSpaceId,
      draftReminder,
      draftRecurrence ?? undefined,
    );
  }, [
    onDraftSave,
    draftParent,
    draftIsTask,
    draftTargetSpaceId,
    draftReminder,
    draftRecurrence,
    ownPrefs,
  ]);

  // Desktop: Ctrl/Cmd+Enter saves a draft. Existing events already autosave, so
  // there is nothing to commit for them. Capture phase so the shortcut wins over
  // the editor's own Enter handling. Mobile drives saving from the footer button.
  useEffect(() => {
    if (!isActive || isMobile || !isDraft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      handleDraftSaveClick();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isActive, isMobile, isDraft, handleDraftSaveClick]);

  const draftFooter = isDraft ? (
    <div className={style.previewDraftFooter}>
      <Button variant="secondary" size="sm" onClick={handleClose}>
        {t("common.cancel", "Cancel")}
      </Button>
      <Button size="sm" onClick={handleDraftSaveClick}>
        {t("common.save", "Save")}
      </Button>
    </div>
  ) : null;

  // ── Notes of a repeating event ──
  //
  // A page still in its series writes in the series' notes. One that left it
  // with only a time of its own shows them read-only until someone writes
  // into it, then gets a notes page of its own: see `useOwnNotes`. The card
  // over the rows says which of the two this page is (see `seriesCard`).
  const {
    sharesSeriesNotes,
    replayPress: handleEditorReady,
    pressProps,
  } = useOwnNotes(occurrence, pageId, changeLater);

  const handleSharedEditorReady = useCallback(
    (previewEditor: AppTasferEditor | null) => {
      applyPreviewTheme(previewEditor);
      setReadyEditor(previewEditor);
    },
    [applyPreviewTheme],
  );
  // A page can turn into a task, or back, while open: the text makes room for
  // the tick box, or takes it back.
  useEffect(() => {
    applyPreviewTheme(readyEditor);
  }, [readyEditor, applyPreviewTheme]);
  const handlePreviewEditorReady = useCallback(
    (previewEditor: AppTasferEditor | null) => {
      handleSharedEditorReady(previewEditor);
      handleEditorReady(previewEditor);
    },
    [handleSharedEditorReady, handleEditorReady],
  );

  // Each occurrence of a repeating task is ticked off on its own.
  const isDone = occurrence ? occurrence.done : !!previewPage?.done;

  // A ticked-off task's title fades, as it does on its card. The colours come
  // from CSS, so they are read again when light and dark switch.
  useEffect(() => {
    if (!readyEditor) return;
    const push = () => {
      const { text, mutedForeground } = readEditorTokens();
      const color = hasTick && isDone ? mutedForeground : text;
      if (!color) return;
      readyEditor.setTheme({
        styles: { blocks: { heading1: { color } } },
      } as EditorTheme);
    };
    push();
    const themeObserver = new MutationObserver(push);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => themeObserver.disconnect();
  }, [readyEditor, hasTick, isDone]);

  // The sheet's top bar names the task only once its own title has scrolled
  // away, with the sheet or inside the text card.
  const syncTitleGone = useCallback(() => {
    const sheetScroll = sheetBodyRef.current?.scrollTop ?? 0;
    // Material's bar comes in over the rows, so it waits for the sheet itself
    // to scroll: over a text card still at the top it would cover the text.
    const textScroll = material ? 0 : editorScrollRef.current;
    setTitleGone(sheetScroll + textScroll > SHEET_TITLE_GONE);
  }, [material]);
  const handleEditorScroll = useCallback(
    (scrollY: number) => {
      editorScrollRef.current = scrollY;
      // The box is drawn over the canvas, so it is moved along with the text.
      if (editorTickRef.current) {
        editorTickRef.current.style.transform = `translateY(${-scrollY}px)`;
      }
      syncTitleGone();
    },
    [syncTitleGone],
  );
  useEffect(() => {
    syncTitleGone();
  }, [shownKey, isActive, syncTitleGone]);

  const editor = isDraft ? (
    // The compact title editor (a single-heading window over the draft doc)
    // grows only when a long title wraps. On mobile the sheet starts compact (a
    // "peek") so the grid behind it is visible and its handles remain draggable;
    // auto-focusing would raise the keyboard and expand the sheet over the grid,
    // so defer focus until the user taps the title. Desktop keeps immediate
    // focus. Enter commits the draft (single-block window makes Enter inert in
    // the engine).
    draftDoc ? (
      <div className={style.previewTitleRow}>
        <Type className={style.previewRowIcon} aria-hidden />
        <TitleEditor
          key={draftTitle?.draftId}
          doc={draftDoc}
          autoFocus={!isMobile}
          onSubmit={handleDraftSaveClick}
          placeholder={t("calendar.addTitle", "Add title")}
        />
      </div>
    ) : null
  ) : isLoading && !pageSnapshot ? (
    <div className={style.previewLoading}>
      {t("common.loading", "Loading...")}
    </div>
  ) : pageSnapshot && pageId && sharesSeriesNotes ? (
    <div
      className="flex h-full flex-col"
      // A tap or click in the shared notes starts this one's own.
      {...pressProps}
    >
      <div className="min-h-0 flex-1">
        <MountedEditor
          key={pageId}
          snapshot={pageSnapshot}
          frontier={pageFrontier}
          pageId={pageId}
          readonly
          className="h-full"
          padding={editorPadding}
          blockStyleOverrides={editorBlockStyleOverrides}
          placeholderOverrides={previewPlaceholderOverrides}
          onScroll={handleEditorScroll}
          onEditorReady={handleSharedEditorReady}
        />
      </div>
    </div>
  ) : pageSnapshot && pageId ? (
    // While the next change covers the later pages, the notes take no typing:
    // a press starts those pages' own copy of them. The editor stays mounted
    // throughout, so picking a scope never loses what was just typed.
    <div className="h-full" {...(changeLater ? pressProps : undefined)}>
      <div className="h-full" inert={!!changeLater}>
        <MountedEditor
          key={pageId}
          snapshot={pageSnapshot}
          frontier={pageFrontier}
          pageId={pageId}
          onContentChange={handleContentChange}
          className="h-full"
          // A half-open sheet waits for a tap on the text: focus would raise the
          // keyboard and the sheet over the event.
          autoFocus={!(isMobile && overGrid)}
          padding={editorPadding}
          blockStyleOverrides={editorBlockStyleOverrides}
          placeholderOverrides={previewPlaceholderOverrides}
          onScroll={handleEditorScroll}
          onEditorReady={handlePreviewEditorReady}
        />
      </div>
    </div>
  ) : null;

  const doneLabel = isDone
    ? t("calendar.markNotDone", "Mark not done")
    : t("calendar.markDone", "Mark done");
  const doneBox =
    hasTick && pageId ? (
      <DoneBox
        done={isDone}
        label={doneLabel}
        onToggle={() => onToggleDone?.(occurrence?.id ?? pageId)}
        touch={isMobile}
      />
    ) : null;
  // On a phone a task is ticked off in front of its title, inside the text
  // card; each occurrence on its own. Not in the sheet's top bar: a check in
  // that corner reads as "save and close", which is what other sheets have
  // there.
  const editorTick =
    cardHasTick && doneBox && pageSnapshot ? (
      <div
        ref={editorTickRef}
        className={style.sheetEditorTick}
        // Ticking leaves the focus, and so the keyboard, as it was.
        onMouseDownCapture={(e) => e.preventDefault()}
      >
        {doneBox}
      </div>
    ) : null;

  const duplicateButton =
    pageId && onDuplicate ? (
      <button
        type="button"
        className={style.previewCloseBtn}
        onClick={handleDuplicate}
        aria-label={t("calendar.duplicateEvent", "Duplicate page")}
        title={t("calendar.duplicateEvent", "Duplicate page")}
      >
        <Copy size={16} />
      </button>
    ) : null;

  // A task has no page of its own to open — its body lives in this preview —
  // so the full-page link belongs to events only. It waits for the fetched
  // page, or it would flash before `task` arrives on a freshly created task.
  // The empty span keeps the header's space-between from pulling the actions
  // to the start.
  const canOpenPage = Boolean(pageId) && Boolean(previewPage) && !isTask;

  // The parent picker is the same drill-down everywhere — new draft or existing
  // event, sheet or popover: rows of tags drilled top-to-bottom, with a search
  // accelerator in the header. The magnifier swaps the tag rows for a flat
  // all-pages search, and picking a result (or Esc) swaps back. The remounted
  // picker opens its drill path to the selection. An existing page can't be its
  // own parent, so it — and with it its subtree — is left out of the rows.
  const renderParentPicker = (iconSize: number) =>
    // A page that left its series is filed under it; the series' place is
    // changed from a page still in the series.
    !hasParentCandidates || onItsOwn ? null : (
      <>
        <div className={style.draftSectionHeader}>
          {isMobile ? (
            <FolderOpen size={iconSize} className={style.previewRowIcon} />
          ) : (
            <File className={style.previewRowIcon} aria-hidden />
          )}
          <span>{t("calendar.parentPage", "Parent page")}</span>
          <button
            type="button"
            className={`${style.draftSectionHeaderAction} ${parentSearchOpen ? style.draftSectionHeaderActionActive : ""}`}
            onClick={() => setParentSearchOpen((open) => !open)}
            aria-expanded={parentSearchOpen}
            aria-label={t("calendar.findParentPage", "Find a page")}
            title={t("calendar.findParentPage", "Find a page")}
          >
            <Search size={14} />
          </button>
        </div>
        {parentSearchOpen ? (
          <DraftParentSearch
            spaceId={eventSpaceId}
            excludeId={pageId || undefined}
            onSelect={(page) => {
              handleParentChange(page);
              setParentSearchOpen(false);
            }}
            onCancel={() => setParentSearchOpen(false)}
          />
        ) : (
          // An existing page's parent only arrives with the loaded page, after
          // the picker has mounted; remount it then so the drill path opens to
          // the parent instead of staying at the top level.
          <DraftTagPicker
            key={isDraft ? "draft" : `${pageId}:${previewPage ? "loaded" : ""}`}
            spaceId={eventSpaceId}
            value={currentParent}
            onChange={handleParentChange}
            excludeId={pageId || undefined}
          />
        )}
      </>
    );

  // Which space this event lives in. Only worth a row once there is more than
  // one space — but then it is the only thing on the sheet saying where the
  // event is, since the grid mixes every space together. A draft still picks its
  // target space; an existing page's is read-only, because moving one across
  // spaces recreates its whole subtree under new ids and belongs in the move
  // dialog, not in a select the user brushes past.
  const spaceRow =
    spaces.length > 1 && eventSpaceId ? (
      <div className={style.previewRow}>
        <Box className={style.previewRowIcon} aria-hidden />
        {isDraft ? (
          <SpaceSelect
            value={eventSpaceId}
            onChange={handleDraftSpaceChange}
            size="sm"
            className="flex-1"
            aria-label={t("space.selectSpace", "Select space")}
          />
        ) : (
          <span
            className={style.previewSpaceName}
            title={eventSpaceName ?? undefined}
          >
            {eventSpaceName}
          </span>
        )}
      </div>
    ) : null;

  // ── Phone sheets ──
  //
  // Both phone sheets are built from the same parts, one tree for both looks.
  // Apple: a round button, a centred title and an optional green pill on top,
  // then curved cards of rows. Material: the title at the start, text buttons,
  // then plain 56px rows with a leading icon, the groups parted by a rule.
  // The stylesheet does the redrawing; the markup only carries what Material
  // adds (the row icons), hidden on Apple.

  // Apple only: the empty slot that keeps the title centred.
  const sheetSide = (
    <span className="w-11 shrink-0 material:hidden" aria-hidden />
  );
  // A row's leading icon. Material rows start with one; Apple rows do not.
  const rowIcon = "hidden material:block";

  // Page / Task, as the two-part switch of the new-page sheet only. A saved
  // one changes type from its "Convert to…" row instead.
  // The shared segmented control. Apple keeps the 2px between the halves and
  // their full height; Material sets the switch 24px in from the sheet's
  // edges. The 36px switch still takes a 44px tap: the shared press layer
  // grows the tap area of any control smaller than that.
  const typeTab =
    "disabled:text-muted-foreground disabled:opacity-60 apple-phone:h-full apple-phone:px-3";
  const typeSwitch = (
    <Tabs
      value={isTask ? "task" : "page"}
      // Switching the type rewrites the page, so it takes a tap (or Enter),
      // never just keyboard focus moving across the halves.
      activationMode="manual"
      onValueChange={(value) => {
        if ((value === "task") !== !!isTask) handleTaskToggle();
      }}
      className="shrink-0"
    >
      <TabsList
        aria-label={t("calendar.eventType", "Page type")}
        className="w-auto apple-phone:gap-0.5 material:mx-6 material:my-2"
      >
        <TabsTrigger value="page" className={typeTab}>
          {t("calendar.event", "Page")}
        </TabsTrigger>
        <TabsTrigger value="task" className={typeTab}>
          {t("calendar.task", "Task")}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );

  // "Dec 7 · 10:00 – 11:30": the day, then the whole time range.
  const whenLabel = dateValue
    ? `${formatDatePreferred(zonedWallDate(dateValue), {
        month: "short",
        day: "numeric",
      })} · ${
        isAllDay
          ? t("calendar.allDay", "All day")
          : formatEventTime(dateValue, currentDuration)
      }`
    : undefined;

  // The date row is the shared picker's own button, which takes no icon: on
  // Material the icon stands over the button's start instead (as in the
  // desktop popover), so the whole row stays the hit area. It comes first in
  // the card, before the row, so the rows stay next to each other.
  const dateRow = (
    <>
      <Calendar className={style.sheetDateIcon} aria-hidden />
      <DateTimePicker
        variant="row"
        type={isAllDay ? "date" : "datetime"}
        label={
          isAllDay
            ? t("common.date", "Date")
            : t("settings.dateTime.title", "Date & Time")
        }
        value={dateValue}
        onChange={handleDateChange}
        timezone={tz}
        valueLabel={isDraft ? undefined : whenLabel}
        className={style.sheetDateRow}
      />
    </>
  );

  const durationRow = isAllDay ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="list-row">
          <Clock className={rowIcon} aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {t("calendar.duration", "Duration")}
          </span>
          <span
            className={cn(
              style.sheetRowValue,
              "shrink-0 text-muted-foreground tabular-nums",
            )}
          >
            {formatDurationLabel(currentDuration, t)}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-auto">
        <DropdownMenuRadioGroup
          value={formatDurationLabel(currentDuration, t)}
          onValueChange={handleDurationChange}
        >
          {durationLabels.map((label) => (
            <DropdownMenuRadioItem key={label} value={label}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // ── What the calendar adds to both layouts ──

  // How the event or task repeats. For an occurrence the rule is its series':
  // changing it changes every occurrence.
  const handleRepeatChange = useCallback(
    (rule: string | null) => {
      if (isDraft) {
        reportDraftFilled("fields", true);
        setDraftRecurrence(rule);
        return;
      }
      if (changeLater) {
        void changeLater().then((id) => updatePage({ id, recurrence: rule }));
        return;
      }
      const target = occurrence?.seriesId ?? pageId;
      if (!target) return;
      updatePage({ id: target, recurrence: rule });
    },
    [isDraft, occurrence, pageId, updatePage, reportDraftFilled, changeLater],
  );
  const canRepeat = !!repeatStart && (isDraft || !!previewPage);

  // ── One page of a series ──
  //
  // A card says which of two things the page is, and holds the way across.
  // Still in its series: everything in the panel is the series', the repeat
  // rule included, and a menu says how much of it a change covers (`scope`).
  // On its own: what is changed here stays here, and nothing asks which pages
  // a change covers.
  const { note: seriesNote, action: seriesActionLabel } = seriesWording(
    t,
    onItsOwn,
    !!isTask,
  );
  const seriesBusyRef = useRef(false);
  const handleSeriesAction = useCallback(async () => {
    if (!occurrence || seriesBusyRef.current) return;
    seriesBusyRef.current = true;
    try {
      // What was typed so far belongs to the page it was typed in.
      await flush();
      if (onItsOwn) await onOccurrenceRejoin?.(occurrence);
      else await onOccurrenceLeave?.(occurrence);
    } finally {
      seriesBusyRef.current = false;
    }
  }, [occurrence, onItsOwn, flush, onOccurrenceLeave, onOccurrenceRejoin]);

  const scopeMenuProps = occurrence && {
    scope,
    canFollow,
    isTask: !!isTask,
    startsAt: occurrence.scheduledAt,
    onPickOne: () => void handleSeriesAction(),
    onPick: (next: SeriesScope) =>
      setPickedScope({ key: shownKey, scope: next }),
  };

  // Desktop: over the popover's rows. In its series: the repeat rule as a row
  // like them, then a well with what a change covers. On its own: that well
  // alone, with the way back.
  const seriesCard = occurrence ? (
    <div className={style.previewSeriesCard}>
      {!onItsOwn && canRepeat && repeatStart && (
        <RepeatRow
          value={repeatValue}
          start={repeatStart}
          timezone={tz}
          onChange={handleRepeatChange}
          className={cn(style.previewRow, style.previewSelectRow)}
          iconClassName={style.previewRowIcon}
        />
      )}
      <div
        className={cn(
          style.previewSeriesLine,
          onItsOwn && style.previewSeriesLineOwn,
        )}
      >
        {onItsOwn ? (
          <>
            <Unlink2 className={style.previewRowIcon} aria-hidden />
            <p className={style.previewSeriesNote}>
              {isTask
                ? t(
                    "calendar.repeat.leftSeriesShortTask",
                    "Changes stay on this task",
                  )
                : t(
                    "calendar.repeat.leftSeriesShort",
                    "Changes stay on this page",
                  )}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2"
              onClick={handleSeriesAction}
            >
              {t("calendar.repeat.rejoinShort", "Rejoin series")}
            </Button>
          </>
        ) : (
          scopeMenuProps && <ScopeMenu {...scopeMenuProps} />
        )}
      </div>
    </div>
  ) : null;
  // This person's reminder for the event (a repeating one's lives on its
  // series). A draft holds its pick until it is saved.
  const reminderOwnerId =
    !isDraft && pageId && previewPage
      ? (previewPage.recurrenceId ?? pageId)
      : null;
  // No row in a phone app too old to remind (see `remindersSupported`).
  const showReminder =
    remindersSupported() && (isDraft || reminderOwnerId !== null);

  const handleLaterReminder = changeLater
    ? (next: ReminderSetting) =>
        void changeLater().then((id) => ownPrefs.set(reminderPrefKey(id), next))
    : undefined;

  // Phone: all day, repeat and the reminder as rows of the first card, each
  // with its name at the start and its value at the end.
  const sheetAllDayRow = (
    <label className="list-row">
      <Sun className={rowIcon} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {t("calendar.allDay", "All day")}
      </span>
      <Switch checked={isAllDay} onCheckedChange={handleAllDayChange} />
    </label>
  );
  const sheetRepeatRow =
    canRepeat && repeatStart ? (
      <div className={cn("list-row", style.sheetSelectRow)}>
        <Repeat className={rowIcon} aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {t("calendar.repeat.label", "Repeat")}
        </span>
        <RepeatRow
          value={repeatValue}
          start={repeatStart}
          timezone={tz}
          onChange={handleRepeatChange}
          className={style.sheetSelect}
          icon={false}
        />
      </div>
    ) : null;
  // Phone: the same card as the first group of rows. A
  // row in a card reads as something to tap, so a page on its own gets no
  // row naming its state: the note under the card says it.
  const sheetSeriesCard = occurrence ? (
    <div className={style.sheetSeries}>
      <div className="list-card shrink-0">
        {!onItsOwn && sheetRepeatRow}
        {onItsOwn ? (
          <button
            type="button"
            className="list-row"
            onClick={handleSeriesAction}
          >
            <Repeat className={rowIcon} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{seriesActionLabel}</span>
          </button>
        ) : (
          scopeMenuProps && (
            <ScopeMenu
              {...scopeMenuProps}
              row={{
                iconClassName: rowIcon,
                valueClassName: style.sheetRowValue,
              }}
            />
          )
        )}
      </div>
      {onItsOwn && <p className={style.sheetSeriesNote}>{seriesNote}</p>}
    </div>
  ) : null;
  const sheetReminderRow = showReminder ? (
    <div className={cn("list-row", style.sheetSelectRow)}>
      <Bell className={rowIcon} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {t("reminders.label", "Reminder")}
      </span>
      {isDraft ? (
        <DraftReminderRow
          chosen={draftReminder}
          onChosenChange={handleDraftReminderChange}
          allDay={isAllDay}
          className={style.sheetSelect}
          iconClassName="hidden"
        />
      ) : (
        <ReminderRow
          ownerId={reminderOwnerId!}
          onPick={handleLaterReminder}
          allDay={isAllDay}
          className={style.sheetSelect}
          iconClassName="hidden"
        />
      )}
    </div>
  ) : null;
  // A draft still picks its space; an existing page's space shows as the
  // parent row's value when it has no parent (see below).
  const draftSpaceRow =
    isDraft && spaces.length > 1 && eventSpaceId ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="list-row"
            aria-label={t("space.selectSpace", "Select space")}
          >
            <Box className={rowIcon} aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t("space.space", "Space")}
            </span>
            <span
              className={cn(
                style.sheetRowValue,
                "min-w-0 shrink truncate text-muted-foreground",
              )}
            >
              {eventSpaceName}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 w-auto">
          <DropdownMenuRadioGroup
            value={eventSpaceId}
            onValueChange={handleDraftSpaceChange}
          >
            {spaces.map((space) => (
              <DropdownMenuRadioItem key={space.id} value={space.id}>
                {space.name?.trim() || t("space.untitled", "Untitled space")}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  // New event. Apple: close, "New page", and Save as the sheet's one green
  // pill. Material: "New page" at the start, then Cancel and Save as text
  // buttons at the end. Both are the shared Button: `data-buttons="text"`
  // makes them text buttons on Material, where Cancel also moves after the
  // title.
  const draftTopBar = (
    <div className={style.sheetTop} data-actions data-buttons="text">
      <Button
        type="button"
        variant="secondary"
        size={material ? "default" : "icon"}
        className="material:order-1"
        aria-label={t("common.cancel", "Cancel")}
        onClick={handleClose}
      >
        {material ? t("common.cancel", "Cancel") : <X />}
      </Button>
      <h2 className={style.sheetTitle}>{t("page.newPage", "New page")}</h2>
      {/* Apple: the header pill is a little tighter than a standalone one. */}
      <Button
        type="button"
        className="apple-phone:px-4 material:order-2"
        onClick={handleDraftSaveClick}
      >
        {t("common.save", "Save")}
      </Button>
    </div>
  );

  const draftBody = (
    <div className={style.draftScroll}>
      <div className={style.draftTitleWrap}>{editor}</div>
      {typeSwitch}
      <div className="list-card shrink-0">
        {dateRow}
        {sheetAllDayRow}
        {durationRow}
        {sheetRepeatRow}
        {sheetReminderRow}
        {draftSpaceRow}
      </div>
      {hasParentCandidates && (
        <div className={style.draftSection}>{renderParentPicker(16)}</div>
      )}
    </div>
  );

  if (isMobile && isDraft) {
    return (
      <BottomSheet
        open={isActive}
        onOpenChange={(open) => {
          if (!open) handleClose();
        }}
        variant="peek"
        covered={drawerOver}
        className="p-0"
      >
        {draftTopBar}
        {draftBody}
      </BottomSheet>
    );
  }

  if (isMobile) {
    // Existing event: the sheet is named after it and holds cards of rows. A
    // page opens in full from "Open page"; a task has no page of its own, so
    // its text is edited right here.
    const eventTitle =
      previewPage?.title?.trim() || t("common.untitled", "Untitled");
    const Back = isRtl ? ChevronRight : ChevronLeft;
    // A page that left its series is filed under it.
    const parentFixed = onItsOwn;
    const canPickParent = hasParentCandidates && !parentFixed;
    const pickingParent = mobileView === "parent" && canPickParent;

    // Material: back is an arrow in a bare icon button, and the sheet has no
    // close button to see (it closes on a swipe down or a tap outside); the
    // button stays for a screen reader.
    const top = (title: React.ReactNode) => (
      <div
        className={style.sheetTop}
        data-nav={pickingParent ? "" : undefined}
        // A task's bar has no title to show until its own scrolls away.
        data-title={
          isTask && !pickingParent ? (titleGone ? "shown" : "away") : undefined
        }
      >
        {pickingParent ? (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className={style.sheetNav}
            aria-label={t("common.back", "Back")}
            onClick={() => setMobileView("main")}
          >
            <Back className="material:hidden" />
            <ArrowLeft className="hidden rtl:-scale-x-100 material:block" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className={style.sheetClose}
            aria-label={t("common.close", "Close")}
            onClick={handleClose}
          >
            <X />
          </Button>
        )}
        {title}
        {sheetSide}
      </div>
    );
    const titleText = pickingParent
      ? t("calendar.parentPage", "Parent page")
      : eventTitle;

    const cards = pickingParent ? (
      <div className={style.sheetBody}>
        <div className={style.draftSection}>{renderParentPicker(16)}</div>
      </div>
    ) : (
      <div
        ref={sheetBodyRef}
        className={style.sheetBody}
        onScroll={syncTitleGone}
      >
        {isTask && (
          <div className={style.sheetEditor}>
            {editor}
            {editorTick}
          </div>
        )}
        {sheetSeriesCard}
        <div className="list-card shrink-0">
          {dateRow}
          {sheetAllDayRow}
          {durationRow}
          {/* A page of a series has its repeat rule in the card above. */}
          {!occurrence && sheetRepeatRow}
          {sheetReminderRow}
          <button
            type="button"
            className="list-row"
            disabled={!canPickParent}
            onClick={() => setMobileView("parent")}
          >
            <Folder className={rowIcon} aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t("calendar.parentPage", "Parent page")}
            </span>
            <span
              className={cn(
                style.sheetRowValue,
                "min-w-0 shrink truncate text-muted-foreground",
              )}
            >
              {currentParent?.title?.trim() ||
                (currentParent
                  ? t("common.untitled", "Untitled")
                  : (eventSpaceName ?? t("common.none", "None")))}
            </span>
            {canPickParent && (
              <span className="shrink-0 text-muted-foreground/60 material:hidden">
                <ChevronRight className="size-3.5 rtl:rotate-180" aria-hidden />
              </span>
            )}
          </button>
        </div>
        <div className="list-card shrink-0">
          {canOpenPage && (
            <Link to={`/page/${pageId}`} className="list-row">
              <ExternalLink className={rowIcon} aria-hidden />
              {t("page.openPage", "Open page")}
            </Link>
          )}
          <button
            type="button"
            className="list-row"
            disabled={!!convertBlockedReason}
            onClick={handleTaskToggle}
          >
            {/* Off, the icon and label fade; the reason stays readable. */}
            {isTask ? (
              <FileText
                className={cn(rowIcon, convertBlockedReason && "opacity-50")}
                aria-hidden
              />
            ) : (
              <ListTodo
                className={cn(rowIcon, convertBlockedReason && "opacity-50")}
                aria-hidden
              />
            )}
            <span className="flex min-w-0 flex-col">
              <span className={cn(convertBlockedReason && "opacity-50")}>
                {convertLabel}
              </span>
              {convertBlockedReason && (
                <span className="chrome-text-xs text-muted-foreground">
                  {convertBlockedReason}
                </span>
              )}
            </span>
          </button>
          {pageId && onDuplicate && (
            <button
              type="button"
              className="list-row"
              onClick={handleDuplicate}
            >
              <Copy className={rowIcon} aria-hidden />
              {t("calendar.duplicateEvent", "Duplicate page")}
            </button>
          )}
        </div>
        <div className="list-card shrink-0">
          <button
            type="button"
            className="list-row text-destructive"
            onClick={handleDelete}
            disabled={isDeleting}
          >
            <Archive className={rowIcon} aria-hidden />
            {t("calendar.archiveEvent", "Archive page")}
          </button>
        </div>
      </div>
    );

    // Over the hour grid the sheet opens half way. Elsewhere a task keeps the
    // sheet that leaves the editor's touches alone; a page's sheet is only
    // rows, so it is a drawer as tall as what is in it.
    if (isTask || overGrid) {
      return (
        <BottomSheet
          open={isActive}
          onOpenChange={(open) => {
            if (!open) handleClose();
          }}
          variant={overGrid ? "peek" : "sheet"}
          covered={drawerOver}
          className="p-0"
        >
          {top(
            <h2
              className={cn(
                style.sheetTitle,
                isDone && !pickingParent && style.sheetTitleDone,
                // The text card shows a task's title already.
                isTask && !pickingParent && !titleGone && style.sheetTitleAway,
              )}
            >
              {titleText}
            </h2>,
          )}
          {cards}
        </BottomSheet>
      );
    }

    return (
      <Drawer
        open={isActive}
        onOpenChange={(open) => {
          if (!open) handleClose();
        }}
      >
        <DrawerContent className={DRAWER_FIT_CONTENT}>
          {top(
            <DrawerTitle className={cn(style.sheetTitle, "truncate")}>
              {titleText}
            </DrawerTitle>,
          )}
          {cards}
        </DrawerContent>
      </Drawer>
    );
  }

  // "Mon, Dec 7 · 10:00": the day and the start, as the popover's date row
  // reads. The length has its own row under it.
  const startLabel = dateValue
    ? (() => {
        const wall = zonedWallDate(dateValue);
        const day = formatDatePreferred(wall, {
          weekday: "short",
          month: "short",
          day: "numeric",
        });
        const time = formatTimePreferred(wall, {
          hour: "numeric",
          minute: "2-digit",
        });
        return isAllDay ? day : `${day} · ${time}`;
      })()
    : t("calendar.noDate", "No date");

  // The popover's rows, top to bottom as drawn: when, how long, which space,
  // the parent page with its tags, then the two things to do with the page.
  const scheduleRows = (
    <>
      {seriesCard}
      <div className={style.previewPickRow}>
        <Calendar className={style.previewRowIcon} aria-hidden />
        <DateTimePicker
          variant="row"
          type={isAllDay ? "date" : "datetime"}
          label={startLabel}
          valueLabel=""
          value={dateValue}
          onChange={handleDateChange}
          timezone={tz}
          className={cn(style.previewRow, style.previewRowButton)}
        />
      </div>
      <label className={style.previewRow}>
        <Sun className={style.previewRowIcon} aria-hidden />
        <span className={style.previewRowText}>
          {t("calendar.allDay", "All day")}
        </span>
        <Switch
          checked={isAllDay}
          onCheckedChange={handleAllDayChange}
          size="sm"
        />
      </label>
      {!isAllDay && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(style.previewRow, style.previewRowButton)}
            >
              <Clock className={style.previewRowIcon} aria-hidden />
              <span className="sr-only">
                {t("calendar.duration", "Duration")}
              </span>
              <span className={style.previewRowText}>
                {formatDurationLabel(currentDuration, t)}
              </span>
              <ChevronsUpDown className={style.previewRowIcon} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 w-auto">
            <DropdownMenuRadioGroup
              value={formatDurationLabel(currentDuration, t)}
              onValueChange={handleDurationChange}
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
      {/* A page of a series has its repeat rule in the card above. */}
      {!occurrence && canRepeat && repeatStart && (
        <RepeatRow
          value={repeatValue}
          start={repeatStart}
          timezone={tz}
          onChange={handleRepeatChange}
          className={cn(style.previewRow, style.previewSelectRow)}
          iconClassName={style.previewRowIcon}
        />
      )}
      {!showReminder ? null : isDraft ? (
        <DraftReminderRow
          chosen={draftReminder}
          onChosenChange={handleDraftReminderChange}
          allDay={isAllDay}
          className={cn(style.previewRow, style.previewSelectRow)}
          iconClassName={style.previewRowIcon}
        />
      ) : (
        <ReminderRow
          ownerId={reminderOwnerId!}
          onPick={handleLaterReminder}
          allDay={isAllDay}
          className={cn(style.previewRow, style.previewSelectRow)}
          iconClassName={style.previewRowIcon}
        />
      )}
      {spaceRow}
      {renderParentPicker(14)}
      {taskEventRow}
      {canOpenPage && (
        <Link
          to={`/page/${pageId}`}
          className={cn(style.previewRow, style.previewRowButton)}
        >
          <ExternalLink className={style.previewRowIcon} aria-hidden />
          <span className={style.previewRowText}>
            {t("page.openPage", "Open page")}
          </span>
        </Link>
      )}
    </>
  );

  // Desktop body: a draft leads with its title field — the popover's primary
  // input — above the schedule rows, with the footer pinned to the bottom.
  // The middle scrolls because the drill-down parent rows grow vertically.
  // An existing event keeps the page body below the schedule rows.
  const desktopBody = isDraft ? (
    <>
      <div className={cn(style.previewRows, style.previewDraftScroll)}>
        <div className={style.previewDraftTitleArea}>{editor}</div>
        {scheduleRows}
      </div>
      {draftFooter}
    </>
  ) : notesElsewhere ? (
    <div className={cn(style.previewRows, style.previewDraftScroll)}>
      {scheduleRows}
    </div>
  ) : (
    <>
      <div className={style.previewRows}>{scheduleRows}</div>
      <div className={style.previewEditorArea}>{editor}</div>
    </>
  );

  // Sidebar mode - portal into the left sidebar
  if (sidebarMode && panelRef.current) {
    return createPortal(
      <AnimatePresence>
        {isActive && (
          <motion.div
            ref={popoverRef}
            className={style.previewSidebarContent}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <div
              className={style.previewPopoverHeader}
              onPointerDown={handleDragPointerDown}
            >
              <GripVertical
                size={16}
                className={style.previewGripIcon}
                aria-hidden
              />
              <div className={style.previewHeaderActions}>
                {doneBox && (
                  <span className={style.previewHeaderTick}>{doneBox}</span>
                )}
                {duplicateButton}
                {pageId && (
                  <button
                    type="button"
                    className={style.previewDeleteIconBtn}
                    onClick={handleDelete}
                    disabled={isDeleting}
                    aria-label={t("calendar.archiveEvent", "Archive page")}
                    title={t("calendar.archiveEvent", "Archive page")}
                  >
                    <Archive size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className={style.previewCloseBtn}
                  onClick={handleClose}
                  aria-label={t("editor.closePreview", "Close preview")}
                  title={t("editor.closePreview", "Close preview")}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            {desktopBody}
          </motion.div>
        )}
      </AnimatePresence>,
      panelRef.current,
    );
  }

  // Popover mode
  return (
    <>
      {showSnapZone && (
        <div
          className={style.snapZoneIndicator}
          style={{ width: snapZoneWidth }}
        />
      )}
      <AnimatePresence>
        {isActive && (
          <motion.div
            ref={popoverRef}
            className={style.previewPopover}
            style={{
              top: currentPos.top,
              left: currentPos.left,
              width: currentSize.width,
              // A popover that is only rows (a new page's, or one whose
              // notes are open beside the agenda) is as tall as they are, up
              // to the size it would otherwise have.
              height: isDraft || notesElsewhere ? "auto" : currentSize.height,
              maxHeight:
                isDraft || notesElsewhere ? currentSize.height : undefined,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            <div
              className={style.previewPopoverHeader}
              onPointerDown={handleDragPointerDown}
            >
              <GripVertical
                size={16}
                className={style.previewGripIcon}
                aria-hidden
              />
              <div className={style.previewHeaderActions}>
                {doneBox && (
                  <span className={style.previewHeaderTick}>{doneBox}</span>
                )}
                {duplicateButton}
                {pageId && (
                  <button
                    type="button"
                    className={style.previewDeleteIconBtn}
                    onClick={handleDelete}
                    disabled={isDeleting}
                    aria-label={t("calendar.archiveEvent", "Archive page")}
                    title={t("calendar.archiveEvent", "Archive page")}
                  >
                    <Archive size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className={style.previewCloseBtn}
                  onClick={handleClose}
                  aria-label={t("editor.closePreview", "Close preview")}
                  title={t("editor.closePreview", "Close preview")}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            {desktopBody}
            <div
              className={style.previewCornerTL}
              onPointerDown={(e) =>
                handleResizePointerDown(e, "both", !isRtl, true)
              }
            />
            <div
              className={style.previewCornerTR}
              onPointerDown={(e) =>
                handleResizePointerDown(e, "both", isRtl, true)
              }
            />
            <div
              className={style.previewCornerBL}
              onPointerDown={(e) => handleResizePointerDown(e, "both", !isRtl)}
            />
            <div
              className={style.previewCornerBR}
              onPointerDown={(e) => handleResizePointerDown(e, "both", isRtl)}
            />
            <div
              className={style.previewResizeBarTop}
              onPointerDown={(e) =>
                handleResizePointerDown(e, "y", false, true)
              }
            />
            <div
              className={style.previewResizeBarBottom}
              onPointerDown={(e) => handleResizePointerDown(e, "y")}
            />
            <div
              className={style.previewResizeBarLeft}
              onPointerDown={(e) => handleResizePointerDown(e, "x", !isRtl)}
            />
            <div
              className={style.previewResizeBarRight}
              onPointerDown={(e) => handleResizePointerDown(e, "x", isRtl)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
