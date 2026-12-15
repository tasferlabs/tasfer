import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  CalendarDays,
  Copy,
  Pencil,
  Plus,
  Repeat,
  Square,
  SquareCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { formatDurationLabel } from "@/lib/utils";
import { formatDatePreferred } from "@/lib/dateTimePreferences";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import type { ICalendarPage } from "../../api/pages.api";
import useMobileLayout from "../../hooks/useMobileLayout";
import { TitlePreview } from "../../TitlePreview";
import { AgendaPreview } from "./AgendaPreview";
import { isOnItsOwn } from "./useOccurrenceActions";
import { DoneBox } from "./EventCard";
import {
  MINUTES_PER_DAY,
  type AgendaDay,
  formatEventTime,
  formatGutterTime,
  isSameDay,
  pageToStartMin,
} from "./utils";
import style from "./AgendaView.module.css";

/** A countdown longer than this says little; the day heading does the job. */
const COUNTDOWN_MAX_MINUTES = MINUTES_PER_DAY;

/** The list and the narrowest page worth reading beside it. */
const SPLIT_MIN_WIDTH = 740;

/**
 * What is kept of the entry whose page is open beside the list. An occurrence
 * of a repeating entry comes back under another id once it has notes of its
 * own, so it is also known by its series and start.
 */
interface Pick {
  id: string;
  seriesId: string | null;
  occurrenceStart: string | null;
}

function pickOf(page: ICalendarPage): Pick {
  return {
    id: page.id,
    seriesId: page.seriesId,
    occurrenceStart: page.occurrenceStart,
  };
}

/**
 * The same colour rule as the grid's blocks: the page's own, else the nearest
 * parent's.
 */
function entryAccent(page: ICalendarPage): string {
  return (
    page.color ??
    (page.path && [...page.path].reverse().find((p) => p.color)?.color) ??
    "var(--page-color-default)"
  );
}

/**
 * The calendar as a list: everything from now on, stacked along a rail, one
 * stack per day. Hours and days with nothing in them are left out. A quiet
 * month reaches further ahead by itself, and the list says so when it ends.
 *
 * On a wide window the list keeps to one side and the picked entry's page
 * opens beside it, to read and to write in; the one running now, else the
 * next one to start, is picked until another is clicked.
 * With nothing coming up, a wide window shows one block in its middle instead.
 */
export function AgendaView({
  days,
  more,
  ended,
  now,
  selectedId,
  onEventClick,
  onToggleDone,
  onDuplicate,
  onDelete,
  onShowMore,
  onCreate,
  onSplitChange,
  onLeaveSeries,
  onRejoinSeries,
}: {
  /** The days on show, from `trimAgenda`. */
  days: AgendaDay[];
  /** Something is left further ahead: offer "Show more". */
  more: boolean;
  /** Nothing is left further ahead: say so. */
  ended: boolean;
  /** The current moment as a wall date in the display zone. */
  now: Date;
  /** The entry whose preview is open: it gets a ring in its own colour. */
  selectedId: string | null;
  onEventClick: (pageId: string, rect: DOMRect) => void;
  onToggleDone: (pageId: string) => void;
  onDuplicate: (pageId: string) => void;
  onDelete: (pageId: string) => void;
  /** Open the list one step further. */
  onShowMore: () => void;
  /** Start a new page for today. */
  onCreate: () => void;
  /**
   * Told whether a page is open beside the list. While one is, the host's own
   * preview of an entry leaves the notes out, so no page is open twice.
   */
  onSplitChange: (split: boolean) => void;
  /** Take a page of a series out of it, or put it back (the page beside). */
  onLeaveSeries: (entry: ICalendarPage) => Promise<void>;
  onRejoinSeries: (entry: ICalendarPage) => Promise<void>;
}) {
  const { t } = useTranslation();
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const { isMobile } = useMobileLayout();
  const entries = days.flatMap((d) =>
    d.rows.flatMap((r) => (r.kind === "event" ? [r] : [])),
  );
  const empty = entries.length === 0;

  // Whether the window has room for a page beside the list.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    if (!root) return;
    const measure = () => setWide(root.clientWidth >= SPLIT_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [root]);
  const split = !isMobile && wide && !empty;
  useEffect(() => {
    onSplitChange(split);
    return () => onSplitChange(false);
  }, [split, onSplitChange]);

  // The entry whose page is open beside the list: the clicked one while it is
  // still listed, else the one running now, else the next to start.
  const [pick, setPick] = useState<Pick | null>(null);
  // An entry whose own preview is open is the picked one, so its rows and its
  // page are the same entry's (a page just made opens its preview by itself).
  const previewed = selectedId
    ? entries.find((e) => e.page.id === selectedId)?.page
    : undefined;
  if (split && previewed && pick?.id !== previewed.id) {
    setPick(pickOf(previewed));
  }
  const picked = (
    (pick &&
      (entries.find((e) => e.page.id === pick.id) ??
        (pick.seriesId
          ? entries.find(
              (e) =>
                e.page.seriesId === pick.seriesId &&
                e.page.occurrenceStart === pick.occurrenceStart,
            )
          : undefined))) ??
    entries.find((e) => e.running) ??
    entries.find((e) => e.next) ??
    entries[0]
  )?.page;
  const shownId = split ? picked?.id : selectedId;
  const pickEntry = (page: ICalendarPage) => setPick(pickOf(page));
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  if (empty && !isMobile) {
    return (
      <div className={clsx(style.agenda, style.agendaBlank)}>
        {/* Not while the list is still reading further ahead. */}
        {ended && (
          <div className={style.blank}>
            <span className={style.blankIcon}>
              <CalendarDays size={20} aria-hidden />
            </span>
            <h2 className={style.blankTitle}>
              {t("calendar.agenda.empty", "Nothing coming up")}
            </h2>
            <p className={style.blankHint}>
              {t(
                "calendar.agenda.emptyHint",
                "Pages with a date show up here, soonest first.",
              )}
            </p>
            <Button className={style.blankAction} onClick={onCreate}>
              <Plus data-icon="inline-start" aria-hidden />
              {t("page.newPage", "New page")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={setRoot} className={clsx(style.agenda, split && style.split)}>
      <div className={style.column}>
        <h1 className={style.title}>
          {t("calendar.agenda.heading", "Up next")}
        </h1>
        {days.map(({ day, rows }) => {
          const isToday = isSameDay(day, now);
          const named = isToday || isSameDay(day, tomorrow);
          const name = isToday
            ? t("common.today", "Today")
            : named
              ? t("calendar.agenda.tomorrow", "Tomorrow")
              : formatDatePreferred(day, { weekday: "long" });
          const date = formatDatePreferred(day, {
            ...(named ? { weekday: "short" as const } : {}),
            month: "short",
            day: "numeric",
            ...(day.getFullYear() !== now.getFullYear()
              ? { year: "numeric" as const }
              : {}),
          });
          return (
            <section key={day.getTime()} className={style.day}>
              <h2 className={style.dayHeading}>
                {name}
                <span className={style.dayDate}>{date}</span>
              </h2>
              <ol className={style.stack}>
                {rows.map((row, i) => {
                  if (row.kind === "now") {
                    return (
                      <li
                        key="now"
                        className={clsx(style.row, style.nowRow)}
                        aria-label={t("calendar.agenda.now", "Now")}
                      >
                        <span className={style.time}>
                          {formatGutterTime(now.getHours() * 60 + now.getMinutes())}
                        </span>
                        <i className={style.nowLine} aria-hidden />
                      </li>
                    );
                  }
                  if (row.kind === "gap") {
                    return (
                      <li key={`gap-${i}`} className={style.gap}>
                        {t("calendar.agenda.gap", {
                          defaultValue: "{{duration}} later",
                          duration: formatDurationLabel(row.minutes, t),
                        })}
                      </li>
                    );
                  }
                  return (
                    <AgendaEntry
                      key={row.page.id}
                      page={row.page}
                      next={row.next}
                      startsInMinutes={row.startsInMinutes}
                      running={row.running}
                      selected={row.page.id === shownId}
                      onPick={split ? pickEntry : undefined}
                      previewOpen={selectedId !== null}
                      onEventClick={onEventClick}
                      onToggleDone={onToggleDone}
                      onDuplicate={onDuplicate}
                      onDelete={onDelete}
                    />
                  );
                })}
              </ol>
            </section>
          );
        })}
        {more ? (
          <button type="button" className={style.more} onClick={onShowMore}>
            {t("calendar.agenda.showMore", "Show more")}
          </button>
        ) : (
          ended && (
            <p className={style.end}>
              {empty
                ? t("calendar.agenda.empty", "Nothing coming up")
                : t("calendar.agenda.end", "Nothing else coming up")}
            </p>
          )
        )}
      </div>
      {split && picked && (
        <AgendaPreview
          entry={picked}
          accent={entryAccent(picked)}
          now={now}
          minutesLeft={
            entries.find((e) => e.page.id === picked.id)?.running
              ?.minutesLeft ?? null
          }
          onOwnNotes={() => pickEntry(picked)}
          onLeaveSeries={onLeaveSeries}
          onRejoinSeries={onRejoinSeries}
        />
      )}
    </div>
  );
}

function AgendaEntry({
  page,
  next,
  startsInMinutes,
  running,
  selected,
  onPick,
  previewOpen = false,
  onEventClick,
  onToggleDone,
  onDuplicate,
  onDelete,
}: {
  page: ICalendarPage;
  next: boolean;
  startsInMinutes: number | null;
  /** Set while it runs: its card says so and shows how far along it is. */
  running: { progress: number; minutesLeft: number } | null;
  selected: boolean;
  /**
   * Set while a page shows beside the list: a click picks this entry for it,
   * and the entry's own preview is left to "Edit".
   */
  onPick?: (page: ICalendarPage) => void;
  /** Some entry's own preview is open: a pick moves it to this entry too. */
  previewOpen?: boolean;
  onEventClick: (pageId: string, rect: DOMRect) => void;
  onToggleDone: (pageId: string) => void;
  onDuplicate: (pageId: string) => void;
  onDelete: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const open = () => {
    const rect = cardRef.current?.getBoundingClientRect();
    if (rect) onEventClick(page.id, rect);
  };
  const edit = () => {
    onPick?.(page);
    open();
  };
  const pick = () => {
    onPick?.(page);
    if (previewOpen) open();
  };

  const accent = entryAccent(page);
  const parentTitle = page.path?.[page.path.length - 1]?.title?.trim();
  const timeRange = page.allDay
    ? null
    : formatEventTime(page.scheduledAt, page.duration);
  const meta = [timeRange, parentTitle].filter(Boolean).join(" · ");
  // A page that has left its series no longer carries the repeat mark.
  const repeats = !!page.seriesId && !isOnItsOwn(page);
  const hasMeta = !!meta || repeats;
  const doneLabel = page.done
    ? t("calendar.markNotDone", "Mark not done")
    : t("calendar.markDone", "Mark done");

  return (
    <li
      className={clsx(style.row, running && style.rowRunning)}
      style={{
        ["--event-color" as string]: accent,
        ...(running ? { ["--gone" as string]: running.progress } : {}),
      }}
    >
      <span className={style.time}>
        {page.allDay
          ? t("calendar.allDay", "All day")
          : formatGutterTime(pageToStartMin(page))}
      </span>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={cardRef}
            className={clsx(
              style.card,
              next && style.cardNext,
              running && style.cardRunning,
              selected && style.cardSelected,
              page.task && page.done && style.cardDone,
            )}
          >
            {page.task && (
              <span className={style.tick}>
                <DoneBox
                  done={page.done}
                  label={doneLabel}
                  onToggle={() => onToggleDone(page.id)}
                  touch={isMobile}
                />
              </span>
            )}
            <button
              type="button"
              className={style.cardMain}
              aria-pressed={selected}
              onClick={onPick ? pick : open}
            >
              {running && (
                <span className={clsx(style.countdown, style.runningLabel)}>
                  <i className={style.runningDot} aria-hidden />
                  {t("calendar.agenda.endsIn", {
                    defaultValue: "Now · {{duration}} left",
                    duration: formatDurationLabel(running.minutesLeft, t),
                  })}
                </span>
              )}
              {next &&
                startsInMinutes !== null &&
                startsInMinutes < COUNTDOWN_MAX_MINUTES && (
                  <span className={style.countdown}>
                    {t("calendar.agenda.startsIn", {
                      defaultValue: "In {{duration}}",
                      duration: formatDurationLabel(startsInMinutes, t),
                    })}
                  </span>
                )}
              <span className={style.cardTitle}>
                <TitlePreview
                  title={page.title}
                  titleMd={page.titleMd}
                  mathFontSize={13}
                />
              </span>
              {hasMeta && (
                <span className={style.meta}>
                  {repeats && (
                    <Repeat
                      size={isMobile ? 13 : 11}
                      className={style.repeatIcon}
                      role="img"
                      aria-label={t("calendar.repeat.repeats", "Repeats")}
                    />
                  )}
                  {meta}
                </span>
              )}
              {/* What the page says, on the cards that stand out: the one
                  running and the next to start. */}
              {(running || next) && page.excerpt && (
                <span className={style.excerpt}>{page.excerpt}</span>
              )}
              {/* How far along it is; the label above says it in words. */}
              {running && (
                <span className={style.progress} aria-hidden>
                  <i />
                  <b />
                </span>
              )}
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={edit}>
            <Pencil />
            {t("common.edit", "Edit")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onDuplicate(page.id)}>
            <Copy />
            {t("calendar.duplicateEvent", "Duplicate page")}
          </ContextMenuItem>
          {page.task && (
            <ContextMenuItem onSelect={() => onToggleDone(page.id)}>
              {page.done ? <Square /> : <SquareCheck />}
              {doneLabel}
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => onDelete(page.id)}>
            <Archive />
            {t("calendar.archiveEvent", "Archive page")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}
