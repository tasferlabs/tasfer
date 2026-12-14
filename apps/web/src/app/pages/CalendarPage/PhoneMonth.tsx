import { useState } from "react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import { countEntries, nameWithCount } from "./dayDots";
import { DotRow } from "./DotRow";
import { useDayDots } from "./useDayDots";
import {
  dayKey,
  formatDate,
  getMonthWeeks,
  isSameDay,
  narrowDayName,
} from "./utils";
import style from "./PhoneMonth.module.css";

interface PhoneMonthProps {
  id: string;
  /** The whole month, or only the week `date` is in. */
  open: boolean;
  /** A day in the month to unfold to. Folded, the month `date` is in. */
  month: Date;
  /** The day on show. */
  date: Date;
  today: Date;
  onPick: (day: Date) => void;
}

/**
 * The phone's days: one week, which unfolds in place into its month and folds
 * back. Apple draws them in a curved card; Material flat on the page with a
 * rule under them. The picked day is a grey disc, today is green type, and
 * the dots under a number are what is on that day.
 */
export function PhoneMonth({
  id,
  open,
  month,
  date,
  today,
  onPick,
}: PhoneMonthProps) {
  const { t } = useTranslation();
  // Rows only glide while the month opens or closes. Stepping to a day in
  // another week swaps the one row at once.
  const [wasOpen, setWasOpen] = useState(open);
  const [gliding, setGliding] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setGliding(true);
  }

  const inMonth = (day: Date) => day.getMonth() === month.getMonth();
  // Only the weeks the month reaches: five, at times four or six.
  const weeks = getMonthWeeks(month).filter((days) => days.some(inMonth));
  const dots = useDayDots(weeks);

  return (
    <div
      id={id}
      className={style.month}
      data-open={open || undefined}
      data-gliding={gliding || undefined}
      onTransitionEnd={(e) => {
        if (e.propertyName === "height") setGliding(false);
      }}
    >
      <div className={style.names} aria-hidden>
        {weeks[0].map((day) => (
          <span key={day.getDay()}>{narrowDayName(day)}</span>
        ))}
      </div>
      {weeks.map((days) => {
        const shown = open || days.some((day) => isSameDay(day, date));
        return (
          <div
            key={dayKey(days[0])}
            className={clsx(style.week, !shown && style.folded)}
            inert={!shown}
          >
            {days.map((day) => (
              <button
                type="button"
                key={day.getDay()}
                className={clsx(
                  style.day,
                  open && !inMonth(day) && style.outside,
                )}
                aria-label={nameWithCount(
                  t,
                  formatDate(day),
                  countEntries(dots, [day]),
                )}
                aria-pressed={isSameDay(day, date)}
                aria-current={isSameDay(day, today) ? "date" : undefined}
                onClick={() => onPick(day)}
              >
                <span className={style.number}>{day.getDate()}</span>
                <DotRow dots={dots.get(dayKey(day))} />
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
