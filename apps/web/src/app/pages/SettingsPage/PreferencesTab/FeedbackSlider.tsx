import {
  type CSSProperties,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import {
  FEEDBACK_SOUNDS,
  type FeedbackChoice,
  previewFeedback,
} from "@/lib/feedback";
import styles from "./FeedbackSlider.module.css";

/** Each choice drawn as seven bars, the way it sounds or feels. */
const SHAPES: Record<FeedbackChoice, number[]> = {
  none: [2, 2, 2, 2, 2, 2, 2],
  vibration: [8, 16, 8, 16, 8, 16, 8],
  knock: [3, 20, 5, 3, 15, 4, 3],
  pop: [3, 8, 16, 20, 16, 8, 3],
  chime: [7, 12, 7, 3, 13, 20, 13],
  bell: [22, 17, 13, 10, 7, 5, 3],
};

/** How many bars a shape has on each side of its middle one. */
const REACH = 3;

/** From one bar to the next, in px. Wider, and a shape outgrows the knob. */
const BAR_GAP = 5.3;

/** How far a finger moves before it counts as sliding, in px. */
const SLIDE_START = 4;

export function useFeedbackNames(): Record<FeedbackChoice, string> {
  const { t } = useTranslation();
  return {
    none: t("settings.feedback.none", "None"),
    vibration: t("settings.feedback.vibration", "Vibration"),
    knock: t("settings.feedback.knock", "Knock"),
    pop: t("settings.feedback.pop", "Pop"),
    chime: t("settings.feedback.chime", "Chime"),
    bell: t("settings.feedback.bell", "Bell"),
  };
}

/**
 * The slider that picks a feedback choice. Each stop's sound is drawn on the
 * track; the knob slides under the bars and lights up the ones it sits on.
 * Landing on a stop plays it, and pressing the same stop plays it again.
 *
 * Without `vibrates` there is no stop for the vibration.
 */
export function FeedbackSlider({
  value,
  onChange,
  vibrates,
}: {
  value: FeedbackChoice;
  onChange: (choice: FeedbackChoice) => void;
  vibrates: boolean;
}) {
  const { t } = useTranslation();
  const names = useFeedbackNames();
  const soundLabel = t("settings.feedback.soundTitle", "Sound");

  const stops: readonly FeedbackChoice[] = vibrates
    ? ["none", "vibration", ...FEEDBACK_SOUNDS]
    : ["none", ...FEEDBACK_SOUNDS];
  const last = stops.length - 1;
  const index = Math.max(0, stops.indexOf(value));
  const percent = (stop: number) => `${(stop / last) * 100}%`;

  const railRef = useRef<HTMLDivElement>(null);
  // Bars from one stop to the next: as many as the track has room for, so the
  // shapes keep their size however wide it is.
  const [barsPerStop, setBarsPerStop] = useState(13);
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const fit = () =>
      setBarsPerStop(
        Math.max(REACH * 2 + 1, Math.round(rail.clientWidth / last / BAR_GAP)),
      );
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [last]);
  // The press in progress. `picked` follows the finger without waiting for a
  // render; `audio` is the last sound it started.
  const pressRef = useRef<{
    id: number;
    x: number;
    sliding: boolean;
    played: boolean;
    picked: number;
    audio: AudioContext | null;
  } | null>(null);
  // Goes up with every play, to start the bars' movement over.
  const [plays, setPlays] = useState(0);

  function play(choice: FeedbackChoice): AudioContext | null {
    setPlays((count) => count + 1);
    return previewFeedback(choice);
  }

  function stopAt(clientX: number): number {
    const rail = railRef.current;
    if (!rail) return index;
    const box = rail.getBoundingClientRect();
    const along = (clientX - box.left) / box.width;
    const rtl = getComputedStyle(rail).direction === "rtl";
    const stop = Math.round((rtl ? 1 - along : along) * last);
    return Math.min(last, Math.max(0, stop));
  }

  function slideTo(clientX: number) {
    const press = pressRef.current;
    if (!press) return;
    const next = stopAt(clientX);
    if (next === press.picked) return;
    press.picked = next;
    press.played = true;
    onChange(stops[next]);
    press.audio = play(stops[next]);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pressRef.current) return;
    pressRef.current = {
      id: event.pointerId,
      x: event.clientX,
      sliding: event.pointerType === "mouse",
      played: false,
      picked: index,
      audio: null,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    // A finger may be about to scroll the sheet, so it picks only once it
    // slides along the track or lifts.
    if (event.pointerType === "mouse") slideTo(event.clientX);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const press = pressRef.current;
    if (press?.id !== event.pointerId) return;
    if (Math.abs(event.clientX - press.x) > SLIDE_START) press.sliding = true;
    if (press.sliding) slideTo(event.clientX);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const press = pressRef.current;
    if (press?.id !== event.pointerId) return;
    slideTo(event.clientX);
    // Pressing the stop it is already on plays it again. So does lifting the
    // finger after a sound the browser held back while it was down.
    if (!press.played || press.audio?.state === "suspended") {
      play(stops[press.picked]);
    }
    pressRef.current = null;
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (pressRef.current?.id === event.pointerId) pressRef.current = null;
  }

  const bars = Array.from(
    { length: last * barsPerStop + 1 + REACH * 2 },
    (_, i) => {
      const along = i - REACH;
      const stop = Math.min(
        last,
        Math.max(0, Math.round(along / barsPerStop)),
      );
      const part = along - stop * barsPerStop + REACH;
      const inShape = part >= 0 && part <= REACH * 2;
      const lit = inShape && stop === index;
      return (
        <span
          // A new key restarts the movement of the bars that play.
          key={lit ? `${i}:${plays}` : i}
          className={cn(
            styles.bar,
            inShape && styles.shape,
            lit && styles.lit,
            lit && plays > 0 && styles.playing,
          )}
          style={
            {
              height: inShape ? SHAPES[stops[stop]][part] : 2,
              "--part": part,
            } as CSSProperties
          }
        />
      );
    },
  );

  // The sounds share one name, centred under them.
  const firstSound = stops.length - FEEDBACK_SOUNDS.length;

  return (
    <div
      className={styles.slider}
      data-choice={value}
      // Keeps a sideways slide from dragging the sheet it sits in.
      data-vaul-no-drag=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {/* Keyboard and screen readers use the real range input; the pointer is
          handled above, because iOS only lets a finger drag its thumb. */}
      <input
        type="range"
        className={styles.input}
        min={0}
        max={last}
        step={1}
        value={index}
        aria-label={
          vibrates
            ? t("settings.feedback.title", "Sound and vibration")
            : soundLabel
        }
        aria-valuetext={names[stops[index]]}
        onChange={(event) => {
          const choice = stops[Number(event.target.value)];
          onChange(choice);
          play(choice);
        }}
      />
      <div ref={railRef} className={styles.rail} aria-hidden>
        <div
          className={styles.knobPlace}
          style={{ insetInlineStart: percent(index) }}
        >
          <div
            key={plays}
            className={cn(styles.knob, plays > 0 && styles.playing)}
          />
        </div>
        <div
          className={styles.bars}
          style={{
            insetInline: `${(-REACH / (last * barsPerStop)) * 100}%`,
          }}
        >
          {bars}
        </div>
      </div>
      <div className={styles.names} aria-hidden>
        {stops.slice(0, firstSound).map((choice, i) => (
          <span
            key={choice}
            className={cn(styles.name, i === index && styles.current)}
            style={{ insetInlineStart: percent(i) }}
          >
            {names[choice]}
          </span>
        ))}
        <span
          className={cn(styles.name, index >= firstSound && styles.current)}
          style={{ insetInlineStart: percent((firstSound + last) / 2) }}
        >
          {soundLabel}
        </span>
      </div>
    </div>
  );
}
