import { useEffect, useState } from "react";

/** The strip an open folding phone bends along, in px from the window's left. */
export interface Fold {
  readonly left: number;
  readonly right: number;
}

/**
 * Where the window folds, or null when nothing folds it from top to bottom.
 * The iOS app publishes it for an open iPhone Duo (see `publishFold` in
 * TasferViewController.swift); every other host leaves it unset.
 */
export function readFold(): Fold | null {
  const root = document.documentElement.style;
  const left = parseFloat(root.getPropertyValue("--fold-left"));
  const right = parseFloat(root.getPropertyValue("--fold-right"));
  return Number.isFinite(left) && Number.isFinite(right)
    ? { left, right }
    : null;
}

/** Calls `onChange` when the phone is opened, closed or turned. */
export function subscribeToFold(onChange: () => void): () => void {
  window.addEventListener("foldchange", onChange);
  return () => window.removeEventListener("foldchange", onChange);
}

export function useFold(): Fold | null {
  const [fold, setFold] = useState<Fold | null>(readFold);
  useEffect(() => {
    const read = () =>
      setFold((prev) => {
        const next = readFold();
        return prev?.left === next?.left && prev?.right === next?.right
          ? prev
          : next;
      });
    read();
    return subscribeToFold(read);
  }, []);
  return fold;
}
