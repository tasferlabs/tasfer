import { useMemo } from "react";
import { useGetCalendarPages } from "../../api/pages.api";
import { buildDayDots, type DayDots } from "./dayDots";
import { wallMsToInstantMs } from "./utils";

/**
 * What is on each day of a month's `weeks`, by day (see `dayKey`). The last
 * month's stays while the next one is read, so no day they share blinks.
 */
export function useDayDots(weeks: readonly Date[][]): Map<string, DayDots> {
  const first = weeks[0][0];
  const last = weeks[weeks.length - 1][6];
  const start = new Date(
    first.getFullYear(),
    first.getMonth(),
    first.getDate(),
  );
  const end = new Date(
    last.getFullYear(),
    last.getMonth(),
    last.getDate() + 1,
  );
  const { data } = useGetCalendarPages(
    wallMsToInstantMs(start.getTime()),
    wallMsToInstantMs(end.getTime()),
    { keepPrevious: true },
  );
  return useMemo(() => buildDayDots(data ?? []), [data]);
}
