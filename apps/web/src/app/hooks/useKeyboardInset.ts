import { isAndroid } from "@tasfer/editor/internal";
import { useEffect, useState } from "react";

/**
 * Live soft-keyboard inset in CSS px (0 when the keyboard is closed). Mirrors the
 * editor host's two-source precedence:
 *
 *   • Android: edge-to-edge WebViews keep their full viewport when the IME opens,
 *     so `visualViewport` does NOT shrink. MainActivity posts the real inset as a
 *     `keyboard-height-changed` message (the same signal the editor consumes).
 *     Once a native source reports, it wins.
 *   • iOS app: Capacitor Keyboard runs `resize: "none"`, so the WebView keeps
 *     its full height and `visualViewport` does not shrink.
 *     TasferViewController posts the same message from UIKit's keyboard frame,
 *     plus the keyboard's animation timing (see {@link useKeyboardMotion}).
 *   • Mobile web: `visualViewport` shrinks for the keyboard and we derive the
 *     inset from it.
 *
 * Intended for `position: fixed` mobile overlays (the base Drawer, the calendar
 * bottom sheet, the editor toolbar dock) whose bottom edge would otherwise hide
 * behind the keyboard — they pad/offset by this inset to sit above it. Reading the
 * keyboard is a host/platform concern; the editor engine knows nothing about it.
 */
/**
 * How much of the layout viewport the soft keyboard takes, from visualViewport.
 *
 *   • `shrink`: how much shorter the visible area is than the layout viewport.
 *     This is the "is a keyboard up" signal; it does not change when the
 *     browser slides the page.
 *   • `inset`: how far a `position: fixed; bottom: 0` element must lift to sit
 *     on the keyboard. Smaller than `shrink` once the browser has slid the page
 *     up to reveal the caret (`offsetTop > 0`).
 *
 * iOS browsers slide the page up when the caret would land behind the keyboard,
 * and while slid `window.innerHeight` drops by the slide distance (measured on
 * iOS 26 Safari: 714 -> 477 for a 237px slide, `clientHeight` still 714). The
 * layout viewport did not change, so take the larger of the two heights.
 */
export function readWebKeyboardOverlap(vv: VisualViewport): {
  layoutHeight: number;
  shrink: number;
  inset: number;
} {
  const layoutHeight = Math.max(
    window.innerHeight,
    document.documentElement.clientHeight,
  );
  const shrink = layoutHeight - vv.height;
  return { layoutHeight, shrink, inset: Math.max(0, shrink - vv.offsetTop) };
}

/** The keyboard inset plus how it is currently getting there. */
export interface KeyboardMotion {
  /** Same value as {@link useKeyboardInset}. */
  inset: number;
  /**
   * CSS `<duration> <easing> <delay>` of the keyboard animation in flight, or
   * undefined when there is none to follow: use it as
   * `transition: \`height ${timing}\`` on whatever the inset moves. Only the
   * iOS shell reports it (TasferViewController reads the system's own duration
   * and curve); it is undefined on Android and the web, under
   * prefers-reduced-motion, and once the animation has ended — so consumers
   * jump exactly as they did before wherever it is missing.
   */
  timing: string | undefined;
}

/** Longest the message may have been in transit and still be compensated. */
const MAX_TRANSIT_MS = 80;

/**
 * Used only where the system curve cannot be expressed: a WebKit without CSS
 * `linear()` (before iOS 17.2), or a message with no curve. A plain
 * decelerating curve — an approximation, not the keyboard's own.
 */
const FALLBACK_EASING = "cubic-bezier(0.25, 0.46, 0.45, 0.94)";

function isNumberList(value: unknown, min: number, max: number): boolean {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

/**
 * Build the CSS timing for a native keyboard message, from numbers only (the
 * message is never pasted into CSS as text). Undefined when it carries no
 * animation.
 */
export function readKeyboardTiming(
  data: {
    duration?: unknown;
    at?: unknown;
    samples?: unknown;
    bezier?: unknown;
  },
  now: number,
  supportsLinear: boolean,
): string | undefined {
  const { duration, at, samples, bezier } = data;
  if (
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 5000
  ) {
    return undefined;
  }
  let easing = FALLBACK_EASING;
  if (isNumberList(bezier, 4, 4)) {
    const [x1, y1, x2, y2] = bezier as number[];
    if (x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1) {
      easing = `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;
    }
  } else if (supportsLinear && isNumberList(samples, 2, 128)) {
    easing = `linear(${(samples as number[]).join(", ")})`;
  }
  // Start the transition as far in as the keyboard already is: the message
  // took a few ms to get here. Bounded, so a wrong clock cannot skip the move.
  const transit =
    typeof at === "number" && Number.isFinite(at)
      ? Math.min(Math.max(0, now - at), MAX_TRANSIT_MS, duration / 2)
      : 0;
  return `${Math.round(duration)}ms ${easing} ${-Math.round(transit)}ms`;
}

/**
 * {@link useKeyboardInset} plus the timing of the keyboard animation, for
 * overlays that should ride the keyboard instead of jumping to its end height.
 */
export function useKeyboardMotion(): KeyboardMotion {
  const [motion, setMotion] = useState<KeyboardMotion>({
    inset: 0,
    timing: undefined,
  });

  useEffect(() => {
    // Drops the timing once the keyboard has stopped, so a later change to the
    // same property that has nothing to do with the keyboard does not animate.
    let timingTimer = 0;
    const setInset = (inset: number, timing?: string, duration = 0) => {
      window.clearTimeout(timingTimer);
      if (timing) {
        timingTimer = window.setTimeout(() => {
          setMotion((prev) =>
            prev.timing ? { inset: prev.inset, timing: undefined } : prev,
          );
        }, duration + 50);
      }
      setMotion((prev) => {
        // Same height again (iOS posts the close twice): leave a transition in
        // flight alone.
        if (prev.inset === inset && (prev.timing || !timing)) return prev;
        return { inset, timing };
      });
    };

    const vv = window.visualViewport;
    // Once a native source reports the IME inset, ignore the visualViewport
    // fallback — matching the editor host's precedence.
    let nativeReported = false;

    // Edge-to-edge Android Chrome's viewport shrink is short by the gesture-nav
    // bar, whose height is only visible to CSS while the keyboard is closed —
    // capture it then and fold it into the open inset. Mirrors the editor
    // host's web keyboard sync (see MountedEditor), which documents the
    // measurements behind this.
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;" +
      "padding-bottom:var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px));";
    document.body.appendChild(probe);
    let closedSafeAreaBottom = 0;

    const syncFromViewport = () => {
      if (nativeReported || !vv) return;
      const { shrink, inset: next } = readWebKeyboardOverlap(vv);
      if (shrink <= 0) {
        closedSafeAreaBottom =
          parseFloat(getComputedStyle(probe).paddingBottom) || 0;
        setInset(0);
        return;
      }
      setInset(Math.round(next + (isAndroid() ? closedSafeAreaBottom : 0)));
    };

    // Android IME inset posted by MainActivity: { type, height (dp ≈ CSS px),
    // isOpen }. Validated inline to keep the hook self-contained.
    const onNativeKeyboard = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        height?: unknown;
        isOpen?: unknown;
        duration?: unknown;
        at?: unknown;
        samples?: unknown;
        bezier?: unknown;
      } | null;
      if (
        event.source !== window ||
        !data ||
        data.type !== "keyboard-height-changed" ||
        typeof data.height !== "number" ||
        !Number.isFinite(data.height) ||
        typeof data.isOpen !== "boolean"
      ) {
        return;
      }
      nativeReported = true;
      const timing = window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches
        ? undefined
        : readKeyboardTiming(
            data,
            Date.now(),
            CSS.supports("transition-timing-function", "linear(0, 1)"),
          );
      setInset(
        data.isOpen ? Math.max(0, data.height) : 0,
        timing,
        typeof data.duration === "number" ? data.duration : 0,
      );
    };

    syncFromViewport();
    vv?.addEventListener("resize", syncFromViewport);
    vv?.addEventListener("scroll", syncFromViewport);
    // Chrome on iOS first shrinks visualViewport, then resizes the window to
    // match without another visualViewport event; without this the inset keeps
    // the in-between value.
    window.addEventListener("resize", syncFromViewport);
    window.addEventListener("message", onNativeKeyboard);
    return () => {
      window.clearTimeout(timingTimer);
      vv?.removeEventListener("resize", syncFromViewport);
      vv?.removeEventListener("scroll", syncFromViewport);
      window.removeEventListener("resize", syncFromViewport);
      window.removeEventListener("message", onNativeKeyboard);
      probe.remove();
    };
  }, []);

  return motion;
}

/** Live soft-keyboard inset in CSS px; see the notes at the top of this file. */
export default function useKeyboardInset(): number {
  return useKeyboardMotion().inset;
}
