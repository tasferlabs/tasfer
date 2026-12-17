/**
 * A touch selection handle held past the bottom of the canvas while the text
 * scrolls under it keeps the finger's column. Past the canvas a hit-test
 * answers "the end of the last line in view" whatever `x` is, and the handle
 * used to jump between that and the finger's column from frame to frame.
 */
import { notifyFontsChanged } from "../fonts";
import { loadPage } from "../serlization/loadPage";
import type { EditorState, ViewportState } from "../state-types";
import { createInitialState } from "../state-utils";
import { getEditorStyles } from "../styles";
import { hitTestAllRegions } from "./blockRegions";
import { createChromeRegionRegistry } from "./chromeRegions";
import { handleEvents } from "./events";
import { getTouchSelectionHandlePositions } from "./eventUtils";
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

const LINE = "abcdefghijklmnopqrstuvwxyz";
const LINES = 40;

describe("selection handle held past the bottom of a scrolling canvas", () => {
  it("keeps the finger's column on every frame", () => {
    const base = createInitialState(
      loadPage(Array.from({ length: LINES }, () => LINE).join("\n\n")),
    );
    let viewport: ViewportState = {
      width: 800,
      height: 200,
      scrollY: 0,
      documentHeight: 4000,
    };
    const updateViewport = (patch: Partial<ViewportState>) => {
      viewport = { ...viewport, ...patch };
    };
    const focus = { blockIndex: 0, textIndex: 20 };
    const start: EditorState = {
      ...base,
      document: {
        ...base.document,
        selection: {
          anchor: { blockIndex: 0, textIndex: 2 },
          focus,
          isForward: true,
          isCollapsed: false,
          lastUpdate: 0,
        },
        cursor: { position: focus, lastUpdate: 0 },
      },
    };
    const session = createInteractionSession(createChromeRegionRegistry());
    const ctx = (state: EditorState) =>
      ({
        state,
        viewport,
        documentHeight: viewport.documentHeight,
        session,
        updateViewport,
      }) as never;
    const handle = getTouchSelectionHandlePositions(start, viewport)!.focus!;
    const grab = { x: handle.x, y: handle.y + handle.height / 2 };
    const claim = hitTestAllRegions(grab, "touch", ctx(start));
    let state = (
      beginRegionInteraction(claim!, grab, "touch", ctx(start)) as {
        state: EditorState;
      }
    ).state;

    // Ten letters left of where it was grabbed, 30px below the canvas.
    const finger = { x: grab.x - 100, y: viewport.height + 30 };
    state = routeCapturedMove(finger, ctx(state))!.state;
    const columns = [state.document.selection!.focus.textIndex];
    const lines = new Set<number>();
    for (let frame = 0; frame < 40; frame++) {
      state = handleEvents(
        state,
        viewport,
        {
          start: 0,
          end: LINES * 2 - 2,
          startY: getEditorStyles(state).canvas.paddingTop - viewport.scrollY,
          scrollY: viewport.scrollY,
        },
        [],
        viewport.documentHeight,
        { left: 0, top: 0 },
        session,
        updateViewport,
      ).state;
      const at = state.document.selection!.focus;
      // The blank lines between paragraphs have one column only.
      if (at.blockIndex % 2 === 0) columns.push(at.textIndex);
      lines.add(at.blockIndex);
    }

    expect(viewport.scrollY).toBeGreaterThan(0);
    expect(lines.size).toBeGreaterThan(3);
    expect(new Set(columns)).toEqual(new Set([10]));
  });
});
