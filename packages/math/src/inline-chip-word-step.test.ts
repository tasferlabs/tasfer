/**
 * Word steps beside an inline formula. The formula is one placeholder character
 * in the text, so the word walk has to be told it is a word: a move stops on
 * each side of it, and a word delete never takes it along.
 */
import { resolveStructuredInlineMathRuns } from "./inline-structured";
import { mathExtension } from "./math-extension";
import { createMarkRegistry, createNodeRegistry } from "@tasfer/editor";
import {
  deleteWordBackward,
  deleteWordForward,
  moveToNextWord,
  moveToPreviousWord,
} from "@tasfer/editor/actions/actions";
import type { TextualBlock } from "@tasfer/editor/nodes/TextNode";
import { baseSchema } from "@tasfer/editor/schema";
import { moveCursorToPosition } from "@tasfer/editor/selection";
import { loadPage } from "@tasfer/editor/serlization/loadPage";
import type { EditorState } from "@tasfer/editor/state-types";
import { createInitialState } from "@tasfer/editor/state-utils";
import { getVisibleTextFromRuns } from "@tasfer/editor/sync/char-runs";
import { createCRDTbinding } from "@tasfer/editor/sync/sync";
import { describe, expect, it } from "vitest";

const schema = baseSchema.use(mathExtension());

/** `aa $x+y$ bb`: "aa " is 0–3, the formula 3–4, " bb" 4–7. */
function at(textIndex: number): EditorState {
  const state = createInitialState(loadPage("aa $x+y$ bb", schema.data), {
    schema: schema.data,
    nodes: createNodeRegistry(schema.nodes),
    marks: createMarkRegistry(schema.marks),
    crdtBinding: createCRDTbinding("page", "word-step"),
  });
  return moveCursorToPosition(state, 0, textIndex);
}

const caret = (state: EditorState) => state.document.cursor?.position.textIndex;

function shape(state: EditorState) {
  const block = state.document.page.blocks[0] as TextualBlock;
  return {
    length: getVisibleTextFromRuns(block.charRuns).length,
    formulas: resolveStructuredInlineMathRuns(block).length,
  };
}

describe("word steps beside an inline formula", () => {
  it("moves over the word, then the formula, then the next word", () => {
    expect(caret(moveToPreviousWord(at(7)))).toBe(5);
    expect(caret(moveToPreviousWord(at(5)))).toBe(3);
    expect(caret(moveToPreviousWord(at(3)))).toBe(0);

    expect(caret(moveToNextWord(at(0)))).toBe(2);
    expect(caret(moveToNextWord(at(2)))).toBe(4);
    expect(caret(moveToNextWord(at(4)))).toBe(7);
  });

  it("deletes the space next to the formula and leaves the formula", () => {
    const back = deleteWordBackward(at(5)).state;
    expect(shape(back)).toEqual({ length: 6, formulas: 1 });
    expect(caret(back)).toBe(4);

    const forward = deleteWordForward(at(2)).state;
    expect(shape(forward)).toEqual({ length: 6, formulas: 1 });
    expect(caret(forward)).toBe(2);
  });
});
