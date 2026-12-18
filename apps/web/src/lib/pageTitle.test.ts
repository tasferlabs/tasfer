import { describe, expect, it } from "vitest";
import { loadPage } from "@tasfer/editor/serlization/loadPage";
import { deriveExcerpt, EXCERPT_MAX_LENGTH } from "./pageTitle";

const excerpt = (md: string) => deriveExcerpt(loadPage(md).blocks);

describe("deriveExcerpt", () => {
  it("leaves the title out and joins the rest on one line", () => {
    expect(excerpt("# Meeting notes\n\nAgenda for Monday.\n\n- Site 4\n- Omar")).toBe(
      "Agenda for Monday. Site 4 Omar",
    );
  });

  it("keeps headings other than the title, and drops marks", () => {
    expect(excerpt("# Plan\n\nA **bold** start.\n\n## To do\n\nBook the van.")).toBe(
      "A bold start. To do Book the van.",
    );
  });

  it("leaves out the paragraph that serves as the title when there is no heading", () => {
    expect(excerpt("Clean the kitchen\n\nThe oven too.")).toBe("The oven too.");
  });

  it("is empty for a page with only a title, or nothing", () => {
    expect(excerpt("# Just a title")).toBe("");
    expect(excerpt("")).toBe("");
    expect(deriveExcerpt(undefined)).toBe("");
  });

  it("cuts a long page near the limit, at a word", () => {
    const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
    const out = excerpt(`# Title\n\n${words}`);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(EXCERPT_MAX_LENGTH + 1);
    expect(words.startsWith(out.slice(0, -1))).toBe(true);
    expect(words[out.length - 1]).toBe(" ");
  });
});
