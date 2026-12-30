import { describe, expect, it } from "vitest";
import type { AppEditor } from "@/editorSchema";
import { formatBlock, insertBlock, readEditorMenuState } from "./editorMenu";

/**
 * An editor with its caret in one block, recording the edits asked of it. The
 * real one needs a canvas, which the test environment does not have.
 */
function editorAt(
  block: { type: string; text: string; attrs?: Record<string, unknown> },
  state: { isFocused?: boolean; mode?: string } = {},
) {
  const edits: unknown[][] = [];
  const change = {
    identities: { nextId: () => "new" },
    insertBlock: (...args: unknown[]) => edits.push(["insertBlock", ...args]),
    select: (...args: unknown[]) => edits.push(["select", ...args]),
    setBlock: (...args: unknown[]) => edits.push(["setBlock", ...args]),
  };
  const editor = {
    state: {
      isFocused: true,
      mode: "edit",
      isReadonlyBase: false,
      activeMarks: new Set<string>(),
      selection: { empty: true },
      ...state,
    },
    query: {
      block: () => ({ id: "here", ...block }),
      marks: () => [],
      selectedText: () => "",
    },
    change: (run: (c: typeof change) => void) => run(change),
  };
  return { editor: editor as unknown as AppEditor, edits };
}

describe("inserting a block from the menu bar", () => {
  it("turns an empty line into the block", () => {
    const { editor, edits } = editorAt({ type: "paragraph", text: "" });
    insertBlock(editor, "line");
    expect(edits).toEqual([["setBlock", { type: "line" }]]);
  });

  it("leaves a line with text alone and adds the block under it", () => {
    const { editor, edits } = editorAt({ type: "paragraph", text: "kept" });
    insertBlock(editor, "image");
    expect(edits).toEqual([
      [
        "insertBlock",
        { type: "paragraph", id: "b-new" },
        { block: "here", side: "after" },
      ],
      ["select", { block: "b-new", offset: 0 }],
      ["setBlock", { type: "image" }],
    ]);
  });
});

describe("picking a kind of line from the menu bar", () => {
  const heading = { type: "heading", text: "A", attrs: { level: 2 } };

  it("changes the caret's line", () => {
    const { editor, edits } = editorAt(heading);
    formatBlock(editor, "quote");
    expect(edits).toEqual([["setBlock", { type: "quote" }]]);
  });

  it("does nothing for the ticked one, so Undo has no empty step", () => {
    const { editor, edits } = editorAt(heading);
    formatBlock(editor, "heading2");
    expect(edits).toEqual([]);
  });
});

describe("reading the editor for the menu bar", () => {
  const line = { type: "paragraph", text: "A" };

  it("has nothing to offer when the page is not being typed in", () => {
    expect(
      readEditorMenuState(editorAt(line, { isFocused: false }).editor),
    ).toBeNull();
    expect(
      readEditorMenuState(editorAt(line, { mode: "suspended" }).editor),
    ).toBeNull();
  });

  it("keeps marks out of blocks that are not text", () => {
    const image = readEditorMenuState(
      editorAt({ type: "image", text: "" }).editor,
    );
    expect(image).toMatchObject({ availableMarks: [], canChangeBlock: false });
  });
});
