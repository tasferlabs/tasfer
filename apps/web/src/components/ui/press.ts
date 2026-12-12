import { isAndroid, isIOS } from "@tasfer/editor/internal";

/**
 * Touch press feedback for every tappable control in the app.
 *
 * A phone shows that a control is held from the moment the finger lands, and
 * drops it again when the finger slides off or the touch turns into a scroll.
 * CSS `:active` does neither, so `installPressFeedback` listens on the
 * document and marks the pressed control itself:
 *
 * - `data-touch="ios" | "android"`: the last press came from a finger on that
 *   kind of device. Stays after release; removed when a mouse presses, so
 *   desktop keeps its own behaviour.
 * - `data-pressed`: a finger is down and still on the control.
 * - `data-press-released`: just let go, so the release can fade out.
 *   Taken off again once the fade is over.
 * - `--press-x` / `--press-y`: where the finger landed (Android's ripple
 *   starts there).
 * - `data-press-armed` / `data-press-pending`: bookkeeping for the press in
 *   progress.
 *
 * styles.css gives each platform its look from these. Everything is kept on
 * the pressed element, never in this module, so any number of roots can
 * share a page.
 *
 * On a phone it also gives every control smaller than 44px a bigger place to
 * tap (`data-hit` and `--hit-*`, drawn by styles.css as an invisible box),
 * so a near miss still lands on the button.
 *
 * The timings can be overridden with `--press-*` variables on `<html>`. The
 * shipped app never sets them; the developer tools' Press tab does, to tune
 * the feel on a real phone.
 *
 * A control that wants no feedback (it draws its own, or it is a drag
 * handle) opts out with `data-press="none"` on itself or a parent.
 */

export type TouchPressKind = "ios" | "android";

/** What counts as a tappable control. */
const PRESSABLE =
  'button, [role="button"], [data-slot="button"], a[href], summary, ' +
  ".list-row, .glass-button, [data-pressable]";

/** Other things a finger can aim at: a tap zone must not grow over them. */
const AIMABLE = `${PRESSABLE}, input, select, textarea, label, [role="link"]`;

/** The smallest comfortable tap target, on both platforms' guidelines. */
const HIT_SIZE = 44;

const OFF =
  ':disabled, [aria-disabled="true"], [data-disabled], [data-press="none"]';

/**
 * How far past the edge a finger may wander before the press lets go. iOS
 * keeps a control held well outside its bounds; Android lets go at the edge.
 */
const SLIDE_OFF_SLOP: Record<TouchPressKind, number> = {
  ios: 40,
  android: 8,
};

/**
 * Inside something that scrolls, the held look waits this long, so a scroll
 * that happens to start on a button does not flash it. Android: the
 * platform's own tap timeout (`ViewConfiguration.TAP_TIMEOUT`). iOS: its
 * scroll views hold touches back in the same way but Apple documents no
 * number; 150ms is the commonly quoted one.
 */
export const SCROLL_HOLD_DELAY: Record<TouchPressKind, number> = {
  ios: 150,
  android: 100,
};

/**
 * A tap shorter than the delay above still shows the held look for this
 * long (Android's `ViewConfiguration.PRESSED_STATE_DURATION`).
 */
const QUICK_TAP_HOLD = 64;

/** The CSS release fade; `data-press-released` stays on a little longer. */
const RELEASE_FADE = 300;

/** A time written on `<html>` as `--name: 120ms`, or `fallback`. */
function tunedMs(view: Window, name: string, fallback: number): number {
  const root = view.document?.documentElement;
  const raw = root ? view.getComputedStyle(root).getPropertyValue?.(name) : "";
  const value = Number.parseFloat(raw ?? "");
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Which platform's press feedback a pointer should get, or `null` for a
 * mouse (and for touch screens that are neither iOS nor Android), which keep
 * the desktop behaviour.
 */
export function touchPressKind(pointerType: string): TouchPressKind | null {
  if (pointerType !== "touch" && pointerType !== "pen") return null;
  if (isIOS()) return "ios";
  if (isAndroid()) return "android";
  return null;
}

/** Whether a point is on a box, give or take `slop` pixels. */
export function isWithin(
  rect: { left: number; top: number; right: number; bottom: number },
  x: number,
  y: number,
  slop: number,
): boolean {
  return (
    x >= rect.left - slop &&
    x <= rect.right + slop &&
    y >= rect.top - slop &&
    y <= rect.bottom + slop
  );
}

function pressableFrom(target: EventTarget | null): HTMLElement | null {
  if (!target || !("closest" in target)) return null;
  const el = (target as Element).closest<HTMLElement>(PRESSABLE);
  if (!el || el.matches(OFF) || el.closest('[data-press="none"]')) return null;
  return el;
}

function isInScrollArea(el: HTMLElement, view: Window): boolean {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (
      /auto|scroll/.test(style.overflowY) &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return true;
    }
    if (
      /auto|scroll/.test(style.overflowX) &&
      node.scrollWidth > node.clientWidth + 1
    ) {
      return true;
    }
  }
  return false;
}

function hold(el: HTMLElement, token: string, view: Window): void {
  el.removeAttribute("data-press-pending");
  el.removeAttribute("data-press-released");
  if (el.hasAttribute("data-pressed")) return;
  el.setAttribute("data-pressed", token);
  // The shared Button's ripple, started here so it waits with the held look.
  if (
    el.getAttribute("data-touch") === "android" &&
    el.classList.contains("button-square-ripple") &&
    !view.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    el.removeAttribute("data-ripple-active");
    void el.offsetWidth;
    el.setAttribute("data-ripple-active", "");
  }
}

function letGo(el: HTMLElement, view: Window): void {
  if (!el.hasAttribute("data-pressed")) return;
  // A control with its own held look (`--press-plain: 0`) was never dimmed,
  // so it has nothing to fade back from.
  const plain = view
    .getComputedStyle(el)
    .getPropertyValue?.("--press-plain")
    ?.trim();
  el.removeAttribute("data-pressed");
  if (plain === "0") return;
  el.setAttribute("data-press-released", "");
  view.setTimeout(
    () => {
      if (!el.hasAttribute("data-pressed")) {
        el.removeAttribute("data-press-released");
      }
    },
    tunedMs(view, "--press-ios-fade", RELEASE_FADE) + 50,
  );
}

function disarm(el: HTMLElement): void {
  el.removeAttribute("data-press-armed");
  el.removeAttribute("data-press-pending");
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How far a control's tap zone may reach past each edge to make it
 * `HIT_SIZE` wide and tall, stopping halfway to any neighbour it would
 * otherwise run into.
 */
export function hitZoneReach(
  box: Box,
  neighbours: readonly Box[],
): { t: number; r: number; b: number; l: number } {
  const wantX = Math.max(0, (HIT_SIZE - (box.right - box.left)) / 2);
  const wantY = Math.max(0, (HIT_SIZE - (box.bottom - box.top)) / 2);
  const reach = { t: wantY, r: wantX, b: wantY, l: wantX };
  const half = (gap: number) => Math.max(0, gap / 2);
  for (const other of neighbours) {
    const sameRow =
      other.top < box.bottom + wantY && other.bottom > box.top - wantY;
    const sameColumn =
      other.left < box.right + wantX && other.right > box.left - wantX;
    if (sameRow && other.left >= box.right - 1) {
      reach.r = Math.min(reach.r, half(other.left - box.right));
    } else if (sameRow && other.right <= box.left + 1) {
      reach.l = Math.min(reach.l, half(box.left - other.right));
    } else if (sameColumn && other.top >= box.bottom - 1) {
      reach.b = Math.min(reach.b, half(other.top - box.bottom));
    } else if (sameColumn && other.bottom <= box.top + 1) {
      reach.t = Math.min(reach.t, half(box.top - other.bottom));
    }
  }
  return reach;
}

function clearHitZone(el: HTMLElement): void {
  if (!el.hasAttribute("data-hit")) return;
  el.removeAttribute("data-hit");
  for (const side of ["t", "r", "b", "l"]) el.style.removeProperty(`--hit-${side}`);
}

/** Measure every control and give the small ones their tap zone. */
function layOutHitZones(doc: Document, view: Window): void {
  const items = Array.from(doc.querySelectorAll<HTMLElement>(AIMABLE), (el) => ({
    el,
    box: el.getBoundingClientRect(),
  })).filter(({ box }) => box.width > 0 && box.height > 0);

  const plans: { el: HTMLElement; mode: string; reach: Record<string, number> }[] =
    [];
  for (const { el, box } of items) {
    const small = box.width < HIT_SIZE - 0.5 || box.height < HIT_SIZE - 0.5;
    if (
      !small ||
      !el.matches(PRESSABLE) ||
      el.matches(`${OFF}, [data-slot="switch"]`)
    ) {
      clearHitZone(el);
      continue;
    }
    const style = view.getComputedStyle(el);
    const marked = el.hasAttribute("data-hit");
    if (
      style.display === "inline" ||
      style.display === "contents" ||
      // It clips its own box, so a zone could not reach outside it.
      (style.overflowX !== "visible" &&
        !el.classList.contains("button-square-ripple")) ||
      // Its `::before` is already in use.
      (!marked && !/^(none|normal)$/.test(view.getComputedStyle(el, "::before").content))
    ) {
      clearHitZone(el);
      continue;
    }
    const neighbours = items
      .filter((o) => o.el !== el && !o.el.contains(el) && !el.contains(o.el))
      .map((o) => o.box);
    const mode = marked
      ? (el.getAttribute("data-hit") ?? "set")
      : style.position === "static"
        ? "static"
        : "set";
    plans.push({ el, mode, reach: hitZoneReach(box, neighbours) });
  }

  for (const { el, mode, reach } of plans) {
    if (el.getAttribute("data-hit") !== mode) el.setAttribute("data-hit", mode);
    for (const side of ["t", "r", "b", "l"]) {
      const value = `${Math.round(reach[side] * 2) / 2}px`;
      if (el.style.getPropertyValue(`--hit-${side}`) !== value) {
        el.style.setProperty(`--hit-${side}`, value);
      }
    }
  }
}

/**
 * Keep the tap zones up to date as the page changes. The one pending-scan
 * flag lives on `<html>` (`data-hit-scan`), like every other mark here.
 */
function watchHitZones(doc: Document, view: Window): () => void {
  const Observer = (view as Window & typeof globalThis).MutationObserver;
  if (!(isIOS() || isAndroid()) || !Observer) return () => {};
  const root = doc.documentElement;
  const schedule = () => {
    if (root.hasAttribute("data-hit-scan")) return;
    root.setAttribute("data-hit-scan", "");
    // A short wait gathers a burst of changes into one measuring pass.
    view.setTimeout(() => {
      root.removeAttribute("data-hit-scan");
      layOutHitZones(doc, view);
    }, 50);
  };
  const observer = new Observer(schedule);
  observer.observe(root, { childList: true, subtree: true });
  const options = { capture: true, passive: true } as const;
  // Things that move controls without adding or removing any.
  const events = ["transitionend", "animationend", "click"] as const;
  for (const type of events) doc.addEventListener(type, schedule, options);
  view.addEventListener("resize", schedule, options);
  schedule();
  return () => {
    observer.disconnect();
    for (const type of events) doc.removeEventListener(type, schedule, options);
    view.removeEventListener("resize", schedule, options);
  };
}

/**
 * Start marking pressed controls under `doc`. Call once per document; the
 * returned function stops it.
 */
export function installPressFeedback(doc: Document): () => void {
  const view = doc.defaultView;
  if (!view) return () => {};

  const armed = () =>
    doc.querySelectorAll<HTMLElement>("[data-press-armed]");

  const onDown = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    // A press that never got its release (the control went away mid-press).
    for (const el of armed()) {
      disarm(el);
      letGo(el, view);
    }
    const el = pressableFrom(event.target);
    if (!el) return;
    const kind = touchPressKind(event.pointerType);
    if (!kind) {
      el.removeAttribute("data-touch");
      el.removeAttribute("data-pressed");
      el.removeAttribute("data-press-released");
      return;
    }
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--press-x", `${event.clientX - rect.left}px`);
    el.style.setProperty("--press-y", `${event.clientY - rect.top}px`);
    el.setAttribute("data-touch", kind);
    const token = `${event.pointerId}:${event.timeStamp}`;
    el.setAttribute("data-press-armed", token);
    if (!isInScrollArea(el, view)) {
      hold(el, token, view);
      return;
    }
    el.setAttribute("data-press-pending", "");
    view.setTimeout(() => {
      if (
        el.getAttribute("data-press-armed") === token &&
        el.hasAttribute("data-press-pending")
      ) {
        hold(el, token, view);
      }
    }, tunedMs(view, `--press-${kind}-delay`, SCROLL_HOLD_DELAY[kind]));
  };

  // Lets go when the finger slides off and takes hold again when it slides
  // back, as native controls do.
  const onMove = (event: PointerEvent) => {
    if (!event.isPrimary || event.buttons === 0) return;
    if (touchPressKind(event.pointerType) === null) return;
    for (const el of armed()) {
      if (el.hasAttribute("data-press-pending")) continue;
      const kind = el.getAttribute("data-touch");
      if (kind !== "ios" && kind !== "android") continue;
      const token = el.getAttribute("data-press-armed") ?? "";
      const inside = isWithin(
        el.getBoundingClientRect(),
        event.clientX,
        event.clientY,
        SLIDE_OFF_SLOP[kind],
      );
      if (inside) hold(el, token, view);
      else letGo(el, view);
    }
  };

  const onUp = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    for (const el of armed()) {
      if (el.hasAttribute("data-press-pending")) {
        // A tap quicker than the scroll delay: show it briefly anyway.
        const token = el.getAttribute("data-press-armed") ?? "";
        hold(el, token, view);
        view.setTimeout(() => {
          if (el.getAttribute("data-pressed") === token) letGo(el, view);
        }, QUICK_TAP_HOLD);
      } else {
        letGo(el, view);
      }
      disarm(el);
    }
  };

  const onCancel = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    for (const el of armed()) {
      disarm(el);
      letGo(el, view);
    }
  };

  // Capture, so a control that stops the event still gets its feedback.
  const options = { capture: true, passive: true } as const;
  doc.addEventListener("pointerdown", onDown, options);
  doc.addEventListener("pointermove", onMove, options);
  doc.addEventListener("pointerup", onUp, options);
  doc.addEventListener("pointercancel", onCancel, options);
  const stopHitZones = watchHitZones(doc, view);
  return () => {
    stopHitZones();
    doc.removeEventListener("pointerdown", onDown, options);
    doc.removeEventListener("pointermove", onMove, options);
    doc.removeEventListener("pointerup", onUp, options);
    doc.removeEventListener("pointercancel", onCancel, options);
  };
}
