/**
 * Pasting into a formula. A formula copied whole carries its `$` delimiters on
 * the clipboard; pasted inside another formula, only the math between them
 * belongs there.
 */

import { mathExtension } from "./math-extension";
import {
  getMathStructuredDocument,
  getStructuredMathSource,
} from "./structured";
import { createMarkRegistry, createNodeRegistry } from "@tasfer/editor";
import { insertText } from "@tasfer/editor/actions/actions";
import {
  buildClipboardPayload,
  pasteFromClipboardEvent,
} from "@tasfer/editor/actions/clipboard";
import { baseSchema } from "@tasfer/editor/schema";
import { moveCursorToPosition } from "@tasfer/editor/selection";
import { loadPage } from "@tasfer/editor/serlization/loadPage";
import type { EditorState } from "@tasfer/editor/state-types";
import { createInitialState } from "@tasfer/editor/state-utils";
import {
  type ContentTextPoint,
  updateContentSelection,
} from "@tasfer/editor/structured-selection";
import { iterateAllChars } from "@tasfer/editor/sync/char-runs";
import { applyOps } from "@tasfer/editor/sync/reducer";
import { createCRDTbinding } from "@tasfer/editor/sync/sync";
import { describe, expect, it } from "vitest";

const schema = baseSchema.use(mathExtension());

function stateOf(source: string): EditorState {
  return createInitialState(loadPage(source, schema.data), {
    schema: schema.data,
    nodes: createNodeRegistry(schema.nodes),
    marks: createMarkRegistry(schema.marks),
    crdtBinding: createCRDTbinding("page", "peer-a"),
  });
}

/** A block formula holding `source`, caret after its `offset`-th character. */
function formulaWithCaret(source: string, offset: number): EditorState {
  let state = moveCursorToPosition(stateOf("$$\n\n$$"), 0, 0);
  for (const char of source) state = insertText(state, char).state;
  const document = getMathStructuredDocument(state.document.page.blocks[0])!;
  const active = state.document.contentSelection!.focus as ContentTextPoint;
  const characters = [
    ...iterateAllChars([
      ...(document.nodes[active.nodeId].textFields[active.field] ?? []),
    ]),
  ].filter((entry) => !entry.deleted);
  const point: ContentTextPoint = {
    ...active,
    afterCharId: characters[offset - 1]?.id ?? null,
  };
  return updateContentSelection(state, {
    anchor: point,
    focus: point,
    lastUpdate: 0,
  });
}

/** `state` with the flat range `[from, to)` of block `blockIndex` selected. */
function selectFlat(
  state: EditorState,
  blockIndex: number,
  from: number,
  to: number,
): EditorState {
  return {
    ...state,
    document: {
      ...state.document,
      cursor: { position: { blockIndex, textIndex: to }, lastUpdate: 0 },
      selection: {
        anchor: { blockIndex, textIndex: from },
        focus: { blockIndex, textIndex: to },
        isForward: true,
        isCollapsed: false,
        lastUpdate: 0,
      },
    },
  };
}

function paste(state: EditorState, text: string, html = "") {
  const result = pasteFromClipboardEvent(state, {} as ClipboardEvent, {
    text,
    html,
    imageFile: null,
  })!;
  return {
    source: getStructuredMathSource(result.state.document.page.blocks[0]),
    replayed: getStructuredMathSource(
      applyOps(state.document.page, result.ops, schema.data).blocks[0],
    ),
  };
}

describe("pasting into a formula", () => {
  it("drops the dollar signs of a copied inline formula", () => {
    const prose = stateOf("Area $y^2$ done");
    const payload = buildClipboardPayload(selectFlat(prose, 0, 5, 6))!;
    expect(payload.text).toBe("${y}^{2}$");

    const pasted = paste(formulaWithCaret("ab", 1), payload.text, payload.html);
    expect(pasted.source).not.toContain("$");
    expect(pasted.source).toBe("a{y}^{2}b");
    expect(pasted.replayed).toBe(pasted.source);
  });

  it("drops the dollar signs of a copied block formula", () => {
    const page = stateOf("$$\nc+d\n$$\n\ntext");
    const payload = buildClipboardPayload(selectFlat(page, 0, 0, 0))!;
    expect(payload.text).toContain("$$");

    const pasted = paste(formulaWithCaret("ab", 1), payload.text, payload.html);
    expect(pasted.source).toBe("ac+db");
    expect(pasted.replayed).toBe(pasted.source);
  });

  it("drops them for text typed that way in another app", () => {
    expect(paste(formulaWithCaret("ab", 1), "$y^2$").source).not.toContain("$");
  });

  it("types anything else as it is", () => {
    expect(paste(formulaWithCaret("ab", 1), "c+d").source).toBe("ac+db");
  });
});
