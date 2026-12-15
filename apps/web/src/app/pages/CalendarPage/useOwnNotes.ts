import { useCallback, useRef, type PointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { forkOccurrence, type ICalendarPage } from "../../api/pages.api";

interface Press {
  x: number;
  y: number;
}

/**
 * The notes of one occurrence of a repeating event.
 *
 * A page still in its series shows the series' notes and writes into them:
 * what is changed there is changed for every page of the series. A page that
 * has left its series by getting a time of its own, but has no notes of its
 * own yet, shows the series' notes read-only, since what is written on it
 * must stay on it. The first tap or click in them gives it a notes page of
 * its own (a copy of the series' notes), the editor moves over to it, and the
 * click is replayed there so the caret lands where it was aimed.
 *
 * The same press can start the notes of this page and the later ones instead,
 * when that is what the person picked for the next change (`startLater`).
 *
 * Every place that shows an entry's notes goes through here, so the rule holds
 * in all of them.
 */
export function useOwnNotes(
  /** The entry when it is an occurrence, else null. */
  occurrence: ICalendarPage | null,
  /** The page whose notes are on show. */
  pageId: string | null | undefined,
  /**
   * Set while the next change covers this page and the later ones: makes them
   * a series of their own, with their own copy of the notes.
   */
  startLater: (() => Promise<unknown>) | null = null,
) {
  const queryClient = useQueryClient();
  // Read-only series notes, waiting for the first write: only on a page that
  // has left its series and has no notes page yet.
  const sharesSeriesNotes =
    !!occurrence &&
    !!pageId &&
    pageId === occurrence.seriesId &&
    occurrence.ownSchedule;
  const pendingPressRef = useRef<Press | null>(null);
  const pressStartRef = useRef<Press | null>(null);
  const forkingRef = useRef(false);

  /** Give the occurrence its own notes page. `press` is where to put the caret. */
  const startOwnNotes = useCallback(
    async (press: Press | null) => {
      if (!occurrence?.seriesId || !occurrence.occurrenceStart) return;
      if (forkingRef.current) return;
      forkingRef.current = true;
      pendingPressRef.current = press;
      try {
        if (startLater) {
          await startLater();
          return;
        }
        await forkOccurrence(occurrence.seriesId, occurrence.occurrenceStart);
        await queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
        queryClient.invalidateQueries({ queryKey: ["pages"] });
      } finally {
        forkingRef.current = false;
      }
    },
    [occurrence, queryClient, startLater],
  );

  /**
   * For the editable editor's `onEditorReady`: once the occurrence's own page
   * is mounted, repeat the click that asked for it.
   */
  const replayPress = useCallback((instance: unknown) => {
    const press = pendingPressRef.current;
    if (!instance || !press) return;
    pendingPressRef.current = null;
    // Touch-only devices place the caret from touch events, which can't be
    // replayed faithfully; the editor's autofocus covers them.
    requestAnimationFrame(() => {
      const target = document.elementFromPoint(press.x, press.y);
      if (!(target instanceof HTMLCanvasElement)) return;
      const init: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        clientX: press.x,
        clientY: press.y,
        button: 0,
        buttons: 1,
      };
      target.dispatchEvent(new MouseEvent("mousedown", init));
      target.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
    });
  }, []);

  /**
   * For the box around the shared, read-only notes. A press that comes back up
   * where it went down is a tap or click, not a scroll through the notes
   * (which cancels the pointer) or a drag.
   */
  const pressProps = {
    onPointerDownCapture: (e: PointerEvent) => {
      pressStartRef.current =
        e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    },
    onPointerCancelCapture: () => {
      pressStartRef.current = null;
    },
    onPointerUpCapture: (e: PointerEvent) => {
      const start = pressStartRef.current;
      pressStartRef.current = null;
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
      void startOwnNotes({ x: e.clientX, y: e.clientY });
    },
  };

  return { sharesSeriesNotes, startOwnNotes, replayPress, pressProps };
}
