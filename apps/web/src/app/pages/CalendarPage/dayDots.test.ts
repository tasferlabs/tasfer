import { describe, expect, it } from "vitest";
import type { ICalendarPage } from "../../api/pages.api";
import { buildDayDots, countEntries, repeatsEveryDay } from "./dayDots";
import { dayKey } from "./utils";

const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString();
const on = (day: number) => dayKey(new Date(2026, 11, day));

const entry = (over: Partial<ICalendarPage>): ICalendarPage =>
  ({
    id: "p",
    color: null,
    path: null,
    scheduledAt: at(14),
    duration: 60,
    allDay: false,
    recurrence: null,
    ...over,
  }) as ICalendarPage;

describe("buildDayDots", () => {
  it("gives each entry a dot in its colour, in the order of the day", () => {
    const dots = buildDayDots([
      entry({ color: "red", scheduledAt: at(14, 15) }),
      entry({ color: "blue", scheduledAt: at(14, 9) }),
    ]);
    expect(dots.get(on(14))?.colors).toEqual(["blue", "red"]);
    expect(dots.has(on(15))).toBe(false);
  });

  it("takes the nearest parent's colour, else the default", () => {
    const path = [{ color: "red" }, { color: "blue" }, { color: null }];
    const dots = buildDayDots([
      entry({ path: path as ICalendarPage["path"] }),
      entry({ scheduledAt: at(15) }),
    ]);
    expect(dots.get(on(14))?.colors).toEqual(["blue"]);
    expect(dots.get(on(15))?.colors).toEqual(["var(--page-color-default)"]);
  });

  it("stops at three dots and shows a new colour before a repeated one", () => {
    const dots = buildDayDots(
      ["red", "red", "red", "blue", "green", "pink"].map((color, i) =>
        entry({ color, scheduledAt: at(14, 8 + i) }),
      ),
    );
    expect(dots.get(on(14))?.colors).toEqual(["red", "blue", "green"]);
    expect(dots.get(on(14))?.pages).toHaveLength(6);

    const two = buildDayDots(
      ["red", "red", "blue"].map((color) => entry({ color })),
    );
    expect(two.get(on(14))?.colors).toEqual(["red", "blue", "red"]);
  });

  it("counts what repeats every day but gives it no dot", () => {
    const dots = buildDayDots([
      entry({ recurrence: "FREQ=DAILY", color: "red" }),
      entry({ recurrence: "FREQ=WEEKLY;BYDAY=MO", color: "blue" }),
    ]);
    expect(dots.get(on(14))?.colors).toEqual(["blue"]);
    expect(dots.get(on(14))?.pages).toHaveLength(2);
  });

  it("marks every day an entry covers, and counts it once", () => {
    const dots = buildDayDots([
      entry({ scheduledAt: at(14, 23), duration: 120 }),
      entry({ scheduledAt: at(15, 0), duration: 3 * 24 * 60, allDay: true }),
    ]);
    expect([14, 15, 16, 17, 18].map((d) => dots.get(on(d))?.pages.length)).toEqual(
      [1, 2, 1, 1, undefined],
    );
    const days = [14, 15, 16, 17, 18].map((d) => new Date(2026, 11, d));
    expect(countEntries(dots, days)).toBe(2);
  });
});

describe("repeatsEveryDay", () => {
  it.each([
    [null, false],
    ["FREQ=DAILY", true],
    ["FREQ=DAILY;COUNT=5", true],
    ["FREQ=DAILY;INTERVAL=2", false],
    ["FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", false],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU", true],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR,SA,SU", false],
    ["FREQ=WEEKLY;BYDAY=MO", false],
  ])("%s → %s", (rule, expected) => {
    expect(repeatsEveryDay(rule)).toBe(expected);
  });
});
