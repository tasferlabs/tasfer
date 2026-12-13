import { isIOS } from "@tasfer/editor/internal";

/**
 * Which family of chrome a device gets.
 *
 * - `apple`: Apple devices (iPhone, iPad, Mac). On the phone layout, round
 *   buttons float over the content. They are solid, not see-through, so they
 *   look the same on every iOS version and under every accessibility
 *   setting.
 * - `material`: everything else (Android, Windows, Linux, and browsers on
 *   them). On the phone layout, bars dock to the screen edges, search is a
 *   bar at the top, the main action is a floating action button and lists
 *   are tonal tiles.
 *
 * No control is see-through or blurred, on either look.
 *
 * The look only changes how things are drawn and, in a few places, where a
 * control sits. What a screen does, its text and its state are the same on
 * every look.
 */
export type PlatformLook = "apple" | "material";

const LOOKS: readonly PlatformLook[] = ["apple", "material"];

/** Dev-only override, so a look can be checked on any machine. */
const OVERRIDE_KEY = "tasfer:look";

function isLook(value: unknown): value is PlatformLook {
  return LOOKS.includes(value as PlatformLook);
}

/** A Mac: the desktop app or a browser on one. An iPad also says "Macintosh". */
function isMac(view: Window): boolean {
  return /Macintosh|Mac OS X/.test(view.navigator?.userAgent ?? "");
}

/**
 * The look this device should get, decided from the user agent.
 *
 * In a dev build a `?look=material` or `?look=apple` query, or the same value
 * stored under `tasfer:look`, wins, so either look can be checked on any
 * machine. `?look=auto` clears it.
 */
export function detectPlatformLook(view: Window = window): PlatformLook {
  if (import.meta.env?.DEV) {
    try {
      const asked = new URLSearchParams(view.location.search).get("look");
      if (asked === "auto") view.localStorage.removeItem(OVERRIDE_KEY);
      else if (isLook(asked)) view.localStorage.setItem(OVERRIDE_KEY, asked);
      const stored = view.localStorage.getItem(OVERRIDE_KEY);
      if (isLook(stored)) return stored;
    } catch {
      // Storage can be blocked; fall through to the device's own look.
    }
  }
  return isIOS() || isMac(view) ? "apple" : "material";
}

/**
 * Marks the page with its look, once, at startup: `<html data-look="…">`.
 * The shared styles and the `apple-phone:` / `material:` variants in `styles.css`
 * read that attribute.
 */
export function installPlatformLook(doc: Document = document): PlatformLook {
  const look = detectPlatformLook(doc.defaultView ?? window);
  doc.documentElement.dataset.look = look;
  return look;
}

/**
 * The look of the page a component is on. It never changes while the app is
 * open, so this is a plain read, not a subscription. Use it only where a
 * control moves or is swapped for another; a difference in colour, shape or
 * size belongs in CSS.
 */
export function platformLook(doc: Document = document): PlatformLook {
  const look = doc.documentElement.dataset.look;
  return isLook(look) ? look : "material";
}
