import { describe, expect, it } from "vitest";

import { readKeyboardTiming } from "./useKeyboardInset";

describe("readKeyboardTiming", () => {
  it("is undefined without a usable duration (Android, hardware keyboard)", () => {
    expect(readKeyboardTiming({}, 0, true)).toBeUndefined();
    expect(readKeyboardTiming({ duration: 0 }, 0, true)).toBeUndefined();
    expect(readKeyboardTiming({ duration: "250" }, 0, true)).toBeUndefined();
    expect(readKeyboardTiming({ duration: NaN }, 0, true)).toBeUndefined();
  });

  it("turns sampled progress into a linear() easing", () => {
    expect(
      readKeyboardTiming({ duration: 250, samples: [0, 0.6, 1] }, 0, true),
    ).toBe("250ms linear(0, 0.6, 1) 0ms");
  });

  it("turns control points into a cubic-bezier", () => {
    expect(
      readKeyboardTiming(
        { duration: 250, bezier: [0.42, 0, 0.58, 1] },
        0,
        true,
      ),
    ).toBe("250ms cubic-bezier(0.42, 0, 0.58, 1) 0ms");
  });

  it("falls back to a fixed curve when the curve is unusable", () => {
    const fallback = readKeyboardTiming({ duration: 250 }, 0, true);
    expect(fallback).toMatch(/^250ms cubic-bezier\(.+\) 0ms$/);
    // No linear() support.
    expect(
      readKeyboardTiming({ duration: 250, samples: [0, 1] }, 0, false),
    ).toBe(fallback);
    // Anything that is not a plain list of numbers never reaches the CSS.
    expect(
      readKeyboardTiming({ duration: 250, samples: [0, "1); x"] }, 0, true),
    ).toBe(fallback);
    expect(
      readKeyboardTiming({ duration: 250, bezier: [2, 0, 0.5, 1] }, 0, true),
    ).toBe(fallback);
  });

  it("skips the time the message spent in transit, within bounds", () => {
    const at = 1_000;
    const timing = (now: number) =>
      readKeyboardTiming({ duration: 250, at, samples: [0, 1] }, now, true);
    expect(timing(at + 12)).toBe("250ms linear(0, 1) -12ms");
    expect(timing(at + 5_000)).toBe("250ms linear(0, 1) -80ms");
    expect(timing(at - 50)).toBe("250ms linear(0, 1) 0ms");
  });
});
