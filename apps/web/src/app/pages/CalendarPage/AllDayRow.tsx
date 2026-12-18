import { useMemo, useRef } from "react";
import { Archive, Copy, Pencil, Square, SquareCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { ICalendarPage } from "../../api/pages.api";
import { TitlePreview } from "../../TitlePreview";
import useMobileLayout from "../../hooks/useMobileLayout";
import { DoneBox, TaskIcon } from "./EventCard";
import {
  formatDate,
  layoutAllDayRow,
  weekTracks,
  type AllDaySpan,
} from "./utils";
import style from "./CalendarPage.module.css";

/**
 * The row above the hour grid where all-day events sit, one column per day in
 * view. A click on an empty part of a day starts a new all-day event there.
 *
 * A phone has no room to spare for an empty row: there it shows only when a
 * day in view has an all-day event, and a new one starts from the new-page
 * button and the sheet's all-day switch.
 */
export function AllDayRow({
  days,
  openIndex = -1,
  hintIndex = -1,
  dayHoverProps,
  pages,
  canCreate,
  onCreate,
  onEventClick,
  onDuplicate,
  onDelete,
  onToggleDone,
}: {
  days: Date[];
  /** The day of the week that is open wide, or -1 for none. */
  openIndex?: number;
  /** The day under the mouse that a click on the grid would open, or -1. */
  hintIndex?: number;
  /** Lets a day's cell light the rest of its day while the mouse is on it. */
  dayHoverProps?: (index: number) => {
    onPointerEnter: (e: React.PointerEvent) => void;
    onPointerLeave: () => void;
  };
  pages: ICalendarPage[];
  /** Read when the press starts, before a click outside closes an open preview. */
  canCreate: () => boolean;
  onCreate: (day: Date) => void;
  onEventClick: (pageId: string, rect: DOMRect) => void;
  onDuplicate: (pageId: string) => void;
  onDelete: (pageId: string) => void;
  onToggleDone: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const spans = useMemo(() => layoutAllDayRow(pages, days), [pages, days]);
  const laneCount = spans.reduce((n, s) => Math.max(n, s.lane + 1), 0);
  // Whether the press that ends in a click may create. A press that closes the
  // open preview only dismisses it, as it does on the hour grid.
  const createArmedRef = useRef(false);
  const { isMobile } = useMobileLayout();

  if (isMobile && spans.length === 0) return null;

  return (
    <div
      className={clsx(
        style.allDayRow,
        days.length === 1 && style.allDayRowOneDay,
      )}
    >
      <div className={style.allDayLabel}>{t("calendar.allDay", "All day")}</div>
      <div
        className={style.allDayGrid}
        style={{
          gridTemplateColumns: weekTracks(days.length, openIndex),
          gridTemplateRows: `repeat(${Math.max(1, laneCount)}, auto)`,
        }}
      >
        {days.map((day, i) => (
          <button
            key={i}
            type="button"
            className={clsx(
              style.allDayCell,
              i === openIndex && style.allDayCellOpen,
              i === hintIndex && style.allDayCellHint,
            )}
            style={{ gridColumn: i + 1, gridRow: "1 / -1" }}
            aria-label={`${t("calendar.newAllDayPage", "New all-day page")}, ${formatDate(day)}`}
            title={t("calendar.newAllDayPage", "New all-day page")}
            {...dayHoverProps?.(i)}
            onPointerDown={() => {
              createArmedRef.current = canCreate();
            }}
            onClick={(e) => {
              // A keyboard press (Enter/Space) has no pointerdown to arm it.
              const armed =
                e.detail === 0 ? canCreate() : createArmedRef.current;
              createArmedRef.current = false;
              if (armed) onCreate(day);
            }}
          />
        ))}
        {spans.map((span) => (
          <AllDayChip
            key={span.page.id}
            span={span}
            onEventClick={onEventClick}
            onDuplicate={onDuplicate}
            onDelete={onDelete}
            onToggleDone={onToggleDone}
          />
        ))}
      </div>
    </div>
  );
}

function AllDayChip({
  span,
  onEventClick,
  onDuplicate,
  onDelete,
  onToggleDone,
}: {
  span: AllDaySpan;
  onEventClick: (pageId: string, rect: DOMRect) => void;
  onDuplicate: (pageId: string) => void;
  onDelete: (pageId: string) => void;
  onToggleDone: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const { page } = span;
  const isDraft = page.id === "__draft__";
  const isTask = page.task && !isDraft;
  const done = isTask && page.done;
  const doneLabel = done
    ? t("calendar.markNotDone", "Mark not done")
    : t("calendar.markDone", "Mark done");
  const chipRef = useRef<HTMLButtonElement | null>(null);
  const accent = isDraft
    ? null
    : (page.color ??
      (page.path && [...page.path].reverse().find((p) => p.color)?.color) ??
      null);
  const open = () => {
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) onEventClick(page.id, rect);
  };

  const chip = (
    <button
      ref={chipRef}
      type="button"
      className={clsx(
        style.allDayChip,
        isDraft && style.allDayChipDraft,
        span.continuesBefore && style.allDayChipContinuesBefore,
        span.continuesAfter && style.allDayChipContinuesAfter,
        done && style.allDayChipDone,
      )}
      {...(isDraft ? { "data-draft-card": "" } : {})}
      style={{
        gridColumn: `${span.startCol + 1} / ${span.endCol + 1}`,
        gridRow: span.lane + 1,
        // Painted in the page's own colour (see `.allDayChip`).
        ...(accent ? { ["--event-color" as string]: accent } : {}),
      }}
      onClick={open}
    >
      {isTask &&
        (isMobile ? (
          <TaskIcon done={done} />
        ) : (
          <DoneBox done={done} label={doneLabel} />
        ))}
      {isDraft ? null : (
        <TitlePreview
          title={page.title}
          titleMd={page.titleMd}
          mathFontSize={11}
        />
      )}
    </button>
  );

  if (isDraft) return chip;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{chip}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={open}>
          <Pencil />
          {t("common.edit", "Edit")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => onDuplicate(page.id)}>
          <Copy />
          {t("calendar.duplicateEvent", "Duplicate page")}
        </ContextMenuItem>
        {isTask && (
          <ContextMenuItem onSelect={() => onToggleDone(page.id)}>
            {done ? <Square /> : <SquareCheck />}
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
  );
}
