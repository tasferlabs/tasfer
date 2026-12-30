/**
 * A touch selection handle dragged below the last line, or above the first,
 * stays on that line and keeps following the finger sideways, instead of
 * jumping to the end or the start of the text — on the finger's own moves and on the edge auto-scroll frames alike.
 */
import { notifyFontsChanged } from "../fonts";
import { getCursorDocumentCoords } from "../selection";
import { loadPage } from "../serlization/loadPage";
import type { EditorState, ViewportState } from "../state-types";
import { createInitialState } from "../state-utils";
import { getEditorStyles } from "../styles";
import { hitTestAllRegions } from "./blockRegions";
import { createChromeRegionRegistry } from "./chromeRegions";
import { handleEvents } from "./events";
import { createInteractionSession } from "./interaction-session";
import { beginRegionInteraction, routeCapturedMove } from "./regions";
import { beforeAll, describe, expect, it } from "vitest";

// Every character is 10px wide, so a column is an exact x.
beforeAll(() => {
  const d = (globalThis as unknown as { document: Record<string, unknown> })
    .document;
  d.body ??= { appendChild: () => {}, removeChild: () => {} };
  d.createElement = () => ({
    getContext: () => ({
      measureText: (text: string) => ({ width: text.length * 10 }),
    }),
    style: {},
    setAttribute: () => {},
    appendChild: () => {},
  });
  notifyFontsChanged();
});

const viewport: ViewportState = {
  width: 800,
  height: 300,
  scrollY: 0,
  documentHeight: 300,
};

// The blank line between the two paragraphs is a block of its own.
const LAST = 2;

function caret(state: EditorState, blockIndex: number, textIndex: number) {
  return getCursorDocumentCoords({ blockIndex, textIndex }, state, viewport)!;
}

/** Select from `anchor` to `focus`, and take hold of the handle at `focus`. */
function holdEnd(
  focus: { blockIndex: number; textIndex: number },
  anchor = { blockIndex: 0, textIndex: 0 },
) {
  const base = createInitialState(loadPage("first line\n\nchili con carne"));
  const start: EditorState = {
    ...base,
    document: {
      ...base.document,
      selection: {
        anchor,
        focus,
        isForward: anchor.blockIndex <= focus.blockIndex,
        isCollapsed: false,
        lastUpdate: 0,
      },
      cursor: { position: focus, lastUpdate: 0 },
    },
  };
  const session = createInteractionSession(createChromeRegionRegistry());
  const at = caret(start, focus.blockIndex, focus.textIndex);
  const grab = { x: at.x, y: at.y + at.height / 2 };
  const ctx = { viewport, documentHeight: viewport.documentHeight, session };
  const claim = hitTestAllRegions(grab, "touch", {
    ...ctx,
    state: start,
  } as never);
  expect(claim?.hit).toBe("focus");
  const held = (
    beginRegionInteraction(claim!, grab, "touch", {
      ...ctx,
      state: start,
    } as never) as { state: EditorState }
  ).state;

  /** The focus after the finger moves to `p`, then after one idle frame. */
  const dragTo = (p: { x: number; y: number }) => {
    const moved = routeCapturedMove(p, { ...ctx, state: held } as never)!.state;
    const idle = handleEvents(
      moved,
      viewport,
      {
        start: 0,
        end: LAST,
        startY: getEditorStyles(moved).canvas.paddingTop,
      },
      [],
      viewport.documentHeight,
      { left: 0, top: 0 },
      session,
    ).state;
    return [moved, idle].map((s) => s.document.selection!.focus);
  };
  return { state: held, dragTo };
}

describe("selection handle dragged past the first or last line", () => {
  it("follows the finger along the last line, however far below it is", () => {
    const { state, dragTo } = holdEnd({ blockIndex: LAST, textIndex: 15 });
    const x = caret(state, LAST, 6).x;
    const onSix = { blockIndex: LAST, textIndex: 6 };
    for (const y of [viewport.height - 100, viewport.height - 5, 600]) {
      expect(dragTo({ x, y })).toEqual([onSix, onSix]);
    }
  });

  it("reaches the last line from a line above", () => {
    const { state, dragTo } = holdEnd({ blockIndex: 0, textIndex: 10 });
    const x = caret(state, LAST, 6).x;
    const onSix = { blockIndex: LAST, textIndex: 6 };
    expect(dragTo({ x, y: viewport.height - 5 })).toEqual([onSix, onSix]);
  });

  it("follows the finger along the first line, however far above it is", () => {
    const { state, dragTo } = holdEnd(
      { blockIndex: 0, textIndex: 8 },
      { blockIndex: LAST, textIndex: 15 },
    );
    const x = caret(state, 0, 3).x;
    const onThree = { blockIndex: 0, textIndex: 3 };
    for (const y of [-2, -40, -400]) {
      expect(dragTo({ x, y })).toEqual([onThree, onThree]);
    }
  });

  it("takes the rest of the text once the finger is past its last letter", () => {
    const { state, dragTo } = holdEnd({ blockIndex: LAST, textIndex: 6 });
    const x = caret(state, LAST, 15).x + 40;
    const end = { blockIndex: LAST, textIndex: 15 };
    expect(dragTo({ x, y: viewport.height - 5 })).toEqual([end, end]);
  });
});
