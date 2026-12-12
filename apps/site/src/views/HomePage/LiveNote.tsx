"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Decoration,
  Doc,
  EditorTheme,
  TasferEditor,
} from "@tasfer/editor";

/* The note inside a drawn app window, as the real thing: a Tasfer editor on
   its own document, painting to canvas exactly as the app does. The page
   drives it through `LiveNoteApi` (type a line, show a caret, show someone
   else's caret); nobody can click or type into it.

   The editor is a large script, so it loads after the page, in its own chunk.
   Until it has drawn, `children` stand in for the note.

   The editor takes its sizes as numbers, not CSS. The drawn window scales with
   the page, so the note reads its font size and colours from the element it
   sits in and hands them to the editor again whenever they change. */

/** What a page can do to a live note. Blocks are named by their id. */
export interface LiveNoteApi {
  /** The note's document, to sync with another note's. */
  readonly doc: Doc;
  /** The note's blocks, top to bottom. */
  blocks(): { id: string; text: string }[];
  /** Adds an empty paragraph after `after` (at the end when left out) and
   *  returns its id. */
  addBlock(after?: string): string;
  /** Removes a block. */
  removeBlock(block: string): void;
  /** Makes the block's text read `text`, by typing or deleting at its end. */
  typeTo(block: string, text: string): void;
  /** Puts this device's own caret at the end of a block; `null` hides it. */
  caret(block: string | null): void;
  /** Shows someone else's named caret at the end of a block; `null` hides it. */
  peer(name: string, block: string | null): void;
  /** Tints a block, as when a line arrives from another device; 0 clears it. */
  flash(block: string, opacity: number): void;
}

/** The numbers and colours a note takes from the page around it. */
export interface Look {
  /** One unit of the drawn window, in px: the note's text is 16 of them. */
  u: number;
  family: string;
  text: string;
  muted: string;
  cursor: string;
  peer: string;
  peerInk: string;
  border: string;
  /** The page behind the note, and the ink that reads on it. */
  background: string;
  foreground: string;
  /** The quiet fill behind a quote, a table's active cell and the like. */
  fill: string;
  primary: string;
  primaryInk: string;
  /** Inline code: its fill and its text. */
  code: string;
  codeInk: string;
}

/** Reads the look. `ink` is a 1px canvas used to turn any CSS colour (the
 *  page's are `oklch()` and `color-mix()`) into the plain `rgb()` the editor's
 *  text painter understands. */
export function readLook(
  el: HTMLElement,
  ink: CanvasRenderingContext2D | null,
): Look {
  const css = getComputedStyle(el);
  const plain = (color: string) => {
    if (!ink) return color;
    ink.clearRect(0, 0, 1, 1);
    ink.fillStyle = "#000";
    ink.fillStyle = color;
    ink.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
  };
  const v = (name: string, fallback: string) =>
    plain(css.getPropertyValue(name).trim() || fallback);
  return {
    u: (parseFloat(css.fontSize) || 16) / 16,
    family: css.fontFamily,
    text: plain(css.color),
    muted: v("--muted-foreground", css.color),
    cursor: v("--editor-cursor", css.color),
    peer: v("--pc", css.color),
    peerInk: v("--peer-ink", "#fff"),
    border: v("--border", css.color),
    background: v("--background", "transparent"),
    foreground: v("--foreground", css.color),
    fill: v("--muted", "transparent"),
    primary: v("--primary", css.color),
    primaryInk: v("--primary-foreground", "#fff"),
    code: v("--editor-code-bg", "transparent"),
    codeInk: v("--editor-code-text", css.color),
  };
}

/** The app's note metrics (16px text on a 26px line, 12px between paragraphs),
 *  times the window's unit. */
export function themeFor(look: Look): EditorTheme {
  const u = look.u;
  const caret = Math.max(1.5, 2 * u);
  const body = {
    fontSize: 16 * u,
    lineHeight: 26 / 16,
    paddingBottom: 12 * u,
  };
  return {
    tokens: {
      text: look.text,
      heading: look.text,
      mutedForeground: look.muted,
      cursor: look.cursor,
      border: look.border,
      background: look.background,
      foreground: look.foreground,
      muted: look.fill,
      primary: look.primary,
      primaryForeground: look.primaryInk,
      selection: look.primary,
      placeholder: look.muted,
      link: look.primary,
      linkHover: look.primary,
      codeBackground: look.code,
      codeText: look.codeInk,
      remoteCursorLabelText: look.peerInk,
    },
    fonts: { families: { note: look.family }, defaultFamily: "note" },
    styles: {
      canvas: {
        paddingTop: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        paddingRight: 0,
      },
      blocks: {
        paragraph: body,
        todoList: body,
      },
      cursor: { width: caret },
      remoteCursor: {
        // 3px in the app, so the bar's rounded ends show
        caretWidth: Math.max(2, 3 * u),
        labelFontSize: 10.5 * u,
        labelPadding: 4 * u,
        labelBorderRadius: 5 * u,
        labelGap: 0,
      },
      list: {
        // the gutter before a list's text: 24 for the marker and 4 of gap
        numbered: { minWidth: 24 * u },
        todo: { checkboxSize: 16 * u, checkboxBorderRadius: 3 * u },
        indent: { size: 24 * u },
        marker: { textGap: 4 * u },
      },
    },
  };
}

export const sameLook = (a: Look, b: Look) =>
  (Object.keys(a) as (keyof Look)[]).every((k) => a[k] === b[k]);

export function LiveNote({
  markdown = "",
  peerId,
  className,
  children,
  onReady,
}: {
  /** What the note starts with: one empty line when left out. Starting text
   *  is not something a note can send to another, and a merge drops it, so a
   *  note that syncs should start empty and have its lines typed in. */
  markdown?: string;
  /** Names this copy of the note; two synced notes need different ones. */
  peerId: string;
  className?: string;
  /** Shown in the note's place until the editor has drawn. */
  children?: ReactNode;
  /** Called with the note's controls once it is up, and with `null` when it
   *  goes away. */
  onReady?: (api: LiveNoteApi | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const report = useRef(onReady);
  useEffect(() => {
    report.current = onReady;
  }, [onReady]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let gone = false;
    let teardown = () => {};

    void import("@tasfer/editor").then((tasfer) => {
      if (gone) return;
      const still = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;

      const ink = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      let look = readLook(el, ink);
      const doc = tasfer.createDoc({ markdown, peerId });
      const editor: TasferEditor = tasfer.createEditor({
        element: el,
        doc,
        editable: false,
        autoHeight: true,
        accessibilityTree: false,
        theme: themeFor(look),
      });

      const relook = (force = false) => {
        const next = readLook(el, ink);
        if (!force && sameLook(next, look)) return;
        look = next;
        editor.setTheme(themeFor(look));
        paint();
      };

      // Fonts: the editor measures text itself, so it has to be told when the
      // page's faces are in.
      const fontsIn = () => {
        if (gone) return;
        tasfer.notifyFontsLoaded();
        tasfer.notifyFontsChanged();
        relook(true);
      };
      void document.fonts.ready.then(fontsIn);
      document.fonts.addEventListener("loadingdone", fontsIn);

      // Size and colours follow the page: the window's width, and the theme.
      const sized = new ResizeObserver(() => relook());
      sized.observe(el);
      const themed = new MutationObserver(() => relook());
      themed.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"],
      });

      // Carets. An editor only draws its own caret while it has the keyboard,
      // which a picture never does, so both carets are drawn as decorations.
      let caretAt: string | null = null;
      let caretOn = true;
      let peerAt: { name: string; block: string } | null = null;
      const end = (block: string) => ({
        block,
        offset: editor.query.block({ block })?.text.length ?? 0,
      });
      function paint() {
        const own: Decoration[] =
          caretAt && caretOn
            ? [{ kind: "caret", point: end(caretAt), color: look.cursor }]
            : [];
        editor.view.setDecorations("live:caret", own);
        const other: Decoration[] = peerAt
          ? [
              {
                kind: "caret",
                point: end(peerAt.block),
                color: look.peer,
                label: { text: peerAt.name },
              },
            ]
          : [];
        editor.view.setDecorations("live:peer", other);
      }
      // Someone else's line landing moves nothing of ours, but their caret
      // rides the end of it.
      const offUpdate = doc.on("update", () => paint());
      const blink = still
        ? undefined
        : window.setInterval(() => {
            if (!caretAt) return;
            caretOn = !caretOn;
            paint();
          }, 500);
      /** A caret that just moved or typed shows solid, as a real one does. */
      const wake = () => {
        caretOn = true;
      };

      const api: LiveNoteApi = {
        doc,
        blocks: () =>
          editor.query
            .blocks({ from: "start", to: "end" })
            .map((b) => ({ id: b.id, text: b.text })),
        addBlock(after) {
          const before = new Set(api.blocks().map((b) => b.id));
          const anchor = after ?? api.blocks().at(-1)?.id;
          editor.change((c) =>
            c.insertBlock(
              { type: "paragraph" },
              anchor ? { block: anchor } : undefined,
            ),
          );
          return api.blocks().find((b) => !before.has(b.id))?.id ?? "";
        },
        removeBlock(block) {
          if (caretAt === block) caretAt = null;
          if (peerAt?.block === block) peerAt = null;
          editor.view.clearDecorations(`live:flash:${block}`);
          editor.change((c) => c.deleteBlock({ block }));
          paint();
        },
        typeTo(block, text) {
          const now = editor.query.block({ block })?.text;
          if (now === undefined || now === text) return;
          let keep = 0;
          while (keep < now.length && now[keep] === text[keep]) keep++;
          editor.change((c) => {
            if (now.length > keep) {
              c.deleteRange({
                from: { block, offset: keep },
                to: { block, offset: now.length },
              });
            }
            if (text.length > keep) {
              c.insertText(text.slice(keep), { block, offset: keep });
            }
          });
          if (caretAt === block) wake();
          paint();
        },
        caret(block) {
          if (caretAt === block) return;
          caretAt = block;
          wake();
          paint();
        },
        peer(name, block) {
          const same = peerAt
            ? peerAt.block === block && peerAt.name === name
            : block === null;
          if (same) return;
          peerAt = block ? { name, block } : null;
          paint();
        },
        flash(block, opacity) {
          const layer = `live:flash:${block}`;
          if (opacity <= 0) editor.view.clearDecorations(layer);
          else {
            editor.view.setDecorations(layer, [
              { kind: "block", block, color: look.primary, opacity },
            ]);
          }
        },
      };

      setReady(true);
      report.current?.(api);

      teardown = () => {
        report.current?.(null);
        window.clearInterval(blink);
        offUpdate();
        sized.disconnect();
        themed.disconnect();
        document.fonts.removeEventListener("loadingdone", fontsIn);
        editor.destroy();
      };
    });

    return () => {
      gone = true;
      teardown();
    };
  }, [markdown, peerId]);

  return (
    <div className={className}>
      {ready ? null : children}
      <div ref={host} className="live-note" aria-hidden="true" inert />
    </div>
  );
}
