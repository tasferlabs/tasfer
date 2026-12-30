/**
 * The small answer the app gives to something the person did: a vibration or a
 * short sound, whichever they picked in Settings. Ticking a task uses it today;
 * any other small moment can call `playFeedback` too.
 */

import { detectDeviceType } from "@/platform";
import { isNative, triggerHaptic } from "@/platform/bridge";

/** The sounds, from dull to bright: the order the slider in Settings has. */
export const FEEDBACK_SOUNDS = ["knock", "pop", "chime", "bell"] as const;
export type FeedbackSound = (typeof FEEDBACK_SOUNDS)[number];

/** What the person picked: silence, a vibration, or one of the sounds. */
export type FeedbackChoice = "none" | "vibration" | FeedbackSound;

const DEFAULT_SOUND: FeedbackSound = "chime";

/**
 * Kept per device, not with the person's synced preferences: a laptop in a
 * quiet office and the phone in a pocket can disagree on purpose.
 */
const CHOICE_KEY = "tasfer:feedback";

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function isSound(value: string | null): value is FeedbackSound {
  return (FEEDBACK_SOUNDS as readonly (string | null)[]).includes(value);
}

/**
 * Whether this device can answer with a vibration. Desktop Chrome also has
 * `navigator.vibrate`, where it does nothing, so a touch screen is asked for.
 * An iPad has no vibration motor, in the app or in a browser.
 */
export function canVibrate(): boolean {
  if (isNative()) {
    const tabletFromApple =
      /iPad|Macintosh/.test(navigator.userAgent) &&
      detectDeviceType() === "tablet";
    return !tabletFromApple;
  }
  return (
    typeof navigator.vibrate === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

/**
 * The choice for this device. Until one is made, a device that can vibrate
 * does, and the others play the default sound.
 */
export function readFeedbackChoice(vibrates = canVibrate()): FeedbackChoice {
  const stored = readKey(CHOICE_KEY);
  if (stored === "none" || isSound(stored)) return stored;
  return vibrates ? "vibration" : DEFAULT_SOUND;
}

export function saveFeedbackChoice(choice: FeedbackChoice): void {
  try {
    window.localStorage.setItem(CHOICE_KEY, choice);
  } catch {
    // Storage unavailable (private mode): the choice cannot be kept.
  }
}

interface Tone {
  wave: OscillatorType;
  /** Pitch in Hz. With `to`, it slides there while the tone lasts. */
  pitch: number;
  to?: number;
  /** Seconds after the sound begins. */
  at: number;
  /** How long it takes to fade out, in seconds. */
  seconds: number;
  volume: number;
}

/**
 * Each sound twice: for something done, and a lower, plainer one for the same
 * thing undone.
 */
const TONES: Record<FeedbackSound, { done: Tone[]; undone: Tone[] }> = {
  knock: {
    done: [
      { wave: "triangle", pitch: 240, to: 150, at: 0, seconds: 0.07, volume: 0.2 },
      { wave: "triangle", pitch: 280, to: 175, at: 0.12, seconds: 0.07, volume: 0.16 },
    ],
    undone: [
      { wave: "triangle", pitch: 190, to: 120, at: 0, seconds: 0.08, volume: 0.2 },
    ],
  },
  pop: {
    done: [{ wave: "sine", pitch: 300, to: 880, at: 0, seconds: 0.09, volume: 0.14 }],
    undone: [{ wave: "sine", pitch: 520, to: 220, at: 0, seconds: 0.09, volume: 0.14 }],
  },
  chime: {
    done: [
      { wave: "sine", pitch: 659.25, at: 0, seconds: 0.22, volume: 0.08 },
      { wave: "sine", pitch: 987.77, at: 0.08, seconds: 0.22, volume: 0.08 },
    ],
    undone: [{ wave: "sine", pitch: 440, at: 0, seconds: 0.22, volume: 0.08 }],
  },
  bell: {
    done: [
      { wave: "sine", pitch: 1318.5, at: 0, seconds: 0.7, volume: 0.06 },
      { wave: "sine", pitch: 3560, at: 0, seconds: 0.3, volume: 0.018 },
    ],
    undone: [
      { wave: "sine", pitch: 880, at: 0, seconds: 0.5, volume: 0.06 },
      { wave: "sine", pitch: 2376, at: 0, seconds: 0.2, volume: 0.018 },
    ],
  },
};

function playTones(tones: Tone[]): AudioContext {
  const audio = new AudioContext();
  const begin = audio.currentTime + 0.01;
  let end = begin;
  for (const { wave, pitch, to, at, seconds, volume } of tones) {
    const start = begin + at;
    const stop = start + seconds;
    end = Math.max(end, stop);
    const tone = audio.createOscillator();
    const level = audio.createGain();
    tone.type = wave;
    tone.frequency.setValueAtTime(pitch, start);
    if (to) tone.frequency.exponentialRampToValueAtTime(to, stop);
    // Eased in and out: a tone cut off at full level clicks.
    level.gain.setValueAtTime(0.0001, start);
    level.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    level.gain.exponentialRampToValueAtTime(0.0001, stop);
    tone.connect(level).connect(audio.destination);
    tone.start(start);
    tone.stop(stop);
  }
  // On a timer rather than the last tone's `ended`, which never comes if the
  // browser keeps the sound blocked.
  window.setTimeout(
    () => void audio.close().catch(() => {}),
    (end - begin) * 1000 + 500,
  );
  return audio;
}

/**
 * Play one choice, whatever the setting says: for trying it out in Settings.
 * Returns the sound's audio context, or null when nothing was played. A browser
 * that holds sound back until the finger lifts leaves it `suspended`.
 */
export function previewFeedback(
  choice: FeedbackChoice,
  moment: "done" | "undone" = "done",
): AudioContext | null {
  if (choice === "none") return null;
  if (choice === "vibration") {
    triggerHaptic(moment === "done" ? "medium" : "light");
    return null;
  }
  // Never let a missing or blocked sound get in the way of what was done.
  try {
    return playTones(TONES[choice][moment]);
  } catch (e) {
    console.debug("Feedback sound not supported:", e);
    return null;
  }
}

/**
 * Answer something small the person did (`done`), or the same thing taken back
 * (`undone`), the way they picked in Settings. Call it from the press itself,
 * not from undo and redo, and before any `await`: browsers only allow a sound
 * that comes straight from a press.
 */
export function playFeedback(moment: "done" | "undone" = "done"): void {
  previewFeedback(readFeedbackChoice(), moment);
}
