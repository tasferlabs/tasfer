/**
 * Persistent-storage protection for the web build.
 *
 * Browser storage is "best-effort" by default: under disk pressure the
 * browser may evict this origin's IndexedDB/OPFS wholesale — and for a web
 * user that storage holds the only replica of their documents, so eviction
 * is permanent data loss. `navigator.storage.persist()` upgrades the origin
 * to persistent storage, which only an explicit "clear site data" removes.
 *
 * The grant is origin-wide, so requesting it from the window protects the
 * SQLite database written by the device-node SharedWorker too.
 *
 * Electron and Capacitor store data in real files outside the browser quota
 * system; there the status is "native" and nothing is requested.
 */

import { detectAdapter } from "@/platform";

export type PersistentStorageStatus =
  | "protected"
  | "unprotected"
  | "unsupported"
  | "native";

/**
 * Window event fired after each {@link requestPersistentStorage} call with the
 * resulting status as `detail`. There is no browser event for persistence
 * changes, so surfaces that reflect the status (e.g. the sidebar storage
 * banner) listen for this instead of re-polling.
 */
export const PERSISTENT_STORAGE_STATUS_EVENT =
  "tasfer:persistent-storage-status";

function dispatchStatus(status: PersistentStorageStatus): void {
  window.dispatchEvent(
    new CustomEvent<PersistentStorageStatus>(PERSISTENT_STORAGE_STATUS_EVENT, {
      detail: status,
    }),
  );
}

/** Current protection status, without prompting the user. */
export async function getPersistentStorageStatus(): Promise<PersistentStorageStatus> {
  if (detectAdapter() !== "web") return "native";
  if (!navigator.storage?.persisted) return "unsupported";
  try {
    return (await navigator.storage.persisted()) ? "protected" : "unprotected";
  } catch {
    return "unsupported";
  }
}

/** What the browser reports for this origin, in bytes. */
export interface BrowserStorageEstimate {
  /** Everything the origin stores, the app's own cached files included. */
  usage: number;
  /** The most the browser lets the origin store. It can change over time. */
  quota: number;
}

/**
 * How much the browser says this origin uses and may use. Null in the desktop
 * and phone apps, which have no browser limit, and in browsers that do not
 * say. The browser rounds these numbers, so treat them as estimates.
 */
export async function getBrowserStorageEstimate(): Promise<BrowserStorageEstimate | null> {
  if (detectAdapter() !== "web") return null;
  if (!navigator.storage?.estimate) return null;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    if (typeof usage !== "number" || typeof quota !== "number" || quota <= 0) {
      return null;
    }
    return { usage, quota };
  } catch {
    return null;
  }
}

/**
 * Ask the browser to protect this origin's storage from eviction. Idempotent;
 * some browsers (Firefox) may show a permission prompt. Returns the resulting
 * status.
 */
export async function requestPersistentStorage(): Promise<PersistentStorageStatus> {
  const status = await (async (): Promise<PersistentStorageStatus> => {
    if (detectAdapter() !== "web") return "native";
    if (!navigator.storage?.persist) return "unsupported";
    try {
      if (await navigator.storage.persisted()) return "protected";
      return (await navigator.storage.persist()) ? "protected" : "unprotected";
    } catch {
      return "unsupported";
    }
  })();
  dispatchStatus(status);
  return status;
}
