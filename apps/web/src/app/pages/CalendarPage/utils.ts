import { DateTime } from "luxon";
import type { ICalendarPage } from "../../api/pages.api";
import {
  formatTimePreferred,
  formatDatePreferred,
  createDateTimeFormatter,
  getWeekStart,
  getResolvedTimezone,
} from "@/lib/dateTimePreferences";

// ── Constants ──

// The hour scale is zoomable (pinch on touch, ⌘/Ctrl + wheel on desktop), so
// every px↔time conversion takes the current hour height instead of reading a
// constant. `DEFAULT_HOUR_HEIGHT` is only the starting point.
export const DEFAULT_HOUR_HEIGHT = 60;
export const MIN_HOUR_HEIGHT = 20;
export const MAX_HOUR_HEIGHT = 180;
export const TOTAL_HOURS = 24;
export const MINUTES_PER_DAY = TOTAL_HOURS * 60;
// Time snaps to 15-minute lines at every zoom level. Zooming out only shrinks
// the pixels per step, never the granularity, so an event can still be placed
// or resized to the quarter-hour when the day is scaled down.
export const SNAP_MINUTES = 15;
export const MIN_DRAG_MINUTES = 15;

/**
 * Minimum duration for a newly created event, scaled to the current zoom.
 * Zoomed out, a 15-minute card shrinks to a few unreadable, un-grabbable
 * pixels, so grow the create size to keep a fresh event at least as tall as a
 * snap step looks at the default zoom. Users who want a shorter block can zoom
 * in or edit it in the drawer. At the default zoom (or closer) this is just
 * SNAP_MINUTES, so normal creation is unchanged.
 */
export function minCreateMinutes(hourHeight: number): number {
  const steps = Math.max(1, Math.ceil(DEFAULT_HOUR_HEIGHT / hourHeight));
  return steps * SNAP_MINUTES;
}

/**
 * Where a keyboard-created event starts on a day that isn't today, and how long
 * it runs. A drag says both with the pointer; pressing "c" has to pick, so it
 * picks the start of the working day and an hour — both editable before saving.
 */
export const KEYBOARD_CREATE_START_MINUTES = 9 * 60;
export const KEYBOARD_CREATE_MINUTES = 60;

export type ViewMode = "day" | "week" | "agenda";

export interface CalendarInterval {
  id: string;
  startMinutes: number;
  duration: number;
}

export interface CalendarEventLayout {
  lane: number;
  laneCount: number;
}

// Cards render their real duration, so lanes are assigned from real times too
// and events that touch stay full width. The floor only keeps zero-duration
// events from stacking invisibly.
const MIN_LAYOUT_MINUTES = 1;

// ── Display time zone ──
//
// The grid works in "wall dates": plain Dates whose local components carry the
// wall-clock time of the preferred display zone (Settings → Date & Time).
// Stored instants are converted at the boundary — zonedWallDate on the way in,
// wallDateToUtcIso on the way out — so the grid's local-Date math (setHours,
// getDay, …) needs no zone awareness. With the default "system" preference
// every conversion is the identity.

/** Stored instant → wall date in the display zone. */
export function zonedWallDate(iso: string): Date {
  const d = DateTime.fromISO(iso).setZone(getResolvedTimezone());
  return new Date(
    d.year,
    d.month - 1,
    d.day,
    d.hour,
    d.minute,
    d.second,
    d.millisecond,
  );
}

/** Wall date in the display zone → UTC ISO instant for storage. */
export function wallDateToUtcIso(date: Date): string {
  return DateTime.fromJSDate(date)
    .setZone(getResolvedTimezone(), { keepLocalTime: true })
    .toUTC()
    .toISO()!;
}

/** Wall-date epoch ms → the instant epoch ms it represents in the display zone. */
export function wallMsToInstantMs(ms: number): number {
  return DateTime.fromMillis(ms)
    .setZone(getResolvedTimezone(), { keepLocalTime: true })
    .toMillis();
}

/** The current moment as a wall date in the display zone. */
export function wallNow(): Date {
  return zonedWallDate(new Date().toISOString());
}

// ── Helpers ──

// The label beside an hour line. On a 24-hour clock a bare "9" does not read
// as a time, so it is "09:00"; a 12-hour clock already says "9 AM".
export function formatHour(hour: number): string {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  const clock = createDateTimeFormatter({ hour: "2-digit", minute: "2-digit" });
  if (clock.resolvedOptions().hour12 === false) {
    // h23, so midnight is "00:00" and never "24:00".
    return new Intl.DateTimeFormat(clock.resolvedOptions().locale, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }
  return formatTimePreferred(date, { hour: "numeric" });
}

export function formatDate(date: Date): string {
  return formatDatePreferred(date, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** {@link formatDate} for where there is little room ("Thu, Dec 31, 2026"). */
export function formatDateShort(date: Date): string {
  return formatDatePreferred(date, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatWeekRange(date: Date): string {
  const { start, end } = getWeekRange(date);
  const formatter = createDateTimeFormatter({
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return formatter.formatRange(new Date(start), new Date(end));
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function getDayRange(date: Date): { start: number; end: number } {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return { start: start.getTime(), end: end.getTime() };
}

export function getWeekRange(date: Date): { start: number; end: number } {
  const d = new Date(date);
  const dow = d.getDay(); // 0=Sun
  const ws = getWeekStart();
  const diff = (dow - ws + 7) % 7;
  const first = new Date(d);
  first.setDate(d.getDate() - diff);
  first.setHours(0, 0, 0, 0);
  const last = new Date(first);
  last.setDate(first.getDate() + 6);
  last.setHours(23, 59, 59, 999);
  return { start: first.getTime(), end: last.getTime() };
}

/**
 * The number of the week `date` falls in, counted the way the week start asks
 * for. A Monday week is the ISO one: week 1 is the week with the year's first
 * Thursday. A Sunday or Saturday week counts from the week 1 January is in, as
 * calendars in those regions do. Either way the last days of December can
 * already be in week 1.
 */
export function getWeekNumber(date: Date): number {
  const { start } = getWeekRange(date);
  // The day that decides which year the week belongs to: its Thursday for an
  // ISO week, its last day otherwise.
  const anchor = new Date(start);
  anchor.setDate(anchor.getDate() + (getWeekStart() === 1 ? 3 : 6));
  const yearStart = new Date(anchor.getFullYear(), 0, 1);
  const dayOfYear = Math.round(
    (anchor.getTime() - yearStart.getTime()) / 86_400_000,
  );
  return Math.floor(dayOfYear / 7) + 1;
}

/**
 * The month grid behind the week picker: six weeks from the one `month` starts
 * in. Always six, so the picker keeps its height from month to month.
 */
export function getMonthWeeks(month: Date): Date[][] {
  return Array.from({ length: 6 }, (_, i) =>
    getWeekDays(new Date(month.getFullYear(), month.getMonth(), 1 + i * 7)),
  );
}

/**
 * How much wider the open day of a week is than each of the other six. It takes
 * that width from them, so the week always fits the window.
 */
export const OPEN_DAY_GROW = 2.2;

/** The week's columns as grid tracks, with the open day (if any) wider. */
export function weekTracks(count: number, openIndex: number): string {
  return Array.from(
    { length: count },
    (_, i) => `minmax(0, ${i === openIndex ? OPEN_DAY_GROW : 1}fr)`,
  ).join(" ");
}

export function getWeekDays(date: Date): Date[] {
  const { start } = getWeekRange(date);
  const first = new Date(start);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(first);
    d.setDate(first.getDate() + i);
    return d;
  });
}

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const date = new Date();
  date.setHours(h, m, 0, 0);
  if (m === 0) {
    return formatTimePreferred(date, { hour: "numeric" });
  }
  return formatTimePreferred(date, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * A time short enough for the narrow hour gutter. On the hour it matches the
 * gutter's own labels ("13:00", "1 PM"); off the hour a 12-hour clock drops
 * its AM/PM ("12:45"), which the hour labels around it already say.
 */
export function formatGutterTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return formatHour(h);
  const date = new Date();
  date.setHours(h, m, 0, 0);
  const clock = createDateTimeFormatter({ hour: "numeric", minute: "2-digit" });
  if (clock.resolvedOptions().hour12 === false) return clock.format(date);
  return clock
    .formatToParts(date)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
}

export function formatEventTime(
  timestamp: string,
  duration?: number | null,
): string {
  const date = zonedWallDate(timestamp);
  const startMin = date.getHours() * 60 + date.getMinutes();
  if (duration) {
    return formatTimeRange(startMin, startMin + duration);
  }
  return formatTime(startMin);
}

/**
 * Format a time-of-day range. Either end may fall outside the day (negative,
 * or past midnight) when an event crosses midnight; both are shown as plain
 * times then, since `formatRange` would spell out the two dates.
 */
export function formatTimeRange(startMinutes: number, endMinutes: number): string {
  const toDate = (minutes: number) => {
    const m = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const date = new Date();
    date.setHours(Math.floor(m / 60), m % 60, 0, 0);
    return date;
  };
  const formatter = createDateTimeFormatter({
    hour: "numeric",
    minute: "2-digit",
  });
  const start = toDate(startMinutes);
  const end = toDate(endMinutes);
  if (startMinutes >= 0 && endMinutes <= MINUTES_PER_DAY) {
    return formatter.formatRange(start, end);
  }
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}

export function clampHourHeight(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_HOUR_HEIGHT;
  return Math.min(MAX_HOUR_HEIGHT, Math.max(MIN_HOUR_HEIGHT, px));
}

/**
 * Hours between rendered time labels. Zoomed out, one label per hour would
 * collide, so thin them out while keeping the hour lines.
 */
export function hourLabelStep(hourHeight: number): number {
  if (hourHeight < 26) return 3;
  if (hourHeight < 40) return 2;
  return 1;
}

export function pxToMinutes(px: number, hourHeight: number): number {
  const raw = (px / hourHeight) * 60;
  return Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
}

export function snapPx(px: number, hourHeight: number): number {
  const snap = (SNAP_MINUTES / 60) * hourHeight;
  return Math.round(px / snap) * snap;
}

// Snap an absolute start-minute to the 15-minute grid, so a dragged event lands
// on a grid line rather than preserving the original off-grid offset.
export function snapStartMin(startMin: number): number {
  return Math.round(startMin / SNAP_MINUTES) * SNAP_MINUTES;
}

export function pageToStartMin(page: ICalendarPage): number {
  const d = zonedWallDate(page.scheduledAt);
  return d.getHours() * 60 + d.getMinutes();
}

// ── Events across midnight ──
//
// An event that runs past midnight is drawn as one piece per day it covers.
// Every grid computation works in minutes from the start of the day being
// drawn, so the piece on the second day starts at a negative minute.

/** Whole days from `b` to `a`, by calendar date (23- and 25-hour days count as one). */
function daysBetween(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ua - ub) / 86_400_000);
}

/**
 * Where an event starts, in minutes from the start of `day`. Negative when it
 * started on an earlier day.
 */
export function pageStartMinOnDay(page: ICalendarPage, day: Date): number {
  const start = zonedWallDate(page.scheduledAt);
  return (
    daysBetween(start, day) * MINUTES_PER_DAY +
    start.getHours() * 60 +
    start.getMinutes()
  );
}

/**
 * The part of an event that falls on one day, given its start in minutes from
 * that day's start. Null when the event doesn't touch the day.
 */
export function clipToDay(
  startMinutes: number,
  duration: number,
): { startMinutes: number; endMinutes: number } | null {
  const start = Math.max(0, startMinutes);
  const end = Math.min(MINUTES_PER_DAY, startMinutes + duration);
  return end > start ? { startMinutes: start, endMinutes: end } : null;
}

/**
 * Keys (see `dayKey`) of every day an event covers. An event that ends exactly
 * at midnight doesn't reach into the next day.
 */
export function eventDayKeys(scheduledAt: string, duration: number): string[] {
  const start = zonedWallDate(scheduledAt);
  const startMin = start.getHours() * 60 + start.getMinutes();
  const dayCount = Math.max(1, Math.ceil((startMin + duration) / MINUTES_PER_DAY));
  return Array.from({ length: dayCount }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return dayKey(d);
  });
}

/**
 * Where a dragged event may start, in minutes from the start of the day it is
 * dropped on. An event that starts on this day stays on it, as before. The
 * piece of an event that started the day before may keep starting there, as
 * long as one snap step of it stays on this day.
 */
export function clampDragStartMin(
  oldStartMin: number,
  newStartMin: number,
  duration: number,
): number {
  const min = oldStartMin < 0 ? SNAP_MINUTES - duration : 0;
  return Math.max(min, Math.min(newStartMin, MINUTES_PER_DAY - SNAP_MINUTES));
}

/**
 * How far a finger has to travel towards an edge it was pressed in before the
 * day starts to scroll, so a hand that only shakes a little scrolls nothing.
 */
export const EDGE_PRESS_SLOP = 8;

/**
 * How fast the day scrolls, in pixels a frame, while something is dragged with
 * the pointer at `y`: up (negative) near `top`, down near `bottom`, faster the
 * deeper into the edge. A press that starts inside an edge has not asked to
 * scroll yet, so there the speed grows from where the finger went down
 * (`pressY`) instead, and holding still moves nothing.
 */
export function edgeScrollSpeed(
  y: number,
  pressY: number,
  top: number,
  bottom: number,
  edgeSize: number,
  maxSpeed: number,
): number {
  const topEdge = top + edgeSize;
  const bottomEdge = bottom - edgeSize;
  const topFrom = pressY < topEdge ? pressY - EDGE_PRESS_SLOP : topEdge;
  const bottomFrom =
    pressY > bottomEdge ? pressY + EDGE_PRESS_SLOP : bottomEdge;
  if (y < topFrom) return -maxSpeed * Math.min(1, (topFrom - y) / edgeSize);
  if (y > bottomFrom) return maxSpeed * Math.min(1, (y - bottomFrom) / edgeSize);
  return 0;
}

/**
 * The longest a grid resize can make an event: to the end of the day its
 * bottom edge is dragged on, and never past a day, which is also the longest
 * duration the event drawer offers.
 */
export function maxResizeMinutes(startMinutesOnDay: number): number {
  return Math.min(MINUTES_PER_DAY - startMinutesOnDay, MINUTES_PER_DAY);
}

/** Which edge of an event a resize drags. */
export type ResizeEdge = "start" | "end";

/**
 * An event's start (in minutes from the start of the day it is drawn on) and
 * length after one of its edges was dragged by `deltaMinutes`.
 *
 * The end moves in whole snap steps and the start stays. The start lands on
 * the snap grid and the end stays: it can't pass the end, leave the day, or
 * make the event longer than a day.
 */
export function resizeEvent(
  edge: ResizeEdge,
  startMinutes: number,
  duration: number,
  deltaMinutes: number,
): { startMinutes: number; duration: number } {
  const steps = Math.round(deltaMinutes / SNAP_MINUTES);
  if (steps === 0) return { startMinutes, duration };
  if (edge === "end") {
    return {
      startMinutes,
      duration: Math.min(
        Math.max(MIN_DRAG_MINUTES, duration + steps * SNAP_MINUTES),
        maxResizeMinutes(startMinutes),
      ),
    };
  }
  const end = startMinutes + duration;
  const start = Math.max(
    0,
    end - MINUTES_PER_DAY,
    Math.min(snapStartMin(startMinutes + deltaMinutes), end - MIN_DRAG_MINUTES),
  );
  return { startMinutes: start, duration: end - start };
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

// ── All-day events ──
//
// An all-day event is stored as the start of its first day in the display
// zone, with a duration of whole days. Its days are read the same way the
// reminders read them: the stored instant seen in the display zone.

/** The stored start of an all-day event on `day`. */
export function allDayStartIso(day: Date): string {
  const start = new Date(day);
  start.setHours(0, 0, 0, 0);
  return wallDateToUtcIso(start);
}

/**
 * How many days an all-day event covers. Rounded rather than counted from its
 * start minute, so one stored in another zone (and so not starting at this
 * zone's midnight) still covers one day, not two.
 */
export function allDayDayCount(duration: number | null): number {
  return Math.max(1, Math.round((duration || MINUTES_PER_DAY) / MINUTES_PER_DAY));
}

/** One all-day event placed in the all-day row. Columns are indexes into the row's days. */
export interface AllDaySpan {
  page: ICalendarPage;
  startCol: number;
  /** Exclusive. */
  endCol: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/**
 * Place all-day events across the row's `days`: each spans the columns of the
 * days it covers, clipped to the row, and stacks in the first lane free there.
 */
export function layoutAllDayRow(
  pages: readonly ICalendarPage[],
  days: readonly Date[],
): AllDaySpan[] {
  if (days.length === 0) return [];
  const spans: Omit<AllDaySpan, "lane">[] = [];
  for (const page of pages) {
    const first = daysBetween(zonedWallDate(page.scheduledAt), days[0]);
    const last = first + allDayDayCount(page.duration);
    const startCol = Math.max(0, first);
    const endCol = Math.min(days.length, last);
    if (endCol <= startCol) continue;
    spans.push({
      page,
      startCol,
      endCol,
      continuesBefore: first < 0,
      continuesAfter: last > days.length,
    });
  }
  // Earlier first, then longer, so long spans keep the top lanes.
  spans.sort(
    (a, b) =>
      a.startCol - b.startCol ||
      b.endCol - b.startCol - (a.endCol - a.startCol) ||
      a.page.id.localeCompare(b.page.id),
  );
  const laneEnds: number[] = [];
  return spans.map((span) => {
    let lane = laneEnds.findIndex((end) => end <= span.startCol);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = span.endCol;
    return { ...span, lane };
  });
}

export function layoutCalendarIntervals(
  intervals: CalendarInterval[],
): Map<string, CalendarEventLayout> {
  const sorted = intervals
    .map((interval) => ({
      ...interval,
      endMinutes:
        interval.startMinutes + Math.max(interval.duration, MIN_LAYOUT_MINUTES),
    }))
    .sort((a, b) => {
      if (a.startMinutes !== b.startMinutes) {
        return a.startMinutes - b.startMinutes;
      }
      if (a.endMinutes !== b.endMinutes) return b.endMinutes - a.endMinutes;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const result = new Map<string, CalendarEventLayout>();
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  const finishGroup = () => {
    const laneCount = laneEnds.length;
    for (const event of group) {
      result.set(event.id, { lane: event.lane, laneCount });
    }
    group = [];
    laneEnds = [];
  };

  for (const interval of sorted) {
    if (group.length > 0 && interval.startMinutes >= groupEnd) {
      finishGroup();
      groupEnd = -Infinity;
    }

    let lane = laneEnds.findIndex(
      (laneEnd) => laneEnd <= interval.startMinutes,
    );
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = interval.endMinutes;
    group.push({ id: interval.id, lane });
    groupEnd = Math.max(groupEnd, interval.endMinutes);
  }

  if (group.length > 0) finishGroup();
  return result;
}

export function getEventLaneInsets(
  layout: CalendarEventLayout | undefined,
  compact: boolean,
): { insetInlineStart: string; insetInlineEnd: string } {
  const { lane, laneCount } = layout ?? { lane: 0, laneCount: 1 };
  const startFraction = lane / laneCount;
  const endFraction = (lane + 1) / laneCount;
  const remainingFraction = 1 - endFraction;
  const startGap = lane > 0 ? 2 : 0;
  const endGap = lane < laneCount - 1 ? 2 : 0;
  // The lanes share what is left inside the column's own gutters. The gutters
  // are CSS variables so each layout can set its own: a week column keeps 3px
  // at its start and 6px at its end on a wide window and nothing on a phone;
  // a day column starts after the hour labels.
  const start = compact
    ? "var(--week-inset-start, 3px)"
    : "var(--day-inset-start, 59px)";
  const end = compact
    ? "var(--week-inset-end, 6px)"
    : "var(--day-inset-end, 6px)";
  return {
    insetInlineStart: `calc(${startFraction * 100}% + ${start} * ${1 - startFraction} - ${end} * ${startFraction} + ${startGap}px)`,
    insetInlineEnd: `calc(${remainingFraction * 100}% - ${start} * ${remainingFraction} + ${end} * ${1 - remainingFraction} + ${endGap}px)`,
  };
}

export function shortDayName(date: Date): string {
  return formatDatePreferred(date, { weekday: "short" });
}

/** One letter for the day ("M"), for the phone's week strip. */
export function narrowDayName(date: Date): string {
  return formatDatePreferred(date, { weekday: "narrow" });
}

export function formatMonthShort(date: Date): string {
  return formatDatePreferred(date, { month: "short" });
}

/** The month's whole name ("December"): the title of the Material top bar. */
export function formatMonthLong(date: Date): string {
  return formatDatePreferred(date, { month: "long" });
}

/** A month of any year ("December 2026"). */
export function formatMonthYear(date: Date): string {
  return formatDatePreferred(date, { month: "long", year: "numeric" });
}

// ── Agenda ──
//
// The agenda lists what is coming from now on, one stack per day, and leaves
// out the hours and days with nothing in them.

/** How many days ahead the agenda shows at first, and per "Show more". */
export const AGENDA_STEP_DAYS = 30;
/**
 * When those days hold fewer entries than this, the agenda reaches further
 * ahead until it has this many; "Show more" adds as many again.
 */
export const AGENDA_STEP_ENTRIES = 8;
/**
 * How far ahead the agenda reads at first, and how much further each time
 * everything it has read is on show. Reading past what it shows is how it
 * fills a quiet month and knows whether anything is left.
 */
export const AGENDA_READ_DAYS = 365;
/** The agenda stops reading further ahead here, whatever is left. */
export const AGENDA_MAX_READ_DAYS = 5 * AGENDA_READ_DAYS;
/** Two entries at least this far apart get the time between them spelled out. */
export const AGENDA_GAP_MINUTES = 60;

/** One line of a day's stack in the agenda. */
export type AgendaRow =
  | { kind: "now" }
  | { kind: "gap"; minutes: number }
  | {
      kind: "event";
      page: ICalendarPage;
      /** The first entry still to start: the one drawn larger. */
      next: boolean;
      /** Minutes until it starts; null once it has. */
      startsInMinutes: number | null;
      /**
       * While it runs, how far along it is and how long is left. Null for an
       * entry still to start, an all-day one, and a task already ticked off.
       */
      running: { progress: number; minutesLeft: number } | null;
    };

export interface AgendaDay {
  day: Date;
  rows: AgendaRow[];
}

/**
 * Entries that have not ended yet, grouped by the day they show under. Today
 * always comes first, with the "now" line between what has begun and what is
 * still to start; one that began on an earlier day shows under today.
 * While an entry is running its card marks the moment instead, so today has
 * no "now" line then.
 * `now` is a wall date in the display zone.
 */
export function buildAgenda(pages: ICalendarPage[], now: Date): AgendaDay[] {
  const nowMs = now.getTime();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  interface Item {
    page: ICalendarPage;
    startMs: number;
    endMs: number;
    allDay: boolean;
  }
  const byDay = new Map<string, { day: Date; items: Item[] }>();
  byDay.set(dayKey(today), { day: today, items: [] });

  for (const page of pages) {
    const start = zonedWallDate(page.scheduledAt);
    const allDay = !!page.allDay;
    let startMs = start.getTime();
    let endMs: number;
    if (allDay) {
      const first = new Date(start);
      first.setHours(0, 0, 0, 0);
      const last = new Date(first);
      last.setDate(first.getDate() + allDayDayCount(page.duration));
      startMs = first.getTime();
      endMs = last.getTime();
    } else {
      endMs = startMs + (page.duration || 60) * 60_000;
    }
    if (endMs <= nowMs) continue;
    const day = new Date(Math.max(startMs, today.getTime()));
    day.setHours(0, 0, 0, 0);
    const key = dayKey(day);
    let group = byDay.get(key);
    if (!group) byDay.set(key, (group = { day, items: [] }));
    group.items.push({ page, startMs, endMs, allDay });
  }

  const groups = [...byDay.values()].sort(
    (a, b) => a.day.getTime() - b.day.getTime(),
  );
  let nextFound = false;
  return groups.map(({ day, items }) => {
    items.sort(
      (a, b) =>
        Number(b.allDay) - Number(a.allDay) ||
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        a.page.order - b.page.order,
    );
    const isToday = day.getTime() === today.getTime();
    const rows: AgendaRow[] = [];
    const runs = (item: Item) =>
      !item.allDay &&
      item.startMs <= nowMs &&
      !(item.page.task && item.page.done);
    let nowPlaced = !isToday || items.some(runs);
    // The end of the latest running or upcoming entry so far, to measure the
    // gap from.
    let lastEnd: number | null = null;
    for (const item of items) {
      const upcoming = !item.allDay && item.startMs > nowMs;
      const running = runs(item);
      if (upcoming && !nowPlaced) {
        rows.push({ kind: "now" });
        nowPlaced = true;
      }
      if (upcoming && lastEnd !== null) {
        const minutes = Math.round((item.startMs - lastEnd) / 60_000);
        if (minutes >= AGENDA_GAP_MINUTES) rows.push({ kind: "gap", minutes });
      }
      const isNext =
        upcoming && !nextFound && !(item.page.task && item.page.done);
      if (isNext) nextFound = true;
      rows.push({
        kind: "event",
        page: item.page,
        next: isNext,
        startsInMinutes: upcoming
          ? Math.max(1, Math.ceil((item.startMs - nowMs) / 60_000))
          : null,
        running: running
          ? {
              progress: (nowMs - item.startMs) / (item.endMs - item.startMs),
              minutesLeft: Math.max(1, Math.ceil((item.endMs - nowMs) / 60_000)),
            }
          : null,
      });
      if (upcoming || running) lastEnd = Math.max(lastEnd ?? 0, item.endMs);
    }
    if (!nowPlaced) rows.push({ kind: "now" });
    return { day, rows };
  });
}

/**
 * The part of an agenda to show after `steps` rounds of "Show more" (1 at
 * first): the next `steps` × {@link AGENDA_STEP_DAYS} days, and past them as
 * many further days as it takes to reach `steps` × {@link AGENDA_STEP_ENTRIES}
 * entries. `more` says whether any day was left out.
 */
export function trimAgenda(
  days: AgendaDay[],
  now: Date,
  steps: number,
): { days: AgendaDay[]; more: boolean } {
  const horizon = new Date(now);
  horizon.setHours(0, 0, 0, 0);
  horizon.setDate(horizon.getDate() + steps * AGENDA_STEP_DAYS);
  const wanted = steps * AGENDA_STEP_ENTRIES;
  let entries = 0;
  let shown = 0;
  for (const { day, rows } of days) {
    if (day.getTime() >= horizon.getTime() && entries >= wanted) break;
    entries += rows.filter((r) => r.kind === "event").length;
    shown++;
  }
  return { days: days.slice(0, shown), more: shown < days.length };
}
