/**
 * Copy and paste must not change content on the way through. Two cases that
 * did: code pasted from a web page went through the clean-ups meant for prose
 * (so `\\` and `[text](#anchor)` inside it were rewritten), and a bold, italic
 * or link run lost its formatting once the letter at its edge had been deleted.
 */

import { baseSchema } from "../schema";
import { moveCursorToPosition } from "../selection";
import { loadPage } from "../serlization/loadPage";
import { serializeToMarkdown } from "../serlization/serializer";
import type { EditorState, Position } from "../state-types";
import { createInitialState } from "../state-utils";
import { deleteCharsInRange } from "../sync/crdt-utils";
import { applyOps, getVisibleBlocks } from "../sync/reducer";
import { buildClipboardPayload, pasteFromClipboardEvent } from "./clipboard";
import { describe, expect, it } from "vitest";

const schema = baseSchema.data;

function docAt(md: string, blockIndex = 0, textIndex = 0): EditorState {
  return moveCursorToPosition(
    createInitialState(loadPage(md, schema), { schema }),
    blockIndex,
    textIndex,
  );
}

function paste(state: EditorState, text: string, html = "") {
  return pasteFromClipboardEvent(state, {} as ClipboardEvent, {
    html,
    text,
    imageFile: null,
  })!;
}

function markdownOf(state: EditorState): string {
  return serializeToMarkdown(getVisibleBlocks(state.document.page), undefined, {
    schema,
  });
}

function select(
  state: EditorState,
  anchor: Position,
  focus: Position,
): EditorState {
  return {
    ...state,
    document: {
      ...state.document,
      cursor: { position: focus, lastUpdate: 0 },
      selection: {
        anchor,
        focus,
        isForward: true,
        isCollapsed: false,
        lastUpdate: 0,
      },
    },
  };
}

/** `state` with the visible chars `[from, to)` of its first block deleted. */
function deleteInFirstBlock(
  state: EditorState,
  from: number,
  to: number,
): EditorState {
  const { newPage } = deleteCharsInRange(
    state.document.page,
    state.document.page.blocks[0].id,
    from,
    to,
    state.CRDTbinding,
  );
  return { ...state, document: { ...state.document, page: newPage } };
}

describe("code pasted from a web page", () => {
  it("keeps doubled backslashes between two dollar signs", () => {
    const html = `<pre><code>$a = "x\\\\y"; $b = 1;</code></pre>`;
    expect(markdownOf(paste(docAt("\n"), "x", html).state)).toContain(
      `$a = "x\\\\y"; $b = 1;`,
    );
  });

  it("keeps markdown links written inside a code block", () => {
    const html = `<pre><code>see [docs](#install) and [x](https://a.b/c#d)</code></pre>`;
    expect(markdownOf(paste(docAt("\n"), "x", html).state)).toContain(
      "see [docs](#install) and [x](https://a.b/c#d)",
    );
  });

  it("keeps inline code as written", () => {
    const html = `<p>run <code>$("a\\\\.b").hide(); $x</code> now</p>`;
    expect(markdownOf(paste(docAt("\n"), "x", html).state)).toBe(
      'run `$("a\\\\.b").hide(); $x` now',
    );
  });

  it("still cleans up the prose around the code", () => {
    const html = `<p><a href="#top">Top</a> then <code>[a](#b)</code></p>`;
    expect(markdownOf(paste(docAt("\n"), "x", html).state)).toBe(
      "Top then `[a](#b)`",
    );
  });
});

describe("a formatted run whose edge letter was deleted", () => {
  it("copies with its formatting when the first letter is gone", () => {
    const state = deleteInFirstBlock(docAt("**abcd**ef"), 0, 1);
    expect(markdownOf(state)).toBe("**bcd**ef");
    const selected = select(
      state,
      { blockIndex: 0, textIndex: 0 },
      { blockIndex: 0, textIndex: 5 },
    );
    expect(buildClipboardPayload(selected)!.markdown).toBe("**bcd**ef");
  });

  it("copies with its formatting when both edge letters are gone", () => {
    let state = deleteInFirstBlock(docAt("**abcd**ef"), 0, 1);
    state = deleteInFirstBlock(state, 2, 3);
    expect(markdownOf(state)).toBe("**bc**ef");
    const selected = select(
      state,
      { blockIndex: 0, textIndex: 0 },
      { blockIndex: 0, textIndex: 4 },
    );
    expect(buildClipboardPayload(selected)!.markdown).toBe("**bc**ef");
  });

  it("copies only the part of the run that was selected", () => {
    const state = deleteInFirstBlock(docAt("**abcd**ef"), 0, 1);
    const selected = select(
      state,
      { blockIndex: 0, textIndex: 1 },
      { blockIndex: 0, textIndex: 4 },
    );
    expect(buildClipboardPayload(selected)!.markdown).toBe("**cd**e");
  });

  it("keeps its formatting when several lines are pasted into it", () => {
    let state = deleteInFirstBlock(docAt("**abcd**ef"), 0, 1);
    state = deleteInFirstBlock(state, 2, 3);
    state = moveCursorToPosition(state, 0, 1);
    // The caret sits inside the bold run, so the first line joins it — the
    // same as typing there.
    const result = paste(state, "one\n\ntwo");
    expect(markdownOf(result.state)).toBe("**bone**\n\ntwo**c**ef");

    // Peers rebuild the same thing from the ops.
    const replayed = applyOps(state.document.page, result.ops, schema);
    expect(
      serializeToMarkdown(getVisibleBlocks(replayed), undefined, { schema }),
    ).toBe("**bone**\n\ntwo**c**ef");
  });
});
