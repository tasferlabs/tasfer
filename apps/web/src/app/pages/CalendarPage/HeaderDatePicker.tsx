import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { DateTime } from "luxon";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { YearPicker } from "@/components/datetimepickers/YearPicker";
import { getWeekStart } from "@/lib/dateTimePreferences";
import {
  dayKey,
  formatDate,
  formatDateShort,
  formatMonthYear,
  formatWeekRange,
  getMonthWeeks,
  getWeekNumber,
  isSameDay,
} from "./utils";
import useResponsive from "../../hooks/useResponsive";
import { countEntries, nameWithCount } from "./dayDots";
import { DotRow } from "./DotRow";
import { useDayDots } from "./useDayDots";
import style from "./HeaderDatePicker.module.css";

/** How many years the year list reaches, each way from the month on show. */
const YEAR_REACH = 100;

const startOfMonth = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), 1);

const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

/** The same day of another month, or that month's last day when it is shorter. */
const addMonths = (date: Date, months: number) =>
  DateTime.fromJSDate(date).plus({ months }).toJSDate();

/** What one press picks: the day or the whole week, as the view shows. */
type Unit = "day" | "week";

interface PickerProps {
  unit: Unit;
  /** The day on show, or a day in the week on show. */
  date: Date;
  today: Date;
  showWeekNumbers: boolean;
  /**
   * Called with the picked day. For a week that is its day on the same weekday
   * as `date`.
   */
  onSelect: (date: Date) => void;
}

/**
 * The calendar's date, as a button that opens a month to jump from: one press
 * picks a day or a whole week and closes it.
 */
export function HeaderDatePicker({
  className,
  ...props
}: PickerProps & { className?: string }) {
  const [open, setOpen] = useState(false);
  // The whole date no longer fits beside the view switcher and the sidebar.
  const narrow = useResponsive("(max-width: 1100px)");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={clsx(className, style.trigger)}>
          <span className={style.triggerDate}>
            {props.unit === "week"
              ? formatWeekRange(props.date)
              : narrow
                ? formatDateShort(props.date)
                : formatDate(props.date)}
          </span>
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      {/* Mounted per opening, so it always starts at the date on show. */}
      <PickerContent
        {...props}
        onSelect={(picked) => {
          setOpen(false);
          props.onSelect(picked);
        }}
      />
    </Popover>
  );
}

function PickerContent(props: PickerProps) {
  const { t } = useTranslation();
  const gridRef = useRef<HTMLDivElement>(null);

  return (
    <PopoverContent
      align="start"
      sideOffset={6}
      collisionPadding={8}
      className="w-auto gap-0 p-2"
      aria-label={
        props.unit === "week"
          ? t("calendar.weekPicker", "Choose a week")
          : t("calendar.dayPicker", "Choose a day")
      }
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        gridRef.current
          ?.querySelector<HTMLButtonElement>("button[tabindex='0']")
          ?.focus();
      }}
    >
      <MonthGrid {...props} gridRef={gridRef} />
    </PopoverContent>
  );
}

function MonthGrid({
  unit,
  date,
  today,
  showWeekNumbers,
  onSelect,
  gridRef,
}: PickerProps & { gridRef: React.RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation();
  const [month, setMonth] = useState(() => startOfMonth(date));
  const [yearView, setYearView] = useState(false);
  // The day the arrow keys are on; in a week picker, a day in that week.
  const [cursor, setCursor] = useState(date);

  const weeks = getMonthWeeks(month);
  const dots = useDayDots(weeks);
  const isOnShow = (day: Date) => weeks.flat().some((d) => isSameDay(d, day));
  // Tab always lands on one choice: the cursor's, or the month's first when
  // another month is on show.
  const tabStop = isOnShow(cursor) ? cursor : month;

  const dayNames = [
    t("calendar.dayAbbr.su", "Su"),
    t("calendar.dayAbbr.mo", "Mo"),
    t("calendar.dayAbbr.tu", "Tu"),
    t("calendar.dayAbbr.we", "We"),
    t("calendar.dayAbbr.th", "Th"),
    t("calendar.dayAbbr.fr", "Fr"),
    t("calendar.dayAbbr.sa", "Sa"),
  ];
  const weekStart = getWeekStart();

  const moveTo = (next: Date) => {
    setCursor(next);
    // A day already in the grid keeps the month where it is.
    if (!isOnShow(next)) setMonth(startOfMonth(next));
    // After the render, when its button exists.
    requestAnimationFrame(() =>
      gridRef.current
        ?.querySelector<HTMLButtonElement>("button[tabindex='0']")
        ?.focus(),
    );
  };

  const handleGridKeyDown = (e: KeyboardEvent) => {
    const forward = i18next.dir() === "rtl" ? -1 : 1;
    let next: Date;
    switch (e.key) {
      case "ArrowUp":
        next = addDays(tabStop, -7);
        break;
      case "ArrowDown":
        next = addDays(tabStop, 7);
        break;
      case "ArrowLeft":
        if (unit === "week") return;
        next = addDays(tabStop, -forward);
        break;
      case "ArrowRight":
        if (unit === "week") return;
        next = addDays(tabStop, forward);
        break;
      case "PageUp":
        next = addMonths(tabStop, -1);
        break;
      case "PageDown":
        next = addMonths(tabStop, 1);
        break;
      default:
        return;
    }
    e.preventDefault();
    moveTo(next);
  };

  const stepMonth = (months: number) =>
    setMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + months, 1));

  return (
    <div
      className={style.picker}
      data-week-numbers={showWeekNumbers || undefined}
      // The calendar's one-letter shortcuts stay off while this is open.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className={style.header}>
        <button
          type="button"
          className={style.month}
          aria-expanded={yearView}
          aria-label={t("calendar.toggleYearView", "Switch year")}
          onClick={() => setYearView(!yearView)}
        >
          {formatMonthYear(month)}
          <ChevronDown aria-hidden />
        </button>
        {!yearView && (
          <div className={style.steps}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("calendar.previousMonth", "Previous month")}
              onClick={() => stepMonth(-1)}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("calendar.nextMonth", "Next month")}
              onClick={() => stepMonth(1)}
            >
              <ChevronRight className="size-4 rtl:rotate-180" />
            </Button>
          </div>
        )}
      </div>
      {yearView ? (
        <div className={style.years}>
          <YearPicker
            displayedDate={DateTime.fromJSDate(month).toISODate()!}
            setDisplayedDate={(iso) =>
              setMonth(startOfMonth(DateTime.fromISO(iso).toJSDate()))
            }
            selectedYear={String(month.getFullYear())}
            setSelectedYear={() => {}}
            setYearView={setYearView}
            timezone="local"
            minDate={`${month.getFullYear() - YEAR_REACH}-01-01`}
            maxDate={`${month.getFullYear() + YEAR_REACH}-12-31`}
          />
        </div>
      ) : (
        <div ref={gridRef} onKeyDown={handleGridKeyDown}>
          <div className={style.dayNames} aria-hidden>
            {dayNames.map((_, i) => (
              <span key={i}>{dayNames[(weekStart + i) % 7]}</span>
            ))}
          </div>
          {weeks.map((days) => {
            const number = { number: getWeekNumber(days[0]) };
            const has = (day: Date) => days.some((d) => isSameDay(d, day));
            return (
              <div key={dayKey(days[0])} className={style.row}>
                {showWeekNumbers && (
                  <span
                    className={style.number}
                    aria-label={t(
                      "calendar.weekNumber",
                      "Week {{number}}",
                      number,
                    )}
                  >
                    {number.number}
                  </span>
                )}
                {unit === "week" ? (
                  <button
                    type="button"
                    className={style.week}
                    tabIndex={has(tabStop) ? 0 : -1}
                    aria-label={nameWithCount(
                      t,
                      formatWeekRange(days[0]),
                      countEntries(dots, days),
                    )}
                    aria-pressed={has(date)}
                    aria-current={has(today) ? "date" : undefined}
                    onClick={() =>
                      onSelect(
                        days.find((day) => day.getDay() === date.getDay())!,
                      )
                    }
                  >
                    {days.map((day) => (
                      <span
                        key={day.getDay()}
                        className={clsx(
                          style.cell,
                          day.getMonth() !== month.getMonth() && style.outside,
                          isSameDay(day, today) && style.today,
                        )}
                      >
                        <span className={style.date}>{day.getDate()}</span>
                        <DotRow dots={dots.get(dayKey(day))} />
                      </span>
                    ))}
                  </button>
                ) : (
                  <div className={style.days}>
                    {days.map((day) => (
                      <button
                        type="button"
                        key={day.getDay()}
                        className={clsx(
                          style.cell,
                          style.day,
                          day.getMonth() !== month.getMonth() && style.outside,
                        )}
                        tabIndex={isSameDay(day, tabStop) ? 0 : -1}
                        aria-label={nameWithCount(
                          t,
                          formatDate(day),
                          countEntries(dots, [day]),
                        )}
                        aria-pressed={isSameDay(day, date)}
                        aria-current={isSameDay(day, today) ? "date" : undefined}
                        onClick={() => onSelect(day)}
                      >
                        <span className={style.date}>{day.getDate()}</span>
                        <DotRow dots={dots.get(dayKey(day))} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
