import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getPlatform } from "@/platform";
import {
  getBrowserStorageEstimate,
  getPersistentStorageStatus,
  PERSISTENT_STORAGE_STATUS_EVENT,
  type BrowserStorageEstimate,
  type PersistentStorageStatus,
} from "@/lib/persistentStorage";

/**
 * What this device stores and what takes the room. Measured again every time
 * the screen opens: it reads the whole edit log, so it is not kept fresh in
 * the background.
 */
export function useStorageUsage() {
  return useQuery({
    queryKey: ["storage-usage"],
    queryFn: () => getPlatform().storage.usage(),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/**
 * The browser's side of storage: how much it allows and whether it promises
 * not to clear it. `status` is "native" in the desktop and phone apps, where
 * neither applies. Null until the first answer.
 */
export function useBrowserStorage(): {
  status: PersistentStorageStatus;
  estimate: BrowserStorageEstimate | null;
} | null {
  const [state, setState] = useState<{
    status: PersistentStorageStatus;
    estimate: BrowserStorageEstimate | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getPersistentStorageStatus(), getBrowserStorageEstimate()]).then(
      ([status, estimate]) => {
        if (!cancelled) setState({ status, estimate });
      },
    );
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<PersistentStorageStatus>).detail;
      setState((current) => (current ? { ...current, status } : current));
    };
    window.addEventListener(PERSISTENT_STORAGE_STATUS_EVENT, onStatus);
    return () => {
      cancelled = true;
      window.removeEventListener(PERSISTENT_STORAGE_STATUS_EVENT, onStatus);
    };
  }, []);

  return state;
}
