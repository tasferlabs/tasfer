// Deep-import the canvas-free modules rather than the package barrels: this
// helper also runs inside the platform engine's SharedWorker (deriving titles
// from received content ops), and the root/`internal` barrels pull rendering
// and font code that touches `document` at module init.
import { extractTitleMarkdownFromBlocks } from "@tasfer/editor/serlization/codecs/inline";
import type { Block } from "@tasfer/editor/serlization/loadPage";
import {
  isHeadingType,
  isTextualBlock,
} from "@tasfer/editor/sync/block-registry";
import {
  extractBodyText,
  extractTitleFromBlocks,
  findTitleBlock,
  getVisibleTextFromRuns,
} from "@tasfer/editor/sync/char-runs";

/** Longer than any list shows: two or three lines on the widest card. */
export const EXCERPT_MAX_LENGTH = 200;

/**
 * The start of what a page says beyond its title: the text of every other
 * heading, paragraph and list item, in order, on one line. Cut near
 * {@link EXCERPT_MAX_LENGTH}, at a word where one is close. Lists show it
 * under a page's title, so a card can say what the page is about.
 *
 * Like the title columns it is a LOCAL, rebuildable cache over the doc (the
 * engine keeps it in `pages.excerpt`), never replicated.
 */
export function deriveExcerpt(blocks: Block[] | undefined): string {
  if (!blocks || blocks.length === 0) return "";
  const title = findTitleBlock(blocks);
  let text = "";
  for (const block of blocks) {
    if (block === title || block.deleted || !isTextualBlock(block)) continue;
    const line = getVisibleTextFromRuns(block.charRuns)
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    text = text ? `${text} ${line}` : line;
    if (text.length > EXCERPT_MAX_LENGTH) break;
  }
  if (text.length <= EXCERPT_MAX_LENGTH) return text;
  const cut = text.slice(0, EXCERPT_MAX_LENGTH);
  const space = cut.lastIndexOf(" ");
  return (space > EXCERPT_MAX_LENGTH * 0.8 ? cut.slice(0, space) : cut) + "…";
}
import { appDataSchema } from "../appDataSchema";

/**
 * The page's full-text body projection (every textual block's visible text),
 * derived from the doc's blocks. A LOCAL, rebuildable cache like the title
 * columns — it backs the `pages.body_text` search index (see
 * Engine.refreshDerivedTitlesFromBlocks) and is never replicated.
 */
export { extractBodyText };

/**
 * The single block the page's title is derived from — the first non-empty
 * heading, else the first non-empty text block (see `deriveTitles`). Re-exported
 * here so callers that need the title line as *content* (duplicating a page's
 * heading without its body) resolve it exactly the way the title columns do,
 * and go through this module's canvas-free deep imports.
 */
export { findTitleBlock };

/**
 * Both title record strings, derived from the doc's blocks: `title` is the
 * title line's visible text (marks stripped — search, tab titles, filenames),
 * `titleMd` the same line as inline markdown (marks intact — rich previews
 * via `TitlePreview`).
 *
 * These are LOCAL, rebuildable caches: the doc and its operation log are the
 * source of truth, and titles are never replicated as metadata. The live
 * editor derives them from its in-memory blocks on save; the platform engine
 * re-derives them from content ops it receives (Engine.refreshDerivedTitles),
 * so every peer's title columns always mirror its own copy of the doc.
 */
export function deriveTitles(blocks: Block[] | undefined): {
  title: string;
  titleMd: string;
} {
  return {
    title: extractTitleFromBlocks(blocks),
    titleMd: extractTitleMarkdownFromBlocks(blocks, appDataSchema),
  };
}

/**
 * Whether these blocks carry their title in a heading (as opposed to falling
 * back to the first paragraph, or having no title at all). Import uses this to
 * decide when to substitute the file name: `deriveTitles` happily promotes a
 * leading paragraph to the title, but an imported document with no heading
 * should be titled by its file name instead.
 */
export function hasHeadingTitle(blocks: Block[] | undefined): boolean {
  const block = findTitleBlock(blocks);
  return block != null && isHeadingType(block.type);
}
