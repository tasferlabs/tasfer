/**
 * PROTOTYPE: a real system bottom sheet (iOS `UISheetPresentationController`)
 * with our own React content inside it.
 *
 * The system draws and moves the sheet: grabber, detents, the drag, the spring
 * and the dimming. The content cannot simply be handed over, because it is
 * React living in the app's one web view. So the app opens a blank window
 * (`window.open("")`), the shell puts the web view behind that window inside
 * the sheet, and React renders into the new window's document through a
 * portal. Both windows run in the same JavaScript world, so the content keeps
 * its state, its context (language, theme, toasts) and its callbacks; nothing
 * is serialized and no second copy of the app is started.
 *
 * What a caller has to know:
 * - `active` false means "no system sheet here" (browser, desktop, Android,
 *   an older iOS, or the open failed): render the web drawer as before.
 * - `active` true and `mount` null: the sheet is opening or closed; render
 *   nothing.
 * - `active` true and `mount` set: portal the content into `mount`.
 *
 * Limits of the prototype: one sheet at a time; the content must not open a
 * popover, select or dialog of its own (those would land in the main window,
 * behind the sheet); stylesheets added after the sheet opened are not copied.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { getNativeSheet, type NativeSheetBridge } from "./nativeUi";

/** The sheet's window, with its own copies of the DOM constructors. */
type SheetWindow = Window & typeof globalThis;

interface SheetTarget {
  /** Names this opening to the shell, so a late call cannot hit the next one. */
  token: string;
  win: SheetWindow;
  mount: HTMLElement;
}

/** How long to wait for the copied stylesheets before showing anyway. */
const STYLE_WAIT_MS = 400;

const FALLBACK_VIEWPORT =
  "width=device-width, initial-scale=1.0, maximum-scale=1.0, viewport-fit=cover";

/** Open the blank window the shell turns into a sheet; null when it will not. */
function openSheetWindow(): SheetWindow | null {
  let win: Window | null = null;
  try {
    win = window.open("");
    if (!win) return null;
    // Throws when the new window is not ours to write into.
    void win.document.documentElement;
    return win as SheetWindow;
  } catch {
    win?.close();
    return null;
  }
}

/** Make `to` carry exactly the attributes of `from`. */
function mirrorAttributes(from: Element, to: Element) {
  for (const name of to.getAttributeNames()) {
    if (!from.hasAttribute(name)) to.removeAttribute(name);
  }
  for (const name of from.getAttributeNames()) {
    const value = from.getAttribute(name) ?? "";
    if (to.getAttribute(name) !== value) to.setAttribute(name, value);
  }
}

/** The colour of a floating panel, as the stylesheet computes it. */
function panelColor(win: SheetWindow): string {
  const probe = win.document.createElement("div");
  probe.className = "surface-float";
  win.document.body.appendChild(probe);
  const color = win.getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

/**
 * Copy theme, language and direction (kept on `<html>`) and the platform
 * classes (on `<body>`) into the sheet's document. The body's inline style is
 * not copied: an open dialog in the main window parks scroll and pointer locks
 * there. The page background is replaced by the panel colour, which is read
 * after the copy: before it the sheet's document has no theme, and the panel
 * would come out in the light colour under dark content. Returns that colour.
 */
function mirrorRoot(win: SheetWindow): string {
  const doc = win.document;
  mirrorAttributes(document.documentElement, doc.documentElement);
  doc.body.className = document.body.className;
  const panel = panelColor(win);
  doc.documentElement.style.backgroundColor = panel;
  doc.body.style.backgroundColor = "transparent";
  return panel;
}

/** Any CSS colour as `#RRGGBB` for the shell; undefined when it cannot be read. */
function toHex(color: string): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  // A colour the canvas cannot parse leaves the old fill in place.
  const sentinel = "#010203";
  context.fillStyle = sentinel;
  context.fillStyle = color;
  if (context.fillStyle === sentinel) return undefined;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  if (a !== 255) return undefined;
  return "#" + [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("");
}

/**
 * Turn the blank window into a page that looks like the app: standards mode,
 * the same viewport, the same stylesheets, and one element to render into.
 * Resolves once the stylesheets are in (or the wait ran out).
 */
async function buildSheetDocument(
  win: SheetWindow,
  tall: boolean,
): Promise<HTMLElement> {
  const viewport =
    document
      .querySelector('meta[name="viewport"]')
      ?.getAttribute("content")
      ?.replace(/"/g, "") ?? FALLBACK_VIEWPORT;

  // A blank window is in quirks mode with no viewport; write a real page.
  win.document.open();
  win.document.write(
    `<!doctype html><html><head><meta charset="utf-8">` +
      `<meta name="viewport" content="${viewport}"></head><body></body></html>`,
  );
  win.document.close();
  const doc = win.document;

  const loading: Promise<void>[] = [];
  for (const node of document.querySelectorAll(
    'link[rel~="stylesheet"], style',
  )) {
    const copy = doc.importNode(node, true);
    if (node instanceof HTMLLinkElement) {
      // Absolute, so it does not depend on the new document's address.
      (copy as HTMLLinkElement).href = node.href;
      loading.push(
        new Promise((resolve) => {
          copy.addEventListener("load", () => resolve(), { once: true });
          copy.addEventListener("error", () => resolve(), { once: true });
        }),
      );
    }
    doc.head.appendChild(copy);
  }
  await Promise.race([
    Promise.all(loading),
    new Promise((resolve) => window.setTimeout(resolve, STYLE_WAIT_MS)),
  ]);

  // Same nesting as the web drawer: a scrolling column, then the content.
  const scroller = doc.createElement("div");
  scroller.className = "chrome-text text-foreground";
  scroller.style.cssText =
    "position:absolute;inset:0;display:flex;flex-direction:column;overflow-y:auto;" +
    // A fitted sheet is already made taller by the home-indicator inset.
    (tall ? "padding-bottom:env(safe-area-inset-bottom,0px);" : "");
  const mount = doc.createElement("div");
  mount.style.cssText =
    "display:flex;flex-direction:column;" +
    (tall ? "flex:1 1 auto;min-height:0;" : "flex:none;");
  scroller.appendChild(mount);
  doc.body.appendChild(scroller);
  return mount;
}

interface UseNativeSheetOptions {
  /** The caller wants the system sheet where there is one. */
  enabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Full height instead of as tall as the content. */
  tall?: boolean;
  /** Work is running: a swipe must not hide the sheet. */
  locked?: boolean;
}

export interface NativeSheetState {
  /** The system sheet is in charge; false: use the web drawer. */
  active: boolean;
  /** Where to portal the content while the sheet is up. */
  mount: HTMLElement | null;
}

/** Drive a system sheet from an `open` flag. See the note at the top. */
export function useNativeSheet({
  enabled,
  open,
  onOpenChange,
  tall = false,
  locked = false,
}: UseNativeSheetOptions): NativeSheetState {
  const [sheet] = useState<NativeSheetBridge | null>(() =>
    enabled ? getNativeSheet() : null,
  );
  // The shell could not do it once; stay on the web drawer from then on.
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<SheetTarget | null>(null);

  const id = useId();
  const openings = useRef(0);
  const latest = useRef({ open, onOpenChange, locked });
  useEffect(() => {
    latest.current = { open, onOpenChange, locked };
  });

  // Opening: ask the shell, open the window, dress it, then let React fill it.
  useEffect(() => {
    if (!sheet || failed || !open) return;
    const token = `${id}:${++openings.current}`;
    let cancelled = false;

    void (async () => {
      const armed = await sheet.arm({ token, tall });
      if (cancelled) {
        if (armed) void sheet.dismiss({ token });
        return;
      }
      const win = armed ? openSheetWindow() : null;
      if (!win) {
        if (armed) void sheet.dismiss({ token });
        setFailed(true);
        return;
      }
      let mount: HTMLElement | null = null;
      try {
        mount = await buildSheetDocument(win, tall);
      } catch {
        mount = null;
      }
      if (cancelled || !mount) {
        void sheet.dismiss({ token });
        win.close();
        if (!cancelled) setFailed(true);
        return;
      }
      setTarget({ token, win, mount });
    })();

    return () => {
      cancelled = true;
    };
  }, [sheet, failed, open, tall, id]);

  // The content is in the window now: measure it, show the sheet, and keep
  // the height and the theme in step until the sheet is gone.
  useLayoutEffect(() => {
    if (!sheet || !target) return;
    const { token, win, mount } = target;
    let gone = false;

    const panel = mirrorRoot(win);
    const radius = parseFloat(
      win
        .getComputedStyle(win.document.documentElement)
        .getPropertyValue("--radius-sheet"),
    );

    void sheet
      .present({
        token,
        height: mount.offsetHeight,
        locked: latest.current.locked,
        background: toHex(panel),
        cornerRadius: Number.isFinite(radius) ? radius : undefined,
      })
      .then((reason) => {
        gone = true;
        setTarget(null);
        win.close();
        if (reason === "failed") setFailed(true);
        // Gone without the app asking (a swipe): tell the owner.
        else if (latest.current.open) latest.current.onOpenChange(false);
      });

    const resize = new win.ResizeObserver(() => {
      if (!gone) void sheet.update({ token, height: mount.offsetHeight });
    });
    resize.observe(mount);

    const theme = new MutationObserver(() => {
      if (gone) return;
      // The shell paints the sheet behind the page: keep it in step too.
      const background = toHex(mirrorRoot(win));
      if (background) void sheet.update({ token, background });
    });
    theme.observe(document.documentElement, { attributes: true });
    theme.observe(document.body, { attributes: true });

    return () => {
      resize.disconnect();
      theme.disconnect();
      // Unmounted with the sheet still up: take it down.
      if (!gone) {
        gone = true;
        void sheet.dismiss({ token });
      }
    };
  }, [sheet, target]);

  // Closed by the app: slide away first; the content goes when that is done.
  useEffect(() => {
    if (sheet && target && !open) void sheet.dismiss({ token: target.token });
  }, [sheet, target, open]);

  useEffect(() => {
    if (sheet && target) void sheet.update({ token: target.token, locked });
  }, [sheet, target, locked]);

  return { active: !!sheet && !failed, mount: target?.mount ?? null };
}
