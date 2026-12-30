import {
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
} from "react";
import { TopActionBarPortal } from "../../layout/TopActionBarSlot";
import { useBlocker, useLocation } from "react-router-dom";
import { useConfirmation } from "@/app/components/ConfirmationDialog";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { useSpaces } from "../../contexts/SpaceContext";
import useLocalStorage from "../../hooks/useLocalStorage";
import useMobileLayout from "../../hooks/useMobileLayout";
import usePhoneLook from "../../hooks/usePhoneLook";
import useSidebar from "../../hooks/useSidebar";
import type { Block } from "@tasfer/editor";
import { deriveTitles, findTitleBlock } from "@/lib/pageTitle";
import { getResolvedTimezone } from "@/lib/dateTimePreferences";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import { useOwnPrefsStore } from "@/app/contexts/OwnPrefsContext";
import { reminderPrefKey, type ReminderSetting } from "@/reminders/reminders";
import { getPlatform } from "@/platform";
import {
  useGetCalendarPages,
  useCreatePage,
  useDeletePage,
  useRestorePage,
  useUpdatePage,
  updatePage as updatePageApi,
  updateOccurrence,
  type ICalendarPage,
  type IPage,
} from "../../api/pages.api";
import { useToast, useToastBesideCornerButton } from "../../components/Toast";
import { useScopeToast } from "./useScopeToast";
import { useCalendarUndo, type CalendarUndoEntry } from "./useCalendarUndo";
import { isOccurrence, useOccurrenceActions } from "./useOccurrenceActions";
import { occurrenceKey } from "@/platform/recurrence";
import {
  DEFAULT_HOUR_HEIGHT,
  TOTAL_HOURS,
  SNAP_MINUTES,
  KEYBOARD_CREATE_START_MINUTES,
  KEYBOARD_CREATE_MINUTES,
  minCreateMinutes,
  clampHourHeight,
  hourLabelStep,
  formatHour,
  formatDate,
  formatTime,
  formatGutterTime,
  formatTimeRange,
  isSameDay,
  getDayRange,
  getWeekRange,
  getWeekDays,
  getWeekNumber,
  OPEN_DAY_GROW,
  pxToMinutes,
  MIN_DRAG_MINUTES,
  edgeScrollSpeed,
  resizeEvent,
  snapStartMin,
  pageStartMinOnDay,
  clipToDay,
  clampDragStartMin,
  eventDayKeys,
  dayKey,
  layoutCalendarIntervals,
  getEventLaneInsets,
  type CalendarEventLayout,
  type ResizeEdge,
  shortDayName,
  narrowDayName,
  formatMonthShort,
  formatMonthLong,
  wallDateToUtcIso,
  zonedWallDate,
  wallMsToInstantMs,
  allDayStartIso,
  MINUTES_PER_DAY,
  wallNow,
  AGENDA_MAX_READ_DAYS,
  AGENDA_READ_DAYS,
  buildAgenda,
  trimAgenda,
  type ViewMode,
} from "./utils";
import { triggerHaptic } from "@/platform/bridge";
import { playFeedback } from "@/lib/feedback";
import { PEEK_SHEET_FRACTION } from "@/components/ui/bottom-sheet";
import { EventCard } from "./EventCard";
import { AgendaView } from "./AgendaView";
import { AllDayRow } from "./AllDayRow";
import { HeaderDatePicker } from "./HeaderDatePicker";
import { EventPreview, type ScheduleFields } from "./EventPreview";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DateTimePickerOverlay } from "@/components/datetimepickers/DateTimePickerOverlay";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  SquarePen,
} from "lucide-react";
import { DateTime } from "luxon";
import { useEventLink, useNewEventLink } from "./useEventLink";
import style from "./CalendarPage.module.css";
import clsx from "clsx";

// ── Draft event (temporary, not yet saved) ──

export interface DraftEvent {
  /** New for every draft, so one that replaces another starts from empty. */
  id: number;
  scheduledAt: string;
  duration: number;
  /** Sits in the all-day row; `scheduledAt` is the start of its day. */
  allDay?: boolean;
  /** Its time was changed after it was created, in the form or on the grid. */
  changed?: boolean;
}

/** How far a press on the grid travels before it is a drag, as far as an
    event has to be pulled before it moves. */
const GRID_DRAG_PX = 5;

/** How close two gutter times can sit before they run into each other. */
const DRAG_TIME_CLEARANCE_PX = 16;

// ── Create-drag state ──

interface CreateDragState {
  startMinutes: number;
  endMinutes: number;
  date: Date;
}

// ── Pinch-zoom state ──

interface PinchState {
  startDistance: number;
  startHourHeight: number;
  /** Grid time under the initial pinch midpoint; stays put while zooming. */
  anchorHours: number;
  /** Scroll-content offset of hour 0, unaffected by the hour scale. */
  gridOffset: number;
}

/** A zoom step to be re-anchored against the timeline's scroll position. */
interface ZoomAnchor {
  anchorHours: number;
  gridOffset: number;
  viewportY: number;
}

// ── Resize state ──

interface ResizeState {
  pageId: string;
  edge: ResizeEdge;
  /** The day of the piece whose edge is dragged. */
  day: Date;
  originalDuration: number;
  // Minutes from the start of `day`; negative for the piece of an event that
  // started the day before.
  originalStartMin: number;
  startY: number;
  startScrollTop: number;
}

type ResizeTimes = ReturnType<typeof resizeEvent>;

/** The instant `minutes` after the start of a wall day. */
function minutesOnDayToIso(day: Date, minutes: number): string {
  const date = new Date(day);
  date.setHours(0, minutes, 0, 0);
  return wallDateToUtcIso(date);
}

/** Room kept around the open event above its sheet: half a handle and air. */
const REVEAL_MARGIN_PX = 24;
/** …and above one too long to fit, to pull its start up without scrolling. */
const REVEAL_LONG_TOP_PX = 56;

// ── Main component ──

export default function CalendarPage() {
  const { t } = useTranslation();
  // Re-render when this person changes a date or time setting on any device.
  const { showWeekNumbers } = useDateTimePrefs();
  const isRtl = i18next.dir() === "rtl";
  const { getConfirmation } = useConfirmation();
  const { isMobile } = useMobileLayout();
  const { closeDrawer, setDrawerGuard } = useSidebar();
  const { firstSpaceId } = useSpaces();
  const timelineRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [selectedDate, setSelectedDate] = useState(() => wallNow());
  const [viewMode, setViewMode] = useLocalStorage<ViewMode>(
    "calendar-view",
    "day",
  );
  const [sidebarMode, setSidebarMode] = useLocalStorage<boolean>(
    "calendar-preview-sidebar",
    false,
  );
  // How far the agenda has been opened: 1 at first, one more per "Show more".
  const [agendaSteps, setAgendaSteps] = useState(1);
  // How many days ahead the agenda has read, and how many entries the read
  // before this one found (see where `agenda` is built).
  const [agendaRead, setAgendaRead] = useState<{
    days: number;
    lastCount: number | null;
  }>({ days: AGENDA_READ_DAYS, lastCount: null });

  // ── Zoomable hour scale ──
  //
  // `hourHeight` drives layout and changes every frame of a pinch, so it lives
  // in plain state; the stored copy is only read at mount and written once a
  // gesture settles, keeping localStorage out of the gesture's hot path.
  const [storedHourHeight, setStoredHourHeight] = useLocalStorage<number>(
    "calendar-hour-height",
    DEFAULT_HOUR_HEIGHT,
  );
  const [hourHeight, setHourHeight] = useState(() =>
    clampHourHeight(storedHourHeight ?? DEFAULT_HOUR_HEIGHT),
  );
  // Event handlers read the scale through a ref so registering them doesn't
  // depend on the current zoom.
  const hourHeightRef = useRef(hourHeight);
  hourHeightRef.current = hourHeight;
  const pinchRef = useRef<PinchState | null>(null);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const zoomPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const labelStep = hourLabelStep(hourHeight);

  const [today, setToday] = useState(() => wallNow());
  const isToday = isSameDay(selectedDate, today);

  const [miniCalOpen, setMiniCalOpen] = useState(false);

  const tz = getResolvedTimezone();

  // Overlay state derived from selectedDate
  const [overlayYear, setOverlayYear] = useState(() =>
    String(selectedDate.getFullYear()).padStart(4, "0"),
  );
  const [overlayMonth, setOverlayMonth] = useState(() =>
    String(selectedDate.getMonth() + 1).padStart(2, "0"),
  );
  const [overlayDay, setOverlayDay] = useState(() =>
    String(selectedDate.getDate()).padStart(2, "0"),
  );

  // Sync overlay state when selectedDate changes
  useEffect(() => {
    setOverlayYear(String(selectedDate.getFullYear()).padStart(4, "0"));
    setOverlayMonth(String(selectedDate.getMonth() + 1).padStart(2, "0"));
    setOverlayDay(String(selectedDate.getDate()).padStart(2, "0"));
  }, [selectedDate]);

  // When overlay day is picked, update selectedDate
  const overlayValue = useMemo(() => {
    const y = parseInt(overlayYear);
    const m = parseInt(overlayMonth);
    const d = parseInt(overlayDay);
    if (!y || !m || !d) return null;
    return DateTime.fromObject(
      { year: y, month: m, day: d },
      { zone: tz },
    ).toISODate();
  }, [overlayYear, overlayMonth, overlayDay, tz]);

  const prevOverlayValue = useRef(overlayValue);

  // ── Event preview ──
  const previewJustClosedRef = useRef(false);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  const [previewAnchor, setPreviewAnchor] = useState<DOMRect | null>(null);
  const [draftEvent, setDraftEvent] = useState<DraftEvent | null>(null);
  // The agenda has an entry's page open beside its list (a wide window), so
  // the preview shows only the entry's rows.
  const [agendaSplit, setAgendaSplit] = useState(false);
  // Phone: the new-page button holds the bottom end corner, so other bottom
  // chrome (the tags in BottomToolDock, Material's snackbar) stacks above it,
  // the way it does above the editor's bottom bar. Apple: 48px sitting 28px
  // up. Material: 56px sitting 16px up. The safe area is added by readers.
  const newPageButtonShown = isMobile && !previewPageId && !draftEvent;
  const materialLook = usePhoneLook() === "material";
  useEffect(() => {
    if (!newPageButtonShown) return;
    const root = document.documentElement;
    root.style.setProperty(
      "--editor-bottom-bar-height",
      materialLook ? "72px" : "76px",
    );
    return () => {
      root.style.removeProperty("--editor-bottom-bar-height");
    };
  }, [newPageButtonShown, materialLook]);
  // Apple look: a toast does not stack, it takes the row beside the button,
  // ending 10px before it. A Material snackbar stays above the FAB.
  useToastBesideCornerButton(
    newPageButtonShown && !materialLook
      ? "28px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))"
      : null,
    "74px",
  );

  const nextDraftIdRef = useRef(1);
  // Whether anything has been filled in on the open draft: a title, or any
  // other field. Lifted from EventPreview so we can guard navigation away from
  // an in-progress draft (Google-Calendar style).
  const [draftHasContent, setDraftHasContent] = useState(false);
  // The gesture that creates a draft is free to throw away. Anything done to it
  // afterwards, moving or resizing its card included, is work worth asking about.
  const draftIsDirty = draftHasContent || !!draftEvent?.changed;
  const changeDraft = useCallback(
    (change: Partial<Pick<DraftEvent, "scheduledAt" | "duration" | "allDay">>) =>
      setDraftEvent((prev) =>
        prev ? { ...prev, ...change, changed: true } : prev,
      ),
    [],
  );
  // Set synchronously while a draft is being committed so the discard guards
  // (in-page + route) don't fire during the create → onSuccess window.
  const savingDraftRef = useRef(false);
  const queryClient = useQueryClient();
  const ownPrefs = useOwnPrefsStore();

  // Tear down the preview without asking. Only for after the question has been
  // answered; everything else goes through `handlePreviewClose`.
  const closePreviewNow = useCallback(() => {
    setPreviewPageId(null);
    setPreviewAnchor(null);
    setDraftEvent(null);
    setDraftHasContent(false);
    previewJustClosedRef.current = true;
    requestAnimationFrame(() => {
      previewJustClosedRef.current = false;
    });
  }, []);

  const confirmDiscard = useCallback(
    () =>
      getConfirmation({
        title: t("calendar.discardDraftTitle", "Discard this page?"),
        description: t(
          "calendar.discardDraftBody",
          "You've started creating this page. Discard it?",
        ),
        cancelText: t("calendar.keepEditing", "Keep editing"),
        confirmText: t("common.discard", "Discard"),
      }),
    [getConfirmation, t],
  );

  // Show the discard confirmation before running `proceed` when a draft with
  // work in it is open; drop an untouched one silently; pass through when there's no draft
  // (or one is being saved). `onCancel` runs when the user keeps editing — used
  // by navigations that need to visually revert (swipe snap-back, mini-cal).
  // Used to gate all in-page navigation.
  const guardDiscard = useCallback(
    (proceed: () => void, onCancel?: () => void) => {
      if (!draftEvent || savingDraftRef.current) {
        proceed();
        return;
      }
      if (!draftIsDirty) {
        setDraftEvent(null);
        setPreviewAnchor(null);
        proceed();
        return;
      }
      void confirmDiscard().then((confirmed) => {
        if (confirmed) {
          setDraftEvent(null);
          setPreviewAnchor(null);
          setDraftHasContent(false);
          proceed();
        } else {
          onCancel?.();
        }
      });
    },
    [draftEvent, draftIsDirty, confirmDiscard],
  );

  // The single close sink for the preview. Every dismissal the preview exposes
  // (Escape, click-outside, Cancel and the X buttons, the mobile sheet's
  // swipe-down) funnels here, so the discard confirmation is structural instead
  // of wired per affordance — a new dismissal path can't silently drop a draft.
  const handlePreviewClose = useCallback(() => {
    guardDiscard(closePreviewNow);
  }, [guardDiscard, closePreviewNow]);

  // A clicked reminder lands here: go to the event's day and open it.
  useEventLink((entryId, day) => {
    guardDiscard(() => {
      setSelectedDate(day);
      setPreviewPageId(entryId);
      setPreviewAnchor(null);
    });
  });

  // Apply a mini-calendar date pick, guarding an in-progress draft. On cancel,
  // revert the overlay fields back to the current selection so the picker
  // doesn't reflect the rejected date and doesn't re-trigger this effect.
  useEffect(() => {
    if (overlayValue && overlayValue !== prevOverlayValue.current) {
      const target = overlayValue;
      prevOverlayValue.current = target;
      guardDiscard(
        () => {
          // Parse as a wall date: the picked Y/M/D are display-zone components.
          setSelectedDate(DateTime.fromISO(target).toJSDate());
          setMiniCalOpen(false);
        },
        () => {
          // Match how `overlayValue` is derived so the recomputed value equals
          // this and the effect's guard sees no change.
          const revertISO = DateTime.fromObject(
            {
              year: selectedDate.getFullYear(),
              month: selectedDate.getMonth() + 1,
              day: selectedDate.getDate(),
            },
            { zone: tz },
          ).toISODate();
          prevOverlayValue.current = revertISO;
          setOverlayYear(String(selectedDate.getFullYear()).padStart(4, "0"));
          setOverlayMonth(String(selectedDate.getMonth() + 1).padStart(2, "0"));
          setOverlayDay(String(selectedDate.getDate()).padStart(2, "0"));
          setMiniCalOpen(false);
        },
      );
    } else {
      prevOverlayValue.current = overlayValue;
    }
  }, [overlayValue, tz, guardDiscard, selectedDate]);

  // Guard route navigation away from the calendar (link clicks, back/forward,
  // navigate()) while a draft with work in it is open, using the same discard
  // dialog as the in-page guards so the copy is consistent.
  const routeBlocker = useBlocker(draftIsDirty && !savingDraftRef.current);
  useEffect(() => {
    if (routeBlocker.state !== "blocked") return;
    void confirmDiscard().then((confirmed) => {
      if (!confirmed) {
        routeBlocker.reset();
        // On a phone the link was tapped in the drawer, which covers the draft.
        closeDrawer();
        return;
      }
      // A link can lead back to the calendar (a clicked reminder), which keeps
      // this page mounted: drop the draft here or it would ask a second time.
      closePreviewNow();
      routeBlocker.proceed();
    });
  }, [routeBlocker, confirmDiscard, closePreviewNow, closeDrawer]);

  // On a phone the sidebar covers the whole page, so opening it leaves the draft
  // like any navigation does. An untouched one is not asked about; it waits
  // under the drawer.
  useEffect(() => {
    if (!isMobile || !draftIsDirty) return;
    setDrawerGuard(async () => {
      if (savingDraftRef.current) return true;
      const confirmed = await confirmDiscard();
      if (confirmed) closePreviewNow();
      return confirmed;
    });
    return () => setDrawerGuard(null);
  }, [isMobile, draftIsDirty, confirmDiscard, closePreviewNow, setDrawerGuard]);

  const handleEventClick = useCallback(
    (pageId: string, rect: DOMRect) => {
      if (pageId === "__draft__") {
        // Draft event clicked - just set anchor for positioning
        setPreviewAnchor(rect);
        return;
      }
      // Opening another event replaces the draft, so confirm first.
      guardDiscard(() => {
        setDraftEvent(null);
        setPreviewPageId(pageId);
        setPreviewAnchor(rect);
      });
    },
    [guardDiscard],
  );

  // Compute adjacent dates for swipe panels
  const prevDate = useMemo(() => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + (viewMode === "week" ? -7 : -1));
    return d;
  }, [selectedDate, viewMode]);

  const nextDate = useMemo(() => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + (viewMode === "week" ? 7 : 1));
    return d;
  }, [selectedDate, viewMode]);

  // Compute query range covering prev + current + next for swipe panels.
  // Ranges are wall-date epochs; the query wants real instants.
  const { start, end } = useMemo(() => {
    if (viewMode === "agenda") {
      // From yesterday, so what began before midnight and still runs is read
      // too; the agenda itself leaves out what has ended.
      const from = new Date(today);
      from.setHours(0, 0, 0, 0);
      from.setDate(from.getDate() - 1);
      const to = new Date(today);
      to.setHours(0, 0, 0, 0);
      // Well past the days on show, so a quiet month can fill up from
      // further ahead, and "Show more" is only offered when something is left.
      to.setDate(to.getDate() + agendaRead.days);
      return {
        start: wallMsToInstantMs(from.getTime()),
        end: wallMsToInstantMs(to.getTime()),
      };
    }
    const prevRange =
      viewMode === "week" ? getWeekRange(prevDate) : getDayRange(prevDate);
    const nextRange =
      viewMode === "week" ? getWeekRange(nextDate) : getDayRange(nextDate);
    // The phone's day view shows the whole week in its strip, with a dot under
    // each day that has something on it, so it reads the week as well.
    const stripRange =
      viewMode === "day" && isMobile ? getWeekRange(selectedDate) : null;
    return {
      start: wallMsToInstantMs(
        stripRange
          ? Math.min(prevRange.start, stripRange.start)
          : prevRange.start,
      ),
      end: wallMsToInstantMs(
        stripRange ? Math.max(nextRange.end, stripRange.end) : nextRange.end,
      ),
    };
  }, [prevDate, nextDate, viewMode, isMobile, selectedDate, today, agendaRead.days]);

  // The agenda always starts from now, so a page made there ("c", the phone's
  // new-page button) lands on today, not on a day left open in another view.
  useEffect(() => {
    if (viewMode === "agenda") {
      setSelectedDate((prev) => (isSameDay(prev, wallNow()) ? prev : wallNow()));
    }
  }, [viewMode]);

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const selectedDays = useMemo(() => [selectedDate], [selectedDate]);
  // The week opens its selected day wider than the rest. A phone's columns are
  // too narrow to give any width away, so there every day stays the same.
  const openDayIndex = isMobile
    ? -1
    : weekDays.findIndex((day) => isSameDay(day, selectedDate));
  const prevWeekDays = useMemo(() => getWeekDays(prevDate), [prevDate]);
  const nextWeekDays = useMemo(() => getWeekDays(nextDate), [nextDate]);

  // The agenda keeps its list while it reads further ahead, so the list does
  // not empty and lose its place.
  const { data: pages, isPlaceholderData } = useGetCalendarPages(start, end, {
    keepPrevious: viewMode === "agenda",
  });

  // Calendar entries are keyed by entry id, which for an occurrence of a
  // repeating event is not a page id (see PageCalendarItem.id). Everything that
  // acts on an entry looks it up here first.
  const findEntry = useCallback(
    (id: string) => pages?.find((p) => p.id === id),
    [pages],
  );
  // The previewed entry, kept while it scrolls out of the loaded range so the
  // open preview doesn't lose track of which occurrence it shows.
  const previewEntryRef = useRef<ICalendarPage | null>(null);
  // Where a change to its whole series sent the previewed occurrence.
  const previewMovedRef = useRef<{
    fromId: string;
    seriesId: string;
    occurrenceStart: string;
  } | null>(null);
  const foundPreviewEntry = useMemo(() => {
    if (!previewPageId || !pages) return undefined;
    const exact = pages.find((p) => p.id === previewPageId);
    if (exact) return exact;
    // The entry can change id under an open preview. Follow it:
    const last =
      previewEntryRef.current?.id === previewPageId
        ? previewEntryRef.current
        : null;
    const moved =
      previewMovedRef.current?.fromId === previewPageId
        ? previewMovedRef.current
        : null;
    return (
      // - the same occurrence, after its series moved or was split;
      (moved
        ? pages.find(
            (p) =>
              p.seriesId === moved.seriesId &&
              !!p.occurrenceStart &&
              occurrenceKey(p.occurrenceStart) === moved.occurrenceStart,
          )
        : undefined) ??
      // - the same, when the series it was split into no longer repeats;
      (moved ? pages.find((p) => p.id === moved.seriesId) : undefined) ??
      // - the same occurrence, now under its own notes page's id;
      (last?.seriesId
        ? pages.find(
            (p) =>
              p.seriesId === last.seriesId &&
              p.occurrenceStart === last.occurrenceStart,
          )
        : undefined) ??
      // - a series set back to "does not repeat", now one plain event;
      (last?.seriesId
        ? pages.find((p) => p.id === last.seriesId)
        : undefined) ??
      // - a plain event that now repeats, as its first occurrence.
      pages.find(
        (p) =>
          p.seriesId === previewPageId && p.occurrenceStart === p.seriesStart,
      )
    );
  }, [pages, previewPageId]);
  if (foundPreviewEntry) previewEntryRef.current = foundPreviewEntry;
  const previewEntry =
    foundPreviewEntry ??
    (previewEntryRef.current?.id === previewPageId
      ? previewEntryRef.current
      : null);
  useEffect(() => {
    if (foundPreviewEntry && foundPreviewEntry.id !== previewPageId) {
      setPreviewPageId(foundPreviewEntry.id);
    }
  }, [foundPreviewEntry, previewPageId]);

  // ── Phone: the open event on the grid behind its half-open sheet ──
  // Whether the open preview stands over the hour grid. Decided when it opens
  // and kept, so a switch to all day doesn't swap the sheet under the finger,
  // and kept once closed, so the sheet leaves as it came.
  const overGridRef = useRef<{ id: string | null; overGrid: boolean }>({
    id: null,
    overGrid: true,
  });
  if (draftEvent) {
    overGridRef.current = { id: "__draft__", overGrid: true };
  } else if (!previewPageId) {
    overGridRef.current.id = null;
  } else if (previewEntry && overGridRef.current.id !== previewPageId) {
    overGridRef.current = {
      id: previewPageId,
      overGrid: viewMode !== "agenda" && !previewEntry.allDay,
    };
  }
  const previewOverGrid = isMobile && overGridRef.current.overGrid;
  const gridUnderSheet = previewOverGrid && !!(draftEvent || previewPageId);
  const gridUnderSheetRef = useRef(gridUnderSheet);
  gridUnderSheetRef.current = gridUnderSheet;

  // The stretch of the timeline you can see: under the week's sticky header,
  // and above the sheet while one is half open over it.
  const getVisibleTimeline = useCallback((timeline: HTMLElement) => {
    const rect = timeline.getBoundingClientRect();
    if (!gridUnderSheetRef.current) return { top: rect.top, bottom: rect.bottom };
    const header = timeline.querySelector(`.${style.weekHeaderSticky}`);
    return {
      top: rect.top + (header?.getBoundingClientRect().height ?? 0),
      bottom: Math.min(
        rect.bottom,
        window.innerHeight * (1 - PEEK_SHEET_FRACTION),
      ),
    };
  }, []);

  // Set while the shown day changes to follow the open event, as opposed to
  // the person leaving for another day.
  const followingPreviewRef = useRef(false);
  const followPreview = useCallback(
    (scheduledAt: string) => {
      if (!isMobile || viewMode === "agenda") return;
      const day = zonedWallDate(scheduledAt);
      const shown = viewMode === "week" ? weekDays : selectedDays;
      if (shown.some((d) => isSameDay(d, day))) return;
      day.setHours(0, 0, 0, 0);
      followingPreviewRef.current = true;
      setSelectedDate(day);
    },
    [isMobile, viewMode, weekDays, selectedDays],
  );

  // Going to another day or view leaves the open event behind: its sheet
  // closes, as the desktop popover does on a click elsewhere. Read by its key:
  // the same day is set again when the header's date picker catches up.
  const selectedDayKey = dayKey(selectedDate);
  useEffect(() => {
    const following = followingPreviewRef.current;
    followingPreviewRef.current = false;
    if (following || !isMobile || !previewEntry || dragActiveRef.current) return;
    const days = eventDayKeys(
      previewEntry.scheduledAt,
      previewEntry.duration || 60,
    );
    const shown = viewMode === "week" ? weekDays : selectedDays;
    if (
      viewMode === "agenda" ||
      !shown.some((day) => days.includes(dayKey(day)))
    ) {
      closePreviewNow();
    }
    // Only a change of what is shown closes it, not a change of the event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDayKey, viewMode]);

  // Bring the open event into the part of the grid above the sheet: all of it
  // when it opens, and back into view when an edit moved it out.
  const openId = draftEvent ? "__draft__" : (previewEntry?.id ?? null);
  const openStart = draftEvent?.scheduledAt ?? previewEntry?.scheduledAt;
  const openDuration = draftEvent?.duration ?? previewEntry?.duration;
  const revealedRef = useRef<string | null>(null);
  const followedRef = useRef<{ id: string; start: string } | null>(null);
  useEffect(() => {
    if (!gridUnderSheet || !openId || !openStart) {
      revealedRef.current = null;
      followedRef.current = null;
      return;
    }
    const before = followedRef.current;
    followedRef.current = { id: openId, start: openStart };
    if (before?.id === openId && before.start !== openStart) {
      followPreview(openStart);
    }
    const frame = requestAnimationFrame(() => {
      const timeline = timelineRef.current;
      const card = timeline?.querySelector("[data-open-card]");
      if (!timeline || !card) return;
      const view = `${openId} ${viewMode} ${selectedDayKey}`;
      const opening = revealedRef.current !== view;
      revealedRef.current = view;
      const visible = getVisibleTimeline(timeline);
      const { top, bottom, height } = card.getBoundingClientRect();
      const room = visible.bottom - visible.top;
      if (opening) {
        if (
          top >= visible.top + REVEAL_MARGIN_PX &&
          bottom <= visible.bottom - REVEAL_MARGIN_PX
        ) {
          return;
        }
      } else {
        const shown =
          Math.min(bottom, visible.bottom) - Math.max(top, visible.top);
        if (shown >= Math.min(height, 44)) return;
      }
      // A little of the hours before it when it fits; a long event starts near
      // the top instead.
      const offset = Math.max(
        height > room ? REVEAL_LONG_TOP_PX : REVEAL_MARGIN_PX,
        Math.min(72, room - height - REVEAL_MARGIN_PX),
      );
      timeline.scrollTo({
        top: Math.max(0, timeline.scrollTop + top - visible.top - offset),
        behavior: "smooth",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    gridUnderSheet,
    openId,
    openStart,
    openDuration,
    viewMode,
    selectedDate,
    selectedDayKey,
    followPreview,
    getVisibleTimeline,
  ]);

  // Phone: a tap beside the open event closes its half-open sheet, as a tap on
  // the dimmed page closes a tall one. A new page stays: it would be lost. The
  // press has to start on the grid too: a tap that closed a menu of the sheet
  // can end there.
  const gridPressRef = useRef(false);
  const isBesideEvents = (e: React.SyntheticEvent) => {
    const target = e.target as Element;
    return (
      e.currentTarget.contains(target) &&
      !target.closest(
        `.${style.eventCard}, .${style.edgeHandle}, .${style.weekHeaderSticky}`,
      )
    );
  };
  function handleTimelinePress(e: React.PointerEvent) {
    gridPressRef.current = isBesideEvents(e);
  }
  function handleTimelineTap(e: React.MouseEvent) {
    const pressed = gridPressRef.current;
    gridPressRef.current = false;
    if (!pressed || !gridUnderSheet || draftEvent || !isBesideEvents(e)) return;
    handlePreviewClose();
  }
  const timelineProps = {
    ref: timelineRef,
    onPointerDown: handleTimelinePress,
    onClick: handleTimelineTap,
    // Room to scroll the last hours up above the sheet.
    style: gridUnderSheet
      ? { paddingBottom: `${PEEK_SHEET_FRACTION * 100}dvh`, transition: "none" }
      : undefined,
  };

  // ── Undo / redo for calendar-level edits ──
  // Only what the calendar itself does to a page: moves, resizes, creations,
  // duplications, archives, reschedules. Body text typed inside an event's
  // preview stays with the editor's own CRDT undo stack.
  const {
    record: pushUndo,
    undo: popUndo,
    redo: popRedo,
    undoEntry,
    drop: dropUndo,
  } = useCalendarUndo();
  const { toast } = useToast();
  const { offer: offerScope, dismiss: dismissScopeOffer } = useScopeToast({
    record: pushUndo,
    drop: dropUndo,
    undoEntry,
  });
  // A newer change takes away the offer to widen the last one.
  const recordUndo = useCallback(
    (entry: CalendarUndoEntry) => {
      dismissScopeOffer();
      pushUndo(entry);
    },
    [dismissScopeOffer, pushUndo],
  );

  const {
    reschedule: rescheduleOccurrence,
    archive: archiveOccurrence,
    leave: leaveSeries,
    rejoin: rejoinSeries,
    splitFrom: splitSeriesFrom,
  } = useOccurrenceActions({
    recordUndo,
    onAlone: offerScope,
    // Going back drops what the page had of its own, so the way back out is
    // offered at once. The button undoes this, not whatever was done after.
    onRejoined: (entry, hadNotes) => {
      toast({
        message: hadNotes
          ? t(
              "calendar.undo.backInSeriesNotes",
              "Back in its series. Its own notes moved to the Timeline.",
            )
          : t("calendar.undo.backInSeries", "Back in its series"),
        duration: 6000,
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => void undoEntry(entry),
        },
      });
    },
    onArchived: (entry) => {
      if (previewEntry?.seriesId && previewEntry.seriesId === entry.seriesId) {
        closePreviewNow();
      }
    },
    // Through the ref: an undo calls this long after it was made.
    onOccurrenceMoved: (from, to) => {
      const open = previewEntryRef.current;
      if (
        isOccurrence(open) &&
        open.seriesId === from.seriesId &&
        occurrenceKey(open.occurrenceStart) === from.occurrenceStart
      ) {
        previewMovedRef.current = { fromId: open.id, ...to };
      }
    },
  });

  const { mutate: deletePage } = useDeletePage({
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.removeQueries({ queryKey: ["page", variables.id] });
      if (previewPageId === variables.id) closePreviewNow();
    },
  });

  const { mutate: restorePage } = useRestorePage({
    onSuccess: () => {
      // useRestorePage already refreshes the page and archive lists; the
      // calendar's own range query is not one of them.
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
    },
  });

  // Archiving is a soft delete, so restore is its exact inverse. It is also why
  // undoing a creation archives the new page rather than erasing it — the
  // engine has no hard delete — which leaves the undone event sitting in the
  // Archive, recoverable, rather than gone.
  const recordArchiveUndo = useCallback(
    (pageId: string, options?: { askedFirst?: boolean }) => {
      const entry: CalendarUndoEntry = {
        undoMessage: t(
          "calendar.undo.archiveUndone",
          "Page restored from the Timeline",
        ),
        redoMessage: t("calendar.undo.archiveRedone", "Page archived again"),
        pageId,
        undo: () => restorePage({ id: pageId }),
        redo: () => deletePage({ id: pageId }),
      };
      recordUndo(entry);
      // A page archived without a dialog leaves an Undo behind instead. The
      // button undoes this archive, not whatever was done after it.
      if (options?.askedFirst) return;
      toast({
        message: t("page.archived", "Page archived"),
        duration: 6000,
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => void undoEntry(entry),
        },
      });
    },
    [recordUndo, restorePage, deletePage, undoEntry, toast, t],
  );

  const recordCreateUndo = useCallback(
    (pageId: string, undoMessage: string, redoMessage: string) => {
      recordUndo({
        undoMessage,
        redoMessage,
        pageId,
        undo: () => deletePage({ id: pageId }),
        redo: () => restorePage({ id: pageId }),
      });
    },
    [recordUndo, restorePage, deletePage],
  );

  const { mutate: createPage } = useCreatePage({
    onSuccess: async (newPage) => {
      // Save draft title and body to the new page
      const { blocks, reminder } = draftSnapshotRef.current;
      // Kept with the new page, so its reminder row shows what was picked in
      // the draft the next time it is opened.
      if (reminder !== undefined) {
        ownPrefs.set(reminderPrefKey(newPage.id), reminder);
      }
      if (blocks) {
        await updatePageApi({
          id: newPage.id,
          ...deriveTitles(blocks),
        });
        // Persist the typed content as CRDT ops so the editor shows it on open.
        // writeBlocks reuses the existing init block for the first block so we
        // don't end up with two heading1 blocks.
        await getPlatform().ops.writeBlocks(newPage.id, blocks);
      }
      draftSnapshotRef.current = {};
      recordCreateUndo(
        newPage.id,
        t("calendar.undo.createUndone", "New page archived"),
        t("calendar.undo.createRedone", "Page restored"),
      );
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      setDraftEvent(null);
      setDraftHasContent(false);
      savingDraftRef.current = false;
      // Saving is the end of it: the draft closes and the new card is left on
      // the grid. Its preview opens only when the card is tapped.
      setPreviewAnchor(null);
    },
    onError: () => {
      savingDraftRef.current = false;
    },
  });

  const { mutate: updatePage } = useUpdatePage({
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["calendar-pages"] });
      const previousData = queryClient.getQueriesData<ICalendarPage[]>({
        queryKey: ["calendar-pages"],
      });

      // Optimistically update the event in the cache
      queryClient.setQueriesData<ICalendarPage[]>(
        { queryKey: ["calendar-pages"] },
        (old) => {
          if (!old) return old;
          return old.map((p) => {
            if (p.id !== variables.id) return p;
            return {
              ...p,
              ...(variables.scheduledAt !== undefined && {
                scheduledAt: variables.scheduledAt as string,
              }),
              ...(variables.duration !== undefined && {
                duration: variables.duration,
              }),
              ...(variables.allDay !== undefined && {
                allDay: variables.allDay,
              }),
              ...(variables.done !== undefined && { done: variables.done }),
            };
          });
        },
      );
      // The preview reads the page itself; its done toggle answers at once too.
      if (variables.done !== undefined) {
        queryClient.setQueryData<IPage>(["page", variables.id], (old) =>
          old ? { ...old, done: variables.done } : old,
        );
      }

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
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["page", previewPageId] });
    },
  });

  // Edits made inside the preview land on the same stack as the grid's, but
  // only become reachable once the preview closes: while it is open ⌘Z belongs
  // to the editor inside it.
  const handlePreviewScheduleEdited = useCallback(
    (pageId: string, before: ScheduleFields, after: ScheduleFields) => {
      recordUndo({
        undoMessage: t(
          "calendar.undo.rescheduleUndone",
          "Previous time restored",
        ),
        redoMessage: t("calendar.undo.rescheduleRedone", "Time changed again"),
        pageId,
        undo: () => updatePage({ id: pageId, ...before }),
        redo: () => updatePage({ id: pageId, ...after }),
      });
      // The new day may be past what the grid has loaded, so it is followed
      // from here and not only from the entry.
      if (after.scheduledAt) followPreview(after.scheduledAt);
    },
    [recordUndo, updatePage, followPreview, t],
  );

  const handlePreviewTaskToggled = useCallback(
    (pageId: string, previousTask: boolean) => {
      recordUndo({
        undoMessage: t("calendar.undo.taskToggleUndone", "Page type restored"),
        redoMessage: t(
          "calendar.undo.taskToggleRedone",
          "Page type changed again",
        ),
        pageId,
        undo: () => updatePage({ id: pageId, task: previousTask }),
        redo: () => updatePage({ id: pageId, task: !previousTask }),
      });
    },
    [recordUndo, updatePage, t],
  );

  // Tick a task off, or back on, from its card or its preview. Each
  // occurrence of a repeating task is ticked off on its own.
  const handleToggleDone = useCallback(
    (entryId: string) => {
      const entry = findEntry(entryId);
      if (!entry?.task) return;
      const done = !entry.done;
      const message = (isDone: boolean) =>
        isDone
          ? t("calendar.undo.markedDone", "Task marked done")
          : t("calendar.undo.markedNotDone", "Task marked not done");
      let write: (value: boolean) => void;
      if (isOccurrence(entry)) {
        const { seriesId, occurrenceStart } = entry;
        write = (value) => {
          queryClient.setQueriesData<ICalendarPage[]>(
            { queryKey: ["calendar-pages"] },
            (old) =>
              old?.map((p) =>
                p.seriesId === seriesId && p.occurrenceStart === occurrenceStart
                  ? { ...p, done: value }
                  : p,
              ),
          );
          void updateOccurrence({
            seriesId,
            occurrenceStart,
            done: value,
          }).then(() =>
            queryClient.invalidateQueries({ queryKey: ["calendar-pages"] }),
          );
        };
      } else {
        write = (value) => updatePage({ id: entry.pageId, done: value });
      }
      playFeedback(done ? "done" : "undone");
      write(done);
      recordUndo({
        undoMessage: message(!done),
        redoMessage: message(done),
        pageId: entry.seriesId ?? entry.pageId,
        undo: () => write(!done),
        redo: () => write(done),
      });
    },
    [findEntry, recordUndo, updatePage, queryClient, t],
  );

  const handleEventDelete = useCallback(
    async (pageId: string) => {
      const entry = findEntry(pageId);
      if (isOccurrence(entry)) {
        await archiveOccurrence(entry);
        return;
      }
      // Unknown until the page answers; an unknown page still asks first.
      let hasChildren: boolean | null = null;
      try {
        hasChildren = (await getPlatform().pages.get(pageId)).hasChildren;
      } catch {
        // The generic confirmation is still safe if page details are unavailable.
      }

      // Same rule as the sidebar: one page with nothing under it goes at once
      // and leaves an Undo behind. A page with subpages still asks first.
      if (hasChildren === false) {
        deletePage(
          { id: pageId },
          { onSuccess: () => recordArchiveUndo(pageId) },
        );
        return;
      }

      const confirmed = await getConfirmation({
        title: t("calendar.archiveEvent", "Archive event"),
        description: hasChildren
          ? t(
              "calendar.eventHasSubPagesArchive",
              "This page has sub-pages. Archiving it moves them to the Timeline too, where you can restore them anytime.",
            )
          : t(
              "calendar.confirmArchiveEvent",
              "Archiving deletes nothing. This page moves to the Timeline, where you can restore it anytime.",
            ),
        cancelText: t("common.cancel", "Cancel"),
        confirmText: t("common.archive", "Archive"),
      });
      if (confirmed) {
        deletePage(
          { id: pageId },
          {
            onSuccess: () => recordArchiveUndo(pageId, { askedFirst: true }),
          },
        );
      }
    },
    [
      deletePage,
      getConfirmation,
      recordArchiveUndo,
      t,
      findEntry,
      archiveOccurrence,
    ],
  );

  const createPageAtTime = useCallback(
    (startMinutes: number, durationMinutes: number, date?: Date) => {
      if (!firstSpaceId) return;
      const scheduledDate = new Date(date || selectedDate);
      scheduledDate.setHours(0, 0, 0, 0);
      scheduledDate.setMinutes(startMinutes);
      // A new draft replaces any open one. The grid's create gestures refuse to
      // start while a draft is open in popover mode, but sidebar mode leaves the
      // grid interactive, so guard here rather than trusting the callers.
      guardDiscard(() => {
        setDraftEvent({
          id: nextDraftIdRef.current++,
          scheduledAt: wallDateToUtcIso(scheduledDate),
          duration: durationMinutes,
        });
        setPreviewPageId(null);
        setPreviewAnchor(null);
      });
    },
    [firstSpaceId, selectedDate, guardDiscard],
  );

  const createAllDayDraft = useCallback(
    (day: Date) => {
      if (!firstSpaceId) return;
      guardDiscard(() => {
        setDraftEvent({
          id: nextDraftIdRef.current++,
          scheduledAt: allDayStartIso(day),
          duration: MINUTES_PER_DAY,
          allDay: true,
        });
        setPreviewPageId(null);
        setPreviewAnchor(null);
      });
    },
    [firstSpaceId, guardDiscard],
  );

  // Duplicate an existing event into a new page: copies its title, parent,
  // color, duration, and task flag, but NOT its body — a duplicated event is a
  // fresh occasion, not a second copy of the original's notes. `scheduledAt`
  // overrides the copy's time (used by Ctrl/Cmd-drag to drop the copy at a new
  // slot); when omitted the copy lands at the original's time. `select` opens
  // the new event's preview afterwards (used by the Duplicate button).
  const duplicatePage = useCallback(
    async (
      sourceId: string,
      opts?: { scheduledAt?: string; select?: boolean },
    ) => {
      if (!firstSpaceId) return;
      const platform = getPlatform();
      // An occurrence of a repeating event duplicates into a one-off event at
      // that occurrence's time, filed where its series is.
      const entry = findEntry(sourceId);
      let src;
      try {
        src = await platform.pages.get(entry?.pageId ?? sourceId);
      } catch {
        return;
      }
      const occurrence = isOccurrence(entry) ? entry : null;
      const newPage = await platform.pages.create({
        title: src.title,
        titleMd: src.titleMd,
        parentId: occurrence ? occurrence.parentId : src.parentId,
        spaceId: src.spaceId ?? firstSpaceId,
        scheduledAt:
          opts?.scheduledAt ??
          occurrence?.scheduledAt ??
          src.scheduledAt ??
          undefined,
        duration: (occurrence ?? src).duration ?? undefined,
        allDay: (occurrence ?? src).allDay ?? undefined,
        task: src.task,
      });
      // Color isn't part of the create payload, so apply it in a follow-up.
      const color = occurrence?.color ?? src.color;
      if (color) {
        await updatePageApi({ id: newPage.id, color });
      }
      // Carry the heading over as content, not just as the title columns: those
      // columns are a derived cache of the doc, so a copy whose doc was left
      // empty would have its title wiped the next time the page is rebuilt.
      // writeBlocks reuses the new page's init block for the first block, so
      // writing the title block on its own leaves the copy with that heading
      // and an empty body.
      const titleBlock = findTitleBlock(src.blocks ?? undefined);
      if (titleBlock) {
        await getPlatform().ops.writeBlocks(newPage.id, [titleBlock]);
      }
      recordCreateUndo(
        newPage.id,
        t("calendar.undo.duplicateUndone", "Duplicate archived"),
        t("calendar.undo.duplicateRedone", "Duplicate restored"),
      );
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      if (opts?.select) {
        setPreviewPageId(newPage.id);
        setPreviewAnchor(null);
      }
    },
    [firstSpaceId, queryClient, recordCreateUndo, t, findEntry],
  );

  // After the draft card renders, resolve its position as the anchor
  useEffect(() => {
    if (!draftEvent || previewAnchor) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(
        `[data-draft-card]`,
      ) as HTMLElement | null;
      if (el) {
        setPreviewAnchor(el.getBoundingClientRect());
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [draftEvent, previewAnchor]);

  const draftSnapshotRef = useRef<{
    blocks?: Block[];
    reminder?: ReminderSetting;
  }>({});

  const handleDraftSave = useCallback(
    (
      blocks?: Block[],
      _clock?: unknown,
      parentId?: string | null,
      task?: boolean,
      spaceId?: string,
      reminder?: ReminderSetting,
      recurrence?: string,
    ) => {
      const targetSpaceId = spaceId ?? firstSpaceId;
      if (!draftEvent || !targetSpaceId) return;
      // Mark saving before the async create so the discard guards pass through
      // rather than prompting while the draft is being committed.
      savingDraftRef.current = true;
      draftSnapshotRef.current = { blocks, reminder };
      createPage({
        ...(blocks ? deriveTitles(blocks) : { title: "" }),
        parentId: parentId ?? null,
        spaceId: targetSpaceId,
        scheduledAt: draftEvent.scheduledAt,
        duration: draftEvent.duration,
        ...(draftEvent.allDay && { allDay: true }),
        task: task ?? true,
        ...(recurrence && { recurrence }),
      });
    },
    [draftEvent, firstSpaceId, createPage],
  );

  // Separate all-day and timed events
  const { timedPages, allDayPages } = useMemo(() => {
    const timedPages: ICalendarPage[] = [];
    const allDayPages: ICalendarPage[] = [];
    if (!pages) return { timedPages, allDayPages };
    for (const page of pages) {
      if (page.allDay) {
        allDayPages.push(page);
      } else {
        timedPages.push(page);
      }
    }
    // Include draft event as a temporary calendar page
    if (draftEvent) {
      (draftEvent.allDay ? allDayPages : timedPages).push({
        id: "__draft__",
        title: "",
        excerpt: "",
        parentId: null,
        order: 0,
        color: null,
        scheduledAt: draftEvent.scheduledAt,
        duration: draftEvent.duration,
        allDay: !!draftEvent.allDay,
        recurrenceId: null,
        pageId: "__draft__",
        recurrence: null,
        seriesId: null,
        occurrenceStart: null,
        seriesStart: null,
        ownSchedule: false,
        task: true,
        done: false,
        path: null,
        createdAt: new Date().toISOString(),
      });
    }
    return { timedPages, allDayPages };
  }, [pages, draftEvent]);

  // Group timed pages by day. An event that runs past midnight is listed on
  // every day it covers, and each day draws its own piece of it.
  const pagesByDay = useMemo(() => {
    const map = new Map<string, ICalendarPage[]>();
    for (const page of timedPages) {
      for (const key of eventDayKeys(page.scheduledAt, page.duration || 60)) {
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(page);
      }
    }
    return map;
  }, [timedPages]);

  function getPagesForDay(date: Date): ICalendarPage[] {
    return pagesByDay.get(dayKey(date)) || [];
  }

  // The part of an event drawn on `day`, as a layout interval.
  function dayInterval(page: ICalendarPage, day: Date) {
    const clipped = clipToDay(
      pageStartMinOnDay(page, day),
      page.duration || 60,
    );
    return {
      id: page.id,
      startMinutes: clipped?.startMinutes ?? 0,
      duration: clipped ? clipped.endMinutes - clipped.startMinutes : 0,
    };
  }

  // Where the move-drag ghost sits: the day it would land on and its new start
  // in minutes from that day's start (negative when it would still start the
  // day before).
  function getDragGhost() {
    if (!activeDragPage || !dragSourceDay) return null;
    const duration = activeDragPage.duration || 60;
    const oldStartMin = pageStartMinOnDay(activeDragPage, dragSourceDay);
    return {
      day: dragTargetDay || dragSourceDay,
      startMinutes: clampDragStartMin(
        oldStartMin,
        oldStartMin + dragDeltaMinutes,
        duration,
      ),
      duration,
    };
  }

  function getTransientIntervalsForDay(day: Date) {
    const intervals: {
      id: string;
      startMinutes: number;
      duration: number;
    }[] = [];

    if (createDrag && isSameDay(createDrag.date, day)) {
      intervals.push({
        id: "__create_ghost__",
        startMinutes: createDrag.startMinutes,
        duration: createDrag.endMinutes - createDrag.startMinutes,
      });
    }

    const ghost = getDragGhost();
    const ghostPiece =
      ghost && isSameDay(ghost.day, day)
        ? clipToDay(ghost.startMinutes, ghost.duration)
        : null;
    if (ghostPiece) {
      intervals.push({
        id: "__drag_ghost__",
        startMinutes: ghostPiece.startMinutes,
        duration: ghostPiece.endMinutes - ghostPiece.startMinutes,
      });
    }

    return intervals;
  }

  function getLaidOutPages(dayPages: ICalendarPage[], day: Date) {
    const displayPages = dayPages.map((page) =>
      resize?.pageId === page.id && resizeTimes
        ? {
            ...page,
            duration: resizeTimes.duration,
            ...(resize.edge === "start" && {
              scheduledAt: minutesOnDayToIso(
                resize.day,
                resizeTimes.startMinutes,
              ),
            }),
          }
        : page,
    );
    const transientIntervals = getTransientIntervalsForDay(day);
    const layouts = layoutCalendarIntervals([
      ...displayPages
        .filter(
          (page) =>
            !activeDragPage ||
            page.id !== activeDragPage.id ||
            transientIntervals.length === 0,
        )
        .map((page) => dayInterval(page, day)),
      ...transientIntervals,
    ]);
    return displayPages.map((page) => ({ page, layout: layouts.get(page.id) }));
  }

  function getTransientLayout(
    day: Date,
    interval: { id: string; startMinutes: number; duration: number },
    excludedPageId?: string,
  ): CalendarEventLayout | undefined {
    const intervals = getPagesForDay(day)
      .filter((page) => page.id !== excludedPageId)
      .map((page) => dayInterval(page, day));
    intervals.push(interval);
    return layoutCalendarIntervals(intervals).get(interval.id);
  }

  // Scroll to current hour on mount
  // The week day opened by its name. Opening one leaves the hours where they
  // are. Kept by its key, not as a one-time flag: the same day is set again when
  // the header's date picker catches up.
  const openedWeekDayRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      viewMode === "week" &&
      openedWeekDayRef.current === dayKey(selectedDate)
    ) {
      return;
    }
    openedWeekDayRef.current = null;
    if (timelineRef.current) {
      const currentHour = wallNow().getHours();
      const targetScroll =
        currentHour * hourHeightRef.current -
        timelineRef.current.clientHeight / 3;
      timelineRef.current.scrollTop = Math.max(0, targetScroll);
    }
  }, [selectedDate, viewMode]);

  // The command palette's "Go to Today" arrives as a navigation carrying a
  // fresh `today` stamp, also when the calendar is already open on another
  // day. Each stamp is answered once, so a later re-render cannot pull the
  // view back to today.
  const todayRequest = (useLocation().state as { today?: number } | null)
    ?.today;
  const answeredTodayRequest = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!todayRequest || answeredTodayRequest.current === todayRequest) return;
    answeredTodayRequest.current = todayRequest;
    guardDiscard(() => {
      openedWeekDayRef.current = null;
      setSelectedDate(wallNow());
    });
  }, [todayRequest, guardDiscard]);

  // ── Day navigation ──
  function goToDay(offset: number) {
    guardDiscard(() => {
      setSelectedDate((prev) => {
        const next = new Date(prev);
        if (viewMode === "week") {
          next.setDate(next.getDate() + offset * 7);
        } else {
          next.setDate(next.getDate() + offset);
        }
        return next;
      });
    });
  }

  function goToToday() {
    guardDiscard(() => {
      openedWeekDayRef.current = null;
      setSelectedDate(wallNow());
    });
  }

  /** Week view: open this day wider than the rest. */
  function openWeekDay(day: Date) {
    if (isSameDay(day, selectedDate)) return;
    guardDiscard(() => {
      openedWeekDayRef.current = dayKey(day);
      setSelectedDate(day);
    });
  }

  // ── dnd-kit: drag to move events ──
  // A mouse drag arms on distance alone: nothing competes with it, so waiting
  // would only make the grab feel laggy. The threshold matches the click slop in
  // EventCard, so a press either opens the event or drags it, never both.
  // Touch keeps a press delay because the same gesture also scrolls the
  // timeline; `tolerance` cancels the press when the finger travels first.
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
  );

  const [activeDragPage, setActiveDragPage] = useState<ICalendarPage | null>(
    null,
  );
  // The day of the piece that was grabbed. An event past midnight is drawn on
  // two days, and the drag moves it relative to the piece under the pointer.
  const [dragSourceDay, setDragSourceDay] = useState<Date | null>(null);
  // Mirrors `activeDragPage` for the native listeners that must not zoom or
  // create while a move-drag owns the pointers.
  const dragActiveRef = useRef(false);
  dragActiveRef.current = activeDragPage !== null;
  const [dragDeltaMinutes, setDragDeltaMinutes] = useState(0);
  const dragDeltaMinutesRef = useRef(0);
  const dragDeltaPxRef = useRef(0);
  // The dragged event's start-minute, captured at drag start, so the move can
  // snap the absolute result (start + raw delta) to the grid instead of snapping
  // the delta alone and inheriting an off-grid origin.
  const dragStartMinRef = useRef(0);
  const [dragTargetDay, setDragTargetDay] = useState<Date | null>(null);
  const interactionPointerRef = useRef<{ x: number; y: number } | null>(null);

  // Ctrl/Cmd held during a move-drag turns it into a duplicate: the original
  // stays put and a copy is created at the drop slot. The ref drives the drop
  // decision; the state drives the "copy" affordance on the drop ghost.
  const dragDuplicateRef = useRef(false);
  const [isDuplicateDrag, setIsDuplicateDrag] = useState(false);
  const setDragDuplicate = useCallback((v: boolean) => {
    if (dragDuplicateRef.current !== v) {
      dragDuplicateRef.current = v;
      setIsDuplicateDrag(v);
    }
  }, []);

  // Edge-drag navigation: when dragging near left/right edge, auto-navigate after delay
  const edgeDragTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const edgeDragDirRef = useRef<-1 | 1 | null>(null);
  const edgeDragTransitionCancelRef = useRef<(() => void) | null>(null);
  // Track the target day for day-view edge navigation (accumulated offset from original date)
  const edgeDragTargetDayRef = useRef<Date | null>(null);
  const EDGE_THRESHOLD = 30; // px from edge to trigger
  const EDGE_NAV_DELAY = 1200; // ms before navigating

  const clearEdgeDragTimer = useCallback(() => {
    if (edgeDragTimerRef.current) {
      clearTimeout(edgeDragTimerRef.current);
      edgeDragTimerRef.current = null;
    }
    edgeDragDirRef.current = null;
  }, []);

  // Track which column the pointer is over during drag (for week view cross-day drag)
  // + edge detection for auto-navigation in both views
  useEffect(() => {
    if (!activeDragPage) {
      edgeDragTargetDayRef.current = null;
      return;
    }

    function handlePointerMove(e: PointerEvent) {
      setDragDuplicate(e.ctrlKey || e.metaKey);
      const timeline = timelineRef.current;
      if (!timeline) return;

      // Week view: track which column pointer is over
      if (viewMode === "week" && gridRef.current) {
        const columns =
          gridRef.current.querySelectorAll<HTMLElement>("[data-day-index]");
        for (const col of columns) {
          const rect = col.getBoundingClientRect();
          if (e.clientX >= rect.left && e.clientX < rect.right) {
            const idx = parseInt(col.dataset.dayIndex!, 10);
            setDragTargetDay(weekDays[idx]);
            break;
          }
        }
      }

      // Edge detection for auto-navigation
      const timelineRect = timeline.getBoundingClientRect();
      const distFromLeft = e.clientX - timelineRect.left;
      const distFromRight = timelineRect.right - e.clientX;

      let edgeDir: -1 | 1 | null = null;
      if (distFromLeft < EDGE_THRESHOLD) {
        edgeDir = isRtl ? 1 : -1;
      } else if (distFromRight < EDGE_THRESHOLD) {
        edgeDir = isRtl ? -1 : 1;
      }

      if (edgeDir !== edgeDragDirRef.current) {
        // Direction changed — clear existing timer
        if (edgeDragTimerRef.current) {
          clearTimeout(edgeDragTimerRef.current);
          edgeDragTimerRef.current = null;
        }

        edgeDragDirRef.current = edgeDir;

        if (edgeDir !== null) {
          edgeDragTimerRef.current = setTimeout(() => {
            triggerHaptic("medium");

            // In day view, track the accumulated target day so handleDragEnd
            // knows which day to save the event to
            if (viewMode === "day") {
              const base = edgeDragTargetDayRef.current || dragSourceDay!;
              const newTarget = new Date(base);
              newTarget.setDate(newTarget.getDate() + edgeDir!);
              edgeDragTargetDayRef.current = newTarget;
              setDragTargetDay(newTarget);
            }

            // Animate to adjacent panel via transform
            const track = swipeTrackRef.current;
            if (track) {
              const pw = track.parentElement!.clientWidth;
              const targetX = edgeDir === -1 ? 0 : -2 * pw;
              track.style.transition =
                "transform 300ms cubic-bezier(0.2, 0, 0, 1)";
              track.style.transform = `translateX(${targetX}px)`;
              isNavigatingRef.current = true;
              let settled = false;
              const onEnd = () => {
                if (settled) return;
                settled = true;
                track.removeEventListener("transitionend", onEnd);
                edgeDragTransitionCancelRef.current = null;
                setSelectedDate((prev) => {
                  const next = new Date(prev);
                  next.setDate(
                    next.getDate() +
                      (viewMode === "week" ? edgeDir! * 7 : edgeDir!),
                  );
                  return next;
                });
              };
              edgeDragTransitionCancelRef.current = () => {
                if (settled) return;
                settled = true;
                track.removeEventListener("transitionend", onEnd);
                track.style.transition = "none";
                track.style.transform = "translateX(-100%)";
                isNavigatingRef.current = false;
                edgeDragTransitionCancelRef.current = null;
              };
              track.addEventListener("transitionend", onEnd);
            } else {
              goToDay(edgeDir!);
            }

            // Reset so it can fire again if still at edge
            edgeDragTimerRef.current = null;
            edgeDragDirRef.current = null;
          }, EDGE_NAV_DELAY);
        }
      }
    }

    // Track the duplicate modifier even when the pointer is stationary — the
    // user may press or release Ctrl/Cmd mid-drag without moving.
    function handleModifierKey(e: KeyboardEvent) {
      setDragDuplicate(e.ctrlKey || e.metaKey);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("keydown", handleModifierKey);
    window.addEventListener("keyup", handleModifierKey);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("keydown", handleModifierKey);
      window.removeEventListener("keyup", handleModifierKey);
      clearEdgeDragTimer();
    };
  }, [
    activeDragPage,
    dragSourceDay,
    viewMode,
    weekDays,
    clearEdgeDragTimer,
    isRtl,
    setDragDuplicate,
  ]);

  // Turn a raw pixel offset into a minute delta whose result lands on the grid:
  // snap `start + rawDelta` absolutely, then subtract the start so the existing
  // `oldStartMin + delta` consumers (ghost + drop) stay on grid lines even when
  // a zoom has left the event's origin off the current step.
  function snappedDragDeltaMin(rawDeltaPx: number): number {
    const hh = hourHeightRef.current;
    const rawStart = dragStartMinRef.current + (rawDeltaPx / hh) * 60;
    return snapStartMin(rawStart) - dragStartMinRef.current;
  }

  function handleDragStart(event: DragStartEvent) {
    const page = event.active.data.current?.page as ICalendarPage | undefined;
    const day = event.active.data.current?.day as Date | undefined;
    if (page && day) {
      triggerHaptic("medium");
      setActiveDragPage(page);
      setDragSourceDay(day);
      setDragDeltaMinutes(0);
      dragDeltaMinutesRef.current = 0;
      dragDeltaPxRef.current = 0;
      dragStartMinRef.current = pageStartMinOnDay(page, day);
      setDragTargetDay(null);
      const ae = event.activatorEvent as
        | {
            clientX?: number;
            clientY?: number;
            touches?: ArrayLike<{ clientX: number; clientY: number }>;
            ctrlKey?: boolean;
            metaKey?: boolean;
          }
        | undefined;
      // A touch carries its position on the finger, not on the event.
      const at = ae?.touches?.[0] ?? ae;
      if (typeof at?.clientX === "number" && typeof at.clientY === "number") {
        interactionPointerRef.current = { x: at.clientX, y: at.clientY };
      }
      setDragDuplicate(!!ae && (!!ae.ctrlKey || !!ae.metaKey));
    }
  }

  function handleDragMove(event: { delta: { y: number } }) {
    dragDeltaPxRef.current = event.delta.y;
    const deltaMinutes = snappedDragDeltaMin(event.delta.y);
    dragDeltaMinutesRef.current = deltaMinutes;
    setDragDeltaMinutes(deltaMinutes);
  }

  function handleDragEnd(_event: DragEndEvent) {
    clearEdgeDragTimer();
    edgeDragTargetDayRef.current = null;
    if (activeDragPage && dragSourceDay) {
      const oldStartMin = pageStartMinOnDay(activeDragPage, dragSourceDay);
      const newStartMin = clampDragStartMin(
        oldStartMin,
        oldStartMin + dragDeltaMinutesRef.current,
        activeDragPage.duration || 60,
      );

      const targetDate = dragTargetDay || dragSourceDay;
      const scheduledDate = new Date(targetDate);
      scheduledDate.setHours(0, 0, 0, 0);
      // A negative start rolls back into the previous day.
      scheduledDate.setMinutes(newStartMin);

      const newISO = wallDateToUtcIso(scheduledDate);
      // Ctrl/Cmd-drag duplicates instead of moving: the original keeps its slot
      // and a copy lands where the drag ended. Drafts (unsaved) can't be
      // duplicated, so they fall through to the move behavior.
      if (dragDuplicateRef.current && activeDragPage.id !== "__draft__") {
        void duplicatePage(activeDragPage.id, { scheduledAt: newISO });
      } else if (newISO !== activeDragPage.scheduledAt) {
        if (activeDragPage.id === "__draft__") {
          changeDraft({ scheduledAt: newISO });
        } else if (isOccurrence(activeDragPage)) {
          void rescheduleOccurrence(
            activeDragPage,
            { scheduledAt: newISO },
            {
              undoMessage: t("calendar.undo.moveUndone", "Page moved back"),
              redoMessage: t("calendar.undo.moveRedone", "Page moved again"),
            },
          );
        } else {
          const movedId = activeDragPage.id;
          const previousISO = activeDragPage.scheduledAt;
          updatePage({ id: movedId, scheduledAt: newISO });
          recordUndo({
            undoMessage: t("calendar.undo.moveUndone", "Page moved back"),
            redoMessage: t("calendar.undo.moveRedone", "Page moved again"),
            pageId: movedId,
            undo: () => updatePage({ id: movedId, scheduledAt: previousISO }),
            redo: () => updatePage({ id: movedId, scheduledAt: newISO }),
          });
        }
      }
    }
    setActiveDragPage(null);
    setDragSourceDay(null);
    setDragDeltaMinutes(0);
    dragDeltaMinutesRef.current = 0;
    dragDeltaPxRef.current = 0;
    interactionPointerRef.current = null;
    setDragTargetDay(null);
    setDragDuplicate(false);
  }

  function handleDragCancel() {
    clearEdgeDragTimer();
    edgeDragTransitionCancelRef.current?.();
    edgeDragTargetDayRef.current = null;
    setActiveDragPage(null);
    setDragSourceDay(null);
    setDragDeltaMinutes(0);
    dragDeltaMinutesRef.current = 0;
    dragDeltaPxRef.current = 0;
    interactionPointerRef.current = null;
    setDragTargetDay(null);
    setDragDuplicate(false);
  }

  // ── Resize (drag the end, or on a phone either edge) ──
  const [resize, setResize] = useState<ResizeState | null>(null);
  const [resizeTimes, setResizeTimes] = useState<ResizeTimes | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const resizeTimesRef = useRef<ResizeTimes | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  // Put the dragged edge where the pointer is, counting what has scrolled by.
  function resizeToPointer(clientY: number) {
    const r = resizeRef.current;
    if (!r) return;
    const scrollDelta =
      (timelineRef.current?.scrollTop ?? r.startScrollTop) - r.startScrollTop;
    const next = resizeEvent(
      r.edge,
      r.originalStartMin,
      r.originalDuration,
      pxToMinutes(clientY - r.startY + scrollDelta, hourHeightRef.current),
    );
    resizeTimesRef.current = next;
    setResizeTimes(next);
  }

  function handleResizeStart(
    pageId: string,
    e: React.PointerEvent,
    day: Date,
    edge: ResizeEdge,
  ) {
    const page = timedPages.find((p) => p.id === pageId);
    if (!page) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    triggerHaptic("light");

    const state: ResizeState = {
      pageId,
      edge,
      day,
      originalDuration: page.duration || 60,
      originalStartMin: pageStartMinOnDay(page, day),
      startY: e.clientY,
      startScrollTop: timelineRef.current?.scrollTop ?? 0,
    };
    const times: ResizeTimes = {
      startMinutes: state.originalStartMin,
      duration: state.originalDuration,
    };

    resizeRef.current = state;
    resizeTimesRef.current = times;
    setResize(state);
    setResizeTimes(times);
    interactionPointerRef.current = { x: e.clientX, y: e.clientY };

    // Clean up any previous listeners
    resizeCleanupRef.current?.();

    const timeline = timelineRef.current;
    const preventScroll = (ev: TouchEvent) => ev.preventDefault();
    if (timeline) {
      timeline.addEventListener("touchmove", preventScroll, { passive: false });
    }

    function handlePointerMove(ev: PointerEvent) {
      resizeToPointer(ev.clientY);
    }

    function handlePointerUp() {
      const r = resizeRef.current;
      const times = resizeTimesRef.current;
      if (page && r && times && times.duration !== r.originalDuration) {
        // Dragging the start moves the event as well as stretching it.
        const movesStart = r.edge === "start";
        const after = {
          duration: times.duration,
          ...(movesStart && {
            scheduledAt: minutesOnDayToIso(r.day, times.startMinutes),
          }),
        };
        const before = {
          duration: r.originalDuration,
          ...(movesStart && { scheduledAt: page.scheduledAt }),
        };
        const messages = movesStart
          ? {
              undoMessage: t(
                "calendar.undo.rescheduleUndone",
                "Previous time restored",
              ),
              redoMessage: t(
                "calendar.undo.rescheduleRedone",
                "Time changed again",
              ),
            }
          : {
              undoMessage: t("calendar.undo.resizeUndone", "Duration restored"),
              redoMessage: t(
                "calendar.undo.resizeRedone",
                "Duration changed again",
              ),
            };
        if (r.pageId === "__draft__") {
          changeDraft(after);
        } else if (isOccurrence(page)) {
          void rescheduleOccurrence(page, after, messages, { kind: "changed" });
        } else {
          const resizedId = r.pageId;
          updatePage({ id: resizedId, ...after });
          recordUndo({
            ...messages,
            pageId: resizedId,
            undo: () => updatePage({ id: resizedId, ...before }),
            redo: () => updatePage({ id: resizedId, ...after }),
          });
        }
      }
      resetResize();
    }

    function resetResize() {
      resizeRef.current = null;
      resizeTimesRef.current = null;
      setResize(null);
      setResizeTimes(null);
      interactionPointerRef.current = null;
      cleanup();
    }

    function handlePointerCancel() {
      resetResize();
    }

    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      resetResize();
    }

    function cleanup() {
      if (timeline) {
        timeline.removeEventListener("touchmove", preventScroll);
      }
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("keydown", handleKeyDown, true);
      resizeCleanupRef.current = null;
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("keydown", handleKeyDown, true);
    resizeCleanupRef.current = cleanup;
  }

  // ── Click-and-drag to create ──
  const [createDrag, setCreateDrag] = useState<CreateDragState | null>(null);
  const isCreateDragging = useRef(false);

  // In a wide week a click on the grid opens its day.
  const clickOpensDay = viewMode === "week" && !isMobile;
  const gridPressCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => gridPressCleanupRef.current?.(), []);

  // The day under the mouse, lit to show that a click opens it. Not while the
  // mouse is busy with an event, nor while a click would only close a preview.
  const [hoveredDayIndex, setHoveredDayIndex] = useState(-1);
  const hintDayIndex =
    clickOpensDay &&
    hoveredDayIndex !== openDayIndex &&
    !activeDragPage &&
    !resize &&
    !createDrag &&
    (sidebarMode || !(previewPageId || draftEvent))
      ? hoveredDayIndex
      : -1;
  const dayHoverProps = (index: number) => ({
    // A finger has no hover: its tap would leave the day lit.
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") setHoveredDayIndex(index);
    },
    onPointerLeave: () =>
      setHoveredDayIndex((prev) => (prev === index ? -1 : prev)),
  });

  function getColumnDateFromMouseEvent(e: React.MouseEvent): Date {
    if (viewMode === "week") {
      const target = (e.target as HTMLElement).closest(
        `[data-day-index]`,
      ) as HTMLElement | null;
      if (target) {
        const idx = parseInt(target.dataset.dayIndex!, 10);
        return weekDays[idx];
      }
    }
    return selectedDate;
  }

  function getColumnDateFromElement(el: HTMLElement): Date {
    if (viewMode === "week") {
      const target = el.closest(`[data-day-index]`) as HTMLElement | null;
      if (target) {
        const idx = parseInt(target.dataset.dayIndex!, 10);
        return weekDays[idx];
      }
    }
    return selectedDate;
  }

  function handleGridMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    if (
      (!sidebarMode && (previewPageId || draftEvent)) ||
      previewJustClosedRef.current
    )
      return;
    if ((e.target as HTMLElement).closest(`.${style.eventCard}`)) return;
    if ((e.target as HTMLElement).closest(`.${style.resizeHandle}`)) return;
    e.preventDefault();

    const date = getColumnDateFromMouseEvent(e);
    const columnEl =
      viewMode === "week"
        ? ((e.target as HTMLElement).closest(
            `[data-day-index]`,
          ) as HTMLElement | null)
        : null;
    const el = columnEl || gridRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const minutes = Math.max(
      0,
      Math.min(
        pxToMinutes(y, hourHeightRef.current),
        TOTAL_HOURS * 60 - SNAP_MINUTES,
      ),
    );

    const startCreate = (x: number, y: number) => {
      isCreateDragging.current = true;
      interactionPointerRef.current = { x, y };
      setCreateDrag({
        startMinutes: minutes,
        endMinutes: Math.min(
          minutes + minCreateMinutes(hourHeightRef.current),
          TOTAL_HOURS * 60,
        ),
        date,
      });
    };
    // On a phone this is a tap, which creates right there.
    if (isMobile) {
      startCreate(e.clientX, e.clientY);
      return;
    }

    // Anywhere else only a drag creates, so wait to see whether this is one.

    const { clientX: pressX, clientY: pressY } = e;
    let moved = false;
    function handlePressMove(ev: MouseEvent) {
      // The button was let go outside the window.
      if (!(ev.buttons & 1)) {
        cleanup();
        return;
      }
      const dy = Math.abs(ev.clientY - pressY);
      if (Math.hypot(ev.clientX - pressX, dy) >= GRID_DRAG_PX) moved = true;
      // Time runs down the grid, so a sideways drag draws nothing.
      if (dy < GRID_DRAG_PX) return;
      cleanup();
      startCreate(ev.clientX, ev.clientY);
    }
    function handlePressUp() {
      cleanup();
      if (!moved && clickOpensDay) openWeekDay(date);
    }
    function cleanup() {
      window.removeEventListener("mousemove", handlePressMove);
      window.removeEventListener("mouseup", handlePressUp);
      gridPressCleanupRef.current = null;
    }
    gridPressCleanupRef.current?.();
    window.addEventListener("mousemove", handlePressMove);
    window.addEventListener("mouseup", handlePressUp);
    gridPressCleanupRef.current = cleanup;
  }

  useEffect(() => {
    if (!isCreateDragging.current) return;

    function handleMouseMove(e: MouseEvent) {
      if (!isCreateDragging.current) return;
      interactionPointerRef.current = { x: e.clientX, y: e.clientY };
      const el = gridRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const minutes = Math.max(
        0,
        Math.min(
          pxToMinutes(y, hourHeightRef.current),
          TOTAL_HOURS * 60 - SNAP_MINUTES,
        ),
      );

      setCreateDrag((prev) => {
        if (!prev) return prev;
        const endMin = Math.max(
          prev.startMinutes + minCreateMinutes(hourHeightRef.current),
          minutes + SNAP_MINUTES,
        );
        return {
          ...prev,
          endMinutes: Math.min(endMin, TOTAL_HOURS * 60),
        };
      });
    }

    function handleMouseUp() {
      if (!isCreateDragging.current) return;
      isCreateDragging.current = false;
      interactionPointerRef.current = null;
      setCreateDrag((prev) => {
        if (prev) {
          const duration = prev.endMinutes - prev.startMinutes;
          createPageAtTime(prev.startMinutes, duration, prev.date);
        }
        return null;
      });
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [createDrag !== null, createPageAtTime]);

  // ── Touch long-press to create (Google Calendar style) ──
  const touchCreateRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    startX: number;
    startY: number;
    targetEl: HTMLElement;
    scrollTop: number;
    active: boolean;
    startMinutes?: number;
  } | null>(null);

  useEffect(() => {
    if (!createDrag) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      isCreateDragging.current = false;
      const touchCreate = touchCreateRef.current;
      if (touchCreate) clearTimeout(touchCreate.timer);
      touchCreateRef.current = null;
      interactionPointerRef.current = null;
      setCreateDrag(null);
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [createDrag !== null]);

  const LONG_PRESS_MS = 400;
  const LONG_PRESS_MOVE_TOLERANCE = 10;

  // Compute minutes from a clientY position relative to the grid
  const getMinutesFromClientY = useCallback((clientY: number): number => {
    const columnEl = touchCreateRef.current?.targetEl.closest(
      `[data-day-index]`,
    ) as HTMLElement | null;
    const el = columnEl || gridRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const y = clientY - rect.top;
    return Math.max(
      0,
      Math.min(
        pxToMinutes(y, hourHeightRef.current),
        TOTAL_HOURS * 60 - SNAP_MINUTES,
      ),
    );
  }, []);

  const handleGridTouchStart = useCallback(
    (e: React.TouchEvent) => {
      // Don't start create-drag if preview/draft is open, or if touching an event card
      if (
        (!sidebarMode && (previewPageId || draftEvent)) ||
        previewJustClosedRef.current
      )
        return;
      // A second finger belongs to the zoom gesture, not to creation.
      if (e.touches.length > 1 || pinchRef.current) return;
      const target = e.target as HTMLElement;
      if (target.closest(`.${style.eventCard}`)) return;
      if (target.closest(`.${style.resizeHandle}`)) return;

      const touch = e.touches[0];
      const scrollTop = timelineRef.current?.scrollTop ?? 0;

      const timer = setTimeout(() => {
        const state = touchCreateRef.current;
        if (!state) return;

        // Native scrolling can advance between the last touchmove and this
        // timer. Scrolling wins over creation whenever the viewport moved.
        const currentScrollTop = timelineRef.current?.scrollTop ?? 0;
        if (Math.abs(currentScrollTop - state.scrollTop) > 5) {
          touchCreateRef.current = null;
          return;
        }

        // Activate create mode
        state.active = true;

        // Haptic feedback (native bridge on iOS/Android, Vibration API fallback)
        triggerHaptic("medium");

        const date = getColumnDateFromElement(state.targetEl);
        const minutes = getMinutesFromClientY(state.startY);
        state.startMinutes = minutes;
        interactionPointerRef.current = {
          x: state.startX,
          y: state.startY,
        };

        setCreateDrag({
          startMinutes: minutes,
          endMinutes: Math.min(
            minutes + minCreateMinutes(hourHeightRef.current),
            TOTAL_HOURS * 60,
          ),
          date,
        });
      }, LONG_PRESS_MS);

      touchCreateRef.current = {
        timer,
        startX: touch.clientX,
        startY: touch.clientY,
        targetEl: target,
        scrollTop,
        active: false,
      };
    },
    [
      sidebarMode,
      previewPageId,
      draftEvent,
      getMinutesFromClientY,
      viewMode,
      weekDays,
    ],
  );

  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline) return;

    function cancelTouchCreateOnScroll() {
      const state = touchCreateRef.current;
      if (!state) return;

      clearTimeout(state.timer);
      if (state.active) return;
      touchCreateRef.current = null;
    }

    timeline.addEventListener("scroll", cancelTouchCreateOnScroll, {
      passive: true,
    });
    return () =>
      timeline.removeEventListener("scroll", cancelTouchCreateOnScroll);
  }, []);

  // Native touchmove handler for create-drag (needs passive: false to preventDefault)
  useEffect(() => {
    const el = timelineRef.current;
    if (!el) return;

    function onTouchMoveCreate(e: TouchEvent) {
      const state = touchCreateRef.current;
      if (!state) return;

      const touch = e.touches[0];
      interactionPointerRef.current = {
        x: touch.clientX,
        y: touch.clientY,
      };

      if (!state.active) {
        // Before long-press fires: cancel if finger moves too much or if scroll changed
        const dx = Math.abs(touch.clientX - state.startX);
        const dy = Math.abs(touch.clientY - state.startY);
        const scrollDelta = Math.abs(
          (timelineRef.current?.scrollTop ?? 0) - state.scrollTop,
        );
        if (
          dx > LONG_PRESS_MOVE_TOLERANCE ||
          dy > LONG_PRESS_MOVE_TOLERANCE ||
          scrollDelta > 5
        ) {
          clearTimeout(state.timer);
          touchCreateRef.current = null;
        }
        return;
      }

      // Active create-drag: prevent scroll and update preview
      e.preventDefault();

      const startMinutes =
        state.startMinutes ?? getMinutesFromClientY(state.startY);
      const currentMinutes = getMinutesFromClientY(touch.clientY);

      setCreateDrag((prev) => {
        if (!prev) return prev;
        // Allow dragging both up and down from start point
        const minMin = Math.min(startMinutes, currentMinutes);
        const maxMin = Math.max(startMinutes, currentMinutes) + SNAP_MINUTES;
        return {
          ...prev,
          startMinutes: minMin,
          endMinutes: Math.min(
            Math.max(maxMin, minMin + minCreateMinutes(hourHeightRef.current)),
            TOTAL_HOURS * 60,
          ),
        };
      });
    }

    el.addEventListener("touchmove", onTouchMoveCreate, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMoveCreate);
  }, [getMinutesFromClientY, viewMode]);

  const handleGridTouchEnd = useCallback(
    (e?: React.TouchEvent) => {
      const state = touchCreateRef.current;
      if (!state) return;

      clearTimeout(state.timer);

      if (state.active) {
        // Cancel the compatibility mouse events iOS synthesizes ~300ms after
        // touchend at the release point. The new-event draft sheet slides up
        // from the bottom exactly where this create gesture ends, so that ghost
        // click would land on the sheet's title canvas and focus it — flashing
        // the keyboard (and, under Keyboard `resize: "native"`, briefly resizing
        // the WebView, which reflows the sheet's contents) the instant the draft
        // opens. Mobile deliberately does NOT auto-focus the title, so this
        // phantom focus is pure flicker. The gesture is fully handled here;
        // nothing downstream needs the synthetic click. (touchcancel isn't
        // cancelable, hence the `cancelable` guard.)
        if (e?.cancelable) e.preventDefault();
        // Finalize the create-drag
        setCreateDrag((prev) => {
          if (prev) {
            const duration = prev.endMinutes - prev.startMinutes;
            createPageAtTime(prev.startMinutes, duration, prev.date);
          }
          return null;
        });
      }

      touchCreateRef.current = null;
      interactionPointerRef.current = null;
    },
    [createPageAtTime],
  );

  // Keep every vertical calendar interaction moving when the pointer reaches a
  // timeline edge. The interaction calculations are refreshed from the actual
  // scroll position, so create, resize, and move stay attached to grid time.
  useEffect(() => {
    const interactionActive =
      activeDragPage !== null || resize !== null || createDrag !== null;
    if (!interactionActive) return;

    let frame = 0;
    // Where the pointer was when this interaction began. An event near the top
    // or bottom of the screen is picked up inside the scroll edge, and must not
    // run off before the finger has gone anywhere.
    let pressY: number | null = null;

    function trackPointer(e: PointerEvent) {
      interactionPointerRef.current = { x: e.clientX, y: e.clientY };
    }

    function trackTouch(e: TouchEvent) {
      const touch = e.touches[0];
      if (touch) {
        interactionPointerRef.current = {
          x: touch.clientX,
          y: touch.clientY,
        };
      }
    }

    function updateCreateAtPointer(clientY: number) {
      const touchState = touchCreateRef.current;
      const columnEl = touchState?.targetEl.closest(
        `[data-day-index]`,
      ) as HTMLElement | null;
      const el = columnEl || gridRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const currentMinutes = Math.max(
        0,
        Math.min(
          pxToMinutes(clientY - rect.top, hourHeightRef.current),
          TOTAL_HOURS * 60 - SNAP_MINUTES,
        ),
      );

      setCreateDrag((prev) => {
        if (!prev) return prev;
        const minCreate = minCreateMinutes(hourHeightRef.current);
        if (touchState?.active) {
          const startMinutes = touchState.startMinutes ?? prev.startMinutes;
          const minMin = Math.min(startMinutes, currentMinutes);
          const maxMin = Math.max(startMinutes, currentMinutes) + SNAP_MINUTES;
          return {
            ...prev,
            startMinutes: minMin,
            endMinutes: Math.min(
              Math.max(maxMin, minMin + minCreate),
              TOTAL_HOURS * 60,
            ),
          };
        }

        if (!isCreateDragging.current) return prev;
        const endMinutes = Math.max(
          prev.startMinutes + minCreate,
          currentMinutes + SNAP_MINUTES,
        );
        return {
          ...prev,
          endMinutes: Math.min(endMinutes, TOTAL_HOURS * 60),
        };
      });
    }

    function tick() {
      const timeline = timelineRef.current;
      const pointer = interactionPointerRef.current;
      if (timeline && pointer) {
        const rect = timeline.getBoundingClientRect();
        const { top, bottom } = getVisibleTimeline(timeline);
        // Only a few hours show above a sheet: a thin edge and a slow scroll, or
        // the day would fly by.
        const overSheet = gridUnderSheetRef.current;
        const edgeSize = Math.min(overSheet ? 40 : 80, (bottom - top) / 3);
        const maxSpeed = overSheet ? 4 : 20;
        // Out in the open the edges work as usual again, even the one the
        // press started in.
        if (
          pressY === null ||
          (pointer.y >= top + edgeSize && pointer.y <= bottom - edgeSize)
        ) {
          pressY = pointer.y;
        }
        let speed =
          pointer.x >= rect.left && pointer.x <= rect.right
            ? edgeScrollSpeed(pointer.y, pressY, top, bottom, edgeSize, maxSpeed)
            : 0;
        // The stretch above a sheet is short, so a handle is often taken hold
        // of right at its edge: scroll only the way the finger has gone.
        if (overSheet && resizeRef.current) {
          const moved = pointer.y - resizeRef.current.startY;
          // At its shortest the event stops, and the day stops with it.
          const shortest =
            resizeTimesRef.current?.duration === MIN_DRAG_MINUTES &&
            (resizeRef.current.edge === "end" ? speed < 0 : speed > 0);
          if (
            shortest ||
            Math.abs(moved) < 8 ||
            Math.sign(moved) !== Math.sign(speed)
          ) {
            speed = 0;
          }
        }

        if (speed !== 0) {
          const before = timeline.scrollTop;
          timeline.scrollTop += speed;
          const scrollDelta = timeline.scrollTop - before;

          if (scrollDelta !== 0) {
            if (activeDragPage) {
              dragDeltaPxRef.current += scrollDelta;
              const minutes = snappedDragDeltaMin(dragDeltaPxRef.current);
              dragDeltaMinutesRef.current = minutes;
              setDragDeltaMinutes(minutes);
            } else if (resizeRef.current) {
              resizeToPointer(pointer.y);
            } else if (createDrag) {
              updateCreateAtPointer(pointer.y);
            }
          }
        }
      }

      frame = requestAnimationFrame(tick);
    }

    window.addEventListener("pointermove", trackPointer);
    window.addEventListener("touchmove", trackTouch, { passive: true });
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", trackPointer);
      window.removeEventListener("touchmove", trackTouch);
    };
  }, [activeDragPage !== null, resize !== null, createDrag !== null]);

  // ── Swipe navigation (manual touch + transform) ──
  const swipeTrackRef = useRef<HTMLDivElement>(null);
  const isNavigatingRef = useRef(false);
  const swipeTouchRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );
  const swipeDirRef = useRef<"x" | "y" | null>(null);
  const swipeOffsetRef = useRef(0);

  // Reset to center panel before paint
  useLayoutEffect(() => {
    const track = swipeTrackRef.current;
    if (!track) return;
    track.style.transition = "none";
    track.style.transform = `translateX(-100%)`;
    swipeOffsetRef.current = 0;
    requestAnimationFrame(() => {
      isNavigatingRef.current = false;
    });
  }, [selectedDate, viewMode]);

  const handleSwipeTouchStart = useCallback((e: React.TouchEvent) => {
    if (isNavigatingRef.current) return;
    if (e.touches.length > 1 || pinchRef.current) return;
    const touch = e.touches[0];
    swipeTouchRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };
    swipeDirRef.current = null;
    const track = swipeTrackRef.current;
    if (track) track.style.transition = "none";
  }, []);

  // Register touchmove natively with { passive: false } so preventDefault() works
  useEffect(() => {
    const track = swipeTrackRef.current;
    if (!track) return;
    const strip = track.parentElement!;

    function onTouchMove(e: TouchEvent) {
      // A wide week view has arrows in its header to step between weeks, and a
      // sideways drag there is usually an accident. A phone has no arrows, so
      // it swipes between weeks the way it does between days.
      if (viewMode === "week" && !isMobile) return;
      if (pinchRef.current || e.touches.length > 1) return;
      // The finger is moving or resizing an event, or drawing a new one:
      // sideways then means another day, not another week.
      if (
        dragActiveRef.current ||
        resizeRef.current ||
        touchCreateRef.current?.active
      )
        return;
      const start = swipeTouchRef.current;
      if (!start) return;
      const touch = e.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;

      if (!swipeDirRef.current) {
        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
          swipeDirRef.current = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        }
        return;
      }

      if (swipeDirRef.current === "y") return;

      e.preventDefault();
      swipeOffsetRef.current = dx;
      const pw = strip.clientWidth;
      track!.style.transform = `translateX(${-pw + dx}px)`;
    }

    strip.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => strip.removeEventListener("touchmove", onTouchMove);
  }, [viewMode, isMobile]);

  const handleSwipeTouchEnd = useCallback(() => {
    const start = swipeTouchRef.current;
    swipeTouchRef.current = null;
    if (!start || swipeDirRef.current !== "x") {
      swipeDirRef.current = null;
      return;
    }

    const track = swipeTrackRef.current;
    if (!track) return;

    const pw = track.parentElement!.clientWidth;
    const dx = swipeOffsetRef.current;
    const dt = Date.now() - start.time;
    const velocity = Math.abs(dx) / dt; // px/ms

    const VELOCITY_THRESHOLD = 0.3;
    const DISTANCE_THRESHOLD = pw * 0.25;

    let target: -1 | 0 | 1 = 0;
    if (dx > 0 && (velocity > VELOCITY_THRESHOLD || dx > DISTANCE_THRESHOLD)) {
      target = -1; // swiped right → prev
    } else if (
      dx < 0 &&
      (velocity > VELOCITY_THRESHOLD || -dx > DISTANCE_THRESHOLD)
    ) {
      target = 1; // swiped left → next
    }

    swipeOffsetRef.current = 0;
    swipeDirRef.current = null;

    // Settle the track to a panel: prev → translateX(0), center → translateX(-pw),
    // next → translateX(-2pw).
    const animateTo = (t: -1 | 0 | 1) => {
      const targetX = -pw - t * pw;
      const remainingDist = Math.abs(targetX - (-pw + dx));
      const duration =
        t === 0
          ? Math.min(250, Math.max(120, remainingDist * 0.8))
          : Math.min(
              300,
              Math.max(150, remainingDist / Math.max(velocity, 0.5)),
            );
      track.style.transition = `transform ${duration}ms cubic-bezier(0.2, 0, 0, 1)`;
      track.style.transform = `translateX(${targetX}px)`;
    };

    if (target === 0) {
      animateTo(0);
      return;
    }

    // A navigation would occur — guard an in-progress draft before committing.
    // On "keep editing" snap back to center so we don't strand a half-swipe.
    guardDiscard(
      () => {
        animateTo(target);
        const onEnd = () => {
          track.removeEventListener("transitionend", onEnd);
          isNavigatingRef.current = true;
          setSelectedDate((prev) => {
            const next = new Date(prev);
            const delta =
              target === -1
                ? viewMode === "week"
                  ? -7
                  : -1
                : viewMode === "week"
                  ? 7
                  : 1;
            next.setDate(next.getDate() + delta);
            return next;
          });
        };
        track.addEventListener("transitionend", onEnd);
      },
      () => animateTo(0),
    );
  }, [viewMode, guardDiscard]);

  // ── Zoom the hour scale (two-finger pinch, ⌘/Ctrl + wheel) ──

  // Re-anchor the timeline after a zoom so the time the gesture grabbed stays
  // under the fingers (or cursor) instead of the day sliding away.
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    const timeline = timelineRef.current;
    if (!anchor || !timeline) return;
    timeline.scrollTop = Math.max(
      0,
      anchor.gridOffset + anchor.anchorHours * hourHeight - anchor.viewportY,
    );
  }, [hourHeight]);

  // Cancel a pending/active long-press create: a second finger means zoom.
  const cancelTouchCreate = useCallback(() => {
    const state = touchCreateRef.current;
    if (state) clearTimeout(state.timer);
    touchCreateRef.current = null;
    isCreateDragging.current = false;
    interactionPointerRef.current = null;
    setCreateDrag(null);
  }, []);

  const persistHourHeight = useCallback(
    (value: number) => {
      setStoredHourHeight(Math.round(value));
    },
    [setStoredHourHeight],
  );

  useEffect(() => {
    const maybeTimeline = timelineRef.current;
    if (!maybeTimeline) return;
    const timeline: HTMLDivElement = maybeTimeline;

    const touchDistance = (a: Touch, b: Touch) =>
      Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    // Where hour 0 sits in the scroll content, and which hour a client Y is on.
    function measure(clientY: number) {
      const grid = gridRef.current;
      if (!grid) return null;
      const timelineRect = timeline.getBoundingClientRect();
      const gridRect = grid.getBoundingClientRect();
      return {
        gridOffset: gridRect.top - timelineRect.top + timeline.scrollTop,
        anchorHours: Math.min(
          TOTAL_HOURS,
          Math.max(0, (clientY - gridRect.top) / hourHeightRef.current),
        ),
        viewportY: clientY - timelineRect.top,
      };
    }

    function onTouchStart(e: TouchEvent) {
      if (e.touches.length !== 2 || dragActiveRef.current || resizeRef.current)
        return;
      const [a, b] = [e.touches[0], e.touches[1]];
      const startDistance = touchDistance(a, b);
      if (startDistance < 1) return;
      const anchor = measure((a.clientY + b.clientY) / 2);
      if (!anchor) return;

      pinchRef.current = {
        startDistance,
        startHourHeight: hourHeightRef.current,
        anchorHours: anchor.anchorHours,
        gridOffset: anchor.gridOffset,
      };
      // The single-touch gestures this interrupts must not resume on release.
      cancelTouchCreate();
      swipeTouchRef.current = null;
      swipeDirRef.current = null;
    }

    function onTouchMove(e: TouchEvent) {
      const pinch = pinchRef.current;
      if (!pinch || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault();

      const [a, b] = [e.touches[0], e.touches[1]];
      const distance = touchDistance(a, b);
      if (distance < 1) return;
      const midY = (a.clientY + b.clientY) / 2;

      zoomAnchorRef.current = {
        gridOffset: pinch.gridOffset,
        anchorHours: pinch.anchorHours,
        viewportY: midY - timeline.getBoundingClientRect().top,
      };
      setHourHeight(
        clampHourHeight(
          pinch.startHourHeight * (distance / pinch.startDistance),
        ),
      );
    }

    function onTouchEnd(e: TouchEvent) {
      if (!pinchRef.current || e.touches.length >= 2) return;
      pinchRef.current = null;
      const settled = Math.round(hourHeightRef.current);
      setHourHeight(settled);
      persistHourHeight(settled);
    }

    // Trackpad pinch arrives as a ctrl-wheel; ⌘ covers the explicit shortcut.
    function onWheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const anchor = measure(e.clientY);
      if (anchor) zoomAnchorRef.current = anchor;
      // Normalize the wheel delta: a trackpad reports pixels (fine-grained), but
      // a physical mouse reports lines (~±3/notch) or pages, which would barely
      // move the scale. Scale line/page steps up so a mouse notch zooms visibly.
      const step =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? e.deltaY * 16
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? e.deltaY * 400
            : e.deltaY;
      const next = clampHourHeight(
        hourHeightRef.current * Math.exp(-step / 180),
      );
      setHourHeight(next);
      if (zoomPersistTimerRef.current) {
        clearTimeout(zoomPersistTimerRef.current);
      }
      zoomPersistTimerRef.current = setTimeout(() => {
        zoomPersistTimerRef.current = null;
        persistHourHeight(hourHeightRef.current);
      }, 400);
    }

    timeline.addEventListener("touchstart", onTouchStart, { passive: true });
    timeline.addEventListener("touchmove", onTouchMove, { passive: false });
    timeline.addEventListener("touchend", onTouchEnd);
    timeline.addEventListener("touchcancel", onTouchEnd);
    timeline.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      timeline.removeEventListener("touchstart", onTouchStart);
      timeline.removeEventListener("touchmove", onTouchMove);
      timeline.removeEventListener("touchend", onTouchEnd);
      timeline.removeEventListener("touchcancel", onTouchEnd);
      timeline.removeEventListener("wheel", onWheel);
    };
  }, [cancelTouchCreate, persistHourHeight, viewMode]);

  useEffect(
    () => () => {
      if (zoomPersistTimerRef.current) {
        clearTimeout(zoomPersistTimerRef.current);
      }
    },
    [],
  );

  // ── Now indicator ──
  const [nowMinutes, setNowMinutes] = useState(() => {
    const now = wallNow();
    return now.getHours() * 60 + now.getMinutes();
  });

  useEffect(() => {
    const interval = setInterval(() => {
      const now = wallNow();
      setNowMinutes(now.getHours() * 60 + now.getMinutes());
      // Roll the reference "today" over when the wall clock crosses midnight
      setToday((prev) => (isSameDay(prev, now) ? prev : now));
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // The agenda's list, from the current moment as a wall date, ticking with
  // the now indicator.
  const agenda = useMemo(() => {
    if (viewMode !== "agenda") return null;
    const now = new Date(today);
    now.setHours(0, nowMinutes, 0, 0);
    return {
      now,
      ...trimAgenda(buildAgenda(pages ?? [], now), now, agendaSteps),
    };
  }, [viewMode, pages, today, nowMinutes, agendaSteps]);
  // The list has ended once a longer read found nothing new.
  const agendaEnded =
    !!agenda &&
    !agenda.more &&
    !!pages &&
    !isPlaceholderData &&
    agendaRead.lastCount === pages.length;
  // With everything it has read on show, the agenda reads a year further, so
  // "Show more" is there whenever something is left and gone when nothing is.
  useEffect(() => {
    if (!agenda || agenda.more || !pages || isPlaceholderData) return;
    setAgendaRead((read) =>
      read.lastCount === pages.length || read.days >= AGENDA_MAX_READ_DAYS
        ? read
        : { days: read.days + AGENDA_READ_DAYS, lastCount: pages.length },
    );
  }, [agenda, pages, isPlaceholderData]);

  // An undone event is often on a day that isn't on screen, so say what
  // happened rather than letting the keystroke look like it did nothing.
  const runUndo = useCallback(async () => {
    dismissScopeOffer();
    const entry = await popUndo();
    if (entry) toast({ message: entry.undoMessage });
  }, [popUndo, toast, dismissScopeOffer]);

  const runRedo = useCallback(async () => {
    dismissScopeOffer();
    const entry = await popRedo();
    if (entry) toast({ message: entry.redoMessage });
  }, [popRedo, toast, dismissScopeOffer]);

  // A new draft without a drag: the "c" key, and the phone's round button.
  // Land where the user is looking: the next quarter-hour when today is on
  // screen, the start of the working day otherwise. The draft opens with the
  // title focused on desktop, so a whole event is "c", type, ⌘↵ — no pointer,
  // and no drag to place a card the fields can restate.
  const createPageAtDefaultTime = useCallback(() => {
    const start = isToday
      ? Math.ceil(nowMinutes / SNAP_MINUTES) * SNAP_MINUTES
      : KEYBOARD_CREATE_START_MINUTES;
    createPageAtTime(
      Math.min(start, TOTAL_HOURS * 60 - KEYBOARD_CREATE_MINUTES),
      KEYBOARD_CREATE_MINUTES,
    );
  }, [createPageAtTime, isToday, nowMinutes]);

  // The widget's "New event" button lands here: a draft at the next
  // quarter-hour today, whichever day the calendar was left on.
  useNewEventLink(() => {
    guardDiscard(() => {
      const now = wallNow();
      const start =
        Math.ceil((now.getHours() * 60 + now.getMinutes()) / SNAP_MINUTES) *
        SNAP_MINUTES;
      setSelectedDate(now);
      createPageAtTime(
        Math.min(start, TOTAL_HOURS * 60 - KEYBOARD_CREATE_MINUTES),
        KEYBOARD_CREATE_MINUTES,
        now,
      );
    });
  }, firstSpaceId !== null);

  // ── Keyboard shortcuts ──
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        // The editor types into a hidden contenteditable and owns undo while it
        // has focus — its history is the document's, not the calendar's.
        target?.isContentEditable ||
        previewPageId ||
        draftEvent
      )
        return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        void (e.shiftKey ? runRedo() : runUndo());
        return;
      }
      if (mod && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        void runRedo();
        return;
      }
      // The single-letter shortcuts below must not swallow the browser's own
      // modifier combos (⌘P, ⌘T).
      if (mod || e.altKey) return;

      switch (e.key) {
        case "p":
          e.preventDefault();
          goToDay(-1);
          break;
        case "n":
          e.preventDefault();
          goToDay(1);
          break;
        case "t":
          e.preventDefault();
          goToToday();
          break;
        case "c":
          e.preventDefault();
          createPageAtDefaultTime();
          break;
        case "1":
          e.preventDefault();
          setViewMode("day");
          break;
        case "2":
          e.preventDefault();
          setViewMode("week");
          break;
        case "3":
          e.preventDefault();
          setViewMode("agenda");
          break;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    createPageAtDefaultTime,
    viewMode,
    previewPageId,
    draftEvent,
    runUndo,
    runRedo,
  ]);

  const noopHandler = useCallback(() => {}, []);

  // ── Render helpers ──

  // Phone: the open event can be stretched from either end.
  const hasEdgeHandles = (id: string) =>
    gridUnderSheet && id === (draftEvent ? "__draft__" : previewPageId);

  function renderHourLines() {
    return Array.from({ length: TOTAL_HOURS }, (_, hour) => (
      <div
        key={hour}
        className={style.hourLine}
        style={{ top: hour * hourHeight }}
      >
        {viewMode === "day" && hour % labelStep === 0 && (
          <span className={style.timeLabel}>{formatHour(hour)}</span>
        )}
      </div>
    ));
  }

  function renderDayColumn(
    dayDate: Date,
    dayPages: ICalendarPage[],
    columnIndex?: number,
  ) {
    const isDayToday = isSameDay(dayDate, today);

    return (
      <div
        key={columnIndex ?? 0}
        className={style.weekColumn}
        data-day-index={columnIndex}
        style={{ position: "relative", height: TOTAL_HOURS * hourHeight }}
      >
        {getLaidOutPages(dayPages, dayDate).map(({ page, layout }) => (
          <EventCard
            key={page.id}
            page={page}
            day={dayDate}
            layout={layout}
            hourHeight={hourHeight}
            onResizeStart={handleResizeStart}
            onEventClick={handleEventClick}
            onDuplicate={(id) => duplicatePage(id, { select: true })}
            onDelete={handleEventDelete}
            onToggleDone={handleToggleDone}
            compact={viewMode === "week"}
            isDraft={page.id === "__draft__"}
            selected={page.id === previewPageId}
            edgeHandles={hasEdgeHandles(page.id)}
          />
        ))}

        {/* Move-drag ghost */}
        {activeDragPage &&
          (() => {
            const ghost = getDragGhost();
            if (!ghost || !isSameDay(ghost.day, dayDate)) return null;
            const { startMinutes: newStartMin, duration } = ghost;
            const piece = clipToDay(newStartMin, duration);
            if (!piece) return null;
            const top = (piece.startMinutes / 60) * hourHeight;
            const height =
              ((piece.endMinutes - piece.startMinutes) / 60) * hourHeight;
            const layout = getTransientLayout(
              dayDate,
              {
                id: "__drag_ghost__",
                startMinutes: piece.startMinutes,
                duration: piece.endMinutes - piece.startMinutes,
              },
              activeDragPage.id,
            );

            const duplicating =
              isDuplicateDrag && activeDragPage.id !== "__draft__";

            return (
              <div
                className={style.dropGhost}
                style={{
                  top,
                  height,
                  ...getEventLaneInsets(layout, true),
                }}
              >
                <span
                  className={clsx(
                    style.dropGhostTime,
                    height < 18 && style.dropGhostTimeBelow,
                  )}
                >
                  {formatTimeRange(newStartMin, newStartMin + duration)}
                </span>
                {duplicating && (
                  <span className={style.dropGhostBadge}>
                    {t("calendar.copy", "Copy")}
                  </span>
                )}
              </div>
            );
          })()}

        {/* Create-drag preview */}
        {createDrag && isSameDay(createDrag.date, dayDate) && (
          <div
            className={style.dragPreview}
            style={{
              top: (createDrag.startMinutes / 60) * hourHeight,
              height:
                ((createDrag.endMinutes - createDrag.startMinutes) / 60) *
                hourHeight,
              ...getEventLaneInsets(
                getTransientLayout(dayDate, {
                  id: "__create_ghost__",
                  startMinutes: createDrag.startMinutes,
                  duration: createDrag.endMinutes - createDrag.startMinutes,
                }),
                true,
              ),
            }}
          >
            <span className={style.dragPreviewTime}>
              {formatTimeRange(createDrag.startMinutes, createDrag.endMinutes)}
            </span>
          </div>
        )}

        {/* Now indicator */}
        {isDayToday && (
          <>
            {viewMode === "week" && (
              <div
                className={style.nowIndicatorDot}
                style={{
                  top: (nowMinutes / 60) * hourHeight,
                  insetInlineStart: -4,
                  width: 8,
                  height: 8,
                }}
              />
            )}
            <div
              className={style.nowIndicator}
              style={{
                top: (nowMinutes / 60) * hourHeight,
                insetInlineStart: 0,
              }}
            />
          </>
        )}
      </div>
    );
  }

  // The start and end of the box being dragged in this week panel (a moved
  // event's landing spot, or a new event being drawn). Week columns too narrow
  // to hold the time inside the box show it in the hour gutter instead.
  function getWeekDragTimes(days: Date[]): number[] {
    let start: number;
    let end: number;
    const ghost = getDragGhost();
    if (ghost) {
      if (!days.some((d) => isSameDay(d, ghost.day))) return [];
      // A piece that still starts the day before shows from midnight.
      start = Math.max(0, ghost.startMinutes);
      end = ghost.startMinutes + ghost.duration;
    } else if (createDrag && days.some((d) => isSameDay(d, createDrag.date))) {
      start = createDrag.startMinutes;
      end = createDrag.endMinutes;
    } else if (
      isMobile &&
      resize &&
      resizeTimes &&
      days.some((d) => isSameDay(d, resize.day))
    ) {
      start = Math.max(0, resizeTimes.startMinutes);
      end = resizeTimes.startMinutes + resizeTimes.duration;
    } else {
      return [];
    }
    // A box too short for two lines of type keeps its start time only.
    const roomForBoth =
      ((end - start) / 60) * hourHeight >= DRAG_TIME_CLEARANCE_PX;
    return roomForBoth && end <= TOTAL_HOURS * 60 ? [start, end] : [start];
  }

  function renderWeekPanel(days: Date[], isCenter: boolean) {
    const dragTimes = getWeekDragTimes(days);
    return (
      <div
        ref={isCenter ? gridRef : undefined}
        className={clsx(style.weekGrid, !isMobile && style.weekSheet)}
        style={{ height: TOTAL_HOURS * hourHeight }}
        onMouseDown={isCenter ? handleGridMouseDown : undefined}
        onTouchStart={isCenter ? handleGridTouchStart : undefined}
        onTouchEnd={isCenter ? handleGridTouchEnd : undefined}
        onTouchCancel={isCenter ? handleGridTouchEnd : undefined}
      >
        <div className={style.weekTimeLabels}>
          {Array.from({ length: TOTAL_HOURS }, (_, hour) =>
            hour % labelStep === 0 ? (
              <div
                key={hour}
                className={style.weekTimeLabel}
                // Step aside for a drag time that lands on this label. Only
                // matters while the drag times are shown (narrow columns).
                data-under-drag-time={
                  dragTimes.some(
                    (min) =>
                      Math.abs((min / 60 - hour) * hourHeight) <
                      DRAG_TIME_CLEARANCE_PX,
                  ) || undefined
                }
                style={{ top: hour * hourHeight }}
              >
                {formatHour(hour)}
              </div>
            ) : null,
          )}
          {dragTimes.map((min) => (
            <div
              key={min}
              className={style.weekDragTime}
              style={{ top: (min / 60) * hourHeight }}
            >
              {formatGutterTime(min)}
            </div>
          ))}
        </div>
        {days.map((day, i) => {
          let dayPages = getPagesForDay(day);
          if (!isCenter && activeDragPage) {
            dayPages = dayPages.filter((p) => p.id !== activeDragPage.id);
          }
          return (
            <div
              key={i}
              className={clsx(
                style.weekColumnWrapper,
                i === openDayIndex && style.weekColumnOpen,
                isCenter && i === hintDayIndex && style.weekColumnHint,
              )}
              style={i === openDayIndex ? { flexGrow: OPEN_DAY_GROW } : undefined}
              data-day-index={isCenter ? i : undefined}
              {...(isCenter && clickOpensDay && dayHoverProps(i))}
            >
              {Array.from({ length: TOTAL_HOURS }, (_, hour) => (
                <div
                  key={hour}
                  className={style.weekHourLine}
                  style={{ top: hour * hourHeight }}
                />
              ))}
              {renderDayColumn(day, dayPages, isCenter ? i : undefined)}
            </div>
          );
        })}
        {/* Keep dragged EventCard mounted during edge-drag navigation */}
        {/* {isCenter &&
          activeDragPage &&
          !days.some((day) =>
            getPagesForDay(day).some((p) => p.id === activeDragPage!.id),
          ) && (
            <EventCard
              key={activeDragPage.id}
              page={activeDragPage}
              onResizeStart={noopHandler}
              onEventClick={noopHandler}
              compact
              isDraft={activeDragPage.id === "__draft__"}
            />
          )} */}
      </div>
    );
  }

  // Every calendar view, in menu order. A new view is one more entry here.
  const viewOptions: { mode: ViewMode; label: string }[] = [
    { mode: "day", label: t("calendar.day", "Day") },
    { mode: "week", label: t("calendar.week", "Week") },
    { mode: "agenda", label: t("calendar.agenda.label", "Agenda") },
  ];
  // The agenda runs from now on: no day to step through, no month to pick.
  const isAgenda = viewMode === "agenda";
  const agendaHeading = t("calendar.agenda.heading", "Up next");
  // Whether today is already on screen, so "Today" would do nothing.
  const todayShown =
    isAgenda ||
    (viewMode === "week"
      ? weekDays.some((day) => isSameDay(day, today))
      : isToday);

  // Creation from the all-day row follows the hour grid's rule: not while a
  // popover preview is open, nor on the press that closed one.
  const canCreateAllDay = () =>
    !(
      (!sidebarMode && (previewPageId || draftEvent)) ||
      previewJustClosedRef.current
    );

  // The corner over the hour labels: empty, or the week's number when the
  // Date & Time settings ask for it.
  const weekNumber = { number: getWeekNumber(selectedDate) };
  const weekNumberName = t(
    "calendar.weekNumber",
    "Week {{number}}",
    weekNumber,
  );
  const weekCorner = (
    <div className={style.weekTimeLabelSpacer}>
      {showWeekNumbers && (
        <span title={weekNumberName} aria-label={weekNumberName}>
          {t("calendar.weekNumberShort", "W{{number}}", weekNumber)}
        </span>
      )}
    </div>
  );

  const allDayRow = (days: Date[], openIndex?: number) => (
    <AllDayRow
      days={days}
      openIndex={openIndex}
      hintIndex={hintDayIndex}
      dayHoverProps={clickOpensDay ? dayHoverProps : undefined}
      pages={allDayPages}
      canCreate={canCreateAllDay}
      onCreate={createAllDayDraft}
      onEventClick={handleEventClick}
      onDuplicate={(id) => duplicatePage(id, { select: true })}
      onDelete={handleEventDelete}
      onToggleDone={handleToggleDone}
    />
  );

  return (
    <div className={clsx(style.container, isAgenda && style.containerAgenda)}>
      <TopActionBarPortal>
        <div className={clsx(style.headerNav, isAgenda && "hidden!")}>
          <button
            type="button"
            className={style.headerNavButton}
            onClick={() => goToDay(-1)}
            aria-label={t("calendar.previous", "Previous")}
          >
            {isRtl ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
          <button
            type="button"
            className={style.todayButton}
            onClick={goToToday}
          >
            {t("common.today", "Today")}
          </button>
          <button
            type="button"
            className={style.headerNavButton}
            onClick={() => goToDay(1)}
            aria-label={t("calendar.next", "Next")}
          >
            {isRtl ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
          </button>
        </div>
        {isAgenda ? (
          <span
            className={clsx(style.headerTitle, style.headerTitleDesktop)}
            data-window-drag
          >
            {agendaHeading}
          </span>
        ) : (
          <HeaderDatePicker
            className={style.headerTitle}
            unit={viewMode === "week" ? "week" : "day"}
            date={selectedDate}
            today={today}
            showWeekNumbers={showWeekNumbers}
            onSelect={(date) => guardDiscard(() => setSelectedDate(date))}
          />
        )}
        {/* Phone: the month. Apple draws a capsule with the short name ("Dec")
            so the bar keeps free room beside "Today"; Material draws it as the
            bar's title, the whole name with a drop-down arrow after it. */}
        <div className={style.monthSlot}>
          {/* Agenda: no month. Material names the view in the bar; Apple
              leaves the bar free and the view draws its own large title. */}
          {isAgenda && (
            <span
              className={clsx(
                style.headerTitle,
                "hidden material:inline px-1",
              )}
            >
              {agendaHeading}
            </span>
          )}
          <button
            type="button"
            className={clsx(
              style.headerTitle,
              style.headerTitleMobile,
              style.miniCalTrigger,
              "bar-button w-auto px-4",
              isAgenda && "hidden!",
            )}
            onClick={() => setMiniCalOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={miniCalOpen}
          >
            <span className={style.monthName}>
              <span className="material:hidden">
                {formatMonthShort(selectedDate)}
              </span>
              <span className="hidden material:inline">
                {formatMonthLong(selectedDate)}
              </span>
            </span>
            <ChevronDown size={14} aria-hidden />
          </button>
        </div>
        <DateTimePickerOverlay
          open={miniCalOpen}
          onClose={() => setMiniCalOpen(false)}
          selectedYear={overlayYear}
          selectedMonth={overlayMonth}
          selectedDay={overlayDay}
          setSelectedYear={setOverlayYear}
          setSelectedMonth={setOverlayMonth}
          setSelectedDay={setOverlayDay}
          selectedHour="00"
          selectedMinute="00"
          setSelectedHour={() => {}}
          setSelectedMinute={() => {}}
          value={overlayValue}
          id="mini-cal"
          timezone={tz}
          type="date"
          maxDate="9999-12-31"
          minDate="0001-01-01"
        />
        {/* Phone: "Today" shows only when today is off screen, and the view is
            one control that opens a menu, so more views fit later. Apple draws
            both as capsules; Material draws "Today" as an icon button with
            today's number in a small square, and the view as a text button.
            On a wide window the views stay a switch. */}
        <div className={style.viewGroup}>
          {!todayShown && (
            <button
              type="button"
              className={clsx(
                style.todayButtonMobile,
                "bar-button w-auto px-4",
              )}
              onClick={goToToday}
            >
              <span className={style.todayLabel}>
                {t("common.today", "Today")}
              </span>
              <span className={style.todayBadge} aria-hidden>
                {today.getDate()}
              </span>
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={clsx(
                  style.viewMenuTrigger,
                  "bar-button w-auto px-4",
                )}
              >
                {viewOptions.find((o) => o.mode === viewMode)?.label}
                <ChevronDown size={14} aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
              <DropdownMenuRadioGroup
                value={viewMode}
                onValueChange={(mode) => setViewMode(mode as ViewMode)}
              >
                {viewOptions.map((o) => (
                  <DropdownMenuRadioItem key={o.mode} value={o.mode}>
                    {o.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className={style.viewToggle}>
            {viewOptions.map((o) => (
              <button
                type="button"
                key={o.mode}
                className={clsx(
                  style.viewToggleButton,
                  viewMode === o.mode && style.viewToggleActive,
                )}
                aria-pressed={viewMode === o.mode}
                onClick={() => setViewMode(o.mode)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </TopActionBarPortal>

      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
        autoScroll={false}
      >
        {isAgenda ? (
          /* ── Agenda ── */
          <AgendaView
            days={agenda?.days ?? []}
            more={agenda?.more ?? false}
            ended={agendaEnded}
            now={agenda?.now ?? today}
            selectedId={previewPageId}
            onEventClick={handleEventClick}
            onToggleDone={handleToggleDone}
            onDuplicate={(id) => duplicatePage(id, { select: true })}
            onDelete={handleEventDelete}
            onShowMore={() => setAgendaSteps((s) => s + 1)}
            onCreate={createPageAtDefaultTime}
            onSplitChange={setAgendaSplit}
            onLeaveSeries={leaveSeries}
            onRejoinSeries={rejoinSeries}
          />
        ) : viewMode === "day" ? (
          /* ── Day View ── */
          <>
            {isMobile ? (
              /* Phone: the week. Apple draws it in one curved card with the
                 picked day a grey pill; Material draws it flat on the page
                 with the picked day a grey circle and a rule under the row.
                 Today is green type, and a dot marks a day that has something
                 on it. */
              <div className={style.weekStrip}>
                {weekDays.map((day, i) => {
                  const picked = isSameDay(day, selectedDate);
                  const hasEvents = getPagesForDay(day).some(
                    (p) => p.id !== "__draft__",
                  );
                  return (
                    <button
                      type="button"
                      key={i}
                      className={clsx(
                        style.weekStripDay,
                        picked && style.weekStripPicked,
                        isSameDay(day, today) && style.weekStripToday,
                      )}
                      aria-current={picked ? "date" : undefined}
                      aria-label={formatDate(day)}
                      onClick={() => guardDiscard(() => setSelectedDate(day))}
                    >
                      <span className={style.weekStripName} aria-hidden>
                        {narrowDayName(day)}
                      </span>
                      <span className={style.weekStripNumber}>
                        {day.getDate()}
                        {hasEvents && (
                          <i className={style.weekStripDot} aria-hidden />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className={style.dayHeader}>
                {weekCorner}
                <div
                  className={clsx(
                    style.dayHeaderDay,
                    isToday && style.weekDayHeaderToday,
                  )}
                >
                  <span className={style.weekDayName}>
                    {shortDayName(selectedDate)}
                  </span>
                  <span className={style.weekDayNumber}>
                    {selectedDate.getDate()}
                  </span>
                </div>
              </div>
            )}
            {allDayRow(selectedDays)}
            <div className={style.timeline} {...timelineProps}>
              <div
                className={style.swipeStrip}
                /* Day view pans between days on a horizontal drag, so the
                   sidebar's open-drag must keep its hands off this one. A
                   drag from the screen's edge still opens the sidebar. */
                data-drawer-swipe="off"
                onTouchStart={handleSwipeTouchStart}
                onTouchEnd={handleSwipeTouchEnd}
                onTouchCancel={handleSwipeTouchEnd}
              >
                <div className={style.swipeTrack} ref={swipeTrackRef}>
                  {/* Previous day */}
                  <div className={style.swipePanel}>
                    <div
                      className={style.timelineGrid}
                      style={{ height: TOTAL_HOURS * hourHeight }}
                    >
                      {renderHourLines()}
                      {getLaidOutPages(
                        getPagesForDay(prevDate).filter(
                          (p) => !activeDragPage || p.id !== activeDragPage.id,
                        ),
                        prevDate,
                      ).map(({ page, layout }) => (
                        <EventCard
                          key={page.id}
                          page={page}
                          day={prevDate}
                          layout={layout}
                          hourHeight={hourHeight}
                          onResizeStart={noopHandler}
                          onEventClick={noopHandler}
                          isDraft={false}
                        />
                      ))}
                      {isSameDay(prevDate, today) && (
                        <>
                          <div
                            className={style.nowIndicatorDot}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                          <div
                            className={style.nowIndicator}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Current day */}
                  <div className={style.swipePanel}>
                    <div
                      ref={gridRef}
                      className={style.timelineGrid}
                      style={{ height: TOTAL_HOURS * hourHeight }}
                      onMouseDown={handleGridMouseDown}
                      onTouchStart={handleGridTouchStart}
                      onTouchEnd={handleGridTouchEnd}
                      onTouchCancel={handleGridTouchEnd}
                    >
                      {renderHourLines()}

                      {getLaidOutPages(
                        getPagesForDay(selectedDate),
                        selectedDate,
                      ).map(({ page, layout }) => (
                        <EventCard
                          key={page.id}
                          page={page}
                          day={selectedDate}
                          layout={layout}
                          hourHeight={hourHeight}
                          onResizeStart={handleResizeStart}
                          onEventClick={handleEventClick}
                          onDuplicate={(id) =>
                            duplicatePage(id, { select: true })
                          }
                          onDelete={handleEventDelete}
                          onToggleDone={handleToggleDone}
                          isDraft={page.id === "__draft__"}
                          selected={page.id === previewPageId}
                          edgeHandles={hasEdgeHandles(page.id)}
                        />
                      ))}

                      {/* Keep dragged EventCard mounted during edge-drag navigation */}
                      {/* {activeDragPage &&
                      !getPagesForDay(selectedDate).some(
                        (p) => p.id === activeDragPage.id,
                      ) && (
                        <EventCard
                          key={activeDragPage.id}
                          page={activeDragPage}
                          onResizeStart={noopHandler}
                          onEventClick={noopHandler}
                          isDraft={activeDragPage.id === "__draft__"}
                        />
                      )} */}

                      {/* Move-drag ghost preview on grid */}
                      {activeDragPage &&
                        (() => {
                          const ghost = getDragGhost();
                          if (!ghost) return null;
                          const { startMinutes: newStartMin, duration } = ghost;
                          const piece = clipToDay(newStartMin, duration);
                          if (!piece) return null;
                          const top = (piece.startMinutes / 60) * hourHeight;
                          const height =
                            ((piece.endMinutes - piece.startMinutes) / 60) *
                            hourHeight;
                          const layout = getTransientLayout(
                            selectedDate,
                            {
                              id: "__drag_ghost__",
                              startMinutes: piece.startMinutes,
                              duration: piece.endMinutes - piece.startMinutes,
                            },
                            activeDragPage.id,
                          );

                          return (
                            <div
                              className={style.dropGhost}
                              style={{
                                top,
                                height,
                                ...getEventLaneInsets(layout, false),
                              }}
                            >
                              <span
                                className={clsx(
                                  style.dropGhostTime,
                                  height < 18 && style.dropGhostTimeBelow,
                                )}
                              >
                                {formatTimeRange(
                                  newStartMin,
                                  newStartMin + duration,
                                )}
                              </span>
                            </div>
                          );
                        })()}

                      {/* Resize ghost time label */}
                      {resize &&
                        resizeTimes &&
                        (() => {
                          const edgeMin =
                            resize.edge === "start"
                              ? resizeTimes.startMinutes
                              : resizeTimes.startMinutes + resizeTimes.duration;
                          const top = (edgeMin / 60) * hourHeight;
                          return (
                            <div
                              className={style.resizeTimeLabel}
                              style={{ top }}
                            >
                              {formatTime(edgeMin)}
                            </div>
                          );
                        })()}

                      {/* Create-drag preview */}
                      {createDrag && (
                        <div
                          className={style.dragPreview}
                          style={{
                            top: (createDrag.startMinutes / 60) * hourHeight,
                            height:
                              ((createDrag.endMinutes -
                                createDrag.startMinutes) /
                                60) *
                              hourHeight,
                            ...getEventLaneInsets(
                              getTransientLayout(selectedDate, {
                                id: "__create_ghost__",
                                startMinutes: createDrag.startMinutes,
                                duration:
                                  createDrag.endMinutes -
                                  createDrag.startMinutes,
                              }),
                              false,
                            ),
                          }}
                        >
                          <span className={style.dragPreviewTime}>
                            {formatTimeRange(
                              createDrag.startMinutes,
                              createDrag.endMinutes,
                            )}
                          </span>
                        </div>
                      )}

                      {/* Now indicator */}
                      {isToday && (
                        <>
                          <div
                            className={style.nowIndicatorDot}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                          <div
                            className={style.nowIndicator}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Next day */}
                  <div className={style.swipePanel}>
                    <div
                      className={style.timelineGrid}
                      style={{ height: TOTAL_HOURS * hourHeight }}
                    >
                      {renderHourLines()}
                      {getLaidOutPages(
                        getPagesForDay(nextDate).filter(
                          (p) => !activeDragPage || p.id !== activeDragPage.id,
                        ),
                        nextDate,
                      ).map(({ page, layout }) => (
                        <EventCard
                          key={page.id}
                          page={page}
                          day={nextDate}
                          layout={layout}
                          hourHeight={hourHeight}
                          onResizeStart={noopHandler}
                          onEventClick={noopHandler}
                          isDraft={false}
                        />
                      ))}
                      {isSameDay(nextDate, today) && (
                        <>
                          <div
                            className={style.nowIndicatorDot}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                          <div
                            className={style.nowIndicator}
                            style={{ top: (nowMinutes / 60) * hourHeight }}
                          />
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* ── Week View ── */
          <>
            <div className={style.timeline} {...timelineProps}>
              <div className={style.weekHeaderSticky}>
                <div
                  className={clsx(
                    style.weekHeader,
                    !isMobile && style.weekHeaderSheet,
                  )}
                >
                  {weekCorner}
                  {weekDays.map((day, i) => {
                    const open = i === openDayIndex;
                    const className = clsx(
                      style.weekDayHeader,
                      isSameDay(day, today) && style.weekDayHeaderToday,
                      open && style.weekDayHeaderOpen,
                      i === hintDayIndex && style.weekDayHeaderHint,
                    );
                    const current = isSameDay(day, today) ? "date" : undefined;
                    const label = (
                      <>
                        <span className={style.weekDayName}>
                          {shortDayName(day)}
                        </span>
                        <span className={style.weekDayNumber}>
                          {day.getDate()}
                        </span>
                      </>
                    );
                    // On a phone the day names are only labels: every day
                    // keeps the same width there, so there is none to open.
                    return isMobile ? (
                      <div key={i} className={className} aria-current={current}>
                        {label}
                      </div>
                    ) : (
                      <button
                        type="button"
                        key={i}
                        className={className}
                        style={open ? { flexGrow: OPEN_DAY_GROW } : undefined}
                        aria-current={current}
                        aria-pressed={open}
                        onClick={() => openWeekDay(day)}
                        {...dayHoverProps(i)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {allDayRow(weekDays, openDayIndex)}
              </div>
              <div
                className={style.swipeStrip}
                /* Pans between weeks on a phone, as the day strip does. */
                data-drawer-swipe="off"
                onTouchStart={handleSwipeTouchStart}
                onTouchEnd={handleSwipeTouchEnd}
                onTouchCancel={handleSwipeTouchEnd}
              >
                <div className={style.swipeTrack} ref={swipeTrackRef}>
                  <div className={style.swipePanel}>
                    {renderWeekPanel(prevWeekDays, false)}
                  </div>
                  <div className={style.swipePanel}>
                    {renderWeekPanel(weekDays, true)}
                  </div>
                  <div className={style.swipePanel}>
                    {renderWeekPanel(nextWeekDays, false)}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </DndContext>

      {/* Phone: the button that starts a new page on this day: the round bar
          button, or Material's FAB with a plus. It steps aside while a sheet
          is open. */}
      {newPageButtonShown && (
        <button
          type="button"
          className={clsx("bar-button fab", style.newEventButton)}
          onClick={createPageAtDefaultTime}
          aria-label={t("page.newPage", "New page")}
        >
          <SquarePen className="material:hidden" aria-hidden />
          <Plus className="hidden material:block" aria-hidden />
        </button>
      )}

      <EventPreview
        pageId={previewEntry?.pageId ?? previewPageId}
        occurrence={isOccurrence(previewEntry) ? previewEntry : null}
        onOccurrenceReschedule={rescheduleOccurrence}
        onOccurrenceArchive={archiveOccurrence}
        onOccurrenceLeave={leaveSeries}
        onOccurrenceRejoin={rejoinSeries}
        onOccurrenceSplit={splitSeriesFrom}
        anchor={previewAnchor}
        onClose={handlePreviewClose}
        sidebarMode={sidebarMode ?? false}
        onSidebarModeChange={setSidebarMode}
        notesElsewhere={isAgenda && agendaSplit}
        overGrid={previewOverGrid}
        onDuplicate={() => {
          if (previewPageId)
            void duplicatePage(previewPageId, { select: true });
        }}
        draft={draftEvent}
        onDraftSave={handleDraftSave}
        onDraftScheduleChange={(scheduledAt, duration, allDay) =>
          changeDraft({
            scheduledAt,
            duration,
            ...(allDay !== undefined && { allDay }),
          })
        }
        onDraftContentChange={setDraftHasContent}
        onArchived={recordArchiveUndo}
        onScheduleEdited={handlePreviewScheduleEdited}
        onTaskToggled={handlePreviewTaskToggled}
        onToggleDone={handleToggleDone}
        calendarInteractionActive={
          activeDragPage !== null || resize !== null || createDrag !== null
        }
      />
    </div>
  );
}
