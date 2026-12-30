import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReminderDelivery, type ReminderDelivery } from "./delivery";
import type { PlannedReminder } from "./reminders";

vi.mock("@/platform", () => ({ getClientPlatform: () => "web" }));

const NOW = Date.parse("2026-10-12T10:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function reminder(
  entryId: string,
  fireAt: number,
  minutesBefore = 10,
): PlannedReminder {
  return {
    key: `${entryId}@${fireAt}`,
    entryId,
    title: entryId,
    fireAt,
    scheduledAt: new Date(fireAt + minutesBefore * MINUTE).toISOString(),
    minutesBefore,
    allDay: false,
  };
}

const text = (r: PlannedReminder) => ({ title: r.title, body: "" });

describe("reminders timed in the page", () => {
  let shown: string[];
  let delivery: ReminderDelivery;

  /** Sleep moves the wall clock but not the timers, as Chromium's do. */
  const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    shown = [];
    vi.stubGlobal("navigator", {});
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "granted";
        constructor(title: string) {
          shown.push(title);
        }
      },
    );
    delivery = createReminderDelivery({ channelName: "" });
  });

  afterEach(() => {
    delivery.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows a reminder when it is due, once", async () => {
    await delivery.sync([reminder("a", NOW + HOUR)], text);
    await vi.advanceTimersByTimeAsync(HOUR - 1);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(shown).toEqual(["a"]);
  });

  it("is on time after a sleep that ended before it was due", async () => {
    await delivery.sync([reminder("a", NOW + 3 * HOUR)], text);
    sleep(2 * HOUR);
    await vi.advanceTimersByTimeAsync(HOUR - 1);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toEqual(["a"]);
  });

  it("catches up within half a minute of waking", async () => {
    await delivery.sync([reminder("a", NOW + HOUR)], text);
    sleep(HOUR + 5 * MINUTE);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(shown).toEqual(["a"]);
  });

  it("keeps a reminder that came due in a sleep when a new plan arrives first", async () => {
    await delivery.sync([reminder("a", NOW + HOUR)], text);
    sleep(HOUR + 5 * MINUTE);
    await delivery.sync([], text);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(shown).toEqual(["a"]);
  });

  it("shows a long-overdue reminder only while its event is still ahead", async () => {
    await delivery.sync(
      [reminder("over", NOW + HOUR), reminder("ahead", NOW + HOUR, 1440)],
      text,
    );
    sleep(5 * HOUR);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(shown).toEqual(["ahead"]);
  });
});
