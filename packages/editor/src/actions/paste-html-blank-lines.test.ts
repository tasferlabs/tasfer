/**
 * Pasting HTML from another app (a web page, Word, Google Docs) must not put
 * an empty paragraph between every two pasted blocks. The HTML is converted to
 * Markdown first, which separates blocks with a blank line; those separators
 * are dropped (see `dropBlockSeparatorLines`), while an empty line the source
 * really had is kept.
 */

import { moveCursorToPosition } from "../selection";
import type { Block, CharRun } from "../serlization/loadPage";
import { loadPage } from "../serlization/loadPage";
import { createInitialState } from "../state-utils";
import { getVisibleTextFromRuns } from "../sync/char-runs";
import { getVisibleBlocks } from "../sync/reducer";
import { pasteFromClipboardEvent } from "./clipboard";
import { describe, expect, it } from "vitest";

/** Paste `html` into an empty page; each block as `type:text`. */
function pasted(html: string): string[] {
  const state = moveCursorToPosition(createInitialState(loadPage("\n")), 0, 0);
  const result = pasteFromClipboardEvent(state, {} as ClipboardEvent, {
    html,
    text: "",
    imageFile: null,
  });
  return getVisibleBlocks(result!.state.document.page).map(
    (b: Block) =>
      `${b.type}:${
        "charRuns" in b
          ? getVisibleTextFromRuns((b as { charRuns: CharRun[] }).charRuns)
          : ""
      }`,
  );
}

describe("pasting HTML from another app", () => {
  it("makes one paragraph per source paragraph", () => {
    expect(pasted("<p>A</p><p>B</p><p>C</p>")).toEqual([
      "paragraph:A",
      "paragraph:B",
      "paragraph:C",
    ]);
  });

  it("does the same for div-per-line sources", () => {
    expect(pasted("<div>A</div><div>B</div>")).toEqual([
      "paragraph:A",
      "paragraph:B",
    ]);
  });

  it("keeps an empty paragraph the source had, as one empty line", () => {
    expect(pasted("<p>A</p><p><br></p><p>B</p>")).toEqual([
      "paragraph:A",
      "paragraph:",
      "paragraph:B",
    ]);
  });

  it("keeps the empty line of a doubled line break", () => {
    expect(pasted("<p>A<br><br>B</p>")).toEqual([
      "paragraph:A",
      "paragraph:",
      "paragraph:B",
    ]);
  });

  it("splits a single line break into two paragraphs", () => {
    expect(pasted("<p>A<br>B</p>")).toEqual(["paragraph:A", "paragraph:B"]);
  });

  it("adds no empty lines around headings, lists, rules and code", () => {
    const blocks = pasted(
      "<h1>T</h1><p>A</p><ul><li>x</li><li>y</li></ul><hr><p>B</p>" +
        "<pre><code>l1\n\nl2</code></pre><p>C</p>",
    );
    expect(blocks.map((b) => b.split(":")[0])).toEqual([
      "heading1",
      "paragraph",
      "bullet_list",
      "bullet_list",
      "line",
      "paragraph",
      "code",
      "paragraph",
    ]);
  });

  it("leaves blank lines inside a code block alone", () => {
    expect(pasted("<pre><code>l1\n\nl2</code></pre>")).toEqual([
      "code:l1\n\nl2",
    ]);
  });

  it("adds no empty line between paragraphs of a quote", () => {
    expect(pasted("<blockquote><p>q1</p><p>q2</p></blockquote>")).toEqual([
      "quote:q1",
      "quote:q2",
    ]);
  });

  it("adds no empty line between items of a spaced-out list", () => {
    expect(
      pasted("<ul><li><p>x</p></li><li><p>y</p></li></ul>").map(
        (b) => b.split(":")[0],
      ),
    ).toEqual(["bullet_list", "bullet_list"]);
  });
});
