import { describe, expect, it } from "vitest";
import {
  WIDGET_HORIZON_MS,
  WIDGET_MAX_ENTRIES,
  buildWidgetAgenda,
  parseWidgetAction,
  type WidgetAgendaSource,
} from "./agenda";

const NOW = Date.parse("2026-12-07T09:40:00Z");
const MIN = 60_000;

function entry(over: Partial<WidgetAgendaSource> & { id: string }): WidgetAgendaSource {
  return {
    title: "Meeting notes",
    scheduledAt: "2026-12-07T10:00:00Z",
    duration: 90,
    allDay: false,
    task: false,
    done: false,
    color: null,
    path: null,
    ...over,
  };
}

function build(pages: WidgetAgendaSource[]) {
  return buildWidgetAgenda(pages, NOW, "UTC", undefined, "Untitled");
}

describe("buildWidgetAgenda", () => {
  it("lists what is ahead, soonest first", () => {
    const { entries } = build([
      entry({ id: "b", scheduledAt: "2026-12-07T13:00:00Z" }),
      entry({ id: "a" }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["a", "b"]);
    expect(entries[0]).toMatchObject({
      title: "Meeting notes",
      start: Date.parse("2026-12-07T10:00:00Z"),
      end: Date.parse("2026-12-07T11:30:00Z"),
      route: "/calendar?event=a&at=2026-12-07T10%3A00%3A00Z",
    });
  });

  it("keeps an event that is under way and drops one that ended", () => {
    const { entries } = build([
      entry({ id: "running", scheduledAt: "2026-12-07T09:00:00Z", duration: 60 }),
      entry({ id: "over", scheduledAt: "2026-12-07T08:00:00Z", duration: 60 }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["running"]);
  });

  it("drops ticked-off tasks and keeps open ones", () => {
    const { entries } = build([
      entry({ id: "done", task: true, done: true, duration: null }),
      entry({ id: "open", task: true, duration: null }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["open"]);
    expect(entries[0].task).toBe(true);
  });

  it("drops a task once its minute has passed", () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const { entries } = build([
      entry({ id: "past", task: true, duration: null, scheduledAt: at(NOW - 5 * MIN) }),
      entry({ id: "now", task: true, duration: null, scheduledAt: at(NOW - MIN / 2) }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["now"]);
  });

  it("gives an all-day event whole days and lists it before timed ones", () => {
    const { entries } = build([
      entry({ id: "timed", scheduledAt: "2026-12-08T00:00:00Z" }),
      entry({
        id: "allday",
        scheduledAt: "2026-12-08T00:00:00Z",
        allDay: true,
        duration: 2880,
      }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["allday", "timed"]);
    expect(entries[0].end - entries[0].start).toBe(2 * 24 * 60 * MIN);
  });

  it("stops at the horizon and at the entry limit", () => {
    const far = new Date(NOW + WIDGET_HORIZON_MS + MIN).toISOString();
    expect(build([entry({ id: "far", scheduledAt: far })]).entries).toEqual([]);

    const many = Array.from({ length: WIDGET_MAX_ENTRIES + 5 }, (_, i) =>
      entry({ id: `e${String(i).padStart(2, "0")}` }),
    );
    expect(build(many).entries).toHaveLength(WIDGET_MAX_ENTRIES);
  });

  it("takes the nearest parent's colour and the parent's title", () => {
    const { entries } = build([
      entry({
        id: "a",
        path: [
          { id: "s", title: "Lab group", color: "#22C55E" },
          { id: "p", title: " Minutes ", color: null },
        ],
      }),
      entry({ id: "b", color: "#3B82F6", title: "  " }),
    ]);
    expect(entries[0]).toMatchObject({ color: "#22C55E", place: "Minutes" });
    expect(entries[1]).toMatchObject({
      color: "#3B82F6",
      place: null,
      title: "Untitled",
    });
  });

  it("carries the display zone and clock", () => {
    const agenda = buildWidgetAgenda([], NOW, "Asia/Riyadh", true, "Untitled");
    expect(agenda).toMatchObject({ v: 1, timeZone: "Asia/Riyadh", hour12: true });
    expect(build([]).hour12).toBeNull();
  });
});

describe("parseWidgetAction", () => {
  it("reads a route to open", () => {
    const route = "/calendar?event=a&at=2026-12-07T10:00:00Z";
    expect(
      parseWidgetAction(`tasfer://open?route=${encodeURIComponent(route)}`),
    ).toEqual({ kind: "open", route });
  });

  it("reads the quick-capture buttons", () => {
    expect(parseWidgetAction("tasfer://new?kind=page")).toEqual({ kind: "newPage" });
    expect(parseWidgetAction("tasfer://new?kind=event")).toEqual({ kind: "newEvent" });
  });

  it("drops anything that is not a path inside the app", () => {
    for (const link of [
      "tasfer://open?route=https%3A%2F%2Fexample.com",
      "tasfer://open?route=%2F%2Fexample.com",
      "tasfer://open",
      "tasfer://new?kind=other",
      "https://open?route=%2Fpage",
      "not a link",
    ]) {
      expect(parseWidgetAction(link)).toBeNull();
    }
  });
});
