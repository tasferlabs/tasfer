/**
 * Touch selection-handle drag: the handle under the finger is the *focus* (the
 * moving end) and the opposite handle is the *anchor* (the fixed base). Dragging
 * the start handle past the end keeps the end pinned, and vice versa. This holds
 * even when the grabbed handle is the selection's anchor — onStart swaps the
 * stored endpoints so the dragged end is always the focus.
 */
import { CURSOR_DRAG_BOUNDARY } from "../action-bus";
import { getCursorDocumentCoords, selectionHandleKnobY } from "../selection";
import { loadPage } from "../serlization/loadPage";
import type { EditorState, ViewportState } from "../state-types";
import { createInitialState } from "../state-utils";
import { getEditorStyles } from "../styles";
import { hitTestAllRegions } from "./blockRegions";
import { createChromeRegionRegistry } from "./chromeRegions";
import { handleEvents } from "./events";
import {
  createInteractionSession,
  type InteractionSession,
} from "./interaction-session";
import { beginRegionInteraction, routeCapturedMove } from "./regions";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  const d = (globalThis as unknown as { document: Record<string, unknown> })
    .document;
  if (!d.body) d.body = { appendChild: () => {}, removeChild: () => {} };
});

// Short paragraphs so each block sits on its own line; vertical hit-testing
// works in jsdom even though horizontal text measurement does not.
const MD = ["# Title", "AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG"].join(
  "\n\n",
);

const viewport: ViewportState = {
  width: 800,
  height: 2000,
  scrollY: 0,
  documentHeight: 4000,
};

function blockCaretPoint(
  state: EditorState,
  blockIndex: number,
): { x: number; y: number } {
  const styles = getEditorStyles(state);
  const c = getCursorDocumentCoords(
    { blockIndex, textIndex: 0 },
    state,
    viewport,
    styles,
  )!;
  return { x: c.x + 2, y: c.y - viewport.scrollY + c.height / 2 };
}

function handleBallPoint(
  state: EditorState,
  which: "anchor" | "focus",
): { x: number; y: number } {
  const styles = getEditorStyles(state);
  const sel = state.document.selection!;
  const pos = which === "anchor" ? sel.anchor : sel.focus;
  const coords = getCursorDocumentCoords(pos, state, viewport, styles)!;
  const handleRadius = styles.selection.handles.size / 2;
  const stemHeight = styles.selection.handles.stemHeight;
  const isTop = which === "anchor" ? sel.isForward : !sel.isForward;
  const ballY = isTop
    ? coords.y - stemHeight - handleRadius
    : coords.y + coords.height + stemHeight + handleRadius;
  return { x: coords.x, y: ballY - viewport.scrollY };
}

function withForwardSelection(
  anchorBlock: number,
  focusBlock: number,
): EditorState {
  const state = createInitialState(loadPage(MD));
  return {
    ...state,
    document: {
      ...state.document,
      selection: {
        anchor: { blockIndex: anchorBlock, textIndex: 0 },
        focus: { blockIndex: focusBlock, textIndex: 0 },
        isForward: anchorBlock <= focusBlock,
        isCollapsed: false,
        lastUpdate: 0,
      },
      cursor: {
        position: { blockIndex: focusBlock, textIndex: 0 },
        lastUpdate: 0,
      },
    },
  };
}

/** Grab the named visual handle, returning the live session and post-grab state. */
function grabHandle(
  start: EditorState,
  which: "anchor" | "focus",
): { session: InteractionSession; state: EditorState } {
  const session = createInteractionSession(createChromeRegionRegistry());
  const grab = handleBallPoint(start, which);
  const claim = hitTestAllRegions(grab, "touch", {
    state: start,
    viewport,
    documentHeight: viewport.documentHeight,
    session,
    visibility: undefined,
  } as never);
  expect(claim?.region.id).toBe("selection-handle");
  expect(claim?.hit).toBe(which);

  const begin = beginRegionInteraction(claim!, grab, "touch", {
    state: start,
    viewport,
    documentHeight: viewport.documentHeight,
    session,
  } as never);
  return { session, state: (begin as { state: EditorState }).state };
}

/**
 * One captured-drag move that brings the held handle's text point to a
 * viewport point. The finger keeps the offset it grabbed the ball at (the
 * ball hangs off the line), so it lands that far from `p`.
 */
function moveHandle(
  session: InteractionSession,
  state: EditorState,
  p: { x: number; y: number },
): EditorState {
  const offset = session.handleDragGrabOffset ?? { dx: 0, dy: 0 };
  const finger = { x: p.x + offset.dx, y: p.y + offset.dy };
  const res = routeCapturedMove(finger, {
    state,
    viewport,
    documentHeight: viewport.documentHeight,
    session,
    updateViewport: undefined,
  } as never);
  return res!.state;
}

/** Grab the named visual handle and drag it through the given blocks in turn. */
function dragHandleThrough(
  start: EditorState,
  which: "anchor" | "focus",
  blocks: number[],
): EditorState {
  const { session, state } = grabHandle(start, which);
  let cur = state;
  for (const b of blocks) {
    cur = moveHandle(session, cur, blockCaretPoint(cur, b));
  }
  return cur;
}

describe("touch selection-handle drag", () => {
  it("stays on the handle's line when the ball, which hangs off it, is touched", () => {
    for (const which of ["anchor", "focus"] as const) {
      const state = withForwardSelection(2, 5);
      const { session, state: held } = grabHandle(state, which);
      const ball = handleBallPoint(state, which);

      const res = routeCapturedMove({ x: ball.x + 1, y: ball.y + 1 }, {
        state: held,
        viewport,
        documentHeight: viewport.documentHeight,
        session,
        updateViewport: undefined,
      } as never);
      expect(res!.state.document.selection!.focus.blockIndex).toBe(
        which === "anchor" ? 2 : 5,
      );
    }
  });

  it("dragging the start (anchor) handle keeps the end pinned and moves the focus", () => {
    // Forward selection: start handle is the anchor (block 2), end is focus (block 5).
    const state = withForwardSelection(2, 5);
    const after = dragHandleThrough(state, "anchor", [3]);
    const sel = after.document.selection!;

    // The end (block 5) is untouched; the dragged handle is the focus at block 3.
    expect(sel.focus.blockIndex).toBe(3);
    expect(sel.anchor.blockIndex).toBe(5);
    expect(sel.isCollapsed).toBe(false);
    // The caret tracks the dragged handle.
    expect(after.document.cursor?.position.blockIndex).toBe(3);
  });

  it("keeps the opposite end fixed when the dragged start handle crosses past it", () => {
    const state = withForwardSelection(2, 5);
    // Drag the start handle down to the end, onto it, then past it.
    const after = dragHandleThrough(state, "anchor", [3, 5, 6]);
    const sel = after.document.selection!;

    // The end (block 5) stayed fixed the whole time; the focus is now below it,
    // so the selection reads forward again (anchor 5 precedes focus 6).
    expect(sel.anchor.blockIndex).toBe(5);
    expect(sel.focus.blockIndex).toBe(6);
    expect(sel.isForward).toBe(true);
    expect(sel.isCollapsed).toBe(false);
  });

  it("dragging the end (focus) handle keeps the start pinned", () => {
    const state = withForwardSelection(2, 5);
    const after = dragHandleThrough(state, "focus", [4]);
    const sel = after.document.selection!;

    // The start (block 2) is the fixed anchor; the focus follows the finger.
    expect(sel.anchor.blockIndex).toBe(2);
    expect(sel.focus.blockIndex).toBe(4);
  });

  it("ticks a boundary haptic each time the dragged handle crosses into a new block", () => {
    const state = withForwardSelection(2, 5);
    let boundaryTicks = 0;
    state.actionBus.register(CURSOR_DRAG_BOUNDARY, () => {
      boundaryTicks += 1;
    });

    // Focus starts at block 5; dragging it through three distinct blocks crosses
    // a boundary on each move, so the host gets a tap per crossing.
    dragHandleThrough(state, "focus", [4, 3, 2]);
    expect(boundaryTicks).toBe(3);
  });

  it("does not tick a boundary haptic when the handle stays in the same block", () => {
    const state = withForwardSelection(2, 5);
    let boundaryTicks = 0;
    state.actionBus.register(CURSOR_DRAG_BOUNDARY, () => {
      boundaryTicks += 1;
    });

    // Re-landing on the focus's current block (5) moves nothing, so no tap.
    dragHandleThrough(state, "focus", [5]);
    expect(boundaryTicks).toBe(0);
  });

  it("resolves to a non-empty selection when collapsing the start onto the end", () => {
    const state = withForwardSelection(2, 5);
    const after = dragHandleThrough(state, "anchor", [5]);
    const sel = after.document.selection!;

    expect(sel.anchor.blockIndex).toBe(5);
    expect(sel.focus.blockIndex).toBe(5);
    expect(sel.isCollapsed).toBe(true);
  });
});

describe("selection-handle drag in an editor too short to leave the edge zone", () => {
  // Every point of a short editor is near an edge, so the auto-scroll tick
  // re-applies the drag on every frame. It has to land where the finger's own
  // move did, or the handle jumps between the two.
  it("holds the handle on its line on the frames between finger moves", () => {
    const start = withForwardSelection(2, 4);
    const { session, state: held } = grabHandle(start, "focus");
    const line = getCursorDocumentCoords(
      { blockIndex: 4, textIndex: 0 },
      held,
      viewport,
      getEditorStyles(held),
    )!;
    // Just past the block's bottom: off the line, not yet a line away.
    const next = getCursorDocumentCoords(
      { blockIndex: 5, textIndex: 0 },
      held,
      viewport,
      getEditorStyles(held),
    )!;
    const offset = session.handleDragGrabOffset!;
    const slop = Math.max(line.height / 2, 12);
    const rowY = line.y + line.height + slop - 1;
    const finger = { x: line.x + 2 + offset.dx, y: rowY + offset.dy };
    const short = { ...viewport, height: Math.ceil(finger.y) + 10 };

    const moved = routeCapturedMove(finger, {
      state: held,
      viewport: short,
      documentHeight: short.height,
      session,
      updateViewport: undefined,
    } as never)!.state;
    expect(rowY).toBeGreaterThan(next.y);
    expect(session.autoScroll.isActive).toBe(true);
    expect(moved.document.selection!.focus.blockIndex).toBe(4);

    const ticked = handleEvents(
      moved,
      short,
      { start: 0, end: 7, startY: getEditorStyles(moved).canvas.paddingTop },
      [],
      short.height,
      { left: 0, top: 0 },
      session,
    ).state;
    expect(ticked.document.selection!.focus).toEqual(
      moved.document.selection!.focus,
    );
  });
});

describe("selection-handle knob near the canvas edge", () => {
  const handles = { size: 12, stemHeight: 8 };
  const knobY = (y: number, isTop: boolean) =>
    selectionHandleKnobY({ y, height: 20, isTop }, handles, 200);

  it("stands a full stem off a line with room around it", () => {
    expect(knobY(100, true)).toBe(86);
    expect(knobY(100, false)).toBe(134);
  });

  it("slides toward the line so the whole knob stays on the canvas", () => {
    // 14px above the first line, 14px below the last one.
    expect(knobY(14, true) - 6).toBeGreaterThanOrEqual(0);
    expect(knobY(166, false) + 6).toBeLessThanOrEqual(200);
  });

  it("leaves with a line scrolled past the edge", () => {
    expect(knobY(-40, true)).toBe(-40);
    expect(knobY(230, false)).toBe(250);
  });
});
