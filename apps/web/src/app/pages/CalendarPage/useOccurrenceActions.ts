import { useCallback, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  deletePage,
  forkOccurrence,
  getPage,
  restorePage,
  splitSeries,
  updateOccurrence,
  updatePage,
  type ICalendarPage,
} from "../../api/pages.api";
import {
  endRuleBefore,
  formatRecurrence,
  occurrenceKey,
  parseRecurrence,
  shiftOccurrenceKey,
  shiftRule,
} from "@/platform/recurrence";
import type { CalendarUndoEntry } from "./useCalendarUndo";
import { useRecurrenceScope } from "./RecurrenceScopeDialog";

/** A schedule change made to one calendar entry. */
export interface EntryScheduleChange {
  scheduledAt?: string;
  duration?: number | null;
  allDay?: boolean | null;
}

/** How a change to an occurrence was made. */
export interface RescheduleOptions {
  /**
   * The change was made to a page still in its series, from a place that says
   * it applies to the series (the page's own panel). Only "all" or "this and
   * following" are then offered.
   */
  withinSeries?: boolean;
}

/** The undo/redo toasts for a change, already translated. */
export interface ChangeMessages {
  undoMessage: string;
  redoMessage: string;
}

/** Whether a calendar entry is one occurrence of a repeating event. */
export function isOccurrence(
  entry: ICalendarPage | null | undefined,
): entry is ICalendarPage & {
  seriesId: string;
  occurrenceStart: string;
  seriesStart: string;
} {
  return !!entry?.seriesId && !!entry.occurrenceStart && !!entry.seriesStart;
}

/**
 * Whether an occurrence has left its series: it has a time or notes of its
 * own. What is changed on it then stays on it, and nothing asks which pages a
 * change covers.
 */
export function isOnItsOwn(entry: ICalendarPage | null | undefined): boolean {
  return (
    isOccurrence(entry) &&
    (entry.ownSchedule || entry.pageId !== entry.seriesId)
  );
}

function isFirstOccurrence(entry: {
  occurrenceStart: string;
  seriesStart: string;
}): boolean {
  return (
    occurrenceKey(entry.occurrenceStart) === occurrenceKey(entry.seriesStart)
  );
}

/**
 * Moving, resizing, and archiving occurrences of repeating events. A page
 * that has left its series (`isOnItsOwn`) changes alone. For one still in it,
 * each asks which occurrences the change covers, then:
 *
 * - This event: an override on that occurrence alone.
 * - All events: the series itself changes, and the engine carries every
 *   occurrence's own changes and notes along with it.
 * - This and following: the series is split at the occurrence (the old one
 *   ends just before it) and the change goes to the new series.
 *
 * `leave` and `rejoin` take one page out of its series and put it back.
 */
export function useOccurrenceActions({
  recordUndo,
  onArchived,
  onOccurrenceMoved,
  onRejoined,
}: {
  recordUndo: (entry: CalendarUndoEntry) => void;
  /** Called after occurrences were archived, so the host can close views. */
  onArchived?: (entry: ICalendarPage) => void;
  /**
   * Called when a change to a series is about to give `entry` another
   * identity (a new start, or a new series after a split), so the host can
   * keep following it.
   */
  onOccurrenceMoved?: (
    entry: ICalendarPage,
    next: { seriesId: string; occurrenceStart: string },
  ) => void;
  /**
   * Called after a page went back into its series, with the entry that undoes
   * it, so the host can offer that right away. `hadNotes` says the page's own
   * notes were archived on the way.
   */
  onRejoined?: (undo: CalendarUndoEntry, hadNotes: boolean) => void;
}): {
  reschedule: (
    entry: ICalendarPage,
    change: EntryScheduleChange,
    messages: ChangeMessages,
    options?: RescheduleOptions,
  ) => Promise<void>;
  archive: (entry: ICalendarPage) => Promise<void>;
  /** Take one page out of its series, by giving it notes of its own. */
  leave: (entry: ICalendarPage) => Promise<void>;
  /**
   * Put a page back into its series: its own time, length and all-day setting
   * are dropped, and its own notes are archived (they can be restored).
   */
  rejoin: (entry: ICalendarPage) => Promise<void>;
  scopeDialog: ReactNode;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [promptScope, scopeDialog] = useRecurrenceScope();

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
    queryClient.invalidateQueries({ queryKey: ["pages"] });
    queryClient.invalidateQueries({ queryKey: ["page"] });
  }, [queryClient]);

  // Paint a one-occurrence change into the calendar now, as the grid's other
  // edits do, rather than leaving the card where it was until the refetch.
  const patchEntry = useCallback(
    (id: string, change: EntryScheduleChange) => {
      queryClient.setQueriesData<ICalendarPage[]>(
        { queryKey: ["calendar-pages"] },
        (old) =>
          old?.map((p) =>
            p.id === id
              ? {
                  ...p,
                  ...(change.scheduledAt !== undefined && {
                    scheduledAt: change.scheduledAt,
                  }),
                  ...(change.duration !== undefined && {
                    duration: change.duration,
                  }),
                  ...(change.allDay !== undefined && { allDay: change.allDay }),
                }
              : p,
          ),
      );
    },
    [queryClient],
  );

  const reschedule = useCallback(
    async (
      entry: ICalendarPage,
      change: EntryScheduleChange,
      messages: ChangeMessages,
      options?: RescheduleOptions,
    ) => {
      if (!isOccurrence(entry)) return;
      const first = isFirstOccurrence(entry);
      const scope = isOnItsOwn(entry)
        ? "this"
        : options?.withinSeries && first
          ? // Nothing to choose: from the first page on is the whole series.
            "all"
          : await promptScope(
              "change",
              first,
              entry.task,
              options?.withinSeries,
            );
      if (!scope) return;
      const { seriesId, occurrenceStart } = entry;

      if (scope === "this") {
        const before: EntryScheduleChange = {};
        const after: EntryScheduleChange = {};
        if (change.scheduledAt !== undefined) {
          // Back on its own slot, it follows the series again.
          before.scheduledAt =
            occurrenceKey(entry.scheduledAt) === occurrenceKey(occurrenceStart)
              ? undefined
              : entry.scheduledAt;
          after.scheduledAt = change.scheduledAt;
        }
        if (change.duration !== undefined) {
          before.duration = entry.duration;
          after.duration = change.duration;
        }
        if (change.allDay !== undefined) {
          before.allDay = entry.allDay;
          after.allDay = change.allDay;
        }
        const write = (fields: EntryScheduleChange) =>
          updateOccurrence({
            seriesId,
            occurrenceStart,
            ...fields,
            ...("scheduledAt" in fields && {
              scheduledAt: fields.scheduledAt ?? null,
            }),
          }).then(refresh);
        patchEntry(entry.id, change);
        await write(after);
        recordUndo({
          ...messages,
          pageId: seriesId,
          undo: () => write(before),
          redo: () => write(after),
        });
        return;
      }

      // "All" and "following" change a series. Splitting first makes the
      // occurrence the start of a new one, so both end up as "all events" of
      // some series.
      let targetId = seriesId;
      let targetStart = entry.seriesStart;
      if (scope === "following" && !isFirstOccurrence(entry)) {
        targetId = await splitSeries(seriesId, occurrenceStart);
        targetStart = occurrenceKey(occurrenceStart);
      }
      const series = await getPage(targetId);
      const rule = parseRecurrence(series.recurrence);
      if (!rule) return;

      // The series moves as a whole, and this occurrence with it.
      const nextStart =
        change.scheduledAt !== undefined
          ? shiftOccurrenceKey(
              occurrenceStart,
              entry.scheduledAt,
              change.scheduledAt,
              rule.tzid,
            )
          : occurrenceKey(occurrenceStart);
      if (
        targetId !== seriesId ||
        nextStart !== occurrenceKey(occurrenceStart)
      ) {
        onOccurrenceMoved?.(entry, {
          seriesId: targetId,
          occurrenceStart: nextStart,
        });
      }

      // This occurrence now follows the series; drop its own values for what
      // changed, or they would keep it where it was.
      await updateOccurrence({
        seriesId: targetId,
        occurrenceStart,
        ...(change.scheduledAt !== undefined && { scheduledAt: null }),
        ...(change.duration !== undefined && { duration: null }),
        ...(change.allDay !== undefined && { allDay: null }),
      });

      const before = {
        id: targetId,
        scheduledAt: targetStart,
        duration: series.duration ?? null,
        allDay: series.allDay ?? null,
        recurrence: series.recurrence ?? null,
      };
      const after = { ...before };
      if (change.scheduledAt !== undefined) {
        // The same move, applied to the series' first start: as many days
        // later, at the new clock time.
        after.scheduledAt = shiftOccurrenceKey(
          targetStart,
          entry.scheduledAt,
          change.scheduledAt,
          rule.tzid,
        );
        after.recurrence = formatRecurrence(
          shiftRule(rule, targetStart, after.scheduledAt),
        );
      }
      if (change.duration !== undefined) after.duration = change.duration;
      if (change.allDay !== undefined) after.allDay = change.allDay;

      await updatePage(after);
      refresh();
      // Undoing a split would also have to fold the new series back, moving
      // its notes pages home; that is not offered, so only "all" is undoable.
      if (targetId === seriesId) {
        recordUndo({
          ...messages,
          pageId: targetId,
          undo: () => updatePage(before).then(refresh),
          redo: () => updatePage(after).then(refresh),
        });
      }
    },
    [promptScope, patchEntry, recordUndo, refresh, onOccurrenceMoved],
  );

  const archive = useCallback(
    async (entry: ICalendarPage) => {
      if (!isOccurrence(entry)) return;
      const first = isFirstOccurrence(entry);
      const scope = isOnItsOwn(entry)
        ? "this"
        : await promptScope("archive", first, entry.task);
      if (!scope) return;
      const { seriesId, occurrenceStart } = entry;

      if (scope === "this") {
        const write = (cancelled: boolean | null) =>
          updateOccurrence({ seriesId, occurrenceStart, cancelled }).then(
            refresh,
          );
        await write(true);
        recordUndo({
          undoMessage: t(
            "calendar.undo.occurrenceArchiveUndone",
            "Page brought back",
          ),
          redoMessage: t(
            "calendar.undo.occurrenceArchiveRedone",
            "Page archived again",
          ),
          pageId: seriesId,
          undo: () => write(null),
          redo: () => write(true),
        });
      } else if (scope === "following" && !first) {
        const series = await getPage(seriesId);
        const rule = parseRecurrence(series.recurrence);
        if (!rule) return;
        const before = series.recurrence ?? null;
        const after = formatRecurrence(endRuleBefore(rule, occurrenceStart));
        const write = (recurrence: string | null) =>
          updatePage({ id: seriesId, recurrence }).then(refresh);
        await write(after);
        recordUndo({
          undoMessage: t(
            "calendar.undo.followingArchiveUndone",
            "Pages brought back",
          ),
          redoMessage: t(
            "calendar.undo.followingArchiveRedone",
            "Pages archived again",
          ),
          pageId: seriesId,
          undo: () => write(before),
          redo: () => write(after),
        });
      } else {
        // The series page goes to the Timeline with every occurrence's notes
        // nested under it, all restorable together.
        await deletePage({ id: seriesId });
        refresh();
        recordUndo({
          undoMessage: t(
            "calendar.undo.archiveUndone",
            "Page restored from the Timeline",
          ),
          redoMessage: t("calendar.undo.archiveRedone", "Page archived again"),
          pageId: seriesId,
          undo: () => restorePage({ id: seriesId }).then(refresh),
          redo: () => deletePage({ id: seriesId }).then(refresh),
        });
      }
      onArchived?.(entry);
    },
    [promptScope, recordUndo, refresh, onArchived, t],
  );

  // The calendar first, and waited for: it is what tells an open panel which
  // page now holds the entry's notes.
  const refreshNow = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
    queryClient.invalidateQueries({ queryKey: ["pages"] });
    queryClient.invalidateQueries({ queryKey: ["page"] });
  }, [queryClient]);

  // Archive an occurrence's own notes page. The entry is pointed back at the
  // series' notes first, so an open panel lets go of the page before it is
  // gone instead of reading it once more after. A calendar read already on
  // its way would put the old page back, so it is dropped.
  const archiveNotes = useCallback(
    async (notesId: string, seriesId: string) => {
      await queryClient.cancelQueries({ queryKey: ["calendar-pages"] });
      queryClient.setQueriesData<ICalendarPage[]>(
        { queryKey: ["calendar-pages"] },
        (old) =>
          old?.map((p) =>
            p.pageId === notesId ? { ...p, pageId: seriesId } : p,
          ),
      );
      await deletePage({ id: notesId });
    },
    [queryClient],
  );

  const leave = useCallback(
    async (entry: ICalendarPage) => {
      if (!isOccurrence(entry) || isOnItsOwn(entry)) return;
      const { seriesId, occurrenceStart } = entry;
      const notesId = await forkOccurrence(seriesId, occurrenceStart);
      await refreshNow();
      recordUndo({
        undoMessage: t("calendar.undo.backInSeries", "Back in its series"),
        redoMessage: t("calendar.undo.onItsOwnAgain", "On its own again"),
        pageId: seriesId,
        undo: () => archiveNotes(notesId, seriesId).then(refreshNow),
        redo: () => restorePage({ id: notesId }).then(refreshNow),
      });
    },
    [recordUndo, refreshNow, archiveNotes, t],
  );

  const rejoin = useCallback(
    async (entry: ICalendarPage) => {
      if (!isOccurrence(entry) || !isOnItsOwn(entry)) return;
      const { seriesId, occurrenceStart } = entry;
      const notesId = entry.pageId !== seriesId ? entry.pageId : null;

      // What it had of its own, to write back on undo. The entry only holds
      // the values in effect, so they are told apart from the series' here.
      const own: EntryScheduleChange = {};
      if (entry.ownSchedule) {
        const series = await getPage(seriesId);
        if (
          occurrenceKey(entry.scheduledAt) !== occurrenceKey(occurrenceStart)
        ) {
          own.scheduledAt = entry.scheduledAt;
        }
        if ((entry.duration ?? null) !== (series.duration ?? null)) {
          own.duration = entry.duration;
        }
        if (!!entry.allDay !== !!series.allDay) own.allDay = !!entry.allDay;
      }

      const back = async () => {
        // Archived, not erased: the notes stay in the Timeline.
        if (notesId) await archiveNotes(notesId, seriesId);
        await updateOccurrence({
          seriesId,
          occurrenceStart,
          scheduledAt: null,
          duration: null,
          allDay: null,
        });
        await refreshNow();
      };
      const out = async () => {
        if (notesId) await restorePage({ id: notesId });
        if (Object.keys(own).length > 0) {
          await updateOccurrence({ seriesId, occurrenceStart, ...own });
        }
        await refreshNow();
      };

      await back();
      const undo: CalendarUndoEntry = {
        undoMessage: t("calendar.undo.onItsOwnAgain", "On its own again"),
        redoMessage: t("calendar.undo.backInSeries", "Back in its series"),
        pageId: seriesId,
        undo: out,
        redo: back,
      };
      recordUndo(undo);
      onRejoined?.(undo, notesId !== null);
    },
    [recordUndo, refreshNow, archiveNotes, onRejoined, t],
  );

  return { reschedule, archive, leave, rejoin, scopeDialog };
}
