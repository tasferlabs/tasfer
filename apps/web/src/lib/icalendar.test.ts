/**
 * The calendar file: single events and tasks, repeating ones with their
 * changed and cancelled dates, all-day events, and the text rules of the
 * format. The last part goes through the engine, to check the file is written
 * from the same pages the calendar shows.
 */

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { WebCryptoDriver } from "@/platform/adapters/web-crypto";
import type { DbDriver, DbRow } from "@/platform/driver";
import { Engine } from "@/platform/engine";
import type {
  CalendarSourceEntry,
  CalendarSourceOccurrence,
  SpaceOperation,
} from "@/platform/types";
import { buildICalendar } from "./icalendar";

function entry(partial: Partial<CalendarSourceEntry>): CalendarSourceEntry {
  return {
    id: "page",
    title: "Dentist",
    scheduledAt: "2026-10-12T09:00:00.000Z",
    duration: 30,
    allDay: false,
    recurrence: null,
    task: false,
    done: false,
    updatedAt: "2026-10-01T08:00:00.000Z",
    occurrences: [],
    ...partial,
  };
}

function occurrence(
  partial: Partial<CalendarSourceOccurrence>,
): CalendarSourceOccurrence {
  return {
    originalStart: "2026-10-13T07:00:00.000Z",
    scheduledAt: null,
    duration: null,
    allDay: null,
    title: null,
    cancelled: false,
    done: false,
    ...partial,
  };
}

function build(entries: CalendarSourceEntry[], timezone = "UTC"): string {
  return buildICalendar(entries, {
    name: "Tasfer",
    untitled: "Untitled",
    timezone,
  });
}

/** The lines of each event, long ones put back together. */
function events(text: string): string[][] {
  const lines = text.replace(/\r\n /g, "").split("\r\n");
  const out: string[][] = [];
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") out.push([]);
    else if (line === "END:VEVENT") continue;
    else if (line === "END:VCALENDAR") break;
    else if (out.length > 0) out.at(-1)!.push(line);
  }
  return out;
}

function lines(partial: Partial<CalendarSourceEntry>, timezone?: string) {
  return events(build([entry(partial)], timezone))[0];
}

describe("single events", () => {
  it("writes an event as an instant", () => {
    expect(events(build([entry({})]))).toEqual([
      [
        "UID:page@tasfer.app",
        "DTSTAMP:20261001T080000Z",
        "DTSTART:20261012T090000Z",
        "DTEND:20261012T093000Z",
        "SUMMARY:Dentist",
      ],
    ]);
  });

  it("counts a missing or zero length as an hour, as the calendar does", () => {
    expect(lines({ duration: null })).toContain("DTEND:20261012T100000Z");
    expect(lines({ duration: 0 })).toContain("DTEND:20261012T100000Z");
  });

  it("tells tasks apart, and which are ticked off", () => {
    expect(lines({ task: true })).toContain("CATEGORIES:Task");
    const done = lines({ task: true, done: true });
    expect(done).toContain("CATEGORIES:Task,Done");
    expect(done).toContain("SUMMARY:✓ Dentist");
  });

  it("reads an all-day event's day in the person's zone", () => {
    // Midnight on the 12th in Berlin.
    const berlin = lines(
      {
        scheduledAt: "2026-10-11T22:00:00.000Z",
        duration: 2 * 1440,
        allDay: true,
      },
      "Europe/Berlin",
    );
    expect(berlin).toContain("DTSTART;VALUE=DATE:20261012");
    expect(berlin).toContain("DTEND;VALUE=DATE:20261014");
  });

  it("shows the first date of a rule it cannot read", () => {
    const text = lines({ recurrence: "FREQ=HOURLY" });
    expect(text).toContain("DTSTART:20261012T090000Z");
    expect(text.join("\n")).not.toContain("RRULE");
  });
});

describe("repeating events", () => {
  const standup = {
    title: "Standup",
    scheduledAt: "2026-10-12T07:00:00.000Z", // Monday, 09:00 in Berlin
    duration: 15,
  };

  it("keeps the clock time of the rule's zone", () => {
    const text = build([
      entry({ ...standup, recurrence: "FREQ=DAILY;TZID=Europe/Berlin" }),
    ]);
    expect(events(text)[0]).toEqual(
      expect.arrayContaining([
        "DTSTART;TZID=Europe/Berlin:20261012T090000",
        "DTEND;TZID=Europe/Berlin:20261012T091500",
        "RRULE:FREQ=DAILY",
      ]),
    );
    expect(text).toContain(
      [
        "BEGIN:STANDARD",
        "DTSTART:20261025T030000",
        "TZOFFSETFROM:+0200",
        "TZOFFSETTO:+0100",
        "END:STANDARD",
      ].join("\r\n"),
    );
    expect(text).toContain("DTSTART:20270328T020000");
  });

  it("writes the parts of a rule the calendar goes by, and no others", () => {
    const rule = (recurrence: string) =>
      lines({ ...standup, recurrence }).find((l) => l.startsWith("RRULE"));
    expect(
      rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5;BYSETPOS=1;TZID=UTC"),
    ).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5");
    expect(rule("FREQ=MONTHLY;BYDAY=-1FR;TZID=UTC")).toBe(
      "RRULE:FREQ=MONTHLY;BYDAY=-1FR",
    );
    expect(rule("FREQ=MONTHLY;BYMONTHDAY=-1;TZID=UTC")).toBe(
      "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1",
    );
    expect(rule("FREQ=DAILY;BYDAY=MO;UNTIL=20261231T225959Z;TZID=UTC")).toBe(
      "RRULE:FREQ=DAILY;UNTIL=20261231T225959Z",
    );
  });

  it("starts on the first date the rule gives", () => {
    // Made on a Monday, but it falls on Wednesdays.
    expect(
      lines({ ...standup, recurrence: "FREQ=WEEKLY;BYDAY=WE;TZID=UTC" }),
    ).toContain("DTSTART:20261014T070000Z");
  });

  it("ends an all-day series on a day", () => {
    const until = (value: string) =>
      lines({
        scheduledAt: "2026-10-11T22:00:00.000Z",
        duration: 1440,
        allDay: true,
        recurrence: `FREQ=DAILY;UNTIL=${value};TZID=Europe/Berlin`,
      }).find((l) => l.startsWith("RRULE"));
    expect(until("20261015T215959Z")).toBe("RRULE:FREQ=DAILY;UNTIL=20261015");
    expect(until("20261015T220000Z")).toBe("RRULE:FREQ=DAILY;UNTIL=20261016");
  });

  it("writes changed, ticked and cancelled dates", () => {
    const [series, moved, ticked, ...rest] = events(
      build([
        entry({
          ...standup,
          task: true,
          recurrence: "FREQ=DAILY;TZID=Europe/Berlin",
          occurrences: [
            occurrence({
              scheduledAt: "2026-10-13T10:00:00.000Z",
              title: "Late standup",
            }),
            occurrence({
              originalStart: "2026-10-14T07:00:00.000Z",
              cancelled: true,
            }),
            occurrence({
              originalStart: "2026-10-15T07:00:00.000Z",
              done: true,
            }),
            // Nothing of its own left.
            occurrence({ originalStart: "2026-10-16T07:00:00.000Z" }),
            // Not a date this rule gives.
            occurrence({
              originalStart: "2026-10-17T08:00:00.000Z",
              cancelled: true,
            }),
          ],
        }),
      ]),
    );
    expect(series.filter((l) => l.startsWith("EXDATE"))).toEqual([
      "EXDATE;TZID=Europe/Berlin:20261014T090000",
    ]);
    expect(moved).toEqual(
      expect.arrayContaining([
        "UID:page@tasfer.app",
        "RECURRENCE-ID;TZID=Europe/Berlin:20261013T090000",
        "DTSTART;TZID=Europe/Berlin:20261013T120000",
        "DTEND;TZID=Europe/Berlin:20261013T121500",
        "SUMMARY:Late standup",
        "CATEGORIES:Task",
      ]),
    );
    expect(ticked).toContain("SUMMARY:✓ Standup");
    expect(rest).toEqual([]);
  });
});

describe("the text", () => {
  it("escapes what the format reserves", () => {
    expect(lines({ title: "a, b; c\\d\ne\u0007" })).toContain(
      "SUMMARY:a\\, b\\; c\\\\d\\ne ",
    );
    expect(lines({ title: "  " })).toContain("SUMMARY:Untitled");
  });

  it("folds long lines at 75 bytes without cutting a character", () => {
    const title = "موعد 🦷 ".repeat(20).trim();
    const text = build([entry({ title })]);
    const encoder = new TextEncoder();
    for (const line of text.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(text).not.toContain("\ufffd");
    expect(events(text)[0]).toContain(`SUMMARY:${title}`);
  });

  it("is the same whatever order the pages come in", () => {
    const a = entry({ id: "a" });
    const b = entry({ id: "b" });
    expect(build([a, b])).toBe(build([b, a]));
  });
});

// =============================================================================
// Through the engine
// =============================================================================

function memoryDb(): DbDriver {
  const db = new DatabaseSync(":memory:");
  const bind = (params: unknown[] = []) =>
    params.map((p) => (typeof p === "boolean" ? Number(p) : p)) as never[];
  const driver: DbDriver = {
    query: async <T extends DbRow = DbRow>(sql: string, params?: unknown[]) =>
      db.prepare(sql).all(...bind(params)) as T[],
    mutate: async (sql, params) => {
      const r = db.prepare(sql).run(...bind(params));
      return {
        changes: Number(r.changes),
        lastInsertRowId: Number(r.lastInsertRowid),
      };
    },
    exec: async (sql) => {
      db.exec(sql);
    },
    transaction: async (fn) => {
      db.exec("BEGIN");
      try {
        const out = await fn(driver);
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return driver;
}

const SPACE = "sp-cal";

async function engineWithSpace(): Promise<{ engine: Engine; db: DbDriver }> {
  const db = memoryDb();
  const engine = new Engine({
    db,
    fs: {
      read: async () => null,
      write: async () => {},
      delete: async () => {},
      list: async () => [],
      exists: async () => false,
    },
    crypto: new WebCryptoDriver(),
    network: {
      setLocalId: () => {},
      registerTopicKey: () => {},
      unregisterTopicKey: () => {},
      join: async () => {
        throw new Error("offline");
      },
      destroy: async () => {},
    },
    basePath: "test",
  });
  await engine.init();
  const { publicKey } = await engine.identity.get();
  const op = (counter: number, partial: Record<string, unknown>) =>
    ({
      ...partial,
      id: `author:${counter}`,
      clock: { counter, peerId: "author" },
      spaceId: SPACE,
      at: 1_000 + counter,
    }) as SpaceOperation;
  await engine.handleRemoteSpaceOps(SPACE, [
    op(1, { op: "space_set", field: "name", value: "Cal" }),
    op(2, { op: "member_add", publicKey, name: "Me" }),
  ]);
  return { engine, db };
}

describe("from the engine", () => {
  it("holds each page once, with what was changed about its dates", async () => {
    const { engine, db } = await engineWithSpace();
    const create = (title: string, more: Record<string, unknown> = {}) =>
      engine.pages.create({ title, parentId: null, spaceId: SPACE, ...more });
    // The column the title written on a page is kept in for the lists.
    const setTitle = (id: string, title: string) =>
      db.mutate("UPDATE pages SET title = ? WHERE id = ?", [title, id]);

    await create("No date");
    const gone = await create("Archived", {
      scheduledAt: "2026-10-12T09:00:00.000Z",
    });
    await engine.pages.delete(gone.id);
    const milk = await create("Buy milk", {
      task: true,
      scheduledAt: "2026-10-12T09:00:00.000Z",
    });
    const series = await create("Standup", {
      scheduledAt: "2026-10-12T07:00:00.000Z",
      duration: 15,
      recurrence: "FREQ=DAILY;TZID=UTC",
    });
    await engine.pages.updateOccurrence({
      seriesId: series.id,
      occurrenceStart: "2026-10-13T07:00:00.000Z",
      cancelled: true,
    });
    const notes = await engine.pages.forkOccurrence(
      series.id,
      "2026-10-14T07:00:00.000Z",
    );
    await setTitle(milk.id, "Buy milk");
    await setTitle(series.id, "Standup");
    await setTitle(notes, "Retro");

    const source = await engine.pages.calendarSource();
    expect(source.map((e) => [e.title, e.task])).toEqual([
      ["Standup", false],
      ["Buy milk", true],
    ]);
    expect(source[0].occurrences).toEqual([
      occurrence({
        originalStart: "2026-10-13T07:00:00.000Z",
        cancelled: true,
      }),
      occurrence({
        originalStart: "2026-10-14T07:00:00.000Z",
        title: "Retro",
      }),
    ]);
  });

  it("leaves out archived spaces, as the calendar does", async () => {
    const { engine } = await engineWithSpace();
    await engine.pages.create({
      title: "Dentist",
      parentId: null,
      spaceId: SPACE,
      scheduledAt: "2026-10-12T09:00:00.000Z",
    });
    expect(await engine.pages.calendarSource()).toHaveLength(1);
    await engine.spaces.archive(SPACE);
    expect(await engine.pages.calendarSource()).toEqual([]);
  });
});
