import { detectDeviceType } from "@/platform";
import { GOOGLE_PLAY_LIVE } from "./storeLinks";

/**
 * The one web-install path relevant to this client, so the install dialog shows
 * a single set of instructions instead of every platform's:
 *  - "ios" / "android" — phones and tablets (Add to Home Screen steps)
 *  - "safari" / "chromium" — desktop browsers that can install the PWA
 *  - "none" — desktop browsers without PWA install (e.g. Firefox)
 */
export type InstallTarget =
  | "ios"
  | "android"
  | "safari"
  | "chromium"
  | "none";

export function detectInstallTarget(): InstallTarget {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const deviceType = detectDeviceType();
  if (deviceType === "phone" || deviceType === "tablet") {
    // iPadOS reports a "Macintosh" UA; detectDeviceType already classified it
    // as a tablet by touch support, so any Apple UA here means iOS/iPadOS.
    return /iPad|iPhone|iPod|Macintosh/i.test(ua) ? "ios" : "android";
  }
  // Every Chromium-based desktop browser carries "Chrome/"; Safari does not.
  if (/Chrome\//.test(ua)) return "chromium";
  if (/Safari\//.test(ua)) return "safari";
  return "none";
}

/** How to reach "Add to Home Screen" in the Safari this page runs in. */
export interface SafariShareSteps {
  /**
   * The button that hides Share in Safari's default iPhone layout: the page
   * menu inside the address field (27 and later) or the three dots beside it
   * (26). Null when Share has a button of its own. The page cannot tell which
   * layout someone picked in Settings, so the steps also say what to do when
   * Share is already in view.
   */
  menu: "page" | "more" | null;
  /** The share sheet folds its list of actions behind "View More" (26+). */
  viewMore: boolean;
}

/**
 * Read from Safari's own version: since 26 the iOS version in the user agent
 * is frozen at 18. Other iOS browsers carry no `Version/` and get the plain
 * steps.
 */
export function safariShareSteps(
  ua: string,
  isPhone: boolean,
): SafariShareSteps {
  const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  const viewMore = version >= 26;
  if (!viewMore || !isPhone) return { menu: null, viewMore };
  return { menu: version >= 27 ? "page" : "more", viewMore };
}

/** Whether this device's own store has the Tasfer app. */
export function hasStoreApp(target: InstallTarget): boolean {
  return target === "ios" || (target === "android" && GOOGLE_PLAY_LIVE);
}
