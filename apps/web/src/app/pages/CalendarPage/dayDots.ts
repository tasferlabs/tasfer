import type { TFunction } from "i18next";
import { parseRecurrence } from "@/platform/recurrence";
import type { ICalendarPage } from "../../api/pages.api";
import { allDayDayCount, dayKey, eventDayKeys, zonedWallDate } from "./utils";

/** The most dots a day shows. */
export const MAX_DAY_DOTS = 3;

/** What a small month knows about one day. */
export interface DayDots {
  /** The colours of its dots, {@link MAX_DAY_DOTS} at most. */
  colors: string[];
  /** Everything on the day, with or without a dot. */
  pages: ICalendarPage[];
}

/** An entry's colour: its page's own, else the nearest parent's that has one. */
function entryColor(page: ICalendarPage): string {
  return (
    page.color ??
    (page.path && [...page.path].reverse().find((p) => p.color)?.color) ??
    "var(--page-color-default)"
  );
}

/** Keys of every day an entry covers, all-day or timed. */
function entryDayKeys(page: ICalendarPage): string[] {
  if (!page.allDay) return eventDayKeys(page.scheduledAt, page.duration || 60);
  const first = zonedWallDate(page.scheduledAt);
  return Array.from({ length: allDayDayCount(page.duration) }, (_, i) =>
    dayKey(
      new Date(first.getFullYear(), first.getMonth(), first.getDate() + i),
    ),
  );
}

/** Whether a rule falls on every single day. */
export function repeatsEveryDay(recurrence: string | null): boolean {
  const rule = parseRecurrence(recurrence);
  if (!rule || rule.interval !== 1) return false;
  const weekdays = new Set(rule.byDay.map((entry) => entry.day)).size;
  if (rule.freq === "DAILY") {
    return weekdays === 0 || weekdays === 7;
  }
  return rule.freq === "WEEKLY" && weekdays === 7;
}

/**
 * The dots of a small month, by day (see `dayKey`): one dot an entry, in its
 * colour, in the order of the day. What repeats every day gets none, or every
 * day would look busy. When a day has more than fit, a colour not shown yet
 * goes before a second dot of the same one.
 */
export function buildDayDots(pages: ICalendarPage[]): Map<string, DayDots> {
  const days = new Map<string, DayDots>();
  const inOrder = [...pages].sort(
    (a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt),
  );
  for (const page of inOrder) {
    const everyDay = repeatsEveryDay(page.recurrence);
    for (const key of entryDayKeys(page)) {
      const day = days.get(key) ?? { colors: [], pages: [] };
      day.pages.push(page);
      if (!everyDay) day.colors.push(entryColor(page));
      days.set(key, day);
    }
  }
  for (const day of days.values()) {
    const fresh = day.colors.filter((c, i, all) => all.indexOf(c) === i);
    const again = day.colors.filter((c, i, all) => all.indexOf(c) !== i);
    day.colors = [...fresh, ...again].slice(0, MAX_DAY_DOTS);
  }
  return days;
}

/** How many entries a run of days holds, one that spans several counted once. */
export function countEntries(
  dots: ReadonlyMap<string, DayDots>,
  days: readonly Date[],
): number {
  return new Set(days.flatMap((day) => dots.get(dayKey(day))?.pages ?? [])).size;
}

/** The spoken name of a day or a week: its date, and how much is on it. */
export function nameWithCount(t: TFunction, day: string, count: number): string {
  return t("calendar.dayWithEvents", {
    day,
    count,
    defaultValue_zero: "{{day}}, no events",
    defaultValue_one: "{{day}}, {{count, number}} event",
    defaultValue_other: "{{day}}, {{count, number}} events",
    interpolation: { escapeValue: false },
  });
}
