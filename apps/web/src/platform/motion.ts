/**
 * Motion that matches the device it runs on.
 *
 * One UI ships to iOS, Android, desktop and the browser, and each crowd is used
 * to a different feel: iOS surfaces ride a spring that picks up the speed the
 * finger let go with, Android ones run on Material's fixed curves, and desktop
 * keeps the values the app always had.
 *
 * Everything here is a pure function of its arguments. Callers pass the
 * platform in (`getClientPlatform()`) and decide about reduced motion
 * themselves, so nothing is cached and two editors on one page cannot disagree.
 */

import type { ClientPlatform } from "./index";

/** A CSS transition: how long, and along which curve. */
export interface SettleMotion {
  durationMs: number;
  easing: string;
}

/** The slice of framer-motion's transition that the app's surfaces use. */
export type SurfaceTransition =
  | { type: "spring"; stiffness: number; damping: number; mass: number }
  | { duration: number; ease?: [number, number, number, number] };

// --- iOS -------------------------------------------------------------------
// A critically damped spring: as fast as a spring gets without bouncing, which
// is how UIKit's sheets and sidebars land. `response` is SwiftUI's name for the
// one knob: roughly how long the move feels. Lower is snappier.
const IOS_RESPONSE_S = 0.4;
const IOS_OMEGA = (2 * Math.PI) / IOS_RESPONSE_S;
/** The same spring in stiffness/damping form, for libraries that want that. */
const IOS_SPRING: SurfaceTransition = {
  type: "spring",
  stiffness: IOS_OMEGA * IOS_OMEGA,
  damping: 2 * IOS_OMEGA,
  mass: 1,
};
/** Closer than this to the target counts as arrived. */
const REST_PX = 0.5;
const MAX_SPRING_MS = 1000;
/** One easing stop per this many ms; a frame at 60Hz. */
const SAMPLE_MS = 16;

// --- Android ---------------------------------------------------------------
// Material 3 motion tokens (md.sys.motion.*).
const M3_EMPHASIZED_DECELERATE: [number, number, number, number] = [
  0.05, 0.7, 0.1, 1,
];
const M3_EMPHASIZED_ACCELERATE: [number, number, number, number] = [
  0.3, 0, 0.8, 0.15,
];
const M3_STANDARD: [number, number, number, number] = [0.2, 0, 0, 1];
const M3_SHORT4_MS = 200;
const M3_MEDIUM1_MS = 250;
const M3_MEDIUM2_MS = 300;

// --- Desktop and browser: what the app shipped with ------------------------
const WEB_SETTLE: SettleMotion = {
  durationMs: 280,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
};

const bezier = (points: [number, number, number, number]) =>
  `cubic-bezier(${points.join(", ")})`;

/**
 * How much of the way is left `t` seconds into the spring, as a fraction of
 * the starting distance. `speed` is the release speed towards the target, in
 * starting-distances per second.
 */
function springRemaining(t: number, speed: number) {
  return (1 + (IOS_OMEGA - speed) * t) * Math.exp(-IOS_OMEGA * t);
}

function iosSettle(distancePx: number, velocityPxPerMs: number): SettleMotion {
  if (distancePx < REST_PX) return { durationMs: 0, easing: "linear" };
  const speed = (velocityPxPerMs * 1000) / distancePx;
  const restFraction = REST_PX / distancePx;

  // Run until the panel is at rest, or until a hard flick carries it into the
  // end stop. It stops dead there rather than swinging past and back: beyond
  // the stop there is nothing to show but a gap.
  let durationMs = SAMPLE_MS;
  while (
    durationMs < MAX_SPRING_MS &&
    springRemaining(durationMs / 1000, speed) > restFraction
  ) {
    durationMs += SAMPLE_MS;
  }

  const steps = durationMs / SAMPLE_MS;
  const stops: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const remaining = springRemaining((i * SAMPLE_MS) / 1000, speed);
    const done = i === steps ? 1 : Math.min(1, Math.max(0, 1 - remaining));
    stops.push(String(Math.round(done * 10000) / 10000));
  }
  return { durationMs, easing: `linear(${stops.join(", ")})` };
}

/**
 * The transition that carries a dragged panel the rest of the way once the
 * finger lifts (or a button moves it, with no velocity at all).
 *
 * On iOS the answer depends on the release: the panel leaves at the speed the
 * finger had, so a hard flick lands sooner than a slow let-go, and a short
 * trip sooner than a long one. The curve comes back as a CSS `linear()`
 * easing, which older WebViews do not know — check `CSS.supports` and fall
 * back to a plain curve with the same duration.
 *
 * @param distancePx How far the panel still has to travel.
 * @param velocityPxPerMs Release speed towards the target. A finger moving the
 * other way counts as standing still.
 * @param opening Whether the panel is coming into view. Only Android cares.
 */
export function settleMotion(
  platform: ClientPlatform,
  {
    distancePx,
    velocityPxPerMs = 0,
    opening,
  }: { distancePx: number; velocityPxPerMs?: number; opening: boolean },
): SettleMotion {
  if (platform === "ios") {
    return iosSettle(Math.abs(distancePx), Math.max(0, velocityPxPerMs));
  }
  if (platform === "android") {
    return opening
      ? { durationMs: M3_MEDIUM2_MS, easing: bezier(M3_EMPHASIZED_DECELERATE) }
      : { durationMs: M3_MEDIUM1_MS, easing: bezier(M3_STANDARD) };
  }
  return WEB_SETTLE;
}

/**
 * The framer-motion transition for a small surface that slides into view and
 * back out, such as the bottom popover.
 */
export function surfaceTransition(
  platform: ClientPlatform,
  phase: "enter" | "exit",
): SurfaceTransition {
  if (platform === "ios") return IOS_SPRING;
  if (platform === "android") {
    return phase === "enter"
      ? { duration: M3_MEDIUM2_MS / 1000, ease: M3_EMPHASIZED_DECELERATE }
      : { duration: M3_SHORT4_MS / 1000, ease: M3_EMPHASIZED_ACCELERATE };
  }
  return { duration: phase === "enter" ? 0.4 : 0.3 };
}
