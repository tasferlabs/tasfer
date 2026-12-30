import type { CSSProperties } from "react";
import type { DayDots } from "./dayDots";
import style from "./DotRow.module.css";

/**
 * The dots under a day's number in a small month. The row takes its height on
 * an empty day too, so the numbers of a week stay on one line.
 */
export function DotRow({ dots }: { dots: DayDots | undefined }) {
  return (
    <span className={style.dots} aria-hidden>
      {dots?.colors.map((color, i) => (
        <i key={i} style={{ "--dot": color } as CSSProperties} />
      ))}
    </span>
  );
}
