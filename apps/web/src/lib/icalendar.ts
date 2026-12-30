/**
 * The calendar as an iCalendar file (RFC 5545, `.ics`).
 *
 * Every page with a date becomes a VEVENT, tasks included: most calendar apps
 * ignore VTODO, and a task on Tasfer's calendar is a block of time like any
 * other. Tasks carry the category "Task" (and "Done" once ticked off), so a
 * reader can still tell them apart.
 *
 * A repeating event stays one event with a rule rather than a list of dates, so
 * the file never runs out. Our rules are nearly RRULEs already, but the engine
 * expands only part of what a rule can say (see `expandOccurrences`), so what
 * is written here is what the engine reads, not the stored text.
 *
 * The same pages always give the same text: no "generated at", so whoever keeps
 * a file up to date can compare before writing.
 */

import { DateTime } from "luxon";
import {
  expandOccurrences,
  parseRecurrence,
  type RecurrenceRule,
} from "@/platform/recurrence";
import type { CalendarSourceEntry } from "@/platform/types";

export interface ICalendarOptions {
  /** What calendar apps call it. */
  name: string;
  /** Title of a page that has none. */
  untitled: string;
  /**
   * The zone all-day events are read in. They are stored as an instant, so
   * their day depends on it, as it does in the app.
   */
  timezone: string;
}

const MINUTES_PER_DAY = 1440;

/** The calendar draws a missing or zero duration as an hour. */
const DEFAULT_MINUTES = 60;

/** How far past an event the zone's clock changes are written out. */
const ZONE_YEARS_AHEAD = 20;

export function buildICalendar(
  entries: readonly CalendarSourceEntry[],
  options: ICalendarOptions,
): string {
  const events: string[] = [];
  /** Zones the events name, with the earliest and latest year each needs. */
  const zones = new Map<string, { from: number; to: number }>();

  // By id, so the order the database happens to answer in never shows.
  const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const entry of sorted) {
    const rule = parseRecurrence(entry.recurrence);
    if (!rule) {
      events.push(...singleEvent(entry, options));
      continue;
    }
    const first = firstOccurrence(entry.scheduledAt, rule);
    if (!first) continue;
    events.push(...seriesEvents(entry, rule, first, options));
    if (!entry.allDay && !isUtc(rule.tzid)) {
      const year = DateTime.fromISO(first, { zone: rule.tzid }).year;
      const zone = zones.get(rule.tzid);
      zones.set(rule.tzid, {
        from: Math.min(zone?.from ?? year, year),
        to: Math.max(zone?.to ?? year, year),
      });
    }
  }

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tasfer//Tasfer//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeText(options.name)}`,
  ];
  for (const [tzid, { from, to }] of [...zones].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    // A year early, for an occurrence moved to before its series.
    lines.push(...timezoneLines(tzid, from - 1, to + ZONE_YEARS_AHEAD));
  }
  lines.push(...events, "END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

// =============================================================================
// Events
// =============================================================================

interface EventFields {
  uid: string;
  title: string;
  task: boolean;
  done: boolean;
  updatedAt: string;
  /** DTSTART, DTEND and whatever else says when. */
  when: string[];
}

function eventLines(fields: EventFields, untitled: string): string[] {
  const title = fields.title.trim() || untitled;
  const lines = [
    "BEGIN:VEVENT",
    `UID:${fields.uid}`,
    `DTSTAMP:${utcStamp(fields.updatedAt)}`,
    ...fields.when,
    `SUMMARY:${escapeText(fields.done ? `✓ ${title}` : title)}`,
  ];
  if (fields.task) {
    lines.push(`CATEGORIES:${fields.done ? "Task,Done" : "Task"}`);
  }
  lines.push("END:VEVENT");
  return lines;
}

function uidOf(entry: CalendarSourceEntry): string {
  return `${entry.id}@tasfer.app`;
}

function singleEvent(
  entry: CalendarSourceEntry,
  { timezone, untitled }: ICalendarOptions,
): string[] {
  return eventLines(
    {
      uid: uidOf(entry),
      title: entry.title,
      task: entry.task,
      done: entry.task && entry.done,
      updatedAt: entry.updatedAt,
      when: span(entry.scheduledAt, entry.duration, entry.allDay, timezone),
    },
    untitled,
  );
}

function seriesEvents(
  entry: CalendarSourceEntry,
  rule: RecurrenceRule,
  first: string,
  { untitled }: ICalendarOptions,
): string[] {
  const uid = uidOf(entry);
  // The series' own days are its rule's, whoever is looking.
  const zone = rule.tzid;
  const cancelled: string[] = [];
  const changed: string[] = [];

  for (const o of entry.occurrences) {
    const key = o.originalStart;
    // Left behind by an older rule: the calendar no longer shows it either.
    if (expandOccurrences(entry.scheduledAt, rule, key, key).length === 0) {
      continue;
    }
    if (o.cancelled) {
      cancelled.push(key);
      continue;
    }
    const done = entry.task && o.done;
    if (
      o.scheduledAt === null &&
      o.duration === null &&
      o.allDay === null &&
      (o.title === null || o.title === entry.title) &&
      !done
    ) {
      continue;
    }
    changed.push(
      ...eventLines(
        {
          uid,
          title: o.title ?? entry.title,
          task: entry.task,
          done,
          updatedAt: entry.updatedAt,
          when: [
            timeProperty("RECURRENCE-ID", key, entry.allDay, zone),
            ...span(
              o.scheduledAt ?? key,
              o.duration ?? entry.duration,
              o.allDay ?? entry.allDay,
              zone,
              true,
            ),
          ],
        },
        untitled,
      ),
    );
  }

  const series = eventLines(
    {
      uid,
      title: entry.title,
      task: entry.task,
      // Occurrences are ticked off one by one; the page's own tick says
      // nothing about any of them.
      done: false,
      updatedAt: entry.updatedAt,
      when: [
        ...span(first, entry.duration, entry.allDay, zone, true),
        `RRULE:${ruleValue(rule, entry)}`,
        ...cancelled.map((key) =>
          timeProperty("EXDATE", key, entry.allDay, zone),
        ),
      ],
    },
    untitled,
  );
  return [...series, ...changed];
}

/**
 * The first start the rule gives. Usually the page's own, but a weekly rule can
 * leave out the day it was made on, and calendar apps always show DTSTART.
 */
function firstOccurrence(
  scheduledAt: string,
  rule: RecurrenceRule,
): string | null {
  const start = DateTime.fromISO(scheduledAt, { zone: "utc" });
  // Widening, so a daily series is not walked for decades to find day one.
  for (const years of [0, 1, 10, 100]) {
    const [first] = expandOccurrences(
      scheduledAt,
      rule,
      scheduledAt,
      start.plus({ years }).toISO()!,
    );
    if (first) return first;
  }
  return null;
}

/** The parts of a rule the engine goes by, as an RRULE value. */
function ruleValue(rule: RecurrenceRule, entry: CalendarSourceEntry): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === "WEEKLY" && rule.byDay.length > 0) {
    const days = new Set(rule.byDay.map((d) => d.day));
    parts.push(`BYDAY=${[...days].join(",")}`);
  }
  if (rule.freq === "MONTHLY") {
    const ordinal = rule.byDay.find((d) => d.n !== null);
    if (ordinal) parts.push(`BYDAY=${ordinal.n}${ordinal.day}`);
    else if (rule.byMonthDay !== null) {
      parts.push(`BYMONTHDAY=${rule.byMonthDay}`);
    }
  }
  // Both at once is not allowed in RFC 5545. The count is what the person
  // chose; ending a series early drops it (see `endRuleBefore`).
  if (rule.until !== null) parts.push(`UNTIL=${untilValue(rule, entry)}`);
  else if (rule.count !== null) parts.push(`COUNT=${rule.count}`);
  return parts.join(";");
}

/** UNTIL has to be of DTSTART's kind: a day for all-day events. */
function untilValue(rule: RecurrenceRule, entry: CalendarSourceEntry): string {
  if (!entry.allDay) return utcStamp(rule.until!);
  const until = DateTime.fromISO(rule.until!, { zone: rule.tzid });
  const start = DateTime.fromISO(entry.scheduledAt, { zone: rule.tzid });
  // The last day counts only if its start is not past the limit.
  const sameDay = until.set({
    hour: start.hour,
    minute: start.minute,
    second: start.second,
    millisecond: 0,
  });
  return dayStamp(sameDay > until ? until.minus({ days: 1 }) : until);
}

// =============================================================================
// Times
// =============================================================================

function isUtc(zone: string): boolean {
  return zone === "UTC" || zone === "Etc/UTC";
}

/**
 * DTSTART and DTEND. A single event is an instant and written in UTC; a series
 * (`local`) keeps its zone, which is what holds its clock time across
 * daylight-saving changes.
 */
function span(
  start: string,
  duration: number | null,
  allDay: boolean,
  zone: string,
  local = false,
): string[] {
  if (allDay) {
    const day = DateTime.fromISO(start, { zone });
    // Rounded, as the calendar does (see `allDayDayCount`). DTEND is exclusive.
    const days = Math.max(
      1,
      Math.round((duration || MINUTES_PER_DAY) / MINUTES_PER_DAY),
    );
    return [
      `DTSTART;VALUE=DATE:${dayStamp(day)}`,
      `DTEND;VALUE=DATE:${dayStamp(day.plus({ days }))}`,
    ];
  }
  const end = DateTime.fromISO(start, { zone: "utc" })
    .plus({ minutes: duration || DEFAULT_MINUTES })
    .toISO()!;
  const timeZone = local ? zone : "UTC";
  return [
    timeProperty("DTSTART", start, false, timeZone),
    timeProperty("DTEND", end, false, timeZone),
  ];
}

function timeProperty(
  name: string,
  iso: string,
  allDay: boolean,
  zone: string,
): string {
  const at = DateTime.fromISO(iso, { zone });
  if (allDay) return `${name};VALUE=DATE:${dayStamp(at)}`;
  if (isUtc(zone)) return `${name}:${utcStamp(iso)}`;
  return `${name};TZID=${zone}:${wallStamp(at)}`;
}

function dayStamp(at: DateTime): string {
  return at.toFormat("yyyyMMdd");
}

function wallStamp(at: DateTime): string {
  return at.toFormat("yyyyMMdd'T'HHmmss");
}

function utcStamp(iso: string): string {
  return `${wallStamp(DateTime.fromISO(iso, { zone: "utc" }))}Z`;
}

// =============================================================================
// Zones
// =============================================================================

/**
 * A VTIMEZONE listing the zone's clock changes one by one. Apps that know the
 * IANA name go by that; this is for those that only read the file.
 */
function timezoneLines(tzid: string, from: number, to: number): string[] {
  const lines = ["BEGIN:VTIMEZONE", `TZID:${tzid}`];
  let at = DateTime.fromObject({ year: from }, { zone: tzid });
  const end = DateTime.fromObject({ year: to + 1 }, { zone: tzid });
  lines.push(...observance(at, at.offset));

  while (at < end) {
    const next = at.plus({ days: 1 });
    if (next.offset !== at.offset) {
      lines.push(...observance(clockChange(at, next), at.offset));
    }
    at = next;
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

/** The first minute after `before` that has `after`'s offset. */
function clockChange(before: DateTime, after: DateTime): DateTime {
  let lo = Math.floor(before.toMillis() / 60_000);
  let hi = Math.floor(after.toMillis() / 60_000);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const offset = DateTime.fromMillis(mid * 60_000, {
      zone: before.zone,
    }).offset;
    if (offset === before.offset) lo = mid;
    else hi = mid;
  }
  return DateTime.fromMillis(hi * 60_000, { zone: before.zone });
}

function observance(at: DateTime, offsetBefore: number): string[] {
  const kind = at.isInDST ? "DAYLIGHT" : "STANDARD";
  // When it starts is told by the clock as it was just before.
  const wall = at.toUTC().plus({ minutes: offsetBefore });
  return [
    `BEGIN:${kind}`,
    `DTSTART:${wallStamp(wall)}`,
    `TZOFFSETFROM:${offsetStamp(offsetBefore)}`,
    `TZOFFSETTO:${offsetStamp(at.offset)}`,
    `END:${kind}`,
  ];
}

function offsetStamp(minutes: number): string {
  const abs = Math.abs(minutes);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}

// =============================================================================
// Text
// =============================================================================

function escapeText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, "\n")
      // Not allowed in the file at all, unlike a line break, which is escaped.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
      .replace(/[\\;,]/g, "\\$&")
      .replace(/\n/g, "\\n")
  );
}

const MAX_LINE_BYTES = 75;

/** Lines are at most 75 bytes; the rest goes on after a line break and a space. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= MAX_LINE_BYTES) return line;
  let out = "";
  let used = 0;
  // By code point, so no character is cut in half.
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (used + size > MAX_LINE_BYTES) {
      out += "\r\n ";
      used = 1;
    }
    out += char;
    used += size;
  }
  return out;
}
