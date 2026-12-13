/**
 * Backspace in an empty first block. Nothing sits above it to join, and a phone
 * keyboard has no forward Delete, so Backspace is the only key that can remove
 * it. It removes the block and moves on to the block below.
 */
import { baseSchema } from "../schema";
import type { Block, Page } from "../serlization/loadPage";
import type { EditorState, ViewWindow } from "../state-types";
import { createInitialState } from "../state-utils";
import { bodyBlocksWindow } from "../view-window";
import { DELETE_BACKWARD } from "./edit-actions";
import { describe, expect, it } from "vitest";

function textBlock(
  id: string,
  orderKey: string,
  text: string,
  type = "paragraph",
): Block {
  return {
    id,
    orderKey,
    deleted: false,
    type,
    charRuns: text ? [{ peerId: id, startCounter: 0, text }] : [],
    formats: [],
  } as unknown as Block;
}

function image(id: string, orderKey: string): Block {
  return {
    id,
    orderKey,
    deleted: false,
    type: "image",
    url: "https://example.com/a.png",
  } as unknown as Block;
}

function stateAt(
  blocks: Block[],
  blockIndex: number,
  window?: ViewWindow,
): EditorState {
  const page: Page = { id: "page-1", title: "t", blocks };
  const base = createInitialState(page, { schema: baseSchema.data });
  return {
    ...base,
    view: { ...base.view, window },
    document: {
      ...base.document,
      cursor: { position: { blockIndex, textIndex: 0 }, lastUpdate: 0 },
    },
  };
}

function backspace(state: EditorState) {
  return state.actionBus.dispatchState(DELETE_BACKWARD, state);
}

function liveIds(state: EditorState): string[] {
  return state.document.page.blocks
    .filter((block) => !block.deleted)
    .map((block) => block.id);
}

describe("Backspace in an empty first block", () => {
  it("removes it and puts the caret at the start of the text below", () => {
    const state = stateAt(
      [textBlock("empty", "a0", ""), textBlock("below", "a1", "hello")],
      0,
    );

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["below"]);
    expect(result.ops.map((op) => op.op)).toEqual(["block_delete"]);
    const position = result.state.document.cursor?.position;
    expect(result.state.document.page.blocks[position!.blockIndex].id).toBe(
      "below",
    );
    expect(position!.textIndex).toBe(0);
    expect(result.state.document.selection?.isCollapsed ?? true).toBe(true);
  });

  it("removes it and selects the image below", () => {
    const state = stateAt(
      [textBlock("empty", "a0", ""), image("img", "a1")],
      0,
    );

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["img"]);
    const selection = result.state.document.selection;
    expect(selection?.isCollapsed).toBe(false);
    expect(
      result.state.document.page.blocks[selection!.anchor.blockIndex].id,
    ).toBe("img");
  });

  it("removes an empty first heading too", () => {
    const state = stateAt(
      [
        textBlock("empty", "a0", "", "heading1"),
        textBlock("below", "a1", "hello"),
      ],
      0,
    );

    expect(liveIds(backspace(state).state)).toEqual(["below"]);
  });

  it("keeps the block when it is the only one", () => {
    const state = stateAt([textBlock("empty", "a0", "")], 0);

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["empty"]);
    expect(result.ops).toEqual([]);
  });

  it("keeps a first block that has text", () => {
    const state = stateAt(
      [textBlock("first", "a0", "one"), textBlock("below", "a1", "two")],
      0,
    );

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["first", "below"]);
    expect(result.ops).toEqual([]);
  });

  it("removes the first body block and leaves the title alone", () => {
    const state = stateAt(
      [
        textBlock("title", "a0", "Title", "heading1"),
        textBlock("empty", "a1", ""),
        image("img", "a2"),
      ],
      1,
      bodyBlocksWindow(),
    );

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["title", "img"]);
    expect(result.state.document.selection?.isCollapsed).toBe(false);
  });

  it("keeps the last body block so the body still has a caret", () => {
    const state = stateAt(
      [
        textBlock("title", "a0", "Title", "heading1"),
        textBlock("empty", "a1", ""),
      ],
      1,
      bodyBlocksWindow(),
    );

    const result = backspace(state);

    expect(liveIds(result.state)).toEqual(["title", "empty"]);
    expect(result.ops).toEqual([]);
  });
});
