/**
 * serializeToText — the plain-text flavor a copy puts on the clipboard. Blocks
 * are separated by a single line break, so a paste into another app shows the
 * paragraphs as consecutive lines, not with an empty line between each.
 */

import { loadPage } from "./loadPage";
import { serializeToText } from "./textSerializer";
import { describe, expect, it } from "vitest";

function text(md: string): string {
  return serializeToText(loadPage(md).blocks);
}

describe("serializeToText", () => {
  it("separates paragraphs with one line break", () => {
    expect(text("First paragraph.\nSecond paragraph.")).toBe(
      "First paragraph.\nSecond paragraph.",
    );
  });

  it("keeps an empty paragraph as one empty line", () => {
    expect(text("First paragraph.\n\nSecond paragraph.")).toBe(
      "First paragraph.\n\nSecond paragraph.",
    );
  });

  it("puts each list item on its own line", () => {
    expect(text("- one\n- two\n- three")).toMatch(/one\n.*two\n.*three/);
    expect(text("- one\n- two\n- three")).not.toContain("\n\n");
  });

  it("strips marks", () => {
    expect(text("# Title\n\nSome **bold** text.")).toBe(
      "Title\nSome bold text.",
    );
  });
});
