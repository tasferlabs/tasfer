import type { PageCalendarItem } from "@/platform/types";
import { reminderRoute } from "@/reminders/reminders";

/**
 * The home-screen and lock-screen widgets: what the app hands them to draw.
 *
 * A widget runs outside the app and cannot open a document, so the app saves a
 * short list of what is coming up each time the calendar changes, and the
 * widget draws from that list until the app runs again. Nothing here talks to
 * a platform — see `WidgetSync` for that.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** How far ahead the saved list reaches: how long a widget stays useful unopened. */
export const WIDGET_HORIZON_MS = 14 * DAY_MS;

/** The largest widget shows about seven rows; the rest is room for days passing. */
export const WIDGET_MAX_ENTRIES = 40;

/** One row a widget can draw. Times are instants in epoch milliseconds. */
export interface WidgetAgendaEntry {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  task: boolean;
  /** The page's colour, else the nearest parent's; null for the default. */
  color: string | null;
  /** The parent page's title, shown after the time. */
  place: string | null;
  /** Where a tap lands, as an in-app route. */
  route: string;
}

export interface WidgetAgenda {
  v: 1;
  /** The IANA zone the app shows dates in (Settings → Date & Time). */
  timeZone: string;
  /** The clock the app shows: true 12-hour, false 24-hour, null the device's. */
  hour12: boolean | null;
  entries: WidgetAgendaEntry[];
}

/** The fields of a calendar entry a widget row needs. */
export type WidgetAgendaSource = Pick<
  PageCalendarItem,
  | "id"
  | "title"
  | "scheduledAt"
  | "duration"
  | "allDay"
  | "task"
  | "done"
  | "color"
  | "path"
>;

function entryEnd(page: WidgetAgendaSource, start: number): number {
  if (page.allDay) {
    // Whole days, rounded: one stored in another zone still covers one day.
    const days = Math.max(1, Math.round((page.duration || 1440) / 1440));
    return start + days * DAY_MS;
  }
  return start + Math.max(0, page.duration ?? 0) * MINUTE_MS;
}

/**
 * What is still ahead at `now`, soonest first: entries that have not ended,
 * minus ticked-off tasks, up to the horizon.
 */
export function buildWidgetAgenda(
  pages: readonly WidgetAgendaSource[],
  now: number,
  timeZone: string,
  hour12: boolean | undefined,
  untitled: string,
): WidgetAgenda {
  const entries: WidgetAgendaEntry[] = [];
  for (const page of pages) {
    if (page.task && page.done) continue;
    const start = Date.parse(page.scheduledAt);
    if (Number.isNaN(start) || start > now + WIDGET_HORIZON_MS) continue;
    const end = entryEnd(page, start);
    // A task or a zero-length event has no end to wait for: it stays until
    // its minute has passed.
    if (Math.max(end, start + MINUTE_MS) <= now) continue;
    const parents = page.path ?? [];
    entries.push({
      id: page.id,
      title: page.title.trim() || untitled,
      start,
      end,
      allDay: !!page.allDay,
      task: page.task,
      color:
        page.color ?? [...parents].reverse().find((p) => p.color)?.color ?? null,
      place: parents[parents.length - 1]?.title?.trim() || null,
      route: reminderRoute(page.id, page.scheduledAt),
    });
  }
  entries.sort(
    (a, b) =>
      a.start - b.start ||
      Number(b.allDay) - Number(a.allDay) ||
      a.id.localeCompare(b.id),
  );
  return {
    v: 1,
    timeZone,
    hour12: hour12 ?? null,
    entries: entries.slice(0, WIDGET_MAX_ENTRIES),
  };
}

/** Something a widget asked the app to do when it was tapped. */
export type WidgetAction =
  | { kind: "open"; route: string }
  | { kind: "newPage" }
  | { kind: "newEvent" };

/**
 * Read a widget link — `tasfer://open?route=/calendar?…`, `tasfer://new?kind=page`.
 * Any app on the phone can send one, so a route is only accepted as a path
 * inside this app, and anything else is dropped.
 */
export function parseWidgetAction(link: string): WidgetAction | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "tasfer:") return null;
  if (url.hostname === "open") {
    const route = url.searchParams.get("route");
    if (!route || !route.startsWith("/") || route.startsWith("//")) return null;
    return { kind: "open", route };
  }
  if (url.hostname === "new") {
    const kind = url.searchParams.get("kind");
    if (kind === "page") return { kind: "newPage" };
    if (kind === "event") return { kind: "newEvent" };
  }
  return null;
}
