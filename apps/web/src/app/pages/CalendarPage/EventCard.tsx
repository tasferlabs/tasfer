import { useEffect, useRef, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  ListTodo,
  Pencil,
  Repeat,
  Square,
  SquareCheck,
} from "lucide-react";
import i18next from "i18next";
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
import {
  DEFAULT_HOUR_HEIGHT,
  MINUTES_PER_DAY,
  pageToStartMin,
  pageStartMinOnDay,
  clipToDay,
  dayKey,
  formatEventTime,
  formatTime,
  getEventLaneInsets,
  type CalendarEventLayout,
  type ResizeEdge,
} from "./utils";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import useMobileLayout from "../../hooks/useMobileLayout";
import { isOnItsOwn } from "./useOccurrenceActions";
import style from "./CalendarPage.module.css";

// Below this the card can't fit a legible line of text, so it collapses to a
// coloured dot instead of a strip of clipped glyphs.
const DOT_ONLY_HEIGHT = 14;
// Below this even the ellipsis won't fit; the bare coloured band stands in.
const ELLIPSIS_MIN_HEIGHT = 10;
// Below this a title still fits, but only without the card's bottom padding.
const TIGHT_HEIGHT = 24;
/** From this height a narrow week card has room for two lines of title and the time. */
const TWO_LINE_TITLE_HEIGHT = 58;
/** Phone day view: from this height a card has room for a tick a finger hits. */
const TICK_MIN_HEIGHT = 45;
/** …and up to this many cards side by side it still leaves room for a title. */
const TICK_MAX_LANES = 2;

export function EventCard({
  page,
  day,
  onResizeStart,
  onEventClick,
  onDuplicate,
  onDelete,
  onToggleDone,
  layout,
  compact,
  isDraft,
  selected,
  edgeHandles,
  hourHeight = DEFAULT_HOUR_HEIGHT,
}: {
  page: ICalendarPage;
  /** The day this card draws; an event past midnight gets one card per day. */
  day: Date;
  onResizeStart: (
    pageId: string,
    e: React.PointerEvent,
    day: Date,
    edge: ResizeEdge,
  ) => void;
  onEventClick: (pageId: string, rect: DOMRect) => void;
  onDuplicate?: (pageId: string) => void;
  onDelete?: (pageId: string) => void;
  /** Tick a task off or back on. Without it a task's box only shows its state. */
  onToggleDone?: (pageId: string) => void;
  layout?: CalendarEventLayout;
  compact?: boolean;
  isDraft?: boolean;
  /** The event whose preview is open: it gets a ring in its own colour. */
  selected?: boolean;
  /**
   * Phone: show a round handle on the card's start and end. Only the open
   * event has them, so scrolling past the others can't resize one.
   */
  edgeHandles?: boolean;
  hourHeight?: number;
}) {
  const { t } = useTranslation();
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  // Phone day view: bigger type, and the parent page beside the time instead
  // of a breadcrumb line of its own.
  const { isMobile } = useMobileLayout();
  const phoneDay = isMobile && !compact;
  // A phone's week columns are too narrow for the block's normal type.
  const phoneWeek = isMobile && !!compact;
  const startMin = pageToStartMin(page);
  const duration = page.duration || 60;
  const startOnDay = pageStartMinOnDay(page, day);
  const piece = clipToDay(startOnDay, duration) ?? {
    startMinutes: 0,
    endMinutes: 0,
  };
  const continuesBefore = startOnDay < 0;
  const continuesAfter = startOnDay + duration > MINUTES_PER_DAY;
  const top = (piece.startMinutes / 60) * hourHeight;
  const height = ((piece.endMinutes - piece.startMinutes) / 60) * hourHeight;

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `event-${page.id}-${dayKey(day)}`,
    data: { page, day },
  });

  const timeStr = formatEventTime(page.scheduledAt, page.duration);
  // A week column may have no room for all of it: "11:00", " AM" and
  // " – 12:00 PM" are parts of their own, so each drops off whole.
  const dashAt = compact && !isMobile ? timeStr.search(/\s*–/) : -1;
  const timeParts =
    dashAt > 0
      ? [
          ...timeStr.slice(0, dashAt).split(/(?=\s\S+$)/),
          timeStr.slice(dashAt),
        ]
      : [];
  const dotOnly = height < DOT_ONLY_HEIGHT;
  const metaIconSize = phoneDay ? 12 : 10;
  // Marks an occurrence of a repeating event, beside its time. One that has
  // left its series no longer carries it.
  const repeats = !!page.seriesId && !isOnItsOwn(page);
  const repeatIcon = repeats ? (
    <Repeat
      size={metaIconSize}
      className={style.eventMetaIcon}
      role="img"
      aria-label={t("calendar.repeat.repeats", "Repeats")}
    />
  ) : null;
  const isTask = page.task && !isDraft;
  const doneLabel = page.done
    ? t("calendar.markNotDone", "Mark not done")
    : t("calendar.markDone", "Mark done");
  // On a phone's day view the start of the card is the tick, as tall as a
  // finger needs. A card too small for that (and any in a week's narrow
  // columns) only carries its mark; it is ticked off from the sheet it opens.
  const canTap =
    isTask &&
    phoneDay &&
    !!onToggleDone &&
    height >= TICK_MIN_HEIGHT &&
    (layout?.laneCount ?? 1) <= TICK_MAX_LANES;
  const tapBox = canTap ? (
    <DoneBox
      done={page.done}
      label={doneLabel}
      onToggle={() => onToggleDone(page.id)}
      touch
    />
  ) : null;
  const taskIcon =
    isTask && isMobile && !canTap ? (
      <TaskIcon done={page.done} size={metaIconSize} />
    ) : null;
  const doneBox = isTask && !isMobile ? (
    <DoneBox
      done={page.done}
      label={doneLabel}
      onToggle={onToggleDone ? () => onToggleDone(page.id) : undefined}
    />
  ) : null;
  const showEllipsis = dotOnly && height >= ELLIPSIS_MIN_HEIGHT;
  const tight = !dotOnly && height < TIGHT_HEIGHT;
  const showTimeSeparate = height > (phoneDay ? 46 : 40);
  // On a phone's week the time would leave the title a letter or two; where the
  // card sits on the grid already says when it starts.
  const showTimeInline = !showTimeSeparate && height > 25 && !phoneWeek;
  const showPath = page.path && height > 55 && !phoneDay;
  const parentTitle = phoneDay
    ? page.path?.[page.path.length - 1]?.title?.trim()
    : undefined;

  const accent =
    page.color ??
    (page.path && [...page.path].reverse().find((p) => p.color)?.color) ??
    null;
  const accentColor =
    accent && !isDraft ? accent : "var(--page-color-default)";
  const titleFontSize = tight ? "0.65rem" : phoneWeek ? "0.7rem" : undefined;
  const titleMathSize = tight ? 10 : phoneWeek ? 11 : 12;

  const pointerStartRef = useRef<{ x: number; y: number; slop: number } | null>(
    null,
  );
  const cardRef = useRef<HTMLDivElement | null>(null);

  // The card keeps `touch-action: none` so the browser can't steal the gesture
  // and cancel dnd-kit's press before the move-drag arms. Scroll still wins:
  // until the drag activates, vertical movement is forwarded to the timeline
  // here, with a fling on release to match native momentum.
  const panRef = useRef<{
    scroller: HTMLElement;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  const flingRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  draggingRef.current = isDragging;

  const stopFling = () => {
    if (flingRef.current !== null) cancelAnimationFrame(flingRef.current);
    flingRef.current = null;
  };
  useEffect(() => stopFling, []);

  const card = (
    <div
      ref={(node) => {
        cardRef.current = node;
        setNodeRef(node);
      }}
      className={clsx(
        style.eventCard,
        isDraft && style.eventCardDraft,
        tight && style.eventCardTight,
        dotOnly && style.eventCardDot,
        canTap && style.eventCardTap,
        selected && style.eventCardSelected,
        continuesBefore && style.eventCardContinuesBefore,
        continuesAfter && style.eventCardContinuesAfter,
        isTask && page.done && style.eventCardDone,
      )}
      {...(isDraft ? { "data-draft-card": "" } : {})}
      {...(isDraft || selected ? { "data-open-card": "" } : {})}
      {...(showTimeSeparate ? { "data-roomy": "" } : {})}
      {...(height >= TWO_LINE_TITLE_HEIGHT ? { "data-tall": "" } : {})}
      {...((layout?.laneCount ?? 1) > 2 ? { "data-crowded": "" } : {})}
      {...(dotOnly
        ? {
            "aria-label": `${page.title || t("common.untitled", "Untitled")} — ${timeStr}${repeats ? ` — ${t("calendar.repeat.repeats", "Repeats")}` : ""}`,
          }
        : {})}
      style={{
        // One pixel of air above and below, so back-to-back blocks stay apart.
        // A block with barely room for its title keeps its true height.
        top: dotOnly || tight ? top : top + 1,
        height: dotOnly || tight ? height : height - 2,
        opacity: isDragging ? 0.3 : 1,
        // The block is painted in the event's own colour (see `.eventCard`).
        ["--event-color" as string]: accentColor,
        ...getEventLaneInsets(layout, !!compact),
        ...(phoneWeek && !dotOnly
          ? { padding: tight ? "0 6px" : "2px 6px" }
          : {}),
      }}
      {...listeners}
      {...attributes}
      onPointerDown={(e) => {
        // A browser may move a finger's click onto the nearest thing to tap, so
        // it can land a little away from where the finger went down.
        const slop = e.pointerType === "mouse" ? 5 : 15;
        pointerStartRef.current = { x: e.clientX, y: e.clientY, slop };
      }}
      onTouchStart={(e) => {
        stopFling();
        const scroller =
          e.touches.length === 1 ? findScroller(e.currentTarget) : null;
        panRef.current = scroller
          ? { scroller, lastY: e.touches[0].clientY, lastT: e.timeStamp, velocity: 0 }
          : null;
        // Held a little long, a tap on the tick is still a tick, not a drag.
        // Scrolling that starts there goes through like anywhere on the card.
        if ((e.target as Element).closest("[data-tap-tick]")) return;
        listeners?.onTouchStart?.(e as any);
      }}
      onTouchMove={(e) => {
        const pan = panRef.current;
        // A second finger belongs to the timeline's zoom gesture, and once the
        // drag has armed the card follows the finger instead of scrolling.
        if (!pan || draggingRef.current || e.touches.length !== 1) {
          panRef.current = null;
          return;
        }
        const y = e.touches[0].clientY;
        const dt = e.timeStamp - pan.lastT;
        pan.scroller.scrollTop += pan.lastY - y;
        if (dt > 0) pan.velocity = (pan.lastY - y) / dt;
        pan.lastY = y;
        pan.lastT = e.timeStamp;
      }}
      onTouchEnd={() => {
        const pan = panRef.current;
        panRef.current = null;
        if (!pan || draggingRef.current || Math.abs(pan.velocity) < 0.05) return;
        let velocity = pan.velocity;
        let last = performance.now();
        const step = (now: number) => {
          const dt = now - last;
          last = now;
          velocity *= Math.pow(0.94, dt / 16);
          if (Math.abs(velocity) < 0.02) return stopFling();
          pan.scroller.scrollTop += velocity * dt;
          flingRef.current = requestAnimationFrame(step);
        };
        flingRef.current = requestAnimationFrame(step);
      }}
      onTouchCancel={() => {
        panRef.current = null;
      }}
      onClick={(e) => {
        if (!pointerStartRef.current) return;
        const dx = e.clientX - pointerStartRef.current.x;
        const dy = e.clientY - pointerStartRef.current.y;
        const { slop } = pointerStartRef.current;
        if (Math.abs(dx) < slop && Math.abs(dy) < slop) {
          const card = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onEventClick(page.id, card);
        }
        pointerStartRef.current = null;
      }}
    >
      {tapBox}
      {dotOnly ? (
        showEllipsis ? <span className={style.eventEllipsis}>…</span> : null
      ) : showTimeInline && compact ? (
        <div className={style.eventInline}>
          {doneBox}
          <span className={style.eventTitle} style={{ fontSize: titleFontSize }}>
            <TitlePreview
              title={page.title}
              titleMd={page.titleMd}
              mathFontSize={titleMathSize}
            />
          </span>
          <span className={style.eventTimeInline}>
            {repeatIcon}
            {formatTime(startMin)}
          </span>
        </div>
      ) : (
        <>
          <div className={style.eventTitleRow}>
            {doneBox}
            {/* With a time line below, the mark sits there and leaves the
                title the whole width. */}
            {!showTimeSeparate && taskIcon}
            <span
              className={style.eventTitle}
              style={titleFontSize ? { fontSize: titleFontSize } : undefined}
            >
              <TitlePreview
                title={page.title}
                titleMd={page.titleMd}
                mathFontSize={titleMathSize}
              />
            </span>
          </div>
          {showTimeSeparate && (
            <div
              className={style.eventTime}
              style={phoneWeek ? { fontSize: "0.6rem" } : undefined}
            >
              {taskIcon}
              {timeParts.length > 0 ? (
                <>
                  <span className={style.eventTimeStart}>
                    {repeatIcon}
                    <span>{timeParts[0]}</span>
                  </span>
                  {timeParts.slice(1).map((part, i) => (
                    <span key={i}>{part}</span>
                  ))}
                </>
              ) : (
                <>
                  {repeatIcon}
                  {timeStr}
                </>
              )}
              {parentTitle ? ` · ${parentTitle}` : null}
            </div>
          )}
          {showPath && <PathBreadcrumb path={page.path!} compact={phoneWeek} />}
        </>
      )}
      {/* A handle taller than the card would swallow the tap target, so it
          tracks the card height and disappears once only a dot is left. The
          piece before midnight ends at the day's edge, not the event's end, so
          only the last piece can be resized. */}
      {!dotOnly && !continuesAfter && !edgeHandles && (
        <div
          className={style.resizeHandle}
          style={
            tight ? { height: Math.max(4, Math.round(height / 3)) } : undefined
          }
          onPointerDown={(e) => {
            e.stopPropagation();
            onResizeStart(page.id, e, day, "end");
          }}
          // A press fires more than pointerdown (handled above): touchstart on
          // touch, mousedown with a mouse. Either one bubbling to the card trips
          // dnd-kit, moving the event while it resizes.
          onTouchStart={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        />
      )}
    </div>
  );

  // The handles stand on the card's edges, half outside it, so they are its
  // neighbours rather than its children: the card clips what it holds. The
  // piece of an event at midnight has no handle on the cut side.
  const handles =
    edgeHandles && !isDragging ? (
      <div
        className={style.edgeHandles}
        style={{
          top,
          height,
          ["--event-color" as string]: accentColor,
          ["--handle-reach" as string]: `${Math.min(14, height / 2)}px`,
          ...getEventLaneInsets(layout, !!compact),
        }}
        aria-hidden
      >
        {(["start", "end"] as const).map((edge) =>
          (edge === "start" ? continuesBefore : continuesAfter) ? null : (
            <div
              key={edge}
              className={style.edgeHandle}
              data-edge={edge}
              // A sideways start here must not open the sidebar.
              data-drawer-swipe="off"
              onPointerDown={(e) => onResizeStart(page.id, e, day, edge)}
              // Keep the press from the day swipe and the long-press create.
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            />
          ),
        )}
      </div>
    ) : null;

  if (isDraft || !onDuplicate || !onDelete) {
    return (
      <>
        {card}
        {handles}
      </>
    );
  }

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            onSelect={() => {
              const rect = cardRef.current?.getBoundingClientRect();
              if (rect) onEventClick(page.id, rect);
            }}
          >
            <Pencil />
            {t("common.edit", "Edit")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onDuplicate(page.id)}>
            <Copy />
            {t("calendar.duplicateEvent", "Duplicate page")}
          </ContextMenuItem>
          {isTask && onToggleDone && (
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
      {handles}
    </>
  );
}

/** Marks a task on a phone, where its card is too small for a tick box. */
export function TaskIcon({
  done,
  size = 10,
}: {
  done: boolean;
  size?: number;
}) {
  const { t } = useTranslation();
  return (
    <ListTodo
      size={size}
      className={style.eventMetaIcon}
      role="img"
      aria-label={
        done
          ? t("calendar.undo.markedDone", "Task marked done")
          : t("calendar.task", "Task")
      }
    />
  );
}

/**
 * A task's tick box. With `onToggle` it is a checkbox of its own inside the
 * card: its press must not reach the card, where it would start a move-drag
 * or open the preview. Without it the box only shows the state.
 *
 * `touch` is the phone's: the button is the start of the card, at least 44px
 * of it, with a larger box in the middle.
 *
 * The fill and the tick are always in the box, so ticking has something to
 * move: the fill comes in and the tick draws itself. How it moves is set per
 * look in the stylesheet.
 */
export function DoneBox({
  done,
  label,
  onToggle,
  touch = false,
}: {
  done: boolean;
  label: string;
  onToggle?: () => void;
  touch?: boolean;
}) {
  // The ring and the bounce answer the tap that ticked the box. A box that
  // comes on screen already ticked stays still.
  const [tapped, setTapped] = useState(false);
  const mark = (
    <>
      <span className={style.tickFill} />
      <svg className={style.tickMark} viewBox="0 0 24 24" aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </>
  );
  if (!onToggle) {
    return (
      <span
        className={clsx(style.doneBox, done && style.doneBoxChecked)}
        aria-hidden
      >
        {mark}
      </span>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      title={label}
      {...(touch ? { "data-tap-tick": "" } : {})}
      className={
        touch
          ? clsx(style.tapTick, tapped && done && style.tickTapped)
          : clsx(style.doneBox, done && style.doneBoxChecked)
      }
      onPointerDown={(e) => e.stopPropagation()}
      // A phone card scrolls the day itself, so it has to see the touch.
      onTouchStart={touch ? undefined : (e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      // Space and Enter press the box; on the card they would pick it up.
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        setTapped(!done);
        onToggle();
      }}
    >
      {touch ? (
        <span className={clsx(style.tapBox, done && style.tapBoxChecked)}>
          <span className={style.tickRing} />
          {mark}
        </span>
      ) : (
        mark
      )}
    </button>
  );
}

function findScroller(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight) continue;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return el;
  }
  return null;
}

function PathBreadcrumb({
  path,
  compact,
}: {
  path: { id: string; title: string }[];
  compact?: boolean;
}) {
  const collapsed = path.length > 2;
  const Chevron = i18next.dir() === "rtl" ? ChevronLeft : ChevronRight;

  return (
    <div
      className={style.eventPath}
      style={compact ? { fontSize: "0.55rem" } : undefined}
    >
      {collapsed ? (
        <>
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "5rem",
            }}
          >
            {path[0].title}
          </span>
          <Chevron size={8} style={{ flexShrink: 0, opacity: 0.5 }} />
          <span style={{ flexShrink: 0 }}>…</span>
          <Chevron size={8} style={{ flexShrink: 0, opacity: 0.5 }} />
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "5rem",
            }}
          >
            {path[path.length - 1].title}
          </span>
        </>
      ) : (
        path.map((segment, i) => (
          <span
            key={segment.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              minWidth: 0,
            }}
          >
            {i > 0 && (
              <Chevron size={8} style={{ flexShrink: 0, opacity: 0.5 }} />
            )}
            <span
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                maxWidth: "7rem",
              }}
            >
              {segment.title}
            </span>
          </span>
        ))
      )}
    </div>
  );
}
