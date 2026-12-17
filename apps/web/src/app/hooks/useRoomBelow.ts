import { type RefObject, useLayoutEffect } from "react";

/** The custom property {@link useRoomBelow} writes, a length in px. */
export const ROOM_BELOW_VAR = "--editor-room-below";

/**
 * While `active`, keeps {@link ROOM_BELOW_VAR} on `ref`'s element set to the
 * room under the box it fills: from the bottom of its parent down to the bottom
 * of the window.
 *
 * The soft keyboard covers the bottom of the window, so this is how much of the
 * keyboard an element never meets. An editor that fills the page has none and
 * gives up the keyboard's whole height; one in a card near the top of a sheet
 * has plenty and gives up nothing.
 *
 * The parent is measured, not the element: the element is what shrinks for the
 * keyboard, and its own bottom would move with every answer. Written to the
 * element's style directly, so a sheet sliding or scrolling under the finger
 * re-renders nothing. Removed while not `active`.
 */
export function useRoomBelow(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const slot = el?.parentElement;
    if (!el || !slot) return;
    if (!active) {
      el.style.removeProperty(ROOM_BELOW_VAR);
      return;
    }

    let frame = 0;
    const measure = () => {
      frame = 0;
      // The keyboard overlays the layout viewport; `innerHeight` alone drops
      // while iOS has the page slid up (see readWebKeyboardOverlap).
      const windowBottom = Math.max(
        window.innerHeight,
        document.documentElement.clientHeight,
      );
      // Rounded down: a pixel too little room only costs a pixel of canvas, a
      // pixel too much puts one behind the keyboard.
      const room = Math.max(
        0,
        Math.floor(windowBottom - slot.getBoundingClientRect().bottom),
      );
      const value = `${room}px`;
      if (el.style.getPropertyValue(ROOM_BELOW_VAR) !== value) {
        el.style.setProperty(ROOM_BELOW_VAR, value);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();

    // Nothing reports "this box moved on screen", so listen for what moves
    // one: the window or the keyboard resizing, anything scrolling, a sheet
    // finishing its slide, a finger letting go of one, the parent changing
    // size.
    const listening = new AbortController();
    const options = { capture: true, passive: true, signal: listening.signal };
    window.addEventListener("resize", schedule, options);
    document.addEventListener("scroll", schedule, options);
    document.addEventListener("transitionend", schedule, options);
    document.addEventListener("animationend", schedule, options);
    document.addEventListener("touchend", schedule, options);
    window.visualViewport?.addEventListener("resize", schedule, options);
    window.visualViewport?.addEventListener("scroll", schedule, options);
    const resized = new ResizeObserver(schedule);
    resized.observe(slot);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      listening.abort();
      resized.disconnect();
    };
  }, [ref, active]);
}
