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

/** Whether this device's own store has the Tasfer app. */
export function hasStoreApp(target: InstallTarget): boolean {
  return target === "ios" || (target === "android" && GOOGLE_PLAY_LIVE);
}
