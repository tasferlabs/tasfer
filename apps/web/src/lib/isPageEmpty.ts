import type { Block } from "@tasfer/editor";
import {
  getVisibleTextFromRuns,
  isTextualBlock,
} from "@tasfer/editor/internal";

/**
 * Whether a page has nothing on it to show: no blocks, or only text blocks
 * with no visible text. Deleted blocks are skipped. Blocks that are not text
 * (images, dividers, tables, maths) count as content.
 */
export function isPageEmpty(blocks: Block[]): boolean {
  for (const block of blocks) {
    if (block.deleted) continue;
    if (!isTextualBlock(block)) return false;
    if (
      "charRuns" in block &&
      getVisibleTextFromRuns(block.charRuns).trim() !== ""
    ) {
      return false;
    }
  }
  return true;
}
