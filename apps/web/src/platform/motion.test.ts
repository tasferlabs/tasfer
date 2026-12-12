import { describe, expect, it } from "vitest";
import { settleMotion, surfaceTransition } from "./motion";

/** The stops of a `linear(...)` easing, as numbers. */
function stops(easing: string) {
  const match = /^linear\((.*)\)$/.exec(easing);
  if (!match) throw new Error(`not a linear() easing: ${easing}`);
  return match[1].split(",").map(Number);
}

/** How long the curve takes to cover `fraction` of the way, in ms. */
function timeTo(fraction: number, motion: ReturnType<typeof settleMotion>) {
  const points = stops(motion.easing);
  const index = points.findIndex((p) => p >= fraction);
  return (index / (points.length - 1)) * motion.durationMs;
}

describe("settleMotion on iOS", () => {
  const slow = settleMotion("ios", { distancePx: 300, opening: true });

  it("starts where the finger left it and ends on the target", () => {
    const points = stops(slow.easing);
    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBe(1);
  });

  it("never bounces past the target or back towards the start", () => {
    for (const velocityPxPerMs of [0, 0.4, 1.5, 4, 12]) {
      const points = stops(
        settleMotion("ios", { distancePx: 300, velocityPxPerMs, opening: true })
          .easing,
      );
      for (let i = 1; i < points.length; i++) {
        expect(points[i]).toBeGreaterThanOrEqual(points[i - 1]);
        expect(points[i]).toBeLessThanOrEqual(1);
      }
    }
  });

  it("lands a hard flick sooner than a slow release", () => {
    const flick = settleMotion("ios", {
      distancePx: 300,
      velocityPxPerMs: 3,
      opening: true,
    });
    expect(flick.durationMs).toBeLessThan(slow.durationMs);
    expect(timeTo(0.9, flick)).toBeLessThan(timeTo(0.9, slow));
  });

  it("leaves at the speed of the finger", () => {
    const velocityPxPerMs = 1.5;
    const distancePx = 300;
    const motion = settleMotion("ios", {
      distancePx,
      velocityPxPerMs,
      opening: true,
    });
    const points = stops(motion.easing);
    const stepMs = motion.durationMs / (points.length - 1);
    // Average speed over the first frame; the spring has barely begun to pull.
    const firstFrame = (points[1] * distancePx) / stepMs;
    expect(firstFrame).toBeGreaterThan(velocityPxPerMs * 0.85);
    expect(firstFrame).toBeLessThan(velocityPxPerMs * 1.15);
  });

  it("takes less time over a shorter distance", () => {
    const short = settleMotion("ios", { distancePx: 40, opening: true });
    expect(short.durationMs).toBeLessThan(slow.durationMs);
  });

  it("treats a finger moving away from the target as standing still", () => {
    expect(
      settleMotion("ios", {
        distancePx: 300,
        velocityPxPerMs: -2,
        opening: true,
      }),
    ).toEqual(slow);
  });

  it("has nothing to animate when the panel is already there", () => {
    expect(settleMotion("ios", { distancePx: 0, opening: true })).toEqual({
      durationMs: 0,
      easing: "linear",
    });
  });

  it("stays bounded", () => {
    const motion = settleMotion("ios", { distancePx: 100000, opening: true });
    expect(motion.durationMs).toBeLessThanOrEqual(1000);
    expect(slow.durationMs).toBeLessThan(700);
  });
});

describe("settleMotion elsewhere", () => {
  it("ignores velocity on Android and uses Material timing", () => {
    const open = settleMotion("android", { distancePx: 300, opening: true });
    expect(open).toEqual({
      durationMs: 300,
      easing: "cubic-bezier(0.05, 0.7, 0.1, 1)",
    });
    expect(
      settleMotion("android", {
        distancePx: 300,
        velocityPxPerMs: 3,
        opening: true,
      }),
    ).toEqual(open);
    expect(
      settleMotion("android", { distancePx: 300, opening: false }),
    ).toEqual({ durationMs: 250, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  });

  it("keeps the shipped values on desktop and in the browser", () => {
    for (const platform of ["web", "electron"] as const) {
      expect(
        settleMotion(platform, {
          distancePx: 300,
          velocityPxPerMs: 3,
          opening: true,
        }),
      ).toEqual({ durationMs: 280, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
    }
  });
});

describe("surfaceTransition", () => {
  it("is a spring with no bounce on iOS", () => {
    const spring = surfaceTransition("ios", "enter");
    if (!("type" in spring)) throw new Error("expected a spring");
    // Critically damped: damping = 2 * sqrt(stiffness * mass).
    expect(spring.damping).toBeCloseTo(
      2 * Math.sqrt(spring.stiffness * spring.mass),
    );
    expect(surfaceTransition("ios", "exit")).toEqual(spring);
  });

  it("uses Material curves on Android", () => {
    expect(surfaceTransition("android", "enter")).toEqual({
      duration: 0.3,
      ease: [0.05, 0.7, 0.1, 1],
    });
    expect(surfaceTransition("android", "exit")).toEqual({
      duration: 0.2,
      ease: [0.3, 0, 0.8, 0.15],
    });
  });

  it("keeps the shipped values on desktop and in the browser", () => {
    expect(surfaceTransition("web", "enter")).toEqual({ duration: 0.4 });
    expect(surfaceTransition("electron", "exit")).toEqual({ duration: 0.3 });
  });
});
