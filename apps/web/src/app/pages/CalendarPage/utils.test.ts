import { afterEach, describe, expect, it } from "vitest";
import {
  DEVICE_DATE_TIME_PREFS,
  installDateTimePrefs,
} from "@/lib/dateTimePreferences";
import {
  DEFAULT_HOUR_HEIGHT,
  allDayDayCount,
  buildAgenda,
  trimAgenda,
  MAX_HOUR_HEIGHT,
  MIN_HOUR_HEIGHT,
  clampDragStartMin,
  edgeScrollSpeed,
  clampHourHeight,
  clipToDay,
  dayKey,
  eventDayKeys,
  getMonthWeeks,
  getWeekNumber,
  isSameDay,
  layoutAllDayRow,
  layoutCalendarIntervals,
  maxResizeMinutes,
  pageStartMinOnDay,
  pxToMinutes,
  resizeEvent,
  snapPx,
  weekTracks,
} from "./utils";
import type { ICalendarPage } from "../../api/pages.api";

describe("resizeEvent", () => {
  it("moves the end in snap steps and keeps the start", () => {
    expect(resizeEvent("end", 600, 60, 34)).toEqual({
      startMinutes: 600,
      duration: 90,
    });
    expect(resizeEvent("end", 600, 60, -300).duration).toBe(15);
    expect(resizeEvent("end", 23 * 60, 30, 300).duration).toBe(60);
  });

  it("moves the start onto the grid and keeps the end", () => {
    expect(resizeEvent("start", 600, 60, -34)).toEqual({
      startMinutes: 570,
      duration: 90,
    });
    expect(resizeEvent("start", 605, 55, -15)).toEqual({
      startMinutes: 585,
      duration: 75,
    });
  });

  it("keeps the start on its day and before the end", () => {
    expect(resizeEvent("start", 60, 60, -300)).toEqual({
      startMinutes: 0,
      duration: 120,
    });
    expect(resizeEvent("start", 600, 60, 300)).toEqual({
      startMinutes: 645,
      duration: 15,
    });
  });

  it("never stretches an event past midnight beyond a day", () => {
    expect(resizeEvent("start", 1380, 180, -1380)).toEqual({
      startMinutes: 120,
      duration: 1440,
    });
  });

  it("leaves an event alone until the drag covers half a step", () => {
    expect(resizeEvent("start", 607, 10, 5)).toEqual({
      startMinutes: 607,
      duration: 10,
    });
  });
});

describe("layoutCalendarIntervals", () => {
  it("keeps separate events at full width", () => {
    const layouts = layoutCalendarIntervals([
      { id: "first", startMinutes: 60, duration: 30 },
      { id: "second", startMinutes: 90, duration: 30 },
    ]);

    expect(layouts.get("first")).toEqual({ lane: 0, laneCount: 1 });
    expect(layouts.get("second")).toEqual({ lane: 0, laneCount: 1 });
  });

  it("assigns simultaneous events to separate lanes", () => {
    const layouts = layoutCalendarIntervals([
      { id: "third", startMinutes: 60, duration: 30 },
      { id: "first", startMinutes: 60, duration: 30 },
      { id: "second", startMinutes: 60, duration: 30 },
    ]);

    expect(layouts.get("first")).toEqual({ lane: 0, laneCount: 3 });
    expect(layouts.get("second")).toEqual({ lane: 1, laneCount: 3 });
    expect(layouts.get("third")).toEqual({ lane: 2, laneCount: 3 });
  });

  it("reuses lanes across a connected overlap group", () => {
    const layouts = layoutCalendarIntervals([
      { id: "long", startMinutes: 60, duration: 90 },
      { id: "early", startMinutes: 60, duration: 30 },
      { id: "late", startMinutes: 90, duration: 30 },
    ]);

    expect(layouts.get("long")).toEqual({ lane: 0, laneCount: 2 });
    expect(layouts.get("early")).toEqual({ lane: 1, laneCount: 2 });
    expect(layouts.get("late")).toEqual({ lane: 1, laneCount: 2 });
  });

  it("keeps back-to-back short events at full width", () => {
    const layouts = layoutCalendarIntervals([
      { id: "short", startMinutes: 60, duration: 15 },
      { id: "next", startMinutes: 75, duration: 15 },
    ]);

    expect(layouts.get("short")).toEqual({ lane: 0, laneCount: 1 });
    expect(layouts.get("next")).toEqual({ lane: 0, laneCount: 1 });
  });

  it("separates events that share a start but have no duration", () => {
    const layouts = layoutCalendarIntervals([
      { id: "first", startMinutes: 60, duration: 0 },
      { id: "second", startMinutes: 60, duration: 0 },
    ]);

    expect(layouts.get("first")?.laneCount).toBe(2);
    expect(layouts.get("second")?.laneCount).toBe(2);
  });
});

describe("zoomable hour scale", () => {
  it("reads px as time against the current hour height", () => {
    expect(pxToMinutes(DEFAULT_HOUR_HEIGHT, DEFAULT_HOUR_HEIGHT)).toBe(60);
    expect(pxToMinutes(30, 120)).toBe(15);
    expect(pxToMinutes(30, 30)).toBe(60);
  });

  it("snaps px to the 15-minute step at every zoom level", () => {
    expect(snapPx(20, 120)).toBe(30); // 15-min step = 30px
    expect(snapPx(45, MIN_HOUR_HEIGHT)).toBe(45); // 15-min step = 5px, stays fine
  });

  it("keeps the hour height inside the zoom range", () => {
    expect(clampHourHeight(5)).toBe(MIN_HOUR_HEIGHT);
    expect(clampHourHeight(9999)).toBe(MAX_HOUR_HEIGHT);
    expect(clampHourHeight(Number.NaN)).toBe(DEFAULT_HOUR_HEIGHT);
  });
});

describe("events across midnight", () => {
  const at = (y: number, m: number, d: number, h: number, min = 0) =>
    new Date(y, m, d, h, min).toISOString();
  const page = (scheduledAt: string, duration: number) =>
    ({ scheduledAt, duration }) as ICalendarPage;

  it("measures the start from the day being drawn", () => {
    const late = page(at(2026, 9, 12, 23), 120);
    expect(pageStartMinOnDay(late, new Date(2026, 9, 12))).toBe(23 * 60);
    expect(pageStartMinOnDay(late, new Date(2026, 9, 13))).toBe(-60);
  });

  it("lists every day an event covers", () => {
    expect(eventDayKeys(at(2026, 9, 12, 23), 120)).toEqual([
      dayKey(new Date(2026, 9, 12)),
      dayKey(new Date(2026, 9, 13)),
    ]);
    expect(eventDayKeys(at(2026, 9, 31, 23), 120)).toEqual([
      dayKey(new Date(2026, 9, 31)),
      dayKey(new Date(2026, 10, 1)),
    ]);
  });

  it("does not reach into the next day when it ends at midnight", () => {
    expect(eventDayKeys(at(2026, 9, 12, 23), 60)).toEqual([
      dayKey(new Date(2026, 9, 12)),
    ]);
  });

  it("clips an event to the part on one day", () => {
    expect(clipToDay(23 * 60, 120)).toEqual({
      startMinutes: 23 * 60,
      endMinutes: 24 * 60,
    });
    expect(clipToDay(-60, 120)).toEqual({ startMinutes: 0, endMinutes: 60 });
    expect(clipToDay(-60, 60)).toBeNull();
    expect(clipToDay(24 * 60, 30)).toBeNull();
  });

  it("keeps a dragged event on its own day", () => {
    expect(clampDragStartMin(60, -120, 60)).toBe(0);
    expect(clampDragStartMin(60, 24 * 60, 60)).toBe(24 * 60 - 15);
  });

  it("lets the piece after midnight keep starting the day before", () => {
    expect(clampDragStartMin(-60, -90, 120)).toBe(-90);
    expect(clampDragStartMin(-60, -200, 120)).toBe(15 - 120);
  });

  it("resizes up to the end of the day the edge is on", () => {
    expect(maxResizeMinutes(23 * 60)).toBe(60);
    expect(maxResizeMinutes(-60)).toBe(24 * 60);
  });
});

describe("all-day row", () => {
  const page = (id: string, y: number, m: number, d: number, days = 1, h = 0) =>
    ({
      id,
      scheduledAt: new Date(y, m, d, h).toISOString(),
      duration: days * 24 * 60,
    }) as ICalendarPage;
  const week = Array.from({ length: 7 }, (_, i) => new Date(2026, 9, 11 + i));

  it("puts each event under its own day", () => {
    const spans = layoutAllDayRow(
      [page("a", 2026, 9, 13), page("b", 2026, 9, 16)],
      week,
    );
    expect(spans.map((s) => [s.page.id, s.startCol, s.endCol, s.lane])).toEqual([
      ["a", 2, 3, 0],
      ["b", 5, 6, 0],
    ]);
  });

  it("leaves out events on other days", () => {
    expect(layoutAllDayRow([page("a", 2026, 9, 13)], [week[0]])).toEqual([]);
  });

  it("clips a multi-day event to the row and marks the cut ends", () => {
    const [span] = layoutAllDayRow([page("a", 2026, 9, 9, 4)], week);
    expect(span).toMatchObject({
      startCol: 0,
      endCol: 2,
      continuesBefore: true,
      continuesAfter: false,
    });
  });

  it("stacks overlapping events and reuses free lanes", () => {
    const spans = layoutAllDayRow(
      [page("short", 2026, 9, 12), page("long", 2026, 9, 11, 3), page("later", 2026, 9, 15)],
      week,
    );
    expect(Object.fromEntries(spans.map((s) => [s.page.id, s.lane]))).toEqual({
      long: 0,
      short: 1,
      later: 0,
    });
  });

  it("counts whole days even when the start is off midnight", () => {
    expect(allDayDayCount(24 * 60)).toBe(1);
    expect(allDayDayCount(null)).toBe(1);
    expect(allDayDayCount(3 * 24 * 60)).toBe(3);
    const [span] = layoutAllDayRow([page("a", 2026, 9, 13, 1, 2)], week);
    expect(span.endCol - span.startCol).toBe(1);
  });
});

describe("buildAgenda", () => {
  // Wall dates: the tests run with the default "system" display zone.
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute);
  const entry = (
    id: string,
    start: Date,
    duration: number | null,
    extra: Partial<ICalendarPage> = {},
  ) => ({ id, scheduledAt: start.toISOString(), duration, order: 0, ...extra }) as ICalendarPage;
  const now = at(7, 9, 40);
  const shape = (pages: ICalendarPage[]) =>
    buildAgenda(pages, now).map((d) => [
      d.day.getDate(),
      d.rows.map((r) =>
        r.kind === "event" ? r.page.id : r.kind === "gap" ? `gap:${r.minutes}` : "now",
      ),
    ]);

  it("shows today with only the now line when nothing is coming", () => {
    expect(shape([])).toEqual([[7, ["now"]]]);
  });

  it("drops what has ended and skips days with nothing", () => {
    expect(
      shape([
        entry("done", at(7, 8), 60),
        entry("later", at(7, 10), 90),
        entry("thu", at(10, 14), 120),
      ]),
    ).toEqual([
      [7, ["now", "later"]],
      [10, ["thu"]],
    ]);
  });

  it("puts all-day entries above the now line", () => {
    expect(
      shape([
        entry("next", at(7, 10), 30),
        entry("allday", at(7, 0), 1440, { allDay: true }),
      ]),
    ).toEqual([[7, ["allday", "now", "next"]]]);
  });

  it("leaves the now line out while something runs, and says how far along", () => {
    const pages = [
      entry("next", at(7, 13), 30),
      entry("running", at(7, 9), 90),
      entry("allday", at(7, 0), 1440, { allDay: true }),
      entry("overnight", at(6, 23), 12 * 60),
    ];
    // The gap is measured from the end of what is running.
    expect(shape(pages)).toEqual([
      [7, ["allday", "overnight", "running", "gap:120", "next"]],
    ]);
    const events = buildAgenda(pages, now).flatMap((d) =>
      d.rows.flatMap((r) => (r.kind === "event" ? [r] : [])),
    );
    expect(events.map((e) => [e.page.id, e.running])).toEqual([
      ["allday", null],
      ["overnight", { progress: 640 / 720, minutesLeft: 80 }],
      ["running", { progress: 40 / 90, minutesLeft: 50 }],
      ["next", null],
    ]);
  });

  it("keeps the now line after a running task that is already ticked off", () => {
    expect(
      shape([
        entry("ticked", at(7, 9), 60, { task: true, done: true }),
        entry("next", at(7, 11), 30),
      ]),
    ).toEqual([[7, ["ticked", "now", "next"]]]);
  });

  it("spells out a long gap between two upcoming entries only", () => {
    expect(
      shape([
        entry("a", at(7, 10), 90),
        entry("b", at(7, 13), 60),
        entry("c", at(7, 14, 30), 30),
      ]),
    ).toEqual([[7, ["now", "a", "gap:90", "b", "c"]]]);
  });

  it("marks the first entry still to start, skipping a finished task", () => {
    const days = buildAgenda(
      [
        entry("task", at(7, 10), 30, { task: true, done: true }),
        entry("meeting", at(7, 11), 30),
        entry("other", at(8, 9), 30),
      ],
      now,
    );
    const events = days.flatMap((d) =>
      d.rows.flatMap((r) => (r.kind === "event" ? [r] : [])),
    );
    expect(events.map((e) => [e.page.id, e.next, e.startsInMinutes])).toEqual([
      ["task", false, 20],
      ["meeting", true, 80],
      ["other", false, 23 * 60 + 20],
    ]);
  });

  describe("trimAgenda", () => {
    // `now` is Dec 7; day numbers past 31 run on into the months after.
    const trimmed = (pages: ICalendarPage[], steps = 1) => {
      const { days, more } = trimAgenda(buildAgenda(pages, now), now, steps);
      return {
        ids: days.flatMap((d) =>
          d.rows.flatMap((r) => (r.kind === "event" ? [r.page.id] : [])),
        ),
        more,
      };
    };
    const daily = (count: number, firstDay: number, gap = 1) =>
      Array.from({ length: count }, (_, i) =>
        entry(`e${i}`, at(firstDay + i * gap, 12), 30),
      );

    it("offers nothing more when everything is on show", () => {
      expect(trimmed([])).toEqual({ ids: [], more: false });
      expect(trimmed([entry("a", at(7, 10), 30)])).toEqual({
        ids: ["a"],
        more: false,
      });
    });

    it("reaches past a quiet month until it has enough entries", () => {
      // One this month, then one every 20 days from 60 days out.
      const pages = [entry("a", at(7, 10), 30), ...daily(12, 67, 20)];
      const first = trimmed(pages);
      expect(first.ids).toHaveLength(8);
      expect(first.more).toBe(true);
      const second = trimmed(pages, 2);
      expect(second.ids).toHaveLength(13);
      expect(second.more).toBe(false);
    });

    it("stops a busy month at its days, and says more is ahead", () => {
      const pages = daily(45, 7);
      expect(trimmed(pages).ids).toHaveLength(30);
      expect(trimmed(pages).more).toBe(true);
      expect(trimmed(pages, 2)).toMatchObject({ more: false });
    });
  });
});

describe("weekTracks", () => {
  it("gives the open day a wider track and the rest the same one", () => {
    expect(weekTracks(3, 1)).toBe(
      "minmax(0, 1fr) minmax(0, 2.2fr) minmax(0, 1fr)",
    );
  });

  it("keeps every day the same width when none is open", () => {
    expect(weekTracks(2, -1)).toBe("minmax(0, 1fr) minmax(0, 1fr)");
  });
});

describe("getMonthWeeks", () => {
  it("starts at the week the month's first day is in", () => {
    const weeks = getMonthWeeks(new Date(2026, 11, 20));
    expect(weeks[0].some((d) => isSameDay(d, new Date(2026, 11, 1)))).toBe(true);
  });

  it("always gives six whole weeks, one after the other", () => {
    for (let month = 0; month < 24; month++) {
      const days = getMonthWeeks(new Date(2026, month, 1)).flat();
      expect(days).toHaveLength(42);
      days.forEach((day, i) => {
        const expected = new Date(days[0]);
        expected.setDate(expected.getDate() + i);
        expect(isSameDay(day, expected)).toBe(true);
      });
    }
  });
});

describe("getWeekNumber", () => {
  afterEach(() => installDateTimePrefs(DEVICE_DATE_TIME_PREFS));

  it("counts a Monday week the ISO way", () => {
    installDateTimePrefs({ ...DEVICE_DATE_TIME_PREFS, weekStart: 1 });
    expect(getWeekNumber(new Date(2026, 11, 14))).toBe(51);
    // 2026 opens on a Thursday, so its first days are already week 1…
    expect(getWeekNumber(new Date(2026, 0, 1))).toBe(1);
    expect(getWeekNumber(new Date(2025, 11, 29))).toBe(1);
    // …and it is a long year: 53 weeks, running into January 2027.
    expect(getWeekNumber(new Date(2026, 11, 31))).toBe(53);
    expect(getWeekNumber(new Date(2027, 0, 3))).toBe(53);
    expect(getWeekNumber(new Date(2027, 0, 4))).toBe(1);
  });

  it("counts a Sunday week from the week 1 January is in", () => {
    installDateTimePrefs({ ...DEVICE_DATE_TIME_PREFS, weekStart: 0 });
    expect(getWeekNumber(new Date(2026, 0, 1))).toBe(1);
    expect(getWeekNumber(new Date(2025, 11, 28))).toBe(1);
    expect(getWeekNumber(new Date(2026, 0, 4))).toBe(2);
    expect(getWeekNumber(new Date(2026, 11, 14))).toBe(51);
    expect(getWeekNumber(new Date(2026, 11, 27))).toBe(1);
  });

  it("counts a Saturday week from the week 1 January is in", () => {
    installDateTimePrefs({ ...DEVICE_DATE_TIME_PREFS, weekStart: 6 });
    expect(getWeekNumber(new Date(2026, 0, 2))).toBe(1);
    expect(getWeekNumber(new Date(2026, 0, 3))).toBe(2);
    expect(getWeekNumber(new Date(2026, 11, 26))).toBe(1);
  });
});

describe("edgeScrollSpeed", () => {
  // A day shown from 200 to 800, with an 80px edge and 20px a frame at most.
  const speed = (y: number, pressY: number) =>
    edgeScrollSpeed(y, pressY, 200, 800, 80, 20);

  it("scrolls faster the deeper the pointer is in an edge", () => {
    expect(speed(500, 500)).toBe(0);
    expect(speed(240, 500)).toBe(-10);
    expect(speed(150, 500)).toBe(-20);
    expect(speed(760, 500)).toBe(10);
    expect(speed(900, 500)).toBe(20);
  });

  it("holds still while a press that began in an edge has not moved", () => {
    expect(speed(230, 230)).toBe(0);
    expect(speed(224, 230)).toBe(0);
    expect(speed(236, 230)).toBe(0);
    expect(speed(770, 770)).toBe(0);
    expect(speed(776, 770)).toBe(0);
  });

  it("starts gently once that press heads for its edge", () => {
    expect(speed(218, 230)).toBe(-1);
    expect(speed(782, 770)).toBe(1);
    // The other edge is untouched by where the press began.
    expect(speed(760, 230)).toBe(10);
  });
});
