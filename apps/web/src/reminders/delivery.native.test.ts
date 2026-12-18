import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedReminder } from "./reminders";

vi.mock("@/platform", () => ({ getClientPlatform: () => "ios" }));

const METHODS = [
  "checkPermissions",
  "requestPermissions",
  "getPending",
  "cancel",
  "schedule",
];

/**
 * Runs against the real Capacitor plugin object, with only the native side
 * faked: that object answers to every property name, `then` included, so a
 * hand-written mock would miss what happens when a promise resolves to it.
 */
describe("reminders handed to the phone", () => {
  let calls: { method: string; options: unknown }[];
  let display: string;

  beforeEach(() => {
    vi.resetModules();
    calls = [];
    display = "granted";
    vi.stubGlobal("CapacitorCustomPlatform", { name: "ios", plugins: {} });
    vi.stubGlobal("Capacitor", {
      PluginHeaders: [
        {
          name: "LocalNotifications",
          methods: [
            ...METHODS.map((name) => ({ name, rtype: "promise" })),
            { name: "addListener", rtype: "callback" },
            { name: "removeListener", rtype: "callback" },
          ],
        },
      ],
      nativePromise: async (_: string, method: string, options: unknown) => {
        calls.push({ method, options });
        if (method === "getPending") return { notifications: [] };
        return { display };
      },
      nativeCallback: async () => "1",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the permission the phone reports", async () => {
    const { notificationPermission } = await import("./delivery");
    expect(await notificationPermission()).toBe("granted");
    display = "prompt";
    expect(await notificationPermission()).toBe("prompt");
  });

  it("is supported only when the installed app has the plugin", async () => {
    const { remindersSupported } = await import("./delivery");
    expect(remindersSupported()).toBe(true);
    vi.stubGlobal("Capacitor", { PluginHeaders: [{ name: "Filesystem" }] });
    expect(remindersSupported()).toBe(false);
  });

  it("asks the phone for permission", async () => {
    const { requestNotificationPermission } = await import("./delivery");
    expect(await requestNotificationPermission()).toBe("granted");
    expect(calls.map((c) => c.method)).toEqual(["requestPermissions"]);
  });

  it("schedules the plan with the phone", async () => {
    const { createReminderDelivery } = await import("./delivery");
    const delivery = createReminderDelivery({ channelName: "" });
    const fireAt = Date.parse("2026-10-12T10:00:00Z");
    const reminder: PlannedReminder = {
      key: "a",
      entryId: "a",
      title: "Standup",
      fireAt,
      scheduledAt: new Date(fireAt + 600_000).toISOString(),
      minutesBefore: 10,
      allDay: false,
    };
    await delivery.sync([reminder], (r) => ({ title: r.title, body: "" }));
    expect(calls.find((c) => c.method === "schedule")?.options).toMatchObject({
      notifications: [{ title: "Standup", schedule: { at: new Date(fireAt) } }],
    });
    delivery.dispose();
  });
});
