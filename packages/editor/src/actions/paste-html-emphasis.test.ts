/**
 * Bold and italic pasted as HTML. Italics used to arrive as `_word_`, which
 * this editor does not read, so the underscores showed. Documents that spell
 * bold or italic with a `style` (Google Docs) lost it, and their not-bold
 * `<b>` wrapper would make everything bold.
 */

import { baseSchema } from "../schema";
import { moveCursorToPosition } from "../selection";
import { loadPage } from "../serlization/loadPage";
import { serializeToMarkdown } from "../serlization/serializer";
import { createInitialState } from "../state-utils";
import { getVisibleBlocks } from "../sync/reducer";
import { pasteFromClipboardEvent } from "./clipboard";
import { describe, expect, it } from "vitest";

const schema = baseSchema.data;

/** The page, as Markdown, after pasting `html` into an empty one. */
function pasted(html: string): string {
  const state = moveCursorToPosition(
    createInitialState(loadPage("\n", schema), { schema }),
    0,
    0,
  );
  const result = pasteFromClipboardEvent(state, {} as ClipboardEvent, {
    html,
    text: "x",
    imageFile: null,
  })!;
  return serializeToMarkdown(
    getVisibleBlocks(result.state.document.page),
    undefined,
    { schema },
  );
}

describe("bold and italic pasted from a web page or a document", () => {
  it("keeps italics written with a tag", () => {
    expect(pasted("<p>an <em>italic</em> and <i>slanted</i> word</p>")).toBe(
      "an *italic* and *slanted* word",
    );
  });

  it("keeps bold italics", () => {
    expect(pasted("<p>a <strong><em>loud</em></strong> word</p>")).toBe(
      "a ***loud*** word",
    );
  });

  it("keeps bold and italic written as a style", () => {
    expect(
      pasted(
        '<p><span style="font-style:italic">slanted</span> and ' +
          '<span style="font-weight:700">heavy</span> and ' +
          '<span style="font-weight:700;font-style:italic">both</span></p>',
      ),
    ).toBe("*slanted* and **heavy** and ***both***");
  });

  it("does not make everything bold for a wrapper that is not bold", () => {
    expect(
      pasted(
        '<b style="font-weight:normal"><p><span style="font-weight:400">' +
          'plain and </span><span style="font-style:italic">slanted</span>' +
          "</p></b>",
      ),
    ).toBe("plain and *slanted*");
  });

  it("leaves an underscore in a name alone", () => {
    expect(pasted("<p>snake_case and <em>it</em></p>")).toBe(
      "snake_case and *it*",
    );
  });
});
