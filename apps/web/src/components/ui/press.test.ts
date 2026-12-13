import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hitZoneReach,
  installPressFeedback,
  isWithin,
  touchPressKind,
} from "./press";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

function useDevice(userAgent: string, maxTouchPoints = 5) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
}

/** A 100×40 control at (10, 10), optionally inside something that scrolls. */
function makeControl({ scrolls = false, ripple = false } = {}) {
  const attrs = new Map<string, string>();
  const vars = new Map<string, string>();
  const parent = {
    parentElement: null,
    overflowY: scrolls ? "auto" : "visible",
    scrollHeight: scrolls ? 2000 : 500,
    clientHeight: 500,
    scrollWidth: 300,
    clientWidth: 300,
  };
  const el = {
    attrs,
    vars,
    parentElement: parent,
    offsetWidth: 100,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    hasAttribute: (name: string) => attrs.has(name),
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 50 }),
    style: {
      setProperty: (name: string, value: string) => void vars.set(name, value),
    },
    classList: { contains: () => ripple },
    matches: () => false,
    closest(selector: string) {
      return selector.includes("button") ? el : null;
    },
  };
  return el;
}

type Control = ReturnType<typeof makeControl>;

/** A document with one control in it, and a way to send it pointer events. */
function makePage(control: Control) {
  const listeners = new Map<string, (event: unknown) => void>();
  const doc = {
    defaultView: {
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      getComputedStyle: (node: { overflowY: string }) => ({
        overflowY: node.overflowY,
        overflowX: "visible",
      }),
      matchMedia: () => ({ matches: false }),
    },
    addEventListener: (type: string, fn: (event: unknown) => void) =>
      void listeners.set(type, fn),
    removeEventListener: (type: string) => void listeners.delete(type),
    querySelectorAll: () =>
      control.attrs.has("data-press-armed") ? [control] : [],
  };
  const stop = installPressFeedback(doc as unknown as Document);
  const send = (
    type: string,
    x = 30,
    y = 25,
    pointerType = "touch",
    target: unknown = control,
  ) =>
    listeners.get(type)?.({
      target,
      pointerType,
      isPrimary: true,
      pointerId: 1,
      timeStamp: 1,
      buttons: 1,
      clientX: x,
      clientY: y,
    });
  return { send, stop, listeners };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("touchPressKind", () => {
  it("gives a finger its platform and leaves a mouse alone", () => {
    useDevice(IPHONE);
    expect(touchPressKind("touch")).toBe("ios");
    expect(touchPressKind("mouse")).toBeNull();
    useDevice(ANDROID);
    expect(touchPressKind("touch")).toBe("android");
    expect(touchPressKind("pen")).toBe("android");
  });

  it("keeps desktop behaviour on a desktop touch screen", () => {
    useDevice(MAC, 0);
    expect(touchPressKind("touch")).toBeNull();
  });
});

describe("isWithin", () => {
  it("allows the slop past each edge", () => {
    const rect = { left: 10, top: 10, right: 110, bottom: 50 };
    expect(isWithin(rect, 115, 25, 8)).toBe(true);
    expect(isWithin(rect, 125, 25, 8)).toBe(false);
  });
});

describe("hitZoneReach", () => {
  const box = { left: 100, top: 100, right: 128, bottom: 128 };

  it("grows a small control to 44px on every side", () => {
    expect(hitZoneReach(box, [])).toEqual({ t: 8, r: 8, b: 8, l: 8 });
  });

  it("leaves a control that is big enough alone", () => {
    const big = { left: 0, top: 0, right: 120, bottom: 44 };
    expect(hitZoneReach(big, [])).toEqual({ t: 0, r: 0, b: 0, l: 0 });
  });

  it("stops halfway to a neighbour", () => {
    const right = { left: 132, top: 100, right: 160, bottom: 128 };
    const touching = { left: 72, top: 100, right: 100, bottom: 128 };
    const farBelow = { left: 100, top: 300, right: 128, bottom: 328 };
    expect(hitZoneReach(box, [right, touching, farBelow])).toEqual({
      t: 8,
      r: 2,
      b: 8,
      l: 0,
    });
  });
});

describe("press feedback", () => {
  it("holds from touch-down and records where the finger landed", () => {
    useDevice(ANDROID);
    const control = makeControl({ ripple: true });
    const { send } = makePage(control);
    send("pointerdown");
    expect(control.attrs.get("data-touch")).toBe("android");
    expect(control.attrs.has("data-pressed")).toBe(true);
    expect(control.attrs.has("data-ripple-active")).toBe(true);
    expect(control.vars.get("--press-x")).toBe("20px");
    expect(control.vars.get("--press-y")).toBe("15px");
  });

  it("lets go when the finger slides off and holds again when it returns", () => {
    useDevice(IPHONE);
    const control = makeControl();
    const { send } = makePage(control);
    send("pointerdown");
    // iOS keeps hold a little past the edge.
    send("pointermove", 130, 25);
    expect(control.attrs.has("data-pressed")).toBe(true);
    send("pointermove", 200, 25);
    expect(control.attrs.has("data-pressed")).toBe(false);
    send("pointermove", 60, 25);
    expect(control.attrs.has("data-pressed")).toBe(true);
  });

  it("lets go on release and marks it for the fade", () => {
    useDevice(IPHONE);
    const control = makeControl();
    const { send } = makePage(control);
    send("pointerdown");
    send("pointerup");
    expect(control.attrs.has("data-pressed")).toBe(false);
    expect(control.attrs.has("data-press-armed")).toBe(false);
    expect(control.attrs.has("data-press-released")).toBe(true);
    expect(control.attrs.get("data-touch")).toBe("ios");
    vi.advanceTimersByTime(350);
    expect(control.attrs.has("data-press-released")).toBe(false);
  });

  it("waits before holding inside a scroll area", () => {
    useDevice(ANDROID);
    const control = makeControl({ scrolls: true });
    const { send } = makePage(control);
    send("pointerdown");
    expect(control.attrs.has("data-pressed")).toBe(false);
    vi.advanceTimersByTime(100);
    expect(control.attrs.has("data-pressed")).toBe(true);
  });

  it("never holds when the touch turns into a scroll", () => {
    useDevice(IPHONE);
    const control = makeControl({ scrolls: true });
    const { send } = makePage(control);
    send("pointerdown");
    send("pointermove", 30, 60);
    send("pointercancel");
    vi.advanceTimersByTime(500);
    expect(control.attrs.has("data-pressed")).toBe(false);
    expect(control.attrs.has("data-press-released")).toBe(false);
  });

  it("still shows a tap quicker than the scroll delay", () => {
    useDevice(ANDROID);
    const control = makeControl({ scrolls: true });
    const { send } = makePage(control);
    send("pointerdown");
    send("pointerup");
    expect(control.attrs.has("data-pressed")).toBe(true);
    vi.advanceTimersByTime(64);
    expect(control.attrs.has("data-pressed")).toBe(false);
  });

  it("clears the touch marks when a mouse presses", () => {
    useDevice(IPHONE);
    const control = makeControl();
    const { send } = makePage(control);
    send("pointerdown");
    send("pointerup");
    send("pointerdown", 30, 25, "mouse");
    expect(control.attrs.has("data-touch")).toBe(false);
    expect(control.attrs.has("data-pressed")).toBe(false);
  });

  it("stops listening when uninstalled", () => {
    const { stop, listeners } = makePage(makeControl());
    stop();
    expect(listeners.size).toBe(0);
  });
});
