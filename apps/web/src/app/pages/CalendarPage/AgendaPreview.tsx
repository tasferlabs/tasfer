import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Repeat, Unlink2 } from "lucide-react";
import type { Block } from "@tasfer/editor";
import type { PageFrontier } from "@/platform/types";
import { Button } from "@/components/ui/button";
import { formatDatePreferred } from "@/lib/dateTimePreferences";
import { formatDurationLabel } from "@/lib/utils";
import { deriveTitles } from "@/lib/pageTitle";
import {
  updatePage,
  useGetPage,
  type ICalendarPage,
} from "../../api/pages.api";
import { useDebouncedSave } from "../../hooks/useDebouncedSave";
import { MountedEditor } from "../../MountedEditor";
import { useOwnNotes } from "./useOwnNotes";
import { isOccurrence, isOnItsOwn } from "./useOccurrenceActions";
import { seriesWording } from "./recurrenceLabels";
import { formatEventTime, zonedWallDate } from "./utils";
import style from "./AgendaView.module.css";

/** Room around the page, so it reads as a sheet inside the pane. */
const PAGE_PADDING = {
  paddingTop: 28,
  paddingBottom: 28,
  paddingLeft: 32,
  paddingRight: 32,
};

/**
 * The picked entry's page, beside the agenda on a wide window: when and where
 * the entry is, then the page itself, to read and to write in. The entry's
 * date, length and repeat are changed in its own preview ("Edit").
 */
export function AgendaPreview({
  entry,
  accent,
  now,
  minutesLeft,
  onOwnNotes,
  onLeaveSeries,
  onRejoinSeries,
}: {
  entry: ICalendarPage;
  /** The entry's colour, as its card draws it. */
  accent: string;
  /** The current moment as a wall date, to leave this year out of the date. */
  now: Date;
  /** Set while the entry runs: the header leads with the time left. */
  minutesLeft: number | null;
  /**
   * Called before an occurrence gets a notes page of its own: the entry is
   * about to come back under another id, and the list should keep hold of it.
   */
  onOwnNotes: () => void;
  /** Take a page of a series out of it, or put it back. */
  onLeaveSeries: (entry: ICalendarPage) => Promise<void>;
  onRejoinSeries: (entry: ICalendarPage) => Promise<void>;
}) {
  const { t } = useTranslation();

  const start = zonedWallDate(entry.scheduledAt);
  const date = formatDatePreferred(start, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(start.getFullYear() !== now.getFullYear()
      ? { year: "numeric" as const }
      : {}),
  });
  const time = entry.allDay
    ? t("calendar.allDay", "All day")
    : formatEventTime(entry.scheduledAt, entry.duration);
  const parentTitle = entry.path?.[entry.path.length - 1]?.title?.trim();
  const meta = [date, time, parentTitle].filter(Boolean).join(" · ");

  return (
    <section
      className={style.pane}
      aria-label={entry.title.trim() || t("common.untitled", "Untitled")}
    >
      <header className={style.paneHeader}>
        <span
          className={style.paneDot}
          style={{ backgroundColor: accent }}
          aria-hidden
        />
        <span className={style.paneMeta}>
          {minutesLeft !== null && (
            <>
              <b
                className={style.paneRunning}
                style={{ ["--event-color" as string]: accent }}
              >
                {t("calendar.agenda.endsIn", {
                  defaultValue: "Now · {{duration}} left",
                  duration: formatDurationLabel(minutesLeft, t),
                })}
              </b>
              {" · "}
            </>
          )}
          {meta}
        </span>
        {/* A task has no page of its own to open: its notes live here. */}
        {!entry.task && (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/page/${entry.pageId}`}>
              {t("page.openPage", "Open page")}
            </Link>
          </Button>
        )}
      </header>
      <div className={style.paneBody}>
        {/* Keyed by page, so each page gets its own editor and its own
            pending save. */}
        <AgendaNotes
          key={entry.pageId}
          entry={entry}
          onOwnNotes={onOwnNotes}
          onLeaveSeries={onLeaveSeries}
          onRejoinSeries={onRejoinSeries}
        />
      </div>
    </section>
  );
}

/** The page of one entry, in an editor. Mounted once per page. */
function AgendaNotes({
  entry,
  onOwnNotes,
  onLeaveSeries,
  onRejoinSeries,
}: {
  entry: ICalendarPage;
  onOwnNotes: () => void;
  onLeaveSeries: (entry: ICalendarPage) => Promise<void>;
  onRejoinSeries: (entry: ICalendarPage) => Promise<void>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const pageId = entry.pageId;
  const { data: page, isLoading } = useGetPage(pageId);

  // The editor keeps its own state once mounted, so it gets the page as first
  // read and later reads never remount it.
  const [first, setFirst] = useState<{
    blocks: Block[];
    frontier?: PageFrontier;
  } | null>(null);
  if (!first && page?.blocks) {
    setFirst({ blocks: page.blocks, frontier: page.frontier });
  }

  // The page saves itself as it is typed in. What is saved here is its title,
  // so the list beside it and the sidebar show the new one.
  const saveTitles = useCallback(
    async (blocks: Block[]) => {
      await updatePage({ id: pageId, ...deriveTitles(blocks) });
      queryClient.invalidateQueries({ queryKey: ["calendar-pages"] });
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      // The next time this page opens here, it starts from what was written.
      queryClient.invalidateQueries({ queryKey: ["page", pageId] });
    },
    [pageId, queryClient],
  );
  const { save, flush } = useDebouncedSave(saveTitles, 1000);
  // Another entry is picked, or the view is left: don't drop the last title.
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  const occurrence = isOccurrence(entry) ? entry : null;
  const { sharesSeriesNotes, replayPress, pressProps } = useOwnNotes(
    occurrence,
    pageId,
  );

  // One page of a series: a strip over the page says whether it is still in
  // its series (what is written here is written for every page of it) or on
  // its own, and holds the way across. The same two states as the card in the
  // entry's own preview.
  const onItsOwn = isOnItsOwn(entry);
  const wording = seriesWording(t, onItsOwn, entry.task);
  const busyRef = useRef(false);
  const crossOver = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      // What was typed so far belongs to the page it was typed in.
      await flush();
      // The entry may come back under another id; the list keeps hold of it.
      onOwnNotes();
      if (onItsOwn) await onRejoinSeries(entry);
      else await onLeaveSeries(entry);
    } finally {
      busyRef.current = false;
    }
  };
  const seriesStrip = occurrence ? (
    <div className={style.paneSeries}>
      {onItsOwn ? <Unlink2 aria-hidden /> : <Repeat aria-hidden />}
      <span className={style.paneSeriesNote}>{wording.note}</span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => void crossOver()}
      >
        {wording.action}
      </Button>
    </div>
  ) : null;

  if (!first) {
    return isLoading ? (
      <p className={style.paneState}>{t("common.loading", "Loading…")}</p>
    ) : null;
  }

  if (sharesSeriesNotes) {
    // On its own with only a time of its own: the series' notes, read-only,
    // until a tap or click in them gives it notes of its own (`useOwnNotes`).
    return (
      <div className="flex h-full flex-col">
        {seriesStrip}
        <div
          className="min-h-0 flex-1"
          onPointerDownCapture={pressProps.onPointerDownCapture}
          onPointerCancelCapture={pressProps.onPointerCancelCapture}
          onPointerUpCapture={(e) => {
            onOwnNotes();
            pressProps.onPointerUpCapture(e);
          }}
        >
          <MountedEditor
            snapshot={first.blocks}
            frontier={first.frontier}
            pageId={pageId}
            readonly
            className="h-full"
            padding={PAGE_PADDING}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {seriesStrip}
      <div className="min-h-0 flex-1">
        <MountedEditor
          snapshot={first.blocks}
          frontier={first.frontier}
          pageId={pageId}
          onContentChange={save}
          className="h-full"
          padding={PAGE_PADDING}
          onEditorReady={replayPress}
        />
      </div>
    </div>
  );
}
