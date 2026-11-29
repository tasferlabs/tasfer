/**
 * Text that looks like Markdown must come back as the same text. The writer
 * escapes what the reader would act on, and the reader turns the escapes back
 * into the characters. Checked both ways: the saved text reads back unchanged,
 * and nothing is escaped that did not need it.
 */

import { baseSchema } from "../schema";
import { getVisibleTextFromRuns } from "../sync/char-runs";
import type { Block, CharRun } from "./loadPage";
import { loadPage } from "./loadPage";
import { serializeToMarkdown } from "./serializer";
import { describe, expect, it } from "vitest";

const schema = baseSchema.data;

/** One paragraph holding `text` exactly, with no formatting. */
function paragraph(text: string): Block {
  const charRuns: CharRun[] =
    text.length > 0 ? [{ peerId: "t", startCounter: 0, text }] : [];
  return { id: "b", type: "paragraph", charRuns, formats: [] } as Block;
}

function write(text: string): string {
  return serializeToMarkdown([paragraph(text)], undefined, { schema });
}

function read(markdown: string) {
  return loadPage(markdown, schema).blocks.map((block) => ({
    type: block.type,
    text: getVisibleTextFromRuns((block as { charRuns: CharRun[] }).charRuns),
    marks: (block as { formats?: unknown[] }).formats?.length ?? 0,
  }));
}

describe("literal text survives a Markdown round trip", () => {
  for (const text of [
    "*.ts and *.js",
    "**x** `c` [l](u) ~~s~~",
    "a*b*c",
    "2 * 3 * 4",
    "an escaped \\* asterisk",
    "a trailing backslash \\",
    "two \\\\ backslashes",
    "C:\\Users\\name and a regex \\d+\\.",
    "# not a heading",
    "### still not a heading",
    "- not a bullet",
    "+ not a bullet",
    "1. not a numbered item",
    "> not a quote",
    "---",
    "```",
    "<img src=x> and a < b and Array<string>",
    "see [1] and [note]",
    "an unclosed [bracket",
    "~~ and a~b",
    "snake_case and __init__",
    "![alt](u)",
  ]) {
    it(JSON.stringify(text), () => {
      expect(read(write(text))).toEqual([
        { type: "paragraph", text, marks: 0 },
      ]);
    });
  }
});

describe("only what needs it is escaped", () => {
  for (const text of [
    "plain words, with: punctuation! (and) more?",
    "C:\\Users\\name",
    "a < b > c",
    "see [1] and [note]",
    "a~b and x_y",
    "50% off & more #1",
    "it costs $5",
  ]) {
    it(JSON.stringify(text), () => expect(write(text)).toBe(text));
  }

  it("escapes with a backslash", () => {
    expect(write("*.ts")).toBe("\\*.ts");
    expect(write("# x")).toBe("\\# x");
    expect(write("1. x")).toBe("1\\. x");
  });
});

describe("reading escapes written by other tools", () => {
  it("turns an escaped character back into the character", () => {
    expect(read("snake\\_case \\[x\\] 1\\. a \\# b")).toEqual([
      { type: "paragraph", text: "snake_case [x] 1. a # b", marks: 0 },
    ]);
  });

  it("keeps a backslash that escapes nothing", () => {
    expect(read("C:\\Users\\name")[0].text).toBe("C:\\Users\\name");
  });

  it("keeps formatting next to escaped text", () => {
    const [block] = read("**bold** and \\*not italic\\*");
    expect(block.text).toBe("bold and *not italic*");
    expect(block.marks).toBe(1);
  });

  it("leaves inline code as written", () => {
    expect(read("`a \\* b`")[0].text).toBe("a \\* b");
  });

  it("undoes escapes inside link text", () => {
    const [block] = read("[a\\*b](https://x.y)");
    expect(block.text).toBe("a*b");
    expect(block.marks).toBe(1);
  });
});
