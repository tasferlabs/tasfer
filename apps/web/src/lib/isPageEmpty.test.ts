import { describe, expect, it } from "vitest";
import type { Block } from "@tasfer/editor";
import "@/appDataSchema";
import { isPageEmpty } from "./isPageEmpty";

function paragraph(text: string, deleted = false): Block {
  return {
    id: "b",
    orderKey: "a0",
    deleted,
    type: "paragraph",
    charRuns: text ? [{ peerId: "peer", startCounter: 0, text }] : [],
    formats: [],
  } as unknown as Block;
}

const image = (deleted = false) =>
  ({ id: "img", orderKey: "a0", deleted, type: "image", src: "x" }) as unknown as Block;

describe("isPageEmpty", () => {
  it("is empty with no blocks or only blank text", () => {
    expect(isPageEmpty([])).toBe(true);
    expect(isPageEmpty([paragraph(""), paragraph("  ")])).toBe(true);
  });

  it("is not empty with text or a block that is not text", () => {
    expect(isPageEmpty([paragraph(""), paragraph("hi")])).toBe(false);
    expect(isPageEmpty([image()])).toBe(false);
  });

  it("skips deleted blocks", () => {
    expect(isPageEmpty([paragraph("gone", true), image(true)])).toBe(true);
  });
});
