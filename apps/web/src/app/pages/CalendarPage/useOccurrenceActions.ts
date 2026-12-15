import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  deletePage,
  forkOccurrence,
  getPage,
  joinSeries,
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
import { invariant } from "@shared/invariant";
import { useOwnPrefsStore } from "@/app/contexts/OwnPrefsContext";
import { reminderPrefKey } from "@/reminders/reminders";
import type { CalendarUndoEntry } from "./useCalendarUndo";

/** A schedule change made to one calendar entry. */
export interface EntryScheduleChange {
  scheduledAt?: string;
  duration?: number | null;
  allDay?: boolean | null;
}

/** The part of a series a change covers, when it is more than one page. */
export type SeriesScope = "following" | "all";

/** What was done to one page of a series, for the toast that says so. */
export type AloneKind = "moved" | "changed" | "archived";

/** How a change to an occurrence was made. */
export interface RescheduleOptions {
  /**
   * The change was made to a page still in its series, from a place where the
   * person picked what changes cover (the page's own panel). Without it, the
   * change is made to the one page and offered to the rest afterwards.
   */
  scope?: SeriesScope;
  /** What the toast calls it. "moved" unless said otherwise. */
  kind?: AloneKind;
}

/** A change just made to one page of a series, which can be taken further. */
export interface AloneChange {
  kind: AloneKind;
  isTask: boolean;
  /** Takes the change back; already on the undo stack. */
  undo: CalendarUndoEntry;
  /**
   * Whether "from here on" says something "every page" does not: false on the
   * series' first page.
   */
  canFollow: boolean;
  /**
   * Entries the widened change stands in for. Absent, with `widen`, when the
   * page had left its series and there is nothing to widen.
   */
  replaces?: CalendarUndoEntry[];
  /** Make the same change to more of the series. */
  widen?: (scope: SeriesScope) => Promise<CalendarUndoEntry | null>;
}

/** The same, as one occurrence stores it: null follows the series again. */
type EntryScheduleOverride = {
  [K in keyof EntryScheduleChange]: EntryScheduleChange[K] | null;
};

/** The undo/redo toasts for a change, already translated. */
export interface ChangeMessages {
  undoMessage: string;
  redoMessage: string;
}

/** A calendar entry that is one occurrence of a repeating event. */
export type Occurrence = ICalendarPage & {
  seriesId: string;
  occurrenceStart: string;
  seriesStart: string;
};

/** Which occurrence of which series, whatever id its entry has. */
export interface OccurrenceRef {
  seriesId: string;
  occurrenceStart: string;
}

/** Whether a calendar entry is one occurrence of a repeating event. */
export function isOccurrence(
  entry: ICalendarPage | null | undefined,
): entry is Occurrence {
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

export function isFirstOccurrence(entry: {
  occurrenceStart: string;
  seriesStart: string;
}): boolean {
  return (
    occurrenceKey(entry.occurrenceStart) === occurrenceKey(entry.seriesStart)
  );
}

/**
 * Moving, resizing, and archiving occurrences of repeating events. Nothing
 * asks first which pages a change covers: it is made to the one page, and
 * `onAlone` is told, so the host can offer the same change to
 *
 * - This and following: the series is split at the occurrence (the old one
 *   ends just before it) and the change goes to the new series.
 * - All: the series itself changes, and the engine carries every occurrence's
 *   own changes and notes along with it.
 *
 * A change made where the person picked its scope beforehand goes straight to
 * that scope. A page that has left its series (`isOnItsOwn`) changes alone.
 *
 * `leave` and `rejoin` take one page out of its series and put it back.
 */
export function useOccurrenceActions({
  recordUndo,
  onAlone,
  onArchived,
  onOccurrenceMoved,
  onRejoined,
}: {
  recordUndo: (entry: CalendarUndoEntry) => void;
  /** Called after a change was made to one page of a series. */
  onAlone?: (change: AloneChange) => void;
  /** Called after occurrences were archived, so the host can close views. */
  onArchived?: (entry: ICalendarPage) => void;
  /**
   * Called when a page of a series is about to get another identity (a new
   * start, or a new series after a split), so the host can keep following it.
   */
  onOccurrenceMoved?: (from: OccurrenceRef, to: OccurrenceRef) => void;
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
  /**
   * Make a page and the ones after it a series of their own, for a change to
   * them that is not their time. Returns that series' id.
   */
  splitFrom: (entry: ICalendarPage) => Promise<string>;
} {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ownPrefs = useOwnPrefsStore();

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
                  // Known at once, so a second drag right after the first
                  // finds a page that has already left its series.
                  ownSchedule: true,
                }
              : p,
          ),
      );
    },
    [queryClient],
  );

  // "This and following" makes a new series, and this person's reminder is
  // kept under the series' id: hand it on, or the later pages go silent.
  const split = useCallback(
    async (seriesId: string, occurrenceStart: string) => {
      const laterId = await splitSeries(seriesId, occurrenceStart);
      const key = reminderPrefKey(seriesId);
      const reminder = ownPrefs.get<unknown>(key, undefined);
      if (laterId !== seriesId && reminder !== undefined) {
        ownPrefs.set(reminderPrefKey(laterId), reminder);
      }
      return laterId;
    },
    [ownPrefs],
  );

  /**
   * Change a series from one of its pages. Returns what undoes it, for the
   * caller to record.
   */
  const changeSeries = useCallback(
    async (
      entry: Occurrence,
      change: EntryScheduleChange,
      scope: SeriesScope,
      messages: ChangeMessages,
    ): Promise<CalendarUndoEntry | null> => {
      const { seriesId, occurrenceStart } = entry;
      const whole = await getPage(seriesId);
      // Splitting first makes the occurrence the start of a new series, so
      // both scopes end up as "all" of some series.
      let targetId = seriesId;
      let targetStart = entry.seriesStart;
      if (scope === "following" && !isFirstOccurrence(entry)) {
        targetId = await split(seriesId, occurrenceStart);
        targetStart = occurrenceKey(occurrenceStart);
      }
      const isSplit = targetId !== seriesId;
      const series = isSplit ? await getPage(targetId) : whole;
      const rule = parseRecurrence(series.recurrence);
      if (!rule) return null;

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
      const here = {
        seriesId,
        occurrenceStart: occurrenceKey(occurrenceStart),
      };
      const there = { seriesId: targetId, occurrenceStart: nextStart };
      onOccurrenceMoved?.(here, there);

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
      return {
        ...messages,
        pageId: seriesId,
        undo: async () => {
          onOccurrenceMoved?.(there, here);
          // Back to where it was split first: the pages of both series are
          // matched by their dates when the two are joined.
          await updatePage(before);
          if (isSplit) {
            await joinSeries(seriesId, targetId, whole.recurrence ?? null);
          }
          refresh();
        },
        redo: async () => {
          onOccurrenceMoved?.(here, there);
          if (isSplit) await splitSeries(seriesId, occurrenceStart, targetId);
          await updatePage(after);
          refresh();
        },
      };
    },
    [split, refresh, onOccurrenceMoved],
  );

  // The last page changed alone, as it was before, with all that was changed
  // on it since. Dragging it again moves a page that has left its series; this
  // is how the second drag can still be offered to the rest.
  const lastAloneRef = useRef<{
    entry: Occurrence;
    change: EntryScheduleChange;
    undos: CalendarUndoEntry[];
  } | null>(null);

  const reschedule = useCallback(
    async (
      entry: ICalendarPage,
      change: EntryScheduleChange,
      messages: ChangeMessages,
      options?: RescheduleOptions,
    ) => {
      if (!isOccurrence(entry)) return;
      const alone = isOnItsOwn(entry);
      if (options?.scope && !alone) {
        const undo = await changeSeries(entry, change, options.scope, messages);
        if (undo) recordUndo(undo);
        return;
      }

      const { seriesId, occurrenceStart } = entry;
      // What it goes back to on undo: the values it had of its own, or none.
      const own = entry.ownSchedule;
      const before: EntryScheduleOverride = {};
      if (change.scheduledAt !== undefined) {
        // On its own slot it follows the series.
        before.scheduledAt =
          occurrenceKey(entry.scheduledAt) === occurrenceKey(occurrenceStart)
            ? null
            : entry.scheduledAt;
      }
      if (change.duration !== undefined) {
        before.duration = own ? entry.duration : null;
      }
      if (change.allDay !== undefined) {
        before.allDay = own ? entry.allDay : null;
      }
      const write = (fields: EntryScheduleOverride) =>
        updateOccurrence({ seriesId, occurrenceStart, ...fields }).then(
          refresh,
        );
      patchEntry(entry.id, change);
      await write(change);
      const undo: CalendarUndoEntry = {
        ...messages,
        pageId: seriesId,
        undo: () => write(before),
        redo: () => write(change),
      };
      recordUndo(undo);

      // Changed from its panel, which already says what a change covers.
      if (options?.scope) return;
      const last = lastAloneRef.current;
      const again =
        alone &&
        entry.pageId === seriesId &&
        last?.entry.seriesId === seriesId &&
        last.entry.occurrenceStart === occurrenceStart &&
        last.entry.seriesStart === entry.seriesStart;
      if (alone && !again) return;
      const from = again ? last.entry : entry;
      const total = again ? { ...last.change, ...change } : change;
      const undos = again ? [...last.undos, undo] : [undo];
      lastAloneRef.current = { entry: from, change: total, undos };
      onAlone?.({
        kind: options?.kind ?? "moved",
        isTask: entry.task,
        undo,
        canFollow: !isFirstOccurrence(from),
        replaces: undos,
        widen: async (scope) => {
          lastAloneRef.current = null;
          return changeSeries(from, total, scope, messages);
        },
      });
    },
    [changeSeries, patchEntry, recordUndo, refresh, onAlone],
  );

  const archive = useCallback(
    async (entry: ICalendarPage) => {
      if (!isOccurrence(entry)) return;
      const { seriesId, occurrenceStart } = entry;

      const write = (cancelled: boolean | null) =>
        updateOccurrence({ seriesId, occurrenceStart, cancelled }).then(
          refresh,
        );
      await write(true);
      const undo: CalendarUndoEntry = {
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
      };
      recordUndo(undo);
      onArchived?.(entry);

      const widen = async (
        scope: SeriesScope,
      ): Promise<CalendarUndoEntry | null> => {
        if (scope === "following" && !isFirstOccurrence(entry)) {
          const series = await getPage(seriesId);
          const rule = parseRecurrence(series.recurrence);
          if (!rule) return null;
          const before = series.recurrence ?? null;
          const after = formatRecurrence(endRuleBefore(rule, occurrenceStart));
          const writeRule = (recurrence: string | null) =>
            updatePage({ id: seriesId, recurrence }).then(refresh);
          await writeRule(after);
          // The rule leaves this page out now; its own mark would keep it out
          // once the rule is put back.
          await write(null);
          return {
            undoMessage: t(
              "calendar.undo.followingArchiveUndone",
              "Pages brought back",
            ),
            redoMessage: t(
              "calendar.undo.followingArchiveRedone",
              "Pages archived again",
            ),
            pageId: seriesId,
            undo: () => writeRule(before),
            redo: () => writeRule(after),
          };
        }
        // The series page goes to the Timeline with every occurrence's notes
        // nested under it, all restorable together. This page's own mark goes
        // first, or it would still be missing after a restore.
        await updateOccurrence({ seriesId, occurrenceStart, cancelled: null });
        await deletePage({ id: seriesId });
        refresh();
        return {
          undoMessage: t(
            "calendar.undo.archiveUndone",
            "Page restored from the Timeline",
          ),
          redoMessage: t("calendar.undo.archiveRedone", "Page archived again"),
          pageId: seriesId,
          undo: () => restorePage({ id: seriesId }).then(refresh),
          redo: () => deletePage({ id: seriesId }).then(refresh),
        };
      };
      onAlone?.({
        kind: "archived",
        isTask: entry.task,
        undo,
        canFollow: !isFirstOccurrence(entry),
        ...(!isOnItsOwn(entry) && { replaces: [undo], widen }),
      });
    },
    [recordUndo, refresh, onArchived, onAlone, t],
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

  const splitFrom = useCallback(
    async (entry: ICalendarPage) => {
      invariant(isOccurrence(entry), "splitFrom: not a page of a series");
      const { seriesId, occurrenceStart } = entry;
      if (isFirstOccurrence(entry)) return seriesId;
      const { recurrence } = await getPage(seriesId);
      const laterId = await split(seriesId, occurrenceStart);
      const key = occurrenceKey(occurrenceStart);
      const here = { seriesId, occurrenceStart: key };
      const there = { seriesId: laterId, occurrenceStart: key };
      onOccurrenceMoved?.(here, there);
      await refreshNow();
      recordUndo({
        undoMessage: t(
          "calendar.undo.oneSeriesAgain",
          "One series again. The later pages' notes moved to the Timeline.",
        ),
        redoMessage: t("calendar.undo.splitAgain", "Split into two series"),
        pageId: seriesId,
        undo: async () => {
          onOccurrenceMoved?.(there, here);
          await joinSeries(seriesId, laterId, recurrence ?? null);
          await refreshNow();
        },
        redo: async () => {
          onOccurrenceMoved?.(here, there);
          await splitSeries(seriesId, occurrenceStart, laterId);
          await refreshNow();
        },
      });
      return laterId;
    },
    [split, recordUndo, refreshNow, onOccurrenceMoved, t],
  );

  return { reschedule, archive, leave, rejoin, splitFrom };
}
