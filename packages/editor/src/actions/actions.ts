import { CONVERT_STRUCTURED_BLOCK, TEXT_INPUTTED } from "../action-bus";
import { nextCaretStop, prevCaretStop } from "../code-points";
import { inheritedTypingMarks } from "../mark-edge";
import { resolveMarkRuns } from "../mark-runs";
import { invalidateBlockCache } from "../rendering/renderer";
import { isBlockRTL } from "../rtl";
import {
  contentAllowsMorph,
  contentAllowsRemove,
  contentSplitType,
  visibleIndex,
} from "../schema-content";
import {
  clearSelection,
  moveCursorToPosition,
  startSelection,
  updateCursor,
  updateSelection,
  updateSelectionFocus,
} from "../selection";
import {
  flatRangeOutsideParts,
  selectionInsideParts,
} from "../selection-inside";
import {
  type Block,
  type CharRun,
  type Mark,
  type Page,
} from "../serlization/loadPage";
import { isListBlock } from "../serlization/loadPage";
import type {
  ActionResult,
  BlockPrefixRevert,
  CRDTbinding,
  EditorState,
  InlineWrapRevert,
  Position,
  RevertibleInputRule,
  SuppressedInputRule,
} from "../state-types";
import type {
  BlockInsert,
  BlockSet,
  MarkSet,
  Operation,
  TextDelete,
} from "../state-types";
import {
  caretStep,
  caretTokenClamp,
  getBlockTextContent,
  getBlockTextLength,
  resolveDeleteUnit,
  transformTypedInput,
  updateMode,
} from "../state-utils";
import { updateContentSelection } from "../structured-selection";
import { findBlock, findBlockIndex } from "../sync/block-lookup";
import {
  canHaveFormats,
  createDefaultBlock,
  getBlockDescriptor,
  getBlockFieldNames,
  hasTextContent,
  isPreformattedType,
  isTextualBlock,
  isTogglable,
} from "../sync/block-registry";
import {
  deleteFromRuns,
  getVisibleTextFromRuns,
  isCharIdInRange,
  iterateVisibleChars,
} from "../sync/char-runs";
import {
  allCharsHaveFormat,
  crdtToPosition,
  crdtToSelectionRange,
  deleteCharsInRange,
  getFormatsAtCharPosition,
  getVisibleLength,
  insertCharsAtPosition,
  markCharsInRange,
  orderKeyAfter,
  positionToCRDT,
  selectionRangeToCRDT,
  sortBlocksByOrder,
} from "../sync/crdt-utils";
import {
  applyOp,
  applyOps,
  findNextVisibleBlockIndex,
  findPreviousVisibleBlockIndex,
} from "../sync/reducer";
import type { DataSchema } from "../sync/schema";
import {
  canMorphCarryAttachments,
  carryStructuredContent,
  hasStructuredBlockAuthority,
} from "../sync/structured-content";
import {
  isInViewWindow,
  nextBlockInWindow,
  previousBlockInWindow,
} from "../view-window";
import {
  findWordBoundary,
  findWordDeleteBoundaryLeft,
  findWordDeleteBoundaryRight,
  findWordEnd,
  findWordStart,
  isWordCharAt,
} from "../word-chars";
import {
  cloneStructuredBlockContent,
  createFeatureMarkInRange,
  cursorInsideStructuredMark,
  expandSelectionAroundStructuredMarks,
  rangeIntersectsStructuredMark,
  resolveStructuredMarkRanges,
  selectionAbsorbsStructuredMarks,
  selectionIntersectsStructuredMark,
  selectionPartiallyIntersectsStructuredMark,
  structuredMarkCleanupOps,
  structuredMarkClonesComplete,
  structuredMarkContentIdsFrom,
  withAdoptedMarkAttachments,
} from "./structured-marks";
import { wrapSelectionOnInput } from "./wrap-selection";

/**
 * URL regex pattern for auto-detection.
 * Matches http://, https://, and www. prefixed URLs.
 */
const URL_REGEX = /https?:\/\/[^\s<>\"']+|www\.[^\s<>\"']+\.[^\s<>\"']+/i;

/**
 * Detect if the word ending just before `cursorIndex` in the text is a URL.
 * Returns the start and end indices of the URL, or null if no URL found.
 */
function detectUrlBeforeCursor(
  text: string,
  cursorIndex: number,
): { start: number; end: number; url: string } | null {
  // Walk backward from cursorIndex to find the word boundary
  let end = cursorIndex;
  // Skip trailing whitespace/newline (the character that triggered this)
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\n")) {
    end--;
  }
  if (end === 0) return null;

  // Find the start of the word (walk backward until whitespace or start)
  let start = end;
  while (start > 0 && text[start - 1] !== " " && text[start - 1] !== "\n") {
    start--;
  }

  const word = text.slice(start, end);
  if (!URL_REGEX.test(word)) return null;

  // Strip trailing punctuation that's likely not part of the URL
  let cleanWord = word.replace(/[.,;:!?)]+$/, "");
  if (!URL_REGEX.test(cleanWord)) return null;

  const cleanEnd = start + cleanWord.length;

  // Normalize the URL
  let url = cleanWord;
  if (url.startsWith("www.")) {
    url = "https://" + url;
  }

  return { start, end: cleanEnd, url };
}

/**
 * Apply link format to a detected URL in a block's char runs.
 * Returns the updated page and any CRDT ops, or null if no URL was detected.
 */
function autoLinkAtCursor(
  page: Page,
  blockId: string,
  text: string,
  cursorIndex: number,
  binding: CRDTbinding,
): { newPage: Page; ops: Operation[] } | null {
  const detected = detectUrlBeforeCursor(text, cursorIndex);
  if (!detected) return null;

  const block = findBlock(page, blockId);
  if (!block || !isTextualBlock(block)) return null;
  const charRuns = block.charRuns;

  // Check if this range is already a link
  for (const span of block.formats) {
    if (span.format.type === "link") {
      let inSpan = false;
      let spanStart = -1;
      let spanEnd = -1;
      let idx = 0;
      for (const { id } of iterateVisibleChars(charRuns)) {
        if (id === span.startCharId) {
          inSpan = true;
          spanStart = idx;
        }
        if (inSpan) spanEnd = idx + 1;
        if (id === span.endCharId) break;
        idx++;
      }
      if (
        spanStart !== -1 &&
        spanStart < detected.end &&
        spanEnd > detected.start
      ) {
        return null;
      }
    }
  }

  const { newPage, op } = markCharsInRange(
    page,
    blockId,
    detected.start,
    detected.end,
    { type: "link", attrs: { url: detected.url } },
    true,
    binding,
  );

  return { newPage, ops: [op] };
}

/**
 * Get the formatting at a specific text position in a block
 * Returns the formats of the character just before the cursor position
 */
export function getFormatsAtPosition(
  block: Block,
  textIndex: number,
): readonly Mark[] | undefined {
  if (!isTextualBlock(block)) {
    return undefined;
  }

  return getFormatsAtCharPosition(block.charRuns, block.formats, textIndex);
}

/** One live inline-markdown auto-format: the syntax, and the mark it means. */
export interface InlineMarkdownPattern {
  /** Anchored at the caret; capture group 1 is the wrapped text. */
  readonly regex: RegExp;
  /** Length of one delimiter (`**` is 2, `` ` `` is 1). */
  readonly markerLen: number;
  readonly format: Mark;
}

/**
 * What the inline markdown shortcuts mean, in the order they are tried.
 *
 * Exported because a feature that owns its own text surface runs the same
 * shortcuts over it — a table cell auto-formats `**bold**` exactly the way a
 * paragraph does (see `@tasfer/table`'s cell markdown rule). One list, so `**`
 * can never come to mean two different things depending on where it is typed.
 */
export const INLINE_MARKDOWN_PATTERNS: readonly InlineMarkdownPattern[] = [
  { regex: /\*\*([^\*]+)\*\*$/, markerLen: 2, format: { type: "strong" } },
  {
    regex: /(?<!\*)\*([^\*]+)\*$/,
    markerLen: 1,
    format: { type: "emphasis" },
  },
  { regex: /~~([^~]+)~~$/, markerLen: 2, format: { type: "strike" } },
  { regex: /`([^`]+)`$/, markerLen: 1, format: { type: "code" } },
];

/**
 * Whether this keystroke could close an inline markdown wrap.
 *
 * Detection runs only on these characters: the wrap is what the user just
 * finished typing, never something an unrelated edit stumbled into.
 */
export function isInlineMarkdownDelimiter(input: string): boolean {
  return input === "*" || input === "`" || input === "~";
}

/**
 * Detect and apply live markdown inline formatting patterns.
 * Returns null if no pattern matched, otherwise the transformed page,
 * new cursor index, and ops that produced it.
 */
function detectAndApplyInlineMarkdown(
  page: Page,
  blockId: string,
  textIndex: number,
  binding: CRDTbinding,
  schema: DataSchema,
): {
  newPage: Page;
  newTextIndex: number;
  ops: Operation[];
  /** Recipe to take the wrap back; `caretAfter` is the caller's to fill. */
  revert: Omit<InlineWrapRevert, "caretAfter">;
} | null {
  const block = findBlock(page, blockId);
  if (!block || !isTextualBlock(block)) return null;
  const fullText = getVisibleTextFromRuns(block.charRuns);

  for (const { regex, markerLen, format } of INLINE_MARKDOWN_PATTERNS) {
    // Skip auto-format for a mark the schema forbids authoring (no-op when
    // unrestricted). Leaves the literal delimiters in place.
    if (!schema.isMarkAllowed(format.type)) continue;
    const match = fullText.slice(0, textIndex).match(regex);
    if (!match) continue;
    const matchStart = textIndex - match[0].length;
    const matchEnd = textIndex;
    const innerLen = match[1].length;
    const ops: Operation[] = [];

    // Delete the closing then opening marker (closing first to preserve indices).
    let pageAcc = page;
    const { newPage: p1, op: deleteOp1 } = deleteCharsInRange(
      pageAcc,
      blockId,
      matchEnd - markerLen,
      matchEnd,
      binding,
    );
    pageAcc = p1;
    ops.push(deleteOp1);

    const { newPage: p2, op: deleteOp2 } = deleteCharsInRange(
      pageAcc,
      blockId,
      matchStart,
      matchStart + markerLen,
      binding,
    );
    pageAcc = p2;
    ops.push(deleteOp2);

    const { newPage: p3, op: formatOp } = markCharsInRange(
      pageAcc,
      blockId,
      matchStart,
      matchStart + innerLen,
      format,
      true,
      binding,
    );
    pageAcc = p3;
    ops.push(formatOp);

    return {
      newPage: pageAcc,
      newTextIndex: matchStart + innerLen,
      ops,
      revert: {
        kind: "inline-wrap",
        ruleId: format.type,
        blockId,
        markType: format.type,
        marker: match[0].slice(0, markerLen),
        start: matchStart,
        innerLen,
      },
    };
  }

  return null;
}

/**
 * Apply markdown prefix detection to a block.
 * Detects patterns like "#", "##", "- [ ]", etc. and updates block type/properties.
 * Mutates the block in-place by removing the prefix from chars array.
 * `removedPrefixLength` is how many visible chars were stripped from the block
 * start; callers must shift any caret they place afterwards left by that much.
 *
 * `caretIndex` is where this edit left the caret in the block's post-edit text,
 * and a rule fires only when that lands within the syntax it matched — the user
 * was working on the trigger itself, under their own cursor. The rules match on
 * block text and are re-asserted after every content edit, so without this an
 * edit anywhere else in a block that merely happens to start with the syntax
 * (pasted, merged, or arrived from a peer) would silently morph the block and
 * swallow the prefix far from the caret. Recoverable, but only by an undo the
 * user never asked to spend.
 */
function applyMarkdownPrefix(
  block: Block,
  binding: CRDTbinding,
  schema: DataSchema,
  caretIndex: number,
  preserveType: boolean = false,
  suppressed: SuppressedInputRule | null = null,
): {
  block: Block;
  ops: Operation[];
  removedPrefixLength: number;
  /** Recipe to take the promotion back; `caretAfter` is the caller's to fill. */
  revert: Omit<BlockPrefixRevert, "caretAfter"> | null;
} {
  if (!isTextualBlock(block)) {
    return { block, ops: [], removedPrefixLength: 0, revert: null };
  }
  // Prefix conversion morphs the block through generic flat ops, which cannot
  // reinterpret a document that owns the block's content surface — keep the
  // literal prefix there until a feature owns the conversion. Supplemental mark
  // documents survive the morph in place, so `- ` still makes a list of a
  // paragraph carrying an inline formula.
  if (hasStructuredBlockAuthority(block)) {
    return { block, ops: [], removedPrefixLength: 0, revert: null };
  }
  const text = getVisibleTextFromRuns(block.charRuns);
  const ops: Operation[] = [];
  let removedPrefixLength = 0;
  const oldType = block.type;

  // Revert bookkeeping: which rule fired, the literal text it ate, and the
  // pre-rule values of every field it set. Captured before any mutation below,
  // because the branches morph the block in place.
  let ruleId: string | null = null;
  let removedText = "";
  const touchedFields = new Set<string>();
  const previousFieldValues: Record<string, unknown> = {
    indent: "indent" in block ? (block as { indent: unknown }).indent : 0,
    checked:
      "checked" in block ? (block as { checked: unknown }).checked : false,
  };

  /**
   * No prefix rule fires while a revert's restored syntax still stands at this
   * block's start — otherwise the next keystroke promotes the literal text the
   * user just asked to keep. Keyed on the text rather than the rule that armed
   * it, because the prefixes overlap: a reverted "- [ ] " is still a `- ` the
   * bullet rule would happily claim.
   */
  const suppressedHere =
    suppressed != null &&
    suppressed.blockId === block.id &&
    text.startsWith(suppressed.prefix);

  /**
   * Whether this edit landed inside the matched trigger of `length` — typing
   * the final space of "# ", or backspacing the `x` out of "#x hello". Either
   * way the user was working on the syntax itself, which is what separates a
   * promotion they asked for from one an unrelated edit stumbled into. Deleting
   * into the trigger leaves the caret partway through it, so this is a range
   * rather than an exact landing.
   */
  const caretCompletes = (length: number) => caretIndex <= length;

  // Calculate indent level from leading spaces (2 spaces = 1 indent)
  const leadingSpaces = text.match(/^ +/)?.[0].length || 0;
  const indentLevel = Math.floor(leadingSpaces / 2);
  const textAfterSpaces = text.slice(leadingSpaces);
  const numberedMatch = textAfterSpaces.match(/^(\d+)\. /);

  // Helper to remove prefix characters (mutates block.charRuns, generates text_delete op)
  const removePrefix = (startIdx: number, endIdx: number) => {
    const charIds: string[] = [];
    let visibleCount = 0;
    for (const { id } of iterateVisibleChars(block.charRuns)) {
      if (visibleCount >= startIdx && visibleCount < endIdx) {
        charIds.push(id);
      }
      visibleCount++;
      if (visibleCount >= endIdx) break;
    }
    if (charIds.length > 0) {
      block.charRuns = deleteFromRuns(block.charRuns, charIds);
      const deleteOp: TextDelete = {
        op: "text_delete",
        id: binding.nextId(),
        clock: binding.getClock(),
        pageId: binding.pageId,
        blockId: block.id,
        charIds,
      };
      ops.push(deleteOp);
      removedPrefixLength += charIds.length;
      removedText += text.slice(startIdx, endIdx);
    }
  };

  // Helper to emit block_set ops for type/property changes
  const setBlockField = (field: string, value: any) => {
    touchedFields.add(field);
    const setOp: BlockSet = {
      op: "block_set",
      id: binding.nextId(),
      clock: binding.getClock(),
      pageId: binding.pageId,
      blockId: block.id,
      field,
      value,
    };
    ops.push(setOp);
  };

  // Check for list markers. Each branch morphs to a specific type; skip it when
  // that type is not authorable in this schema, leaving the literal prefix in
  // place (a no-op for an unrestricted schema, where every type is allowed).
  if (
    textAfterSpaces.startsWith("- [ ] ") &&
    schema.isBlockAllowed("todo_list") &&
    caretCompletes(leadingSpaces + 6) &&
    !suppressedHere
  ) {
    // Unchecked todo list
    ruleId = "todo_list";
    (block as any).type = "todo_list";
    (block as any).checked = false;
    (block as any).indent = indentLevel;
    removePrefix(0, leadingSpaces + 6);
    if (oldType !== "todo_list") setBlockField("type", "todo_list");
    setBlockField("checked", false);
    setBlockField("indent", indentLevel);
  } else if (
    (textAfterSpaces.startsWith("- [x] ") ||
      textAfterSpaces.startsWith("- [X] ")) &&
    schema.isBlockAllowed("todo_list") &&
    caretCompletes(leadingSpaces + 6) &&
    !suppressedHere
  ) {
    // Checked todo list
    ruleId = "todo_list";
    (block as any).type = "todo_list";
    (block as any).checked = true;
    (block as any).indent = indentLevel;
    removePrefix(0, leadingSpaces + 6);
    if (oldType !== "todo_list") setBlockField("type", "todo_list");
    setBlockField("checked", true);
    setBlockField("indent", indentLevel);
  } else if (
    textAfterSpaces.match(/^[-*+] /) &&
    schema.isBlockAllowed("bullet_list") &&
    caretCompletes(leadingSpaces + 2) &&
    !suppressedHere
  ) {
    // Bullet list
    ruleId = "bullet_list";
    (block as any).type = "bullet_list";
    (block as any).indent = indentLevel;
    removePrefix(0, leadingSpaces + 2);
    if (oldType !== "bullet_list") setBlockField("type", "bullet_list");
    setBlockField("indent", indentLevel);
  } else if (
    numberedMatch &&
    schema.isBlockAllowed("numbered_list") &&
    caretCompletes(leadingSpaces + numberedMatch[0].length) &&
    !suppressedHere
  ) {
    // Numbered list
    const match = numberedMatch;
    if (match) {
      ruleId = "numbered_list";
      (block as any).type = "numbered_list";
      (block as any).indent = indentLevel;
      removePrefix(0, leadingSpaces + match[0].length);
      if (oldType !== "numbered_list") setBlockField("type", "numbered_list");
      setBlockField("indent", indentLevel);
    }
  } else if (
    text.startsWith("### ") &&
    schema.isBlockAllowed("heading3") &&
    caretCompletes(4) &&
    !suppressedHere
  ) {
    ruleId = "heading3";
    block.type = "heading3";
    removePrefix(0, 4);
    if (oldType !== "heading3") setBlockField("type", "heading3");
  } else if (
    text.startsWith("## ") &&
    schema.isBlockAllowed("heading2") &&
    caretCompletes(3) &&
    !suppressedHere
  ) {
    ruleId = "heading2";
    block.type = "heading2";
    removePrefix(0, 3);
    if (oldType !== "heading2") setBlockField("type", "heading2");
  } else if (
    text.startsWith("# ") &&
    schema.isBlockAllowed("heading1") &&
    caretCompletes(2) &&
    !suppressedHere
  ) {
    ruleId = "heading1";
    block.type = "heading1";
    removePrefix(0, 2);
    if (oldType !== "heading1") setBlockField("type", "heading1");
  } else if (
    text.startsWith("> ") &&
    schema.isBlockAllowed("quote") &&
    caretCompletes(2) &&
    !suppressedHere
  ) {
    ruleId = "quote";
    block.type = "quote";
    removePrefix(0, 2);
    if (oldType !== "quote") setBlockField("type", "quote");
  } else if (
    text.match(/^-{3,}$/) &&
    schema.isBlockAllowed("line") &&
    caretCompletes(text.length) &&
    !suppressedHere
  ) {
    // Line/divider block - three or more dashes with nothing else
    // Generate text_delete for all visible chars before clearing
    const allCharIds: string[] = [];
    for (const { id } of iterateVisibleChars(block.charRuns)) {
      allCharIds.push(id);
    }
    if (allCharIds.length > 0) {
      block.charRuns = deleteFromRuns(block.charRuns, allCharIds);
      const deleteOp: TextDelete = {
        op: "text_delete",
        id: binding.nextId(),
        clock: binding.getClock(),
        pageId: binding.pageId,
        blockId: block.id,
        charIds: allCharIds,
      };
      ops.push(deleteOp);
      removedPrefixLength += allCharIds.length;
      removedText = text;
    }
    ruleId = "line";
    (block as any).type = "line";
    (block as any).charRuns = [];
    setBlockField("type", "line");
  } else if (
    text === "```" &&
    schema.isBlockAllowed("code") &&
    caretCompletes(text.length) &&
    !suppressedHere
  ) {
    // Code block — three backticks on their own line. Like math (and unlike the
    // void `line`), code is textual, so the caret stays inside the (now empty)
    // block; the bottom of insertText clamps the cursor into the cleared block.
    // Drop the three
    // backticks and morph to a code block; `language` initializes to "" from the
    // code descriptor's defaults on every peer (so only the type op is needed).
    const allCharIds: string[] = [];
    for (const { id } of iterateVisibleChars(block.charRuns)) {
      allCharIds.push(id);
    }
    if (allCharIds.length > 0) {
      block.charRuns = deleteFromRuns(block.charRuns, allCharIds);
      const deleteOp: TextDelete = {
        op: "text_delete",
        id: binding.nextId(),
        clock: binding.getClock(),
        pageId: binding.pageId,
        blockId: block.id,
        charIds: allCharIds,
      };
      ops.push(deleteOp);
      removedPrefixLength += allCharIds.length;
      removedText = text;
    }
    ruleId = "code";
    (block as any).type = "code";
    (block as any).language = "";
    (block as any).charRuns = [];
    (block as any).formats = [];
    setBlockField("type", "code");
  } else if (!preserveType) {
    if (oldType !== "paragraph") {
      (block as any).type = "paragraph";
      setBlockField("type", "paragraph");
    }
    // Chars stay as-is with formatting preserved
  }

  // Only a rule that actually promoted the block is revertible; the
  // `!preserveType` reset above is a demotion, not an auto-format.
  const revert: Omit<BlockPrefixRevert, "caretAfter"> | null = ruleId
    ? {
        kind: "block-prefix",
        ruleId,
        blockId: block.id,
        removedText,
        previousType: oldType,
        previousFields: Object.fromEntries(
          [...touchedFields]
            .filter((f) => f !== "type")
            .map((f) => [f, previousFieldValues[f]]),
        ),
      }
    : null;
  return { block, ops, removedPrefixLength, revert };
}

/**
 * Take back the markdown auto-format that fired on the last keystroke, putting
 * the literal syntax the user typed back in place ("# " stays "# " instead of
 * becoming a heading). Bound to undo and to Backspace; returns `null` when
 * nothing is armed so both callers fall through to their normal behavior.
 *
 * This emits a FORWARD edit rather than replaying the transform's inverses: the
 * undo stack groups a whole event drain, so the rule's ops aren't separable
 * there, and re-inserting the text as a fresh edit merges cleanly against
 * whatever peers did in the meantime.
 */
export function revertInputRule(state: EditorState): ActionResult | null {
  const record = state.ui.revertibleInputRule;
  if (!record) return null;
  // A feature-owned record is opaque here: the feature claims the same
  // `REVERT_INPUT_RULE` action ahead of this default and undoes its own
  // transform. Returning null lets Backspace and undo fall through unharmed
  // when that feature is not installed.
  if (record.kind === "feature") return null;

  const block = findBlock(state.document.page, record.blockId);
  if (!block || block.deleted) return null;

  const binding = state.CRDTbinding;
  const ops: Operation[] = [];
  let pageAcc = state.document.page;
  let caret: number;
  let suppressedInputRule: SuppressedInputRule | null =
    state.ui.suppressedInputRule;

  if (record.kind === "block-prefix") {
    const restore = (field: string, value: unknown) => {
      const op: BlockSet = {
        op: "block_set",
        id: binding.nextId(),
        clock: binding.getClock(),
        pageId: binding.pageId,
        blockId: record.blockId,
        field,
        value,
      };
      ops.push(op);
      pageAcc = applyOps(pageAcc, [op], state.schema);
    };
    if (block.type !== record.previousType) {
      restore("type", record.previousType);
    }
    // Only fields the restored type actually declares — the reducer drops a set
    // for anything else (a paragraph has no `indent`), so emitting it would just
    // broadcast a no-op.
    const declared = state.schema.getDescriptor(record.previousType)?.fields;
    for (const [field, value] of Object.entries(record.previousFields)) {
      if (declared && field in declared) restore(field, value);
    }

    if (record.removedText.length > 0) {
      const { newPage, op } = insertCharsAtPosition(
        pageAcc,
        record.blockId,
        0,
        record.removedText,
        binding,
      );
      pageAcc = newPage;
      ops.push(op);
    }
    caret = record.caretAfter + record.removedText.length;
    // The block once again starts with the syntax that promoted it, and block
    // prefixes match on block start rather than on the caret — without this the
    // very next keystroke would promote it right back.
    suppressedInputRule = {
      blockId: record.blockId,
      prefix: record.removedText,
    };
  } else {
    const { marker, start, innerLen } = record;
    const unmarked = markCharsInRange(
      pageAcc,
      record.blockId,
      start,
      start + innerLen,
      { type: record.markType } as Mark,
      false,
      binding,
    );
    pageAcc = unmarked.newPage;
    ops.push(unmarked.op);

    // Closing delimiter first: inserting at the start would shift the end index.
    for (const at of [start + innerLen, start]) {
      const { newPage, op } = insertCharsAtPosition(
        pageAcc,
        record.blockId,
        at,
        marker,
        binding,
      );
      pageAcc = newPage;
      ops.push(op);
    }
    caret = start + innerLen + marker.length * 2;
  }

  if (ops.length === 0) return null;

  const blockIndex = pageAcc.blocks.findIndex(
    (b) => b.id === record.blockId && !b.deleted,
  );
  if (blockIndex === -1) return null;
  invalidateBlockCache(pageAcc.blocks[blockIndex]);

  let newState: EditorState = {
    ...state,
    document: { ...state.document, page: pageAcc },
  };
  newState = moveCursorToPosition(newState, blockIndex, caret);
  // `moveCursorToPosition` clears both slots on the way through; re-arm the
  // suppression it must outlive.
  newState = {
    ...newState,
    ui: { ...newState.ui, revertibleInputRule: null, suppressedInputRule },
  };
  return { state: newState, ops };
}

/**
 * Merge `source` into the end of `target`, emitting CRDT ops for everything
 * (text move + format transfer + block delete) so local apply, remote apply,
 * and undo all see the same change. No callers should ever splice the page
 * by hand alongside this.
 *
 * Mirrors the structure of `splitBlock` (which transfers formats onto
 * newly-inserted chars in a sibling block). The crucial bit is that
 * `insertCharsAtPosition` allocates FRESH char IDs in target's id-space —
 * undo's `text_delete` inverse targets those new ids and cleanly removes
 * the moved content from target, leaving source's tombstoned chars to be
 * restored by the inverse of `block_delete(source)`.
 *
 * Cursor positioning is the caller's responsibility: look up
 * `newPage.blocks.findIndex(b => b.id === target.id && !b.deleted)` after
 * this returns. The surviving block keeps target's id and original array
 * position; source is tombstoned at its original position.
 */
export function mergeBlocksOps(
  page: Page,
  source: Block,
  target: Block,
  binding: CRDTbinding,
  schema: DataSchema,
  applyMarkdown: boolean = true,
  suppressed: SuppressedInputRule | null = null,
): {
  newPage: Page;
  ops: Operation[];
  joinPoint: number;
  insertedRange: { blockId: string; from: number; to: number } | null;
  removedPrefixLength: number;
} {
  const ops: Operation[] = [];
  let pageAcc = page;
  const joinPoint = isTextualBlock(target)
    ? getVisibleLength(target.charRuns)
    : 0;
  let insertedRange: { blockId: string; from: number; to: number } | null =
    null;
  // Visible chars the post-merge markdown detection stripped from the block
  // start ("1. " → numbered list). Callers placing a caret at a pre-merge
  // offset must shift it left by this much.
  let removedPrefixLength = 0;

  // A block-authoritative attachment cannot be flattened into another block by
  // generic char-run operations. Supplemental attachments are different: their
  // feature clone facets can mint target-scoped identities, and the covering
  // marks can then be re-addressed to those clones below.
  if (
    hasStructuredBlockAuthority(source) ||
    hasStructuredBlockAuthority(target)
  ) {
    return {
      newPage: page,
      ops,
      joinPoint,
      insertedRange,
      removedPrefixLength,
    };
  }

  // Re-adopt any attachment a source mark references but the block no longer
  // carries (a local view that dropped it, or an earlier merge that fossilized
  // a cross-block reference) so the clone below re-addresses it properly.
  source = withAdoptedMarkAttachments(source, page, schema);

  const sourceStructuredMarks = resolveStructuredMarkRanges(source, schema);
  const clonedContent =
    sourceStructuredMarks.length > 0
      ? cloneStructuredBlockContent(source, target.id, binding, schema)
      : {
          structuredContent: {},
          clonedContentIds: {},
          ops: [] as const,
        };
  // A feature that cannot clone one of its attachments keeps the old
  // conservative behavior: do not tombstone the only block that owns it. The
  // same refusal covers a clone that silently skipped an attachment a mark
  // still references — re-addressing below would keep the source-scoped id and
  // strand it on the block this merge deletes. Checked before any op is
  // emitted, so the refusal leaves nothing behind.
  if (
    !clonedContent ||
    !structuredMarkClonesComplete(
      source,
      clonedContent.clonedContentIds,
      schema,
    )
  ) {
    return {
      newPage: page,
      ops,
      joinPoint,
      insertedRange,
      removedPrefixLength,
    };
  }
  if (clonedContent.ops.length > 0) {
    ops.push(...clonedContent.ops);
    pageAcc = applyOps(pageAcc, [...clonedContent.ops], schema);
  }

  // Non-textual source can't contribute content; just tombstone it.
  if (isTextualBlock(source) && isTextualBlock(target)) {
    const sourceText = getVisibleTextFromRuns(source.charRuns);

    if (sourceText.length > 0) {
      const { newPage: pageAfterInsert, op: insertOp } = insertCharsAtPosition(
        pageAcc,
        target.id,
        joinPoint,
        sourceText,
        binding,
      );
      pageAcc = pageAfterInsert;
      ops.push(insertOp);
      insertedRange = {
        blockId: target.id,
        from: joinPoint,
        to: joinPoint + sourceText.length,
      };

      // Re-target source's format spans onto the freshly-inserted chars.
      const sourceIds = [...iterateVisibleChars(source.charRuns)].map(
        ({ id }) => id,
      );
      const targetAfter = findBlock(pageAcc, target.id);
      const targetIds =
        targetAfter && isTextualBlock(targetAfter)
          ? [...iterateVisibleChars(targetAfter.charRuns)].map(({ id }) => id)
          : [];
      const insertedIds = targetIds.slice(-sourceText.length);

      if (sourceIds.length === insertedIds.length) {
        const sourceToInserted = new Map<string, string>();
        for (let i = 0; i < sourceIds.length; i++) {
          sourceToInserted.set(sourceIds[i], insertedIds[i]);
        }

        const formatOps: MarkSet[] = [];
        for (const span of source.formats) {
          const coveredIds = sourceIds
            .filter((id) =>
              isCharIdInRange(
                source.charRuns,
                id,
                span.startCharId,
                span.endCharId,
              ),
            )
            .map((id) => sourceToInserted.get(id)!);
          if (coveredIds.length === 0) continue;
          const format =
            schema.cloneStructuredMark(span.format.type, {
              mark: span.format,
              sourceBlockId: source.id,
              targetBlockId: target.id,
              attachments: source.structuredContent,
              clonedContentIds: clonedContent.clonedContentIds,
            }) ?? span.format;
          formatOps.push({
            op: "mark_set",
            id: binding.nextId(),
            clock: binding.getClock(),
            pageId: binding.pageId,
            blockId: target.id,
            charIds: coveredIds,
            format,
            value: true,
          });
        }
        if (formatOps.length > 0) {
          ops.push(...formatOps);
          pageAcc = applyOps(pageAcc, formatOps, schema);
        }
      }
    }
  }

  const deleteOp: Operation = {
    op: "block_delete",
    id: binding.nextId(),
    clock: binding.getClock(),
    pageId: binding.pageId,
    blockId: source.id,
  };
  ops.push(deleteOp);
  pageAcc = applyOps(pageAcc, [deleteOp], schema);

  // Post-merge markdown detection on the surviving paragraph (e.g. backspacing
  // such that target's text now starts with "1. " should convert it to a
  // numbered list). Clone before passing to applyMarkdownPrefix — that
  // function mutates its argument in place; we don't want that bleeding into
  // pageAcc. The ops it returns are applied via applyOps for parity.
  const targetAfterMerge = findBlock(pageAcc, target.id);
  if (
    applyMarkdown &&
    targetAfterMerge &&
    !targetAfterMerge.deleted &&
    targetAfterMerge.type === "paragraph" &&
    isTextualBlock(targetAfterMerge)
  ) {
    const clone = { ...targetAfterMerge } as Block;
    const prefix = applyMarkdownPrefix(
      clone,
      binding,
      schema,
      joinPoint,
      false,
      suppressed,
    );
    if (prefix.ops.length > 0) {
      ops.push(...prefix.ops);
      pageAcc = applyOps(pageAcc, prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }
  }

  return {
    newPage: pageAcc,
    ops,
    joinPoint,
    insertedRange,
    removedPrefixLength,
  };
}

// Helper function to get selection range in proper order (start to end)
export function getSelectionRange(
  state: EditorState,
): { start: Position; end: Position } | null {
  if (!state.document.selection || state.document.selection.isCollapsed)
    return null;

  const { anchor, focus } = state.document.selection;

  // Compare positions to determine which is start and which is end
  if (
    anchor.blockIndex < focus.blockIndex ||
    (anchor.blockIndex === focus.blockIndex &&
      anchor.textIndex < focus.textIndex)
  ) {
    return { start: anchor, end: focus };
  } else {
    return { start: focus, end: anchor };
  }
}

/**
 * Act on a resolved editing unit `[from, to)` (from a node/mark's `deleteUnit`
 * seam) per the selection model: a multi-part construct is SELECTED (so you see
 * it before the next press deletes it), a plain leaf is deleted outright. This is
 * the one place the unit delete converges for every direction and content type,
 * so the only type-specific knowledge upstream is "where is the unit", never "how
 * do I delete it".
 */
function applyDeleteUnit(
  state: EditorState,
  blockIndex: number,
  blockId: string,
  from: number,
  to: number,
  isConstruct: boolean,
): ActionResult {
  if (isConstruct) {
    const selected = updateSelection(state, {
      anchor: { blockIndex, textIndex: from },
      focus: { blockIndex, textIndex: to },
    });
    return {
      state: moveCursorToPosition(selected, blockIndex, to, true),
      ops: [],
    };
  }
  const { newPage, op } = deleteCharsInRange(
    state.document.page,
    blockId,
    from,
    to,
    state.CRDTbinding,
  );
  invalidateBlockCache(newPage.blocks[blockIndex]);
  return {
    state: moveCursorToPosition(
      { ...state, document: { ...state.document, page: newPage } },
      blockIndex,
      from,
      true,
    ),
    ops: [op],
  };
}

/**
 * Delete what is selected, routing through whichever layer owns it.
 *
 * A nested content selection, or a flat range a feature claims, belongs to that
 * feature's tree — the deletion has to go through `insertText(state, "")` so the
 * tree rewrites its own attachment, rather than through the flat char path which
 * would edit the compatibility projection underneath it. Everything else is
 * ordinary flat text.
 *
 * The `!isCollapsed` guard is load-bearing: `ownsInput` answers "does a feature
 * claim input here", which a bare caret parked in a chip also satisfies. Without
 * it a cut with a collapsed selection routes into the tree, which has no range
 * to delete, and emits nothing — the clipboard gets the copy and the document
 * keeps the text.
 *
 * This is the one definition. Cmd+X (the {@link CUT} action), the async
 * `editor.cut()` clipboard path, and the SDK's `deleteRange("selection")` all
 * call it, because three hand-copied versions of this branch had already drifted
 * apart once.
 */
export function deleteSelectionThroughOwner(state: EditorState): ActionResult {
  return state.document.contentSelection ||
    (state.document.selection &&
      !state.document.selection.isCollapsed &&
      state.schema.ownsInput("before-insert", state, ""))
    ? insertText(state, "")
    : deleteSelectedText(state);
}

/**
 * Order key for the empty paragraph a deletion leaves behind when it wipes out
 * every block it touched. The replacement has to land *where the deleted
 * content was*, so it is anchored after the nearest block still alive above the
 * range. `orderKeyAfter(blocks, null)` is NOT "append" — it mints a key before
 * every existing block (that is how {@link prependLeadingParagraph} puts a
 * paragraph at the head of the document), so passing null here would float the
 * replacement above the surviving content, most visibly above the document's
 * title heading. Only a deletion with nothing left above it falls back to that.
 */
function replacementParagraphOrderKey(page: Page, beforeIndex: number): string {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const above = page.blocks[i];
    if (above && !above.deleted) return orderKeyAfter(page.blocks, above.id);
  }
  return orderKeyAfter(page.blocks, null);
}

// Helper function to delete selected text
/**
 * Delete selected text.
 * Returns new state + CRDT operations for the deletion.
 */
export function deleteSelectedText(state: EditorState): ActionResult {
  // A formula the selection takes only part of loses that part and stays;
  // what is left is a plain flat range (possibly empty) for the code below.
  const inside = deleteSelectionInsideParts(state);
  if (inside.ops.length === 0) return deleteFlatSelectedText(inside.state);
  const rest = deleteFlatSelectedText(inside.state);
  return { state: rest.state, ops: [...inside.ops, ...rest.ops] };
}

/**
 * Delete the selected part of each formula the flat selection starts or ends
 * inside (see `selectionInsideParts`), through the formula's own editing, and
 * leave the rest of the selection — the text between those formulas — as an
 * ordinary flat selection with the caret on its focus. Unchanged state when
 * the selection holds no such part.
 *
 * A formula keeps its one flat character whatever is cut out of it, so the
 * flat positions of the rest stay valid across the cut.
 */
export function deleteSelectionInsideParts(state: EditorState): ActionResult {
  const selection = state.document.selection;
  const parts = selectionInsideParts(state);
  if (!selection || parts.length === 0) return { state, ops: [] };
  const rest = flatRangeOutsideParts(selection, parts);
  const junction: Position = rest
    ? rest.focus
    : {
        blockIndex: parts[0].run.blockIndex,
        textIndex:
          parts[0].side === "start"
            ? parts[0].run.endIndex
            : parts[0].run.startIndex,
      };

  const ops: Operation[] = [];
  let next = state;
  for (const part of parts) {
    const held = updateContentSelection(next, part.selection);
    if (!held.document.contentSelection) continue;
    const cut = insertText(held, "");
    next = cut.state;
    ops.push(...cut.ops);
  }
  next = updateCursor(updateContentSelection(next, null), junction);
  next = updateSelection(
    next,
    rest ? { anchor: rest.anchor, focus: rest.focus } : null,
  );
  return { state: next, ops };
}

function deleteFlatSelectedText(state: EditorState): ActionResult {
  // Note: Cache will naturally miss due to content length change
  // Only clear for multi-block operations below
  state = expandSelectionAroundStructuredMarks(state);
  const range = getSelectionRange(state);
  if (!range) return { state, ops: [] };

  // A structured mark's anchor char is not editable text. Mixed flat ranges
  // expand clipped edge marks to whole atomic units; only a still-partial
  // coverage is refused here.
  if (selectionPartiallyIntersectsStructuredMark(state)) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];
  let { start, end } = range;

  if (start.blockIndex === end.blockIndex) {
    // Single block selection
    const block = state.document.page.blocks[start.blockIndex];
    if (!block || block.deleted) return { state, ops: [] };

    // Handle whole-block deletion. Non-text visual blocks and contained textual
    // blocks (code/math) use anchor === focus with isCollapsed=false to mean the
    // block itself is selected, not an empty character range.
    if (
      start.textIndex === end.textIndex &&
      (!isTextualBlock(block) || isPreformattedType(block.type))
    ) {
      // Delete the selected block — tombstone (don't splice) so undo can find it
      const blockDeleteOp: Operation = {
        op: "block_delete",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: block.id,
      };
      ops.push(blockDeleteOp);

      const wasOnlyVisibleBlock =
        state.document.page.blocks.filter((candidate) => !candidate.deleted)
          .length === 1;

      // Tombstone the deleted block in place
      const tombstonedBlocks = [...state.document.page.blocks];
      tombstonedBlocks[start.blockIndex] = { ...block, deleted: true };

      let finalBlocks = tombstonedBlocks;
      let cursorBlockIndex = start.blockIndex;

      if (wasOnlyVisibleBlock) {
        // Put a new empty paragraph where the block was (the tombstone stays
        // in place). Nothing else is visible here, so this resolves to the head
        // of the document — but go through the helper so the intent is "in the
        // deleted block's place", not "before everything".
        const emptyParagraphId = state.CRDTbinding.nextId();
        const orderKey = replacementParagraphOrderKey(
          state.document.page,
          start.blockIndex,
        );
        const emptyParagraph: Block = {
          id: emptyParagraphId,
          orderKey,
          type: "paragraph",
          charRuns: [],
          formats: [],
        };

        const blockInsertOp: Operation = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey,
          blockId: emptyParagraphId,
          blockType: "paragraph",
        };
        ops.push(blockInsertOp);

        finalBlocks = [...tombstonedBlocks, emptyParagraph];
        cursorBlockIndex = finalBlocks.length - 1;
      } else {
        // Move cursor to the next visible block, or previous if at end
        let nextVisible = -1;
        for (let i = start.blockIndex + 1; i < finalBlocks.length; i++) {
          if (!finalBlocks[i].deleted) {
            nextVisible = i;
            break;
          }
        }
        if (nextVisible === -1) {
          for (let i = start.blockIndex - 1; i >= 0; i--) {
            if (!finalBlocks[i].deleted) {
              nextVisible = i;
              break;
            }
          }
        }
        cursorBlockIndex = nextVisible === -1 ? 0 : nextVisible;
      }

      const newPage = { ...state.document.page, blocks: finalBlocks };

      let newState: EditorState = {
        ...state,
        document: { ...state.document, page: newPage },
      };
      newState = moveCursorToPosition(newState, cursorBlockIndex, 0);
      newState = clearSelection(newState);
      return { state: newState, ops };
    }

    // SAFETY: Convert selection to CRDT and back for validation against
    // concurrent updates. Whole-block selections are handled above because an
    // anchor === focus selection has no character range to convert.
    const crdtRange = selectionRangeToCRDT(state.document.page, range);
    if (!crdtRange) return { state, ops: [] };

    const freshRange = crdtToSelectionRange(state.document.page, crdtRange);
    if (!freshRange) return { state, ops: [] };
    start = freshRange.start;
    end = freshRange.end;

    // Handle text block deletion using CRDT helper
    const { newPage: pageAfterCharDelete, op } = deleteCharsInRange(
      state.document.page,
      block.id,
      start.textIndex,
      end.textIndex,
      state.CRDTbinding,
    );
    ops.push(op);

    // A structured mark wholly inside the range dies with its chars; delete
    // the attachments it referenced in the same transaction (computed against
    // the pre-delete block, whose runs are still resolvable).
    const attachmentCleanupOps = structuredMarkCleanupOps(
      block,
      start.textIndex,
      end.textIndex,
      state.CRDTbinding,
      state.schema,
    );
    ops.push(...attachmentCleanupOps);
    const pageAfterDelete = applyOps(
      pageAfterCharDelete,
      attachmentCleanupOps,
      state.schema,
    );

    const blockCopy = pageAfterDelete.blocks[start.blockIndex];

    // Re-run markdown-prefix promotion only from the neutral paragraph base.
    // `applyMarkdownPrefix` promotes by text content ("- " → list, "# " →
    // heading, …), so gating on `paragraph` is intentional, not incidental: an
    // already-promoted heading/list — or a code block holding literal "- foo" —
    // must not silently re-morph when its text is edited. (This is the same
    // "paragraph is the base type" convention as the schema's fallback codec.)
    let removedPrefixLength = 0;
    if (block.type === "paragraph") {
      const prefix = applyMarkdownPrefix(
        blockCopy,
        state.CRDTbinding,
        state.schema,
        start.textIndex,
        false,
        state.ui.suppressedInputRule,
      );
      ops.push(...prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }

    invalidateBlockCache(blockCopy);

    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: pageAfterDelete },
    };
    newState = moveCursorToPosition(
      newState,
      start.blockIndex,
      Math.max(0, start.textIndex - removedPrefixLength),
    );
    newState = clearSelection(newState);
    return { state: newState, ops };
  } else {
    // SAFETY: Convert selection to CRDT and back for validation against
    // concurrent updates.
    const crdtRange = selectionRangeToCRDT(state.document.page, range);
    if (!crdtRange) return { state, ops: [] };

    const freshRange = crdtToSelectionRange(state.document.page, crdtRange);
    if (!freshRange) return { state, ops: [] };
    start = freshRange.start;
    end = freshRange.end;

    // Multi-block selection
    const startBlock = state.document.page.blocks[start.blockIndex];
    const endBlock = state.document.page.blocks[end.blockIndex];
    if (!startBlock || startBlock.deleted || !endBlock || endBlock.deleted) {
      return { state, ops: [] };
    }

    const startHasStructuredAuthority = hasStructuredBlockAuthority(startBlock);
    const endHasStructuredAuthority = hasStructuredBlockAuthority(endBlock);
    if (startHasStructuredAuthority || endHasStructuredAuthority) {
      // A flat cross-block range cannot address an internal tree position.
      // Treat an authoritative endpoint as one atomic block while preserving
      // the unselected prose endpoint. This restores replacement/cut semantics
      // without ever editing the tree's compatibility projection.
      let page = state.document.page;
      let survivorBlockId: string | undefined;
      let survivorTextIndex = 0;

      if (!startHasStructuredAuthority && isTextualBlock(startBlock)) {
        const startLength = getVisibleLength(startBlock.charRuns);
        if (start.textIndex < startLength) {
          const deleted = deleteCharsInRange(
            page,
            startBlock.id,
            start.textIndex,
            startLength,
            state.CRDTbinding,
          );
          const cleanup = structuredMarkCleanupOps(
            startBlock,
            start.textIndex,
            startLength,
            state.CRDTbinding,
            state.schema,
          );
          page = applyOps(deleted.newPage, cleanup, state.schema);
          ops.push(deleted.op, ...cleanup);
        }
        survivorBlockId = startBlock.id;
        survivorTextIndex = start.textIndex;
      } else if (!endHasStructuredAuthority && isTextualBlock(endBlock)) {
        if (end.textIndex > 0) {
          const deleted = deleteCharsInRange(
            page,
            endBlock.id,
            0,
            end.textIndex,
            state.CRDTbinding,
          );
          const cleanup = structuredMarkCleanupOps(
            endBlock,
            0,
            end.textIndex,
            state.CRDTbinding,
            state.schema,
          );
          page = applyOps(deleted.newPage, cleanup, state.schema);
          ops.push(deleted.op, ...cleanup);
        }
        survivorBlockId = endBlock.id;
      }

      const deleteFrom =
        survivorBlockId === startBlock.id
          ? start.blockIndex + 1
          : start.blockIndex;
      const deleteTo =
        survivorBlockId === endBlock.id ? end.blockIndex - 1 : end.blockIndex;
      const deleteOps: Operation[] = [];
      for (let i = deleteFrom; i <= deleteTo; i++) {
        const block = state.document.page.blocks[i];
        if (!block || block.deleted || block.id === survivorBlockId) continue;
        deleteOps.push({
          op: "block_delete",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          blockId: block.id,
        });
      }
      ops.push(...deleteOps);
      page = applyOps(page, deleteOps);

      if (!survivorBlockId) {
        const blockId = state.CRDTbinding.nextId();
        const insert: BlockInsert = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey: replacementParagraphOrderKey(page, start.blockIndex),
          blockId,
          blockType: "paragraph",
        };
        ops.push(insert);
        page = applyOps(page, [insert]);
        survivorBlockId = blockId;
      }

      const survivorIndex = findBlockIndex(page, survivorBlockId);
      const survivor = page.blocks[survivorIndex];
      if (survivor) invalidateBlockCache(survivor);
      let newState: EditorState = {
        ...state,
        document: { ...state.document, page },
      };
      newState = moveCursorToPosition(
        newState,
        survivorIndex,
        survivorTextIndex,
      );
      return { state: clearSelection(newState), ops };
    }

    // Handle case where selection includes image blocks
    const startIsText = isTextualBlock(startBlock);
    const endIsText = isTextualBlock(endBlock);

    // If both start and end are non-text blocks, or if we're selecting multiple blocks
    // and at least one endpoint is a non-text block, we need special handling
    if (!startIsText || !endIsText) {
      // Delete all blocks in the range
      let deletedVisibleCount = 0;
      for (let i = start.blockIndex; i <= end.blockIndex; i++) {
        const blockToDelete = state.document.page.blocks[i];
        if (!blockToDelete || blockToDelete.deleted) continue;
        deletedVisibleCount++;
        const blockDeleteOp: Operation = {
          op: "block_delete",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          blockId: blockToDelete.id,
        };
        ops.push(blockDeleteOp);
      }

      // Check if we need to create an empty paragraph (all blocks will be
      // deleted). Count the blocks this range actually removes rather than its
      // index span: `blockIndex` is the raw array index and tombstones are
      // never spliced out, so on a well-edited page the span runs well ahead of
      // the visible count and would claim "everything is gone" while blocks —
      // the title heading above all — are still standing.
      const visibleBlocksCount = state.view.visibleBlocks.length;
      const deletingAllBlocks = deletedVisibleCount >= visibleBlocksCount;

      if (deletingAllBlocks) {
        const emptyParagraphId = state.CRDTbinding.nextId();

        const blockInsertOp: Operation = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey: replacementParagraphOrderKey(
            state.document.page,
            start.blockIndex,
          ),
          blockId: emptyParagraphId,
          blockType: "paragraph",
        };
        ops.push(blockInsertOp);
      }

      // Apply operations to get new page state (blocks will be tombstoned, not removed)
      const newPage = applyOps(state.document.page, ops);

      // Find first non-deleted block at or after start position for cursor placement
      let newBlockIndex = start.blockIndex;
      while (
        newBlockIndex < newPage.blocks.length &&
        newPage.blocks[newBlockIndex].deleted
      ) {
        newBlockIndex++;
      }
      // If no non-deleted block found after start, search backwards
      if (
        newBlockIndex >= newPage.blocks.length ||
        newPage.blocks[newBlockIndex].deleted
      ) {
        newBlockIndex = start.blockIndex - 1;
        while (newBlockIndex >= 0 && newPage.blocks[newBlockIndex].deleted) {
          newBlockIndex--;
        }
      }
      // Fallback to first non-deleted block
      if (
        newBlockIndex < 0 ||
        newBlockIndex >= newPage.blocks.length ||
        newPage.blocks[newBlockIndex].deleted
      ) {
        newBlockIndex = newPage.blocks.findIndex((b: Block) => !b.deleted);
      }
      // Final fallback to 0
      if (newBlockIndex === -1) {
        newBlockIndex = 0;
      }

      let newState: EditorState = {
        ...state,
        document: { ...state.document, page: newPage },
      };
      newState = moveCursorToPosition(newState, newBlockIndex, 0);
      newState = clearSelection(newState);
      return { state: newState, ops };
    }

    // Both are text blocks - delete text from start and end, merge blocks
    // Delete from start position to end of start block
    const startBlockLen = getVisibleLength(startBlock.charRuns);
    const { newPage: pageAfterStartCharDelete, op: startDeleteOp } =
      deleteCharsInRange(
        state.document.page,
        startBlock.id,
        start.textIndex,
        startBlockLen,
        state.CRDTbinding,
      );
    ops.push(startDeleteOp);
    const startCleanupOps = structuredMarkCleanupOps(
      startBlock,
      start.textIndex,
      startBlockLen,
      state.CRDTbinding,
      state.schema,
    );
    ops.push(...startCleanupOps);
    const pageAfterStartDelete = applyOps(
      pageAfterStartCharDelete,
      startCleanupOps,
      state.schema,
    );

    // Get the chars to keep from end block (after end.textIndex)
    const endBlockText = getBlockTextContent(endBlock);
    const textToKeep = endBlockText.slice(end.textIndex);

    let pageAfterMerge = pageAfterStartDelete;
    if (textToKeep.length > 0) {
      const { newPage: pageAfterInsert, op: insertOp } = insertCharsAtPosition(
        pageAfterMerge,
        startBlock.id,
        start.textIndex,
        textToKeep,
        state.CRDTbinding,
      );
      pageAfterMerge = pageAfterInsert;
      ops.push(insertOp);
    }

    // Delete all blocks from start+1 to end (inclusive). Build the block_delete
    // ops and apply them through applyOps so the page reflects tombstones.
    const blockDeleteOps: Operation[] = [];
    for (let i = start.blockIndex + 1; i <= end.blockIndex; i++) {
      const blockToDelete = state.document.page.blocks[i];
      if (!blockToDelete || blockToDelete.deleted) continue;
      blockDeleteOps.push({
        op: "block_delete",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: blockToDelete.id,
      });
    }
    ops.push(...blockDeleteOps);

    let newPage = applyOps(pageAfterMerge, blockDeleteOps);

    // TODO: Merge format spans from both blocks
    const startBlockIndex = newPage.blocks.findIndex(
      (b: Block) => b.id === startBlock.id,
    );

    // If the merge emptied the survivor and the selection began at that block's
    // start, the user cut whole trailing lines away — collapse the leftover
    // empty block into the previous line instead of stranding an empty item
    // (e.g. an empty checkbox), provided a preceding textual block exists to
    // hold the caret. A non-textual previous block (an image) can't take a text
    // caret, so we keep the empty survivor as the caret target there.
    const survivorBlock = newPage.blocks[startBlockIndex];
    if (
      survivorBlock &&
      isTextualBlock(survivorBlock) &&
      start.textIndex === 0 &&
      getVisibleLength(survivorBlock.charRuns) === 0
    ) {
      let prevVisibleIndex = -1;
      for (let i = startBlockIndex - 1; i >= 0; i--) {
        if (!newPage.blocks[i].deleted) {
          prevVisibleIndex = i;
          break;
        }
      }
      const prevBlock =
        prevVisibleIndex !== -1 ? newPage.blocks[prevVisibleIndex] : undefined;
      if (prevBlock && isTextualBlock(prevBlock)) {
        const survivorDeleteOp: Operation = {
          op: "block_delete",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          blockId: startBlock.id,
        };
        ops.push(survivorDeleteOp);
        newPage = applyOps(newPage, [survivorDeleteOp]);

        invalidateBlockCache(prevBlock);

        let collapsedState: EditorState = {
          ...state,
          document: { ...state.document, page: newPage },
        };
        collapsedState = moveCursorToPosition(
          collapsedState,
          prevVisibleIndex,
          getVisibleLength(prevBlock.charRuns),
        );
        collapsedState = clearSelection(collapsedState);
        return { state: collapsedState, ops };
      }
    }

    let removedPrefixLength = 0;
    if (startBlockIndex !== -1) {
      const blockCopy = newPage.blocks[startBlockIndex];
      if (startBlock.type === "paragraph") {
        const prefix = applyMarkdownPrefix(
          blockCopy,
          state.CRDTbinding,
          state.schema,
          start.textIndex,
          false,
          state.ui.suppressedInputRule,
        );
        ops.push(...prefix.ops);
        removedPrefixLength = prefix.removedPrefixLength;
      }
      invalidateBlockCache(blockCopy);
    }

    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };

    newState = moveCursorToPosition(
      newState,
      start.blockIndex,
      Math.max(0, start.textIndex - removedPrefixLength),
    );
    newState = clearSelection(newState);
    return { state: newState, ops };
  }
}

/**
 * Insert text at cursor position.
 * Returns new state + CRDT operation for the insertion.
 *
 * Phase 3 refactor: Uses CRDT helpers that return { newData, op } atomically
 */
export interface InsertTextOptions {
  /**
   * Enclose a non-collapsed selection instead of replacing it when the typed
   * character is a wrap trigger — a bracket/quote pair, or a mark's
   * `selectionWrap` delimiter (`*` → emphasis, `` ` `` → code, `$` → math);
   * see `wrap-selection.ts`. Enabled by the typing path (the `INSERT_TEXT`
   * action); IME commits and programmatic inserts keep replace semantics.
   */
  wrapSelection?: boolean;
  /**
   * `false` keeps typed markdown delimiters literal: a closing `*`, `~` or
   * `` ` `` never auto-formats the text before it, and under
   * {@link wrapSelection} a delimiter never wraps the selection in its mark
   * (brackets and quotes still pair). Feature input rules see it too, so an
   * installed shortcut of the same kind (inline math's `$…$`) stays literal
   * with it. Defaults to on, as prose has it; a host turns it off for text
   * where those characters are content (a table cell of glob patterns or shell
   * snippets).
   */
  inlineMarkdown?: boolean;
}

export function insertText(
  state: EditorState,
  input: string,
  options?: InsertTextOptions,
): ActionResult {
  // A structured feature owns its nested caret separately from the flat block
  // cursor. Give schema input rules first refusal whenever either currency is
  // active; only the legacy flat-text path below requires `cursor` itself.
  if (!state.document.cursor && !state.document.contentSelection) {
    return { state, ops: [] };
  }

  // A mixed prose/tree selection remains a normal flat editor range, but every
  // structured mark it touches is an atomic unit. Expand clipped edge formulas
  // before feature ownership and replacement logic inspect the transaction.
  state = expandSelectionAroundStructuredMarks(state);

  const ops: Operation[] = [];
  const originalInput = input;
  const beforeFeature = state.schema.runInputRules(
    "before-insert",
    state,
    originalInput,
    options,
  );
  state = beforeFeature.state;
  ops.push(...beforeFeature.ops);
  if (beforeFeature.handled) return { state, ops };
  if (
    selectionPartiallyIntersectsStructuredMark(state) ||
    cursorInsideStructuredMark(state)
  ) {
    return { state, ops };
  }
  if (!state.document.cursor) return { state, ops };

  let replacedMarks: Mark[] | null = null;
  // Block typing on a selected image (but allow deletion via deleteSelectedText elsewhere)
  if (state.document.selection && !state.document.selection.isCollapsed) {
    const { anchor, focus } = state.document.selection;
    // Check if this is a single image selection (anchor and focus at same position)
    if (
      anchor.blockIndex === focus.blockIndex &&
      anchor.textIndex === focus.textIndex
    ) {
      const block = state.document.page.blocks[anchor.blockIndex];
      if (block && !block.deleted && !isTextualBlock(block)) {
        // Block typing on selected visual block (image/math/line)
        return { state, ops: [] };
      }
    }
    // Auto-surround: a typed wrap trigger encloses the selection (brackets/
    // quotes literally; a markdown delimiter applies its mark) instead of
    // replacing it. A successful wrap is the whole edit for this keystroke.
    // A selection that takes only part of a formula has no flat range a wrap
    // could enclose without swallowing the rest of the formula, so there the
    // trigger is typed over the selection like any other character.
    const insideParts = selectionInsideParts(state);
    if (options?.wrapSelection && insideParts.length === 0) {
      const wrapped = wrapSelectionOnInput(state, input, {
        marks: options.inlineMarkdown !== false,
      });
      if (wrapped) return wrapped;
    }
    // Typing over a selection takes the formatting of the text it replaces
    // (the first selected character), read before the deletion removes it.
    // Past a formula the selection only takes part of, that is the first
    // character of the text beyond it.
    const outside =
      insideParts.length > 0
        ? flatRangeOutsideParts(state.document.selection, insideParts)
        : null;
    const range =
      insideParts.length === 0
        ? getSelectionRange(state)
        : outside
          ? outside.isForward
            ? { start: outside.anchor, end: outside.focus }
            : { start: outside.focus, end: outside.anchor }
          : null;
    const firstReplaced = range
      ? state.document.page.blocks[range.start.blockIndex]
      : undefined;
    if (range && firstReplaced && isTextualBlock(firstReplaced)) {
      replacedMarks = inheritedTypingMarks(
        state,
        firstReplaced,
        range.start.textIndex + 1,
      );
    }
    // For other selections, delete them first and collect ops
    const deleteResult = deleteSelectedText(state);
    state = deleteResult.state;
    ops.push(...deleteResult.ops);
    // Ensure cursor still exists after deletion
    if (!state.document.cursor) {
      return { state, ops };
    }
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];

  if (!isTextualBlock(oldBlock)) {
    return { state, ops };
  }

  // Give the block's node/mark a chance to rewrite the typed input and/or veto
  // inline-markdown for this keystroke (the caret may be inside atomic inline
  // content). E.g. inline/block math inserts a command-separating space (`\oint`
  // + `x` → `\oint x` → ∮x, never the unknown `\ointx`) and, inside a chip, asks
  // markdown auto-format to stand down so a stray `$`/`*` can't reinterpret it.
  let suppressInlineMarkdown = false;
  let insertIndex = textIndex;
  let caretOverride: number | null = null;
  const typed = transformTypedInput(state, oldBlock, textIndex, input);
  if (typed) {
    input = typed.input;
    suppressInlineMarkdown = typed.suppressMarkdown ?? false;
    insertIndex = typed.insertAt ?? insertIndex;
    // A transform may place the caret INSIDE its inserted text (a typed script's
    // empty box drops the caret between the braces) rather than after it.
    caretOverride = typed.caret ?? null;
  }

  // Nothing left to insert — either the keystroke was empty or a node's
  // transformTypedInput swallowed it (e.g. an atomic chip vetoing the char).
  // Return whatever ops the selection-deletion above produced; don't ask the
  // CRDT layer to insert an empty run.
  if (input.length === 0) {
    // A transform may still reposition the caret with no content change — e.g.
    // typing `}` steps over a group's auto-inserted closer instead of adding a
    // literal `\}` (see mathTransformTypedInput). Honor that caret move; the
    // moved caret also clears command-entry scratch.
    if (caretOverride != null) {
      return {
        state: moveCursorToPosition(state, blockIndex, caretOverride),
        ops,
      };
    }
    return { state, ops };
  }

  // Use CRDT helper to insert chars and generate operation atomically
  const { newPage: pageAfterInsert, op } = insertCharsAtPosition(
    state.document.page,
    oldBlock.id,
    insertIndex,
    input,
    state.CRDTbinding,
  );
  ops.push(op);

  let newTextIndex = insertIndex + input.length;
  let pageAcc = pageAfterInsert;

  // The marks the typed text takes: an explicit set (a Ctrl+B toggle, or the
  // caret on the after side of a mark edge), else the marks of the text behind
  // the caret — so typing at the end of a bold run stays bold, the same way it
  // does in the middle of one (see `mark-edge.ts`).
  const typingFormats =
    state.ui.activeMarksMode.type === "explicit"
      ? state.ui.activeMarksMode.formats
      : (replacedMarks ?? inheritedTypingMarks(state, oldBlock, insertIndex));
  for (const format of typingFormats) {
    // A structured mark (inline math) can't just cover the typed chars: the
    // text becomes the new attachment's source and the flat range collapses
    // to the mark's single anchor char. Later keystrokes land at the chip
    // edge and continue the formula through the tree input rule.
    if (state.schema.structuredMark(format.type)) {
      const created = createFeatureMarkInRange(
        pageAcc,
        oldBlock.id,
        insertIndex,
        newTextIndex,
        format,
        state.CRDTbinding,
        state.schema,
      );
      if (created.ops.length > 0) {
        pageAcc = created.newPage;
        ops.push(...created.ops);
        newTextIndex = created.startIndex + 1;
      }
      continue;
    }
    // Typed inside a run, the new text already sits within its span; only an
    // edge (or a toggle) needs the mark set on it.
    const typedBlock = findBlock(pageAcc, oldBlock.id);
    if (
      typedBlock &&
      isTextualBlock(typedBlock) &&
      allCharsHaveFormat(
        typedBlock.charRuns,
        typedBlock.formats,
        insertIndex,
        newTextIndex,
        format.type,
      )
    ) {
      continue;
    }
    const { newPage: pageAfterFormat, op: formatOp } = markCharsInRange(
      pageAcc,
      oldBlock.id,
      insertIndex,
      newTextIndex,
      format,
      true,
      state.CRDTbinding,
    );
    pageAcc = pageAfterFormat;
    ops.push(formatOp);
  }
  // …and none it should not. A span whose end (or start) is anchored to a
  // deleted character still reaches past the visible run, so text typed on
  // the outer side of that edge lands inside it and would come out marked even
  // though the caret says it is outside. Structured marks keep their own rules.
  if (
    !typingFormats.some((format) => state.schema.structuredMark(format.type))
  ) {
    const typedBlock = findBlock(pageAcc, oldBlock.id);
    const extra = new Set<string>();
    if (typedBlock && isTextualBlock(typedBlock)) {
      for (let i = insertIndex + 1; i <= newTextIndex; i++) {
        for (const format of getFormatsAtCharPosition(
          typedBlock.charRuns,
          typedBlock.formats,
          i,
        )) {
          if (state.schema.structuredMark(format.type)) continue;
          if (typingFormats.some((wanted) => wanted.type === format.type)) {
            continue;
          }
          extra.add(format.type);
        }
      }
    }
    for (const type of extra) {
      const { newPage: pageAfterUnmark, op: unmarkOp } = markCharsInRange(
        pageAcc,
        oldBlock.id,
        insertIndex,
        newTextIndex,
        { type },
        false,
        state.CRDTbinding,
      );
      pageAcc = pageAfterUnmark;
      ops.push(unmarkOp);
    }
  }

  // Preformatted blocks (e.g. code) are verbatim source: no inline-mark
  // auto-format and no block-prefix conversion ever applies inside them (their
  // `hasFormats` is false, and "# "/"- "/"```" must stay literal text). The
  // paragraph→preformatted creation path below is unaffected — there `oldBlock`
  // is the paragraph.
  const inCodeBlock = isPreformattedType(oldBlock.type);

  // Inline markdown detection (only on closing delimiter characters)
  const isClosingDelimiter = input === "*" || input === "`" || input === "~";
  // A transform-supplied caret (a script box's interior) overrides the default
  // "after the inserted text" landing. Scripts aren't closing delimiters, so the
  // markdown path below never reassigns this.
  let finalTextIndex = caretOverride ?? newTextIndex;
  // The auto-format this keystroke triggered, if any — armed onto the state at
  // the very end so the caret move below doesn't immediately clear it.
  let pendingRevert:
    | Omit<BlockPrefixRevert, "caretAfter">
    | Omit<InlineWrapRevert, "caretAfter">
    | null = null;

  if (
    isClosingDelimiter &&
    !inCodeBlock &&
    !suppressInlineMarkdown &&
    options?.inlineMarkdown !== false
  ) {
    const markdownResult = detectAndApplyInlineMarkdown(
      pageAcc,
      oldBlock.id,
      newTextIndex,
      state.CRDTbinding,
      state.schema,
    );
    if (markdownResult) {
      // Save history BEFORE applying markdown (with raw markdown text).
      // applyMarkdownPrefix mutates the block in place, so we operate on the
      // pre-markdown page's block directly.
      const blockBeforeMarkdown = pageAcc.blocks[blockIndex];
      const inlinePrefix = applyMarkdownPrefix(
        blockBeforeMarkdown,
        state.CRDTbinding,
        state.schema,
        finalTextIndex,
        oldBlock.type !== "paragraph",
        state.ui.suppressedInputRule,
      );
      ops.push(...inlinePrefix.ops);
      pendingRevert = inlinePrefix.revert ?? pendingRevert;
      invalidateBlockCache(blockBeforeMarkdown);

      let stateBeforeMarkdown: EditorState = {
        ...state,
        document: { ...state.document, page: pageAcc },
      };
      stateBeforeMarkdown = moveCursorToPosition(
        stateBeforeMarkdown,
        blockIndex,
        newTextIndex,
      );
      stateBeforeMarkdown = updateMode(stateBeforeMarkdown, "edit");

      // Record the state with raw markdown
      state = stateBeforeMarkdown;

      pageAcc = markdownResult.newPage;
      finalTextIndex = Math.max(
        0,
        markdownResult.newTextIndex - inlinePrefix.removedPrefixLength,
      );
      ops.push(...markdownResult.ops);
      // The wrap is what this keystroke's delimiter triggered, so it owns the
      // revert slot over any prefix promotion that rode along with it.
      pendingRevert = markdownResult.revert;
    }
  }

  // Auto-detect URLs when a word boundary is typed (space) — never in code, and
  // never when the schema forbids the link mark (no-op when unrestricted).
  if (input === " " && !inCodeBlock && state.schema.isMarkAllowed("link")) {
    const currentBlock = pageAcc.blocks[blockIndex];
    if (isTextualBlock(currentBlock)) {
      const text = getVisibleTextFromRuns(currentBlock.charRuns);
      const linkResult = autoLinkAtCursor(
        pageAcc,
        oldBlock.id,
        text,
        finalTextIndex,
        state.CRDTbinding,
      );
      if (linkResult) {
        pageAcc = linkResult.newPage;
        ops.push(...linkResult.ops);
      }
    }
  }

  // Apply any markdown prefix (e.g. "## " → heading2, "```" → code). This
  // mutates the block in place; pageAcc.blocks[blockIndex] already holds the
  // latest copy. Skipped inside code blocks (verbatim — see `inCodeBlock`).
  const blockCopy = pageAcc.blocks[blockIndex];
  if (!inCodeBlock) {
    const prefix = applyMarkdownPrefix(
      blockCopy,
      state.CRDTbinding,
      state.schema,
      finalTextIndex,
      oldBlock.type !== "paragraph",
      state.ui.suppressedInputRule,
    );
    ops.push(...prefix.ops);
    pendingRevert = prefix.revert ?? pendingRevert;
    // The caret sits after the just-typed text; a stripped prefix ("# ") came
    // off the block start before it, so the caret shifts left with the text
    // ("# |hello" → "|hello", not "he|llo").
    finalTextIndex = Math.max(0, finalTextIndex - prefix.removedPrefixLength);
  }
  invalidateBlockCache(blockCopy);

  let newState: EditorState = {
    ...state,
    document: { ...state.document, page: pageAcc },
  };

  // (Math blocks are textual now: the caret stays INSIDE the equation, so there
  // is no special "jump to the next block" after a `$$` conversion — the cleared
  // block clamps the cursor to offset 0 below, exactly like the ``` code path.)

  // Preserve active formats when moving cursor after typing
  newState = moveCursorToPosition(newState, blockIndex, finalTextIndex, true);
  newState = updateMode(newState, "edit");

  // Feature-owned live-input transforms run after the raw insertion and core
  // markdown rules, but before node/mark post-input normalization. This keeps a
  // feature-created construct in the same transaction and lets its own
  // TEXT_INPUTTED observer see the transformed document (for example, an
  // optional structured mark may materialize placeholders immediately).
  const afterFeature = newState.schema.runInputRules(
    "after-insert",
    newState,
    originalInput,
    options,
  );
  newState = afterFeature.state;
  ops.push(...afterFeature.ops);

  // Post-insert normalization: a node/mark observes TEXT_INPUTTED to materialize
  // an incomplete construct this edit just completed (e.g. `\frac` → `\frac{}{}`,
  // landing the caret in the numerator) and/or arm caret-anchored scratch. The
  // dispatch runs INSIDE this same edit transform, so any placeholder ops an
  // observer emits join this transaction's `ops` (one CRDT change / undo entry /
  // broadcast) — and a block whose node/mark has nothing to fill is untouched.
  const transformedCursor = newState.document.cursor?.position;
  const settled = newState.actionBus.dispatchState(TEXT_INPUTTED, newState, {
    blockIndex: transformedCursor?.blockIndex ?? blockIndex,
    textIndex: transformedCursor?.textIndex ?? finalTextIndex,
  });
  newState = settled.state;
  ops.push(...settled.ops);

  // Arm the revert LAST: every caret move above (and any a node/mark made in
  // its TEXT_INPUTTED observer) clears the slot on its way through.
  if (pendingRevert) {
    newState = {
      ...newState,
      ui: {
        ...newState.ui,
        revertibleInputRule: {
          ...pendingRevert,
          caretAfter:
            newState.document.cursor?.position.textIndex ?? finalTextIndex,
        } as RevertibleInputRule,
      },
    };
  }

  return { state: newState, ops };
}

/**
 * Change one field of the caret's block (a list item's `indent`, or its `type`
 * to leave the list) as a `block_set` op. Going through the op — never a local
 * splice — is what makes the change undoable, broadcast to peers, and still
 * there after a reload. The caret stays where it was.
 */
function setBlockFieldAtCaret(
  state: EditorState,
  blockIndex: number,
  field: string,
  value: unknown,
): ActionResult {
  const block = state.document.page.blocks[blockIndex];
  if (!block) return { state, ops: [] };
  const op: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: block.id,
    field,
    value,
  };
  const page = applyOps(state.document.page, [op], state.schema);
  invalidateBlockCache(page.blocks[blockIndex]);
  return {
    state: { ...state, document: { ...state.document, page } },
    ops: [op],
  };
}

export function deleteText(state: EditorState): ActionResult {
  if (!state.document.cursor) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];

  // If composition is active, cancel it instead of deleting
  if (state.ui.composition) {
    return {
      state: {
        ...state,
        ui: {
          ...state.ui,
          composition: null,
        },
      },
      ops: [],
    };
  }

  // If there's a selection, delete it
  if (state.document.selection && !state.document.selection.isCollapsed) {
    return deleteSelectedText(state);
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];
  if (!isTextualBlock(oldBlock)) {
    return { state, ops };
  }

  // Atomic inline content (a math equation/chip) deletes by *unit*, not by
  // character: the block's node/mark resolves the unit before the caret and the
  // selection model acts on it — a construct is SELECTED (the next Backspace,
  // seeing a non-collapsed selection, deletes it at the top of deleteText), a
  // leaf is deleted now. `null` (plain text, or nothing before the caret) falls
  // through to the normal character backspace / block-start merge below.
  const backUnit = resolveDeleteUnit(state, oldBlock, textIndex, "backward");
  if (backUnit) {
    if (
      rangeIntersectsStructuredMark(
        oldBlock,
        backUnit.from,
        backUnit.to,
        state.schema,
      )
    ) {
      return { state, ops: [] };
    }
    return applyDeleteUnit(
      state,
      blockIndex,
      oldBlock.id,
      backUnit.from,
      backUnit.to,
      backUnit.isConstruct,
    );
  }

  if (textIndex > 0) {
    // One character back, not one UTF-16 unit: an astral character (an emoji)
    // is a surrogate pair, and halving it would leave text no font can draw.
    const charStart = prevCaretStop(getBlockTextContent(oldBlock), textIndex);
    if (
      rangeIntersectsStructuredMark(
        oldBlock,
        charStart,
        textIndex,
        state.schema,
      )
    ) {
      return { state, ops: [] };
    }
    // Delete one character before cursor using CRDT helper
    const { newPage, op } = deleteCharsInRange(
      state.document.page,
      oldBlock.id,
      charStart,
      textIndex,
      state.CRDTbinding,
    );
    ops.push(op);

    const blockCopy = newPage.blocks[blockIndex];
    let removedPrefixLength = 0;
    if (oldBlock.type === "paragraph") {
      const prefix = applyMarkdownPrefix(
        blockCopy,
        state.CRDTbinding,
        state.schema,
        charStart,
        false,
        state.ui.suppressedInputRule,
      );
      ops.push(...prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }
    invalidateBlockCache(blockCopy);
    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };

    // Preserve active formats when deleting during typing (e.g., pressing backspace while in bold mode)
    newState = moveCursorToPosition(
      newState,
      blockIndex,
      Math.max(0, charStart - removedPrefixLength),
      true,
    );
    return { state: newState, ops };
  } else {
    // A single-block surface never merges its block into (or outdents/deletes
    // itself toward) a neighbour outside the window — Backspace at offset 0 is a
    // no-op, so the block count and neighbours are untouched.
    if (state.view.window?.singleBlock) return { state, ops: [] };
    // Find previous visible (non-deleted) block — skip tombstones left by
    // snapshot restore. A block outside the view window counts as none, so a
    // windowed editor never merges into a block it does not show.
    const prevBlockIndex = previousBlockInWindow(
      state.view.window,
      state.document.page.blocks,
      blockIndex,
    );

    if (prevBlockIndex !== null) {
      // Special handling for list blocks at textIndex 0: outdent instead of merging
      if (isListBlock(oldBlock)) {
        const currentIndent = oldBlock.indent || 0;
        const currentText = getBlockTextContent(oldBlock);

        // If block is empty, delete it instead of outdenting or converting
        if (currentText.length === 0) {
          const prevBlock = state.document.page.blocks[prevBlockIndex];

          // Delete the empty list block
          const blockDeleteOp: Operation = {
            op: "block_delete",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: oldBlock.id,
          };
          ops.push(blockDeleteOp);

          // Tombstone via op replay (block_delete keeps the block in the
          // array on every replica) so the local page stays identical to what
          // a remote peer or a reload computes from the oplog.
          const newPage = applyOps(state.document.page, [blockDeleteOp]);
          let newState: EditorState = {
            ...state,
            document: { ...state.document, page: newPage },
          };
          // Move cursor to end of previous visible block
          const prevTextLength = isTextualBlock(prevBlock)
            ? getBlockTextContent(prevBlock).length
            : 0;
          newState = moveCursorToPosition(
            newState,
            prevBlockIndex,
            prevTextLength,
          );
          return { state: newState, ops };
        }

        // Outdent the list item; at indent 0, convert it to a paragraph.
        return currentIndent > 0
          ? setBlockFieldAtCaret(state, blockIndex, "indent", currentIndent - 1)
          : setBlockFieldAtCaret(state, blockIndex, "type", "paragraph");
      }

      const prevBlock = state.document.page.blocks[prevBlockIndex];

      // If previous block is not a text block (e.g., image)
      if (!isTextualBlock(prevBlock)) {
        if (!isTextualBlock(oldBlock)) {
          return { state, ops };
        }

        const currentText = getBlockTextContent(oldBlock);
        const imagePosition = { blockIndex: prevBlockIndex, textIndex: 0 };

        // Only delete the current text block if it's empty
        if (currentText.length === 0) {
          // Delete the empty text block
          const blockDeleteOp: Operation = {
            op: "block_delete",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: oldBlock.id,
          };
          ops.push(blockDeleteOp);

          // Tombstone via op replay so the local page matches every replica.
          // (No empty-doc guard needed: the previous image block survives.)
          const newPage = applyOps(state.document.page, [blockDeleteOp]);
          let newState: EditorState = {
            ...state,
            document: { ...state.document, page: newPage },
          };

          // Select the previous (image) block
          newState = moveCursorToPosition(newState, prevBlockIndex, 0);
          newState = {
            ...newState,
            document: {
              ...newState.document,
              selection: {
                anchor: imagePosition,
                focus: imagePosition,
                isForward: true,
                isCollapsed: false,
                lastUpdate: Date.now(),
              },
            },
          };

          return { state: newState, ops };
        }

        // If current block has content, just select the image without deleting the text
        let newState = moveCursorToPosition(state, prevBlockIndex, 0);
        newState = {
          ...newState,
          document: {
            ...newState.document,
            selection: {
              anchor: imagePosition,
              focus: imagePosition,
              isForward: true,
              isCollapsed: false,
              lastUpdate: Date.now(),
            },
          },
        };

        return { state: newState, ops };
      }

      if (!isTextualBlock(oldBlock)) {
        return { state, ops };
      }

      const prevText = getBlockTextContent(prevBlock);
      const prevIsEmpty = prevText.length === 0;
      const blockToPreserve = prevIsEmpty ? oldBlock : prevBlock;
      const blockToDelete = prevIsEmpty ? prevBlock : oldBlock;

      const {
        newPage,
        ops: mergeOps,
        removedPrefixLength,
      } = mergeBlocksOps(
        state.document.page,
        blockToDelete,
        blockToPreserve,
        state.CRDTbinding,
        state.schema,
        true,
        state.ui.suppressedInputRule,
      );
      ops.push(...mergeOps);

      const survivingIdx = newPage.blocks.findIndex(
        (b) => b.id === blockToPreserve.id && !b.deleted,
      );
      const survivingBlock =
        survivingIdx !== -1 ? newPage.blocks[survivingIdx] : null;
      if (survivingBlock) invalidateBlockCache(survivingBlock);

      let newState: EditorState = {
        ...state,
        document: { ...state.document, page: newPage },
      };
      // Cursor lands at the join point: end of preserved block's pre-merge
      // text when prev had content; start of preserved (old) block when prev
      // was empty. A markdown prefix the merge stripped shifts it left.
      newState = moveCursorToPosition(
        newState,
        survivingIdx !== -1 ? survivingIdx : prevBlockIndex,
        prevIsEmpty ? 0 : Math.max(0, prevText.length - removedPrefixLength),
      );
      return { state: newState, ops };
    } else {
      // No previous visible block — this is the first visible block. A list
      // item still leaves the list the same way it does further down: outdent
      // first, then become a paragraph.
      if (isListBlock(oldBlock)) {
        const currentIndent = oldBlock.indent || 0;
        return currentIndent > 0
          ? setBlockFieldAtCaret(state, blockIndex, "indent", currentIndent - 1)
          : setBlockFieldAtCaret(state, blockIndex, "type", "paragraph");
      }

      // An empty first block has nothing above to join, and a phone keyboard
      // has no forward Delete to remove it from the other side. So Backspace
      // removes it and moves on to the block below: the caret goes to the
      // start of a text block, and any other block (an image) gets selected.
      // The only block left in the window stays.
      if (getBlockTextContent(oldBlock).length === 0) {
        const nextBlockIndex = nextBlockInWindow(
          state.view.window,
          state.document.page.blocks,
          blockIndex,
        );
        if (
          nextBlockIndex !== null &&
          contentAllowsRemove(
            state,
            visibleIndex(state.document.page, blockIndex),
          )
        ) {
          const blockDeleteOp: Operation = {
            op: "block_delete",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: oldBlock.id,
          };
          ops.push(blockDeleteOp);

          // Tombstone via op replay so the local page matches every replica.
          // The block stays in the array, so `nextBlockIndex` still holds.
          const newPage = applyOps(
            state.document.page,
            [blockDeleteOp],
            state.schema,
          );
          const nextPosition = { blockIndex: nextBlockIndex, textIndex: 0 };
          let newState = moveCursorToPosition(
            { ...state, document: { ...state.document, page: newPage } },
            nextPosition.blockIndex,
            nextPosition.textIndex,
          );
          if (!isTextualBlock(newPage.blocks[nextBlockIndex])) {
            newState = {
              ...newState,
              document: {
                ...newState.document,
                selection: {
                  anchor: nextPosition,
                  focus: nextPosition,
                  isForward: true,
                  isCollapsed: false,
                  lastUpdate: Date.now(),
                },
              },
            };
          }
          return { state: newState, ops };
        }
      }
    }
  }
  return { state, ops };
}

// Forward delete (Delete key) - deletes character after cursor
export function deleteForward(state: EditorState): ActionResult {
  if (!state.document.cursor) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];

  // If composition is active, cancel it instead of deleting
  if (state.ui.composition) {
    return {
      state: {
        ...state,
        ui: {
          ...state.ui,
          composition: null,
        },
      },
      ops: [],
    };
  }

  // If there's a selection, delete it
  if (state.document.selection && !state.document.selection.isCollapsed) {
    return deleteSelectedText(state);
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];

  if (!isTextualBlock(oldBlock)) {
    return { state, ops };
  }

  const oldText = getBlockTextContent(oldBlock);

  // Mirror of backspace: atomic inline content (a math equation/chip) forward-
  // deletes by *unit*. The block's node/mark resolves the unit after the caret;
  // `null` (plain text, or nothing after the caret) falls through to the normal
  // character delete / block-merge below.
  const fwdUnit = resolveDeleteUnit(state, oldBlock, textIndex, "forward");
  if (fwdUnit) {
    if (
      rangeIntersectsStructuredMark(
        oldBlock,
        fwdUnit.from,
        fwdUnit.to,
        state.schema,
      )
    ) {
      return { state, ops: [] };
    }
    return applyDeleteUnit(
      state,
      blockIndex,
      oldBlock.id,
      fwdUnit.from,
      fwdUnit.to,
      fwdUnit.isConstruct,
    );
  }

  if (textIndex < oldText.length) {
    // One character forward, not one UTF-16 unit — see the backward delete.
    const charEnd = nextCaretStop(oldText, textIndex);
    if (
      rangeIntersectsStructuredMark(oldBlock, textIndex, charEnd, state.schema)
    ) {
      return { state, ops: [] };
    }
    // Delete character after cursor using CRDT helper
    const { newPage, op } = deleteCharsInRange(
      state.document.page,
      oldBlock.id,
      textIndex,
      charEnd,
      state.CRDTbinding,
    );
    ops.push(op);

    const blockCopy = newPage.blocks[blockIndex];
    let removedPrefixLength = 0;
    if (oldBlock.type === "paragraph") {
      const prefix = applyMarkdownPrefix(
        blockCopy,
        state.CRDTbinding,
        state.schema,
        textIndex,
        false,
        state.ui.suppressedInputRule,
      );
      ops.push(...prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }
    invalidateBlockCache(blockCopy);
    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };
    // Preserve active formats when deleting during typing
    newState = moveCursorToPosition(
      newState,
      blockIndex,
      Math.max(0, textIndex - removedPrefixLength),
      true,
    );
    return { state: newState, ops };
  } else {
    // A single-block surface never merges its block into a neighbour outside the
    // window — forward-delete at the end of the block is a no-op.
    if (state.view.window?.singleBlock) return { state, ops: [] };
    // Check for next visible block to merge with (none past the view window)
    const nextBlockIndex = nextBlockInWindow(
      state.view.window,
      state.document.page.blocks,
      blockIndex,
    );
    if (nextBlockIndex !== null) {
      // Merge with next block, preserving formatting
      const nextBlock = state.document.page.blocks[nextBlockIndex];

      // If next block is not a text block (e.g., image) or is a contained
      // textual block (code/math — never merged with a neighbour's text),
      // select it as a whole-block node selection — and, like the Backspace
      // mirror (`selectPreviousContainedBlockAtBoundary`), only delete the
      // current text block when it is empty. Forward-delete at `hello|`
      // before an image or equation must not destroy the paragraph.
      if (!isTextualBlock(nextBlock) || isPreformattedType(nextBlock.type)) {
        const imagePosition = { blockIndex: nextBlockIndex, textIndex: 0 };
        let newState = state;

        if (oldText.length === 0) {
          const blockDeleteOp: Operation = {
            op: "block_delete",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: oldBlock.id,
          };
          ops.push(blockDeleteOp);

          // Tombstone via op replay so the local page matches every replica —
          // the deleted block stays in the array, so the next block keeps its
          // index. (No empty-doc guard needed: the next block survives.)
          const newPage = applyOps(state.document.page, [blockDeleteOp]);
          newState = {
            ...state,
            document: { ...state.document, page: newPage },
          };
        }

        // Select the next block as a whole
        newState = moveCursorToPosition(newState, nextBlockIndex, 0);
        newState = {
          ...newState,
          document: {
            ...newState.document,
            selection: {
              anchor: imagePosition,
              focus: imagePosition,
              isForward: true,
              isCollapsed: false,
              lastUpdate: Date.now(),
            },
          },
        };

        return { state: newState, ops };
      }

      const currentIsEmpty = oldText.length === 0;
      const blockToPreserve = currentIsEmpty ? nextBlock : oldBlock;
      const blockToDelete = currentIsEmpty ? oldBlock : nextBlock;

      const {
        newPage,
        ops: mergeOps,
        removedPrefixLength,
      } = mergeBlocksOps(
        state.document.page,
        blockToDelete,
        blockToPreserve,
        state.CRDTbinding,
        state.schema,
        true,
        state.ui.suppressedInputRule,
      );
      ops.push(...mergeOps);

      const survivingIdx = newPage.blocks.findIndex(
        (b) => b.id === blockToPreserve.id && !b.deleted,
      );
      const survivingBlock =
        survivingIdx !== -1 ? newPage.blocks[survivingIdx] : null;
      if (survivingBlock) invalidateBlockCache(survivingBlock);

      let newState: EditorState = {
        ...state,
        document: { ...state.document, page: newPage },
      };
      // Cursor stays at the join point: textIndex (end of preserved old's
      // pre-merge text) when old was non-empty; 0 (start of next) otherwise.
      // A markdown prefix the merge stripped shifts it left.
      newState = moveCursorToPosition(
        newState,
        survivingIdx !== -1 ? survivingIdx : blockIndex,
        currentIsEmpty ? 0 : Math.max(0, textIndex - removedPrefixLength),
      );
      return { state: newState, ops };
    }
  }
  return { state, ops };
}

// Move cursor to previous word boundary
/**
 * Keep a word-movement `target` out of the middle of an atomic inline token by
 * routing it through the block's `caretTokenClamp` seam (e.g. a math block is one
 * "word" — jump to its near/far edge; a target inside an inline-math chip clamps
 * to the chip's edge). Returns `target` unchanged when nothing claims it. This is
 * what stops Ctrl+←/→ from parking the caret at `\in|t`.
 */
function snapWordTarget(
  state: EditorState,
  block: Block,
  target: number,
  dir: "left" | "right",
): number {
  return caretTokenClamp(state, block, target, dir) ?? target;
}

/** The structured run (a formula) nearest `index` that a word step to `target` would reach into. */
function structuredRunInWordStep(
  state: EditorState,
  block: Block,
  index: number,
  target: number,
  dir: "left" | "right",
) {
  const runs = resolveStructuredMarkRanges(block, state.schema);
  return dir === "left"
    ? runs
        .reverse()
        .find((run) => run.endIndex <= index && run.endIndex > target)
    : runs.find((run) => run.startIndex >= index && run.startIndex < target);
}

/**
 * Where one word step from `index` lands. A formula counts as a word: its flat
 * character is a placeholder the text walk would pass over like a space.
 */
function wordMoveTarget(
  state: EditorState,
  block: Block,
  text: string,
  index: number,
  dir: "left" | "right",
): number {
  const target = findWordBoundary(text, index, dir);
  const run = structuredRunInWordStep(state, block, index, target, dir);
  if (!run) return snapWordTarget(state, block, target, dir);
  // A word between the caret and the formula is the step; else the formula is.
  const near = dir === "left" ? run.endIndex : run.startIndex;
  for (let i = Math.min(near, index); i < Math.max(near, index); i++) {
    if (isWordCharAt(text, i)) return near;
  }
  return dir === "left" ? run.startIndex : run.endIndex;
}

/**
 * How far one word delete from `index` reaches. It never takes a formula: the
 * text next to one goes on its own and the formula stays.
 */
function wordDeleteTarget(
  state: EditorState,
  block: Block,
  text: string,
  index: number,
  dir: "left" | "right",
): number {
  const target =
    dir === "left"
      ? findWordDeleteBoundaryLeft(text, index)
      : findWordDeleteBoundaryRight(text, index);
  const run = structuredRunInWordStep(state, block, index, target, dir);
  const near = dir === "left" ? run?.endIndex : run?.startIndex;
  if (near !== undefined && near !== index) return near;
  return snapWordTarget(state, block, target, dir);
}

export function moveToPreviousWord(state: EditorState): EditorState {
  if (!state.document.cursor) return state;

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return state;

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return state;

  const { blockIndex: blockIndex, textIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  const text = getBlockTextContent(block);

  if (!isTextualBlock(block)) {
    return state;
  }

  // Check if current block is RTL
  const isRTL = isBlockRTL(block, state.marks);

  if (isRTL) {
    // In RTL, "previous word" (Ctrl+Left) should move visually left, which is logically forward
    if (textIndex < text.length) {
      const newIndex = wordMoveTarget(state, block, text, textIndex, "right");
      return moveCursorToPosition(state, blockIndex, newIndex);
    } else {
      // Move to start of next visible block
      const nextBlockIndex = findNextVisibleBlockIndex(
        state.document.page.blocks,
        blockIndex,
      );
      if (nextBlockIndex !== null) {
        return moveCursorToPosition(state, nextBlockIndex, 0);
      }
    }
  } else {
    // LTR behavior (original)
    if (textIndex > 0) {
      const newIndex = wordMoveTarget(state, block, text, textIndex, "left");
      return moveCursorToPosition(state, blockIndex, newIndex);
    } else {
      // Move to end of previous visible block
      const prevBlockIndex = findPreviousVisibleBlockIndex(
        state.document.page.blocks,
        blockIndex,
      );
      if (prevBlockIndex !== null) {
        const prevBlock = state.document.page.blocks[prevBlockIndex];
        const prevText = getBlockTextContent(prevBlock);
        return moveCursorToPosition(state, prevBlockIndex, prevText.length);
      }
    }
  }
  return state;
}

// Move cursor to next word boundary
export function moveToNextWord(state: EditorState): EditorState {
  if (!state.document.cursor) return state;

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return state;

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return state;

  const { blockIndex: blockIndex, textIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return state;
  const text = getBlockTextContent(block);

  if (!isTextualBlock(block)) {
    return state;
  }

  // Check if current block is RTL
  const isRTL = isBlockRTL(block, state.marks);

  if (isRTL) {
    // In RTL, "next word" (Ctrl+Right) should move visually right, which is logically backward
    if (textIndex > 0) {
      const newIndex = wordMoveTarget(state, block, text, textIndex, "left");
      return moveCursorToPosition(state, blockIndex, newIndex);
    } else {
      // Move to end of previous visible block
      const prevBlockIndex = findPreviousVisibleBlockIndex(
        state.document.page.blocks,
        blockIndex,
      );
      if (prevBlockIndex !== null) {
        const prevBlock = state.document.page.blocks[prevBlockIndex];
        const prevText = getBlockTextContent(prevBlock);
        return moveCursorToPosition(state, prevBlockIndex, prevText.length);
      }
    }
  } else {
    // LTR behavior (original)
    if (textIndex < text.length) {
      const newIndex = wordMoveTarget(state, block, text, textIndex, "right");
      return moveCursorToPosition(state, blockIndex, newIndex);
    } else {
      // Move to start of next visible block
      const nextBlockIndex = findNextVisibleBlockIndex(
        state.document.page.blocks,
        blockIndex,
      );
      if (nextBlockIndex !== null) {
        return moveCursorToPosition(state, nextBlockIndex, 0);
      }
    }
  }
  return state;
}

export function deleteWordForward(state: EditorState): ActionResult {
  if (!state.document.cursor) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];

  if (state.document.selection && !state.document.selection.isCollapsed) {
    return deleteSelectedText(state);
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];
  if (!isTextualBlock(oldBlock)) {
    return { state, ops };
  }

  const oldText = getBlockTextContent(oldBlock);

  if (textIndex < oldText.length) {
    // Delete word forward within the current line. Mirrors the backward case:
    // the boundary snaps to the next legal caret stop in atomic inline content
    // and never reaches into the middle of an inline-math chip from plain text.
    const endIndex =
      caretStep(state, oldBlock, textIndex, "right") ??
      wordDeleteTarget(state, oldBlock, oldText, textIndex, "right");
    if (
      rangeIntersectsStructuredMark(oldBlock, textIndex, endIndex, state.schema)
    ) {
      return { state, ops: [] };
    }
    const { newPage, op } = deleteCharsInRange(
      state.document.page,
      oldBlock.id,
      textIndex,
      endIndex,
      state.CRDTbinding,
    );
    ops.push(op);

    const blockCopy = newPage.blocks[blockIndex];
    let removedPrefixLength = 0;
    if (oldBlock.type === "paragraph") {
      const prefix = applyMarkdownPrefix(
        blockCopy,
        state.CRDTbinding,
        state.schema,
        textIndex,
        false,
        state.ui.suppressedInputRule,
      );
      ops.push(...prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }
    invalidateBlockCache(blockCopy);
    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };
    // Preserve active formats when deleting during typing
    newState = moveCursorToPosition(
      newState,
      blockIndex,
      Math.max(0, textIndex - removedPrefixLength),
      true,
    );
    return { state: newState, ops };
  } else {
    // Check for next visible block (none past the view window)
    const nextBlockIndex = nextBlockInWindow(
      state.view.window,
      state.document.page.blocks,
      blockIndex,
    );
    if (nextBlockIndex !== null) {
      // Special handling for list blocks at end of text: don't merge, just return
      // This prevents Ctrl+Delete from merging list items when at the end
      if (isListBlock(oldBlock)) {
        return { state, ops };
      }

      // At end of line - merge with next block, preserving formatting.
      // Visual blocks and contained textual blocks (code/math) never merge
      // their content into a neighbour; word-delete stops at the boundary.
      const nextBlock = state.document.page.blocks[nextBlockIndex];
      if (!isTextualBlock(nextBlock) || isPreformattedType(nextBlock.type)) {
        return { state, ops };
      }
      const currentIsEmpty = oldText.length === 0;
      const blockToPreserve = currentIsEmpty ? nextBlock : oldBlock;
      const blockToDelete = currentIsEmpty ? oldBlock : nextBlock;

      const {
        newPage,
        ops: mergeOps,
        removedPrefixLength,
      } = mergeBlocksOps(
        state.document.page,
        blockToDelete,
        blockToPreserve,
        state.CRDTbinding,
        state.schema,
        true,
        state.ui.suppressedInputRule,
      );
      ops.push(...mergeOps);

      const survivingIdx = newPage.blocks.findIndex(
        (b) => b.id === blockToPreserve.id && !b.deleted,
      );
      const survivingBlock =
        survivingIdx !== -1 ? newPage.blocks[survivingIdx] : null;
      if (survivingBlock) invalidateBlockCache(survivingBlock);

      let newState: EditorState = {
        ...state,
        document: { ...state.document, page: newPage },
      };
      newState = moveCursorToPosition(
        newState,
        survivingIdx !== -1 ? survivingIdx : blockIndex,
        currentIsEmpty ? 0 : Math.max(0, textIndex - removedPrefixLength),
      );
      return { state: newState, ops };
    }
  }
  return { state, ops };
}

export function deleteWordBackward(state: EditorState): ActionResult {
  if (!state.document.cursor) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];

  if (state.document.selection && !state.document.selection.isCollapsed) {
    return deleteSelectedText(state);
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];

  if (!isTextualBlock(oldBlock)) {
    return { state, ops };
  }

  const oldText = getBlockTextContent(oldBlock);

  if (textIndex > 0) {
    // Delete word backward within the current line. In atomic inline content the
    // boundary snaps to the previous legal caret stop (a whole command/construct
    // unit), and a word delete in plain text never reaches into the middle of an
    // inline-math chip — so Ctrl+Backspace can't chop `\int` into `\in`.
    const startIndex =
      caretStep(state, oldBlock, textIndex, "left") ??
      wordDeleteTarget(state, oldBlock, oldText, textIndex, "left");
    if (
      rangeIntersectsStructuredMark(
        oldBlock,
        startIndex,
        textIndex,
        state.schema,
      )
    ) {
      return { state, ops: [] };
    }
    const { newPage, op } = deleteCharsInRange(
      state.document.page,
      oldBlock.id,
      startIndex,
      textIndex,
      state.CRDTbinding,
    );
    ops.push(op);

    const blockCopy = newPage.blocks[blockIndex];
    let removedPrefixLength = 0;
    if (oldBlock.type === "paragraph") {
      const prefix = applyMarkdownPrefix(
        blockCopy,
        state.CRDTbinding,
        state.schema,
        startIndex,
        false,
        state.ui.suppressedInputRule,
      );
      ops.push(...prefix.ops);
      removedPrefixLength = prefix.removedPrefixLength;
    }
    invalidateBlockCache(blockCopy);
    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };
    // Preserve active formats when deleting during typing
    newState = moveCursorToPosition(
      newState,
      blockIndex,
      Math.max(0, startIndex - removedPrefixLength),
      true,
    );
    return { state: newState, ops };
  } else if (blockIndex > 0) {
    // Special handling for list blocks at textIndex 0: don't delete/merge, just return
    // This prevents Ctrl+Backspace from merging list items when at the start
    if (isListBlock(oldBlock)) {
      return { state, ops };
    }
    // A windowed editor never merges into a block it does not show.
    if (
      !isInViewWindow(
        state.view.window,
        state.document.page.blocks,
        blockIndex - 1,
      )
    ) {
      return { state, ops };
    }

    // At start of line - merge with previous block, preserving formatting
    const prevBlock = state.document.page.blocks[blockIndex - 1];
    if (!isTextualBlock(prevBlock)) {
      return { state, ops };
    }
    const prevText = getBlockTextContent(prevBlock);
    const prevIsEmpty = prevText.length === 0;
    const blockToPreserve = prevIsEmpty ? oldBlock : prevBlock;
    const blockToDelete = prevIsEmpty ? prevBlock : oldBlock;

    const {
      newPage,
      ops: mergeOps,
      removedPrefixLength,
    } = mergeBlocksOps(
      state.document.page,
      blockToDelete,
      blockToPreserve,
      state.CRDTbinding,
      state.schema,
      true,
      state.ui.suppressedInputRule,
    );
    ops.push(...mergeOps);

    const survivingIdx = newPage.blocks.findIndex(
      (b) => b.id === blockToPreserve.id && !b.deleted,
    );
    const survivingBlock =
      survivingIdx !== -1 ? newPage.blocks[survivingIdx] : null;
    if (survivingBlock) invalidateBlockCache(survivingBlock);

    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };
    newState = moveCursorToPosition(
      newState,
      survivingIdx !== -1 ? survivingIdx : blockIndex - 1,
      prevIsEmpty ? 0 : Math.max(0, prevText.length - removedPrefixLength),
    );
    return { state: newState, ops };
  }
  return { state, ops };
}

/**
 * Delete from the caret to the line edge (⌘⌫ / ⌘⌦ on macOS; ⌃K for the forward
 * half). "Line" is the block, matching {@link moveToLineStart}/
 * {@link moveToLineEnd} — logical in both writing directions, so an RTL block
 * behaves the same as an LTR one.
 *
 * This never merges blocks itself: with the caret already on the edge there is
 * no range to remove and it is a no-op. The key binding is what escalates — it
 * routes a modified delete on the edge to the plain ⌫ / ⌦ action instead, so
 * the join runs through every handler a plain delete has.
 */
function deleteToLineEdge(
  state: EditorState,
  edge: "start" | "end",
): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };

  if (state.document.selection && !state.document.selection.isCollapsed) {
    return deleteSelectedText(state);
  }

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops: [] };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops: [] };

  const { blockIndex, textIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  if (!isTextualBlock(block)) return { state, ops: [] };

  const text = getBlockTextContent(block);
  const from = edge === "start" ? 0 : textIndex;
  const to = edge === "start" ? textIndex : text.length;
  if (from >= to) return { state, ops: [] };

  // Same guard as a word delete: never chop a structured inline (an atomic math
  // chip) in half.
  if (rangeIntersectsStructuredMark(block, from, to, state.schema)) {
    return { state, ops: [] };
  }

  const { newPage, op } = deleteCharsInRange(
    state.document.page,
    block.id,
    from,
    to,
    state.CRDTbinding,
  );
  const ops: Operation[] = [op];

  const blockCopy = newPage.blocks[blockIndex];
  let removedPrefixLength = 0;
  if (block.type === "paragraph") {
    const prefix = applyMarkdownPrefix(
      blockCopy,
      state.CRDTbinding,
      state.schema,
      from,
      false,
      state.ui.suppressedInputRule,
    );
    ops.push(...prefix.ops);
    removedPrefixLength = prefix.removedPrefixLength;
  }
  invalidateBlockCache(blockCopy);

  let newState: EditorState = {
    ...state,
    document: { ...state.document, page: newPage },
  };
  // The caret lands where the deleted run began; preserve active formats so a
  // delete mid-typing doesn't drop the pending marks.
  newState = moveCursorToPosition(
    newState,
    blockIndex,
    Math.max(0, from - removedPrefixLength),
    true,
  );
  return { state: newState, ops };
}

export function deleteToLineStart(state: EditorState): ActionResult {
  return deleteToLineEdge(state, "start");
}

export function deleteToLineEnd(state: EditorState): ActionResult {
  return deleteToLineEdge(state, "end");
}

// Select word at cursor position (for double-click)
export function selectWordAtPosition(
  state: EditorState,
  position: Position,
  // A word/token range (block-text indices) the caller already resolved from the
  // tap POINT — for a chip whose content is atomic (`\det`) the point is the only
  // way in (see {@link TextNode.wordRangeFromPoint}), since a resolved offset lands
  // on a chip boundary the offset path below can't descend into. When supplied it
  // wins outright; otherwise we resolve from `position`'s offset.
  pointRange?: { start: number; end: number },
): EditorState {
  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const positionCRDT = positionToCRDT(state.document.page, position);
  if (!positionCRDT) return state;

  const validPosition = crdtToPosition(state.document.page, positionCRDT);
  if (!validPosition) return state;

  const { blockIndex: blockIndex, textIndex } = validPosition;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return state;
  const text = getBlockTextContent(block);

  if (text.length === 0) return state;

  // Replacement marks (e.g. an inline-math chip) are atomic to the reader — they
  // render as a formula, not the raw LaTeX behind them — so a double-click that
  // lands inside one selects a structural sub-unit rather than running prose word
  // logic over its source (which would grab a single LaTeX sub-token, or nothing
  // when the click lands on a non-word char like `^`). The replacement decides
  // what "the thing under the caret" is via its generic `wordRangeAt` facet —
  // inline math returns the whole CONSTRUCT the offset sits in (a `\sqrt{…}`, a
  // `\frac`, a script), so a double-tap takes just that construct, not the entire
  // chip. A replacement with no `wordRangeAt` (or a null answer) falls back to the
  // whole run. Keyed on the generic facet, so this stays mark-agnostic.
  // Strictly-interior only: a click at a chip boundary falls through to the
  // boundary rules below (adjacent text word, else the chip itself).
  const replacementRunsInBlock = resolveMarkRuns(block).filter(
    (run) =>
      state.marks.get(run.name)?.replacement && run.endIndex > run.startIndex,
  );
  const chipRun = replacementRunsInBlock.find(
    (run) => textIndex > run.startIndex && textIndex < run.endIndex,
  );
  let wordStart: number;
  let wordEnd: number;
  if (pointRange) {
    // The point already landed on the exact atom/construct (a chip's own resolver
    // ran on the box tree) — take it as-is.
    wordStart = pointRange.start;
    wordEnd = pointRange.end;
  } else if (chipRun) {
    // A replacement run is one atomic anchor char: the word IS the chip.
    wordStart = chipRun.startIndex;
    wordEnd = chipRun.endIndex;
  } else {
    // Boundary offsets treat an adjacent replacement run (an inline-math chip)
    // as the word it visually is. A run's chars are its raw source (LaTeX), so
    // prose word logic must neither start inside one nor scan across its edges.
    const runStartingHere = replacementRunsInBlock.find(
      (run) => run.startIndex === textIndex,
    );
    const runEndingHere = replacementRunsInBlock.find(
      (run) => run.endIndex === textIndex,
    );
    const isOnWord =
      !runStartingHere &&
      textIndex < text.length &&
      isWordCharAt(text, textIndex);
    // Clamps so a word beside a chip never drags chip source into the selection.
    const scanFloor = Math.max(
      0,
      ...replacementRunsInBlock
        .filter((run) => run.endIndex <= textIndex)
        .map((run) => run.endIndex),
    );
    const scanCeil = Math.min(
      text.length,
      ...replacementRunsInBlock
        .filter((run) => run.startIndex >= textIndex)
        .map((run) => run.startIndex),
    );

    if (isOnWord) {
      wordStart = Math.max(findWordStart(text, textIndex), scanFloor);
      wordEnd = Math.min(findWordEnd(text, textIndex), scanCeil);
    } else if (runStartingHere) {
      // Pointing at a chip's leading edge selects the chip whole.
      wordStart = runStartingHere.startIndex;
      wordEnd = runStartingHere.endIndex;
    } else if (runEndingHere) {
      // Pointing at a chip's trailing edge — e.g. a double-click past the end
      // of a line that ends in a chip — selects the chip whole.
      wordStart = runEndingHere.startIndex;
      wordEnd = runEndingHere.endIndex;
    } else if (textIndex > 0 && isWordCharAt(text, textIndex - 1)) {
      // Not on a word but right after one (a click past the line end, or on
      // the space following a word): select the word that just ended, matching
      // native text fields. Asked from the last character, so a word that is
      // one unit by itself (an emoji, a Chinese character) is found too.
      wordStart = Math.max(findWordStart(text, textIndex - 1), scanFloor);
      wordEnd = textIndex;
    } else {
      // Nothing word-like at or before the point.
      return state;
    }
  }

  // If we're not in a word, don't select anything
  if (wordStart === wordEnd) return state;

  const startPos: Position = { blockIndex: blockIndex, textIndex: wordStart };
  const endPos: Position = { blockIndex: blockIndex, textIndex: wordEnd };

  // Create selection from word start to word end, with cursor at end
  // Store initial boundary so anchor can adjust properly on drag
  let newState = moveCursorToPosition(state, blockIndex, wordEnd);
  newState = {
    ...newState,
    document: {
      ...newState.document,
      selection: {
        anchor: startPos,
        focus: endPos,
        isForward: true,
        isCollapsed: false,
        lastUpdate: Date.now(),
        initialBoundary: {
          start: startPos,
          end: endPos,
        },
      },
    },
  };
  return updateMode(newState, "select");
}

// Select entire line/paragraph (for triple-click)
export function selectLineAtPosition(
  state: EditorState,
  position: Position,
): EditorState {
  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const positionCRDT = positionToCRDT(state.document.page, position);
  if (!positionCRDT) return state;

  const validPosition = crdtToPosition(state.document.page, positionCRDT);
  if (!validPosition) return state;

  const { blockIndex: blockIndex } = validPosition;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return state;
  const text = getBlockTextContent(block);

  const startPos: Position = { blockIndex: blockIndex, textIndex: 0 };
  const endPos: Position = { blockIndex: blockIndex, textIndex: text.length };

  // Create selection for entire block
  // Store initial boundary so anchor can adjust properly on drag
  let newState = moveCursorToPosition(state, blockIndex, text.length);
  newState = {
    ...newState,
    document: {
      ...newState.document,
      selection: {
        anchor: startPos,
        focus: endPos,
        isForward: true,
        isCollapsed: false,
        lastUpdate: Date.now(),
        initialBoundary: {
          start: startPos,
          end: endPos,
        },
      },
    },
  };
  return updateMode(newState, "select");
}

// Move to start of current line (Home key)
export function moveToLineStart(state: EditorState): EditorState {
  if (!state.document.cursor) return state;

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return state;

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return state;

  const { blockIndex: blockIndex } = position;
  return moveCursorToPosition(state, blockIndex, 0);
}

// Move to end of current line (End key)
export function moveToLineEnd(state: EditorState): EditorState {
  if (!state.document.cursor) return state;

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return state;

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return state;

  const { blockIndex: blockIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return state;
  const text = getBlockTextContent(block);
  return moveCursorToPosition(state, blockIndex, text.length);
}

export function splitBlock(state: EditorState): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };
  const stateBeforeSplit = state;

  // A single-block surface (e.g. a TitleEditor) never splits into a second
  // block: Enter is inert here, so the block count stays fixed. Hosts map Enter
  // to their own intent (commit/blur/advance focus) above the engine.
  if (state.view.window?.singleBlock) return { state, ops: [] };

  const ops: Operation[] = [];

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops: [] };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops: [] };

  const { blockIndex: blockIndex, textIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];

  // (A block equation must not split its LaTeX on Enter — it finalizes and starts
  // a fresh paragraph below. That's a node-specific exit, so it lives in the
  // MathNode SPLIT_BLOCK handler, not here; this function stays type-agnostic.)

  // Handle Enter key on selected visual block (image/math/line): create new paragraph below
  if (state.document.selection && !state.document.selection.isCollapsed) {
    const { anchor, focus } = state.document.selection;
    // Check if this is a single visual-block selection (anchor and focus at same position)
    if (
      anchor.blockIndex === focus.blockIndex &&
      anchor.textIndex === focus.textIndex
    ) {
      const block = state.document.page.blocks[anchor.blockIndex];
      if (block && !block.deleted && !isTextualBlock(block)) {
        // Create a new paragraph below the image
        const newParagraphId = state.CRDTbinding.nextId();
        const orderKey = orderKeyAfter(state.document.page.blocks, oldBlock.id);

        // Create CRDT operation for new paragraph after image
        const blockInsertOp: BlockInsert = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey,
          blockId: newParagraphId,
          blockType: "paragraph",
        };
        ops.push(blockInsertOp);

        // Replay the op locally so the paragraph lands where every replica
        // sorts it — a tombstone tied on the anchor's orderKey shifts the
        // position, so look it up by id instead of assuming blockIndex + 1.
        const newPage = applyOps(state.document.page, [blockInsertOp]);
        let newState: EditorState = {
          ...state,
          document: { ...state.document, page: newPage },
        };
        newState = clearSelection(newState);
        const newParagraphIndex = findBlockIndex(newPage, newParagraphId);
        newState = moveCursorToPosition(
          newState,
          newParagraphIndex !== -1 ? newParagraphIndex : blockIndex + 1,
          0,
        );
        return { state: newState, ops };
      }
    }
  }

  if (!isTextualBlock(oldBlock)) {
    return { state, ops: [] };
  }

  // A supplemental structured mark is stored on this block while its flat
  // characters are only a compatibility projection. A run the caret would cut
  // through cannot be divided by a generic char split — refuse it (Enter inside
  // an inline formula is prepared upstream: the mark's SPLIT_BLOCK handler
  // divides the chip into two whole runs first). Runs wholly after the caret
  // move to block 2 with cloned attachments below, mirroring mergeBlocksOps.
  const structuredRuns = resolveStructuredMarkRanges(oldBlock, state.schema);
  if (
    structuredRuns.some(
      (run) => run.startIndex < textIndex && run.endIndex > textIndex,
    )
  ) {
    return { state, ops: [] };
  }
  // Block 2's id is minted early so attachment clones can address it. The
  // clone itself is delayed until the block_insert is stamped in step 4: op
  // ids/clocks and batch order must all put the host block before its content.
  const newBlockId = state.CRDTbinding.nextId();
  // Same re-adoption as the merge path: a run whose attachment reference went
  // stale would otherwise be skipped by the "moves with the trailing text"
  // filter and carried to block 2 as a reference nothing can resolve.
  const splitSource = withAdoptedMarkAttachments(
    oldBlock,
    state.document.page,
    state.schema,
  );
  const movingContentIds = structuredMarkContentIdsFrom(
    splitSource,
    textIndex,
    state.schema,
  );

  // Auto-detect URLs before splitting (Enter acts as a word boundary)
  let currentBlock = oldBlock;
  {
    const text = getVisibleTextFromRuns(currentBlock.charRuns);
    const linkResult = autoLinkAtCursor(
      state.document.page,
      currentBlock.id,
      text,
      textIndex,
      state.CRDTbinding,
    );
    if (linkResult) {
      const linkedBlock = linkResult.newPage.blocks[blockIndex];
      if (isTextualBlock(linkedBlock)) {
        currentBlock = linkedBlock;
      }
      invalidateBlockCache(currentBlock);
      ops.push(...linkResult.ops);

      state = {
        ...state,
        document: { ...state.document, page: linkResult.newPage },
      };
    }
  }

  const oldText = getVisibleTextFromRuns(currentBlock.charRuns);

  // Preserve the original block type for both blocks
  const originalType = currentBlock.type;

  // Determine types for both blocks based on cursor position
  const isAtStart = textIndex === 0;
  const isAtEnd = textIndex === oldText.length;
  const isEmpty = oldText.length === 0;

  // Enter in an EMPTY list item leaves the list instead of splitting it:
  // outdent one level, or fall out to a paragraph at base indent. A non-empty
  // item takes the generic split below like any other textual block.
  if (isListBlock(oldBlock) && isEmpty) {
    if (oldBlock.indent === 0) {
      // Convert to paragraph if at base indent
      const newParagraph: Block = carryStructuredContent(
        {
          id: oldBlock.id,
          orderKey: oldBlock.orderKey,
          type: "paragraph",
          charRuns: [],
          formats: [],
        },
        oldBlock,
      );

      const blockSetOp: BlockSet = {
        op: "block_set",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: oldBlock.id,
        field: "type",
        value: "paragraph",
      };
      ops.push(blockSetOp);

      const newBlocks = [
        ...state.document.page.blocks.slice(0, blockIndex),
        newParagraph,
        ...state.document.page.blocks.slice(blockIndex + 1),
      ];
      const newPage = { ...state.document.page, blocks: newBlocks };
      return {
        state: { ...state, document: { ...state.document, page: newPage } },
        ops,
      };
    }

    // Outdent the list item
    const outdentedBlock: Block = {
      ...oldBlock,
      indent: oldBlock.indent - 1,
    };
    invalidateBlockCache(outdentedBlock);

    const blockSetOp: BlockSet = {
      op: "block_set",
      id: state.CRDTbinding.nextId(),
      clock: state.CRDTbinding.getClock(),
      pageId: state.CRDTbinding.pageId,
      blockId: oldBlock.id,
      field: "indent",
      value: oldBlock.indent - 1,
    };
    ops.push(blockSetOp);

    const newBlocks = [...state.document.page.blocks];
    newBlocks[blockIndex] = outdentedBlock;
    const newPage = { ...state.document.page, blocks: newBlocks };
    return {
      state: { ...state, document: { ...state.document, page: newPage } },
      ops,
    };
  }

  // Handle the remaining text blocks. Headings have their familiar asymmetric
  // split policy; every other textual type preserves its registered type by
  // default — a list item continues as the same kind of list item.
  // Node-specific handlers can still claim SPLIT_BLOCK for special exits
  // (MathNode, CodeNode, QuoteNode). Falling back to "paragraph" here used to
  // silently erase any new textual node type on Enter.
  let blockCopy1Type: Block["type"];
  let blockCopy2Type: Block["type"];

  // Enter on an EMPTY heading turns it into a paragraph in place, the same way
  // an empty list item or quote leaves its type (dev-docs/enter-key.md). A
  // schema that refuses the conversion falls back to the split below.
  if (originalType.startsWith("heading") && isEmpty) {
    const converted = convertBlockAtCursor(stateBeforeSplit, {
      type: "paragraph",
    });
    if (converted.ops.length > 0) return converted;
  }

  if (originalType.startsWith("heading")) {
    const headingType = originalType as "heading1" | "heading2" | "heading3";
    if (isEmpty) {
      // Empty heading the schema would not convert: keep it, paragraph below
      blockCopy1Type = headingType;
      blockCopy2Type = "paragraph";
    } else if (isAtStart) {
      // At start of non-empty heading: new block above should be paragraph, heading stays below
      blockCopy1Type = "paragraph";
      blockCopy2Type = headingType;
    } else if (isAtEnd) {
      // At end of non-empty heading: heading stays above, new block below should be paragraph
      blockCopy1Type = headingType;
      blockCopy2Type = "paragraph";
    } else {
      // In middle of heading: split into two headings
      blockCopy1Type = headingType;
      blockCopy2Type = headingType;
    }
  } else {
    // Paragraphs and extensible textual nodes preserve their type. A node that
    // wants different boundary behavior claims SPLIT_BLOCK in registerActions.
    blockCopy1Type = originalType;
    blockCopy2Type = originalType;
  }

  // Clamp the newly-minted continuation (block 2) to the authoring allow-list so
  // a restricted editor never CREATES a disallowed block on Enter — identity when
  // unrestricted; a disallowed continuation degrades to a plain paragraph. The
  // coerced type is what the block_insert below emits, so a remote replay of the
  // split converges. Block 1 already exists (never minted here) and needs no clamp.
  blockCopy2Type = state.schema.coerceCreatable(
    blockCopy2Type,
  ) as Block["type"];

  // Second clamp: the schema's `content` expression (the document's shape).
  // A split both retypes block 1 and mints block 2, so both halves are judged
  // together — the continuation degrades to the first type the shape permits
  // after this block, and Enter goes inert when it permits none. Identity for a
  // schema with no expression.
  const shapedContinuation = contentSplitType(
    state,
    visibleIndex(state.document.page, blockIndex),
    blockCopy1Type,
    blockCopy2Type,
  );
  if (shapedContinuation === undefined) {
    return { state: stateBeforeSplit, ops: [] };
  }
  blockCopy2Type = shapedContinuation as Block["type"];

  // List-specific initialProps (checked/indent) only apply while the
  // continuation stays the same list type; a coerced-to-paragraph fallback in a
  // restricted editor drops them. A todo item's continuation starts unchecked.
  const listContinuationProps =
    isListBlock(oldBlock) && blockCopy2Type === oldBlock.type
      ? isTogglable(oldBlock.type)
        ? { checked: false, indent: oldBlock.indent }
        : { indent: oldBlock.indent }
      : undefined;

  // Split the text content. Every modification below routes through ops
  // and is replayed onto `pageAcc` via applyOps, so the local page state
  // ends up byte-identical to what `applyOps(pre-split-page, ops)` would
  // produce on a remote peer — no manual block overrides needed.
  const afterCharsText = oldText.slice(textIndex);
  let pageAcc = state.document.page;

  // 1. Delete text after cursor from block 1. An attachment whose every
  //    referencing run moved out dies with its chars here — its clone on
  //    block 2 is the authoritative copy from now on.
  if (textIndex < oldText.length) {
    const { newPage: pageAfterDelete, op: deleteOp } = deleteCharsInRange(
      pageAcc,
      oldBlock.id,
      textIndex,
      oldText.length,
      state.CRDTbinding,
    );
    pageAcc = pageAfterDelete;
    ops.push(deleteOp);
    // Stamp cleanup after the deletion because that is also the order in
    // which the transaction returns and applies these operations.
    const attachmentCleanupOps = structuredMarkCleanupOps(
      currentBlock,
      textIndex,
      oldText.length,
      state.CRDTbinding,
      state.schema,
    );
    if (attachmentCleanupOps.length > 0) {
      ops.push(...attachmentCleanupOps);
      pageAcc = applyOps(pageAcc, attachmentCleanupOps, state.schema);
    }
  }

  // 2. Apply markdown-prefix detection on block 1.
  //    applyMarkdownPrefix mutates its argument AND pushes the corresponding
  //    ops; we feed it a throwaway clone and apply the ops to pageAcc so
  //    pageAcc stays the single source of truth. Only blockCopy1.type from
  //    the clone matters downstream — to decide whether to emit an extra
  //    block_set in step 3.
  const typeBeforeMarkdown = blockCopy1Type;
  if (blockCopy1Type === "paragraph") {
    const currentBlock1 = findBlock(pageAcc, oldBlock.id);
    if (currentBlock1 && isTextualBlock(currentBlock1)) {
      const mutableClone = { ...currentBlock1, type: blockCopy1Type } as Block;
      const { ops: prefixOps } = applyMarkdownPrefix(
        mutableClone,
        state.CRDTbinding,
        state.schema,
        textIndex,
        false,
        state.ui.suppressedInputRule,
      );
      if (prefixOps.length > 0) {
        ops.push(...prefixOps);
        pageAcc = applyOps(pageAcc, prefixOps);
      }
      blockCopy1Type = mutableClone.type;
    }
  }

  // 3. If our split logic wants a type different from the original but
  //    applyMarkdownPrefix didn't already cover it (e.g. heading → paragraph
  //    at the start of a heading), emit a block_set and apply it.
  if (
    blockCopy1Type !== originalType &&
    blockCopy1Type === typeBeforeMarkdown
  ) {
    const blockSetOp: BlockSet = {
      op: "block_set",
      id: state.CRDTbinding.nextId(),
      clock: state.CRDTbinding.getClock(),
      pageId: state.CRDTbinding.pageId,
      blockId: oldBlock.id,
      field: "type",
      value: blockCopy1Type,
    };
    ops.push(blockSetOp);
    pageAcc = applyOps(pageAcc, [blockSetOp]);
  }

  // 4. Insert block 2 (before its text so remote peers have the block when
  //    text ops for it arrive), then any attachments moving with the trailing
  //    runs — cloned before their covering marks reference them in step 6.
  const blockInsertOp: BlockInsert = {
    op: "block_insert",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    orderKey: orderKeyAfter(pageAcc.blocks, oldBlock.id),
    blockId: newBlockId,
    blockType: blockCopy2Type,
    initialProps: listContinuationProps,
  };
  const movedAttachments =
    movingContentIds.size > 0
      ? cloneStructuredBlockContent(
          splitSource,
          newBlockId,
          state.CRDTbinding,
          state.schema,
          movingContentIds,
        )
      : { structuredContent: {}, clonedContentIds: {}, ops: [] as const };
  // A feature without a lossless clone seam keeps the conservative refusal:
  // do not strand the only block that owns its attachment. Work above only
  // produced immutable candidate state and uncommitted ops.
  if (!movedAttachments) return { state: stateBeforeSplit, ops: [] };
  ops.push(blockInsertOp);
  pageAcc = applyOps(pageAcc, [blockInsertOp]);
  if (movedAttachments.ops.length > 0) {
    ops.push(...movedAttachments.ops);
    pageAcc = applyOps(pageAcc, [...movedAttachments.ops], state.schema);
  }

  // 5. Insert text into block 2.
  if (afterCharsText.length > 0) {
    const { newPage: pageAfterInsert, op: insertOp } = insertCharsAtPosition(
      pageAcc,
      newBlockId,
      0,
      afterCharsText,
      state.CRDTbinding,
    );
    pageAcc = pageAfterInsert;
    ops.push(insertOp);
  }

  // 6. Transfer format spans covering the after-cursor range onto block 2.
  //    Match each original MarkSpan against the inserted chars, emit one
  //    mark_set per overlap, then apply them to pageAcc in one batch.
  const block2 = findBlock(pageAcc, newBlockId);
  const block2CharRuns: CharRun[] =
    block2 && isTextualBlock(block2) ? block2.charRuns : [];
  if (afterCharsText.length > 0 && currentBlock.formats.length > 0) {
    const afterCharIds: string[] = [];
    let visibleCount = 0;
    for (const { id } of iterateVisibleChars(oldBlock.charRuns)) {
      if (visibleCount >= textIndex) {
        afterCharIds.push(id);
      }
      visibleCount++;
      if (afterCharIds.length >= afterCharsText.length) break;
    }

    const newCharIds: string[] = [];
    for (const { id } of iterateVisibleChars(block2CharRuns)) {
      newCharIds.push(id);
    }

    if (afterCharIds.length === newCharIds.length && afterCharIds.length > 0) {
      const oldIdToNewId = new Map<string, string>();
      for (let i = 0; i < afterCharIds.length; i++) {
        oldIdToNewId.set(afterCharIds[i], newCharIds[i]);
      }

      const formatOps: MarkSet[] = [];
      for (const span of currentBlock.formats) {
        const coveredNewIds: string[] = [];
        for (const oldId of afterCharIds) {
          if (
            isCharIdInRange(
              oldBlock.charRuns,
              oldId,
              span.startCharId,
              span.endCharId,
            )
          ) {
            coveredNewIds.push(oldIdToNewId.get(oldId)!);
          }
        }

        if (coveredNewIds.length > 0) {
          formatOps.push({
            op: "mark_set",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: newBlockId,
            charIds: coveredNewIds,
            // Re-address a structured mark's attachment reference to its
            // block-2 clone; plain marks transfer verbatim.
            format:
              state.schema.cloneStructuredMark(span.format.type, {
                mark: span.format,
                sourceBlockId: oldBlock.id,
                targetBlockId: newBlockId,
                attachments: currentBlock.structuredContent,
                clonedContentIds: movedAttachments.clonedContentIds,
              }) ?? span.format,
            value: true,
          });
        }
      }

      if (formatOps.length > 0) {
        ops.push(...formatOps);
        pageAcc = applyOps(pageAcc, formatOps);
      }
    }
  }

  // 7. Invalidate render caches on the final pageAcc blocks (NOT on any
  //    intermediate clone — invalidateBlockCache mutates the block ref
  //    in place, and only the rendered ref's caches need clearing).
  const block1Final = findBlock(pageAcc, oldBlock.id);
  const block2Final = findBlock(pageAcc, newBlockId);
  if (block1Final) invalidateBlockCache(block1Final);
  if (block2Final) invalidateBlockCache(block2Final);

  const newState: EditorState = {
    ...state,
    document: { ...state.document, page: pageAcc },
  };
  // Look the new block up by id — a tombstone tied on the anchor's orderKey
  // sits between the anchor and the new block, so `blockIndex + 1` can point
  // at a deleted block and the cursor move would silently no-op.
  const newBlockIndex = findBlockIndex(pageAcc, newBlockId);
  return {
    state: moveCursorToPosition(
      newState,
      newBlockIndex !== -1 ? newBlockIndex : blockIndex + 1,
      0,
    ),
    ops,
  };
}

export function selectAll(state: EditorState): EditorState {
  const visibleBlocks = state.view.visibleBlocks;
  if (visibleBlocks.length === 0) return state;

  const allBlocks = state.document.page.blocks;
  const firstVisibleBlock = visibleBlocks[0];
  const firstBlockIndex = allBlocks.findIndex(
    (b) => b.id === firstVisibleBlock.id,
  );
  const startPos: Position = {
    blockIndex: firstBlockIndex >= 0 ? firstBlockIndex : 0,
    textIndex: 0,
  };

  const lastVisibleBlock = visibleBlocks[visibleBlocks.length - 1];
  const lastBlockIndex = allBlocks.findIndex(
    (b) => b.id === lastVisibleBlock.id,
  );
  if (lastBlockIndex === -1) return state;
  const lastBlock = allBlocks[lastBlockIndex];
  const lastBlockText = getBlockTextContent(lastBlock);
  const endPos: Position = {
    blockIndex: lastBlockIndex,
    textIndex: lastBlockText.length,
  };

  let newState = moveCursorToPosition(
    state,
    endPos.blockIndex,
    endPos.textIndex,
  );
  newState = startSelection(newState, startPos);
  newState = updateSelectionFocus(newState, endPos);
  return updateMode(newState, "edit");
}

/**
 * Select the current block (text or image)
 * For text blocks: selects all text in the block
 * For image blocks: selects the entire image block
 */
export function selectCurrentBlock(state: EditorState): EditorState {
  if (!state.document.cursor) return state;

  const { blockIndex: blockIndex } = state.document.cursor.position;
  const block = state.document.page.blocks[blockIndex];

  if (!block || block.deleted) return state;

  // For atomic (non-textual) blocks — image/line/math/custom void — select the
  // whole block by marking its position. Gated on the textual capability, not
  // an `image` literal, so every visual block selects uniformly.
  if (!isTextualBlock(block)) {
    const blockPosition: Position = { blockIndex: blockIndex, textIndex: 0 };

    let newState = moveCursorToPosition(state, blockIndex, 0);

    // Create a selection that spans the atomic block
    newState = {
      ...newState,
      document: {
        ...newState.document,
        selection: {
          anchor: blockPosition,
          focus: blockPosition,
          isForward: true,
          isCollapsed: false, // Mark as not collapsed to show selection
          lastUpdate: Date.now(),
          initialBoundary: {
            start: blockPosition,
            end: blockPosition,
          },
        },
      },
    };

    return updateMode(newState, "edit");
  }

  // For text blocks, select all text in the block
  const blockLength = getBlockTextLength(block);
  const startPos: Position = { blockIndex: blockIndex, textIndex: 0 };
  const endPos: Position = { blockIndex: blockIndex, textIndex: blockLength };

  let newState = moveCursorToPosition(state, blockIndex, blockLength);
  newState = startSelection(newState, startPos);
  newState = updateSelectionFocus(newState, endPos);

  return updateMode(newState, "edit");
}

/**
 * Generic function to toggle an inline mark on selected text or at the cursor.
 * If there's no selection, toggles the format mode for next typed text.
 *
 * `formatType` is any toggleable mark type (the built-ins plus custom toggle
 * marks); callers gate non-toggleable marks (link) before reaching here.
 */
export function toggleFormat(
  state: EditorState,
  formatType: string,
): ActionResult {
  // Honor the authoring allow-list: toggling a disallowed mark is a no-op on
  // every path that funnels through here (ChangeApi.setMark's toggle branch and
  // the built-in TOGGLE_* actions). No-op for an unrestricted schema.
  if (!state.schema.isMarkAllowed(formatType)) return { state, ops: [] };

  // A selection that takes only part of a formula formats the text outside
  // that formula: a mark on the formula's one flat character would cover the
  // unselected rest of it too. For the same reason it cannot become a formula
  // itself (a structured mark would swallow the whole one). The selection the
  // user made is kept.
  const insideParts = selectionInsideParts(state);
  if (insideParts.length > 0 && state.document.selection) {
    const selection = state.document.selection;
    const outside = flatRangeOutsideParts(selection, insideParts);
    if (!outside || state.schema.structuredMark(formatType) !== undefined) {
      return { state, ops: [] };
    }
    const toggled = toggleFormat(
      updateSelection(state, { anchor: outside.anchor, focus: outside.focus }),
      formatType,
    );
    return {
      state: updateSelection(toggled.state, {
        anchor: selection.anchor,
        focus: selection.focus,
        inside: selection.inside,
      }),
      ops: toggled.ops,
    };
  }

  const range = getSelectionRange(state);

  // Removing/reapplying the same mark type would detach or overwrite the attrs
  // that address its authoritative structured document. Other composable marks
  // may still be applied without touching that ownership link.
  //
  // The exception is a selection that SWALLOWS whole projections along with
  // more than themselves — a formula plus the text after it, or two formulas
  // and what sits between. Nothing is being re-wrapped or detached there; the
  // user is asking for one bigger formula, and the create path absorbs the
  // covered projections into its source.
  if (
    range &&
    selectionIntersectsStructuredMark(state, formatType) &&
    !selectionAbsorbsStructuredMarks(state, formatType)
  ) {
    return { state, ops: [] };
  }

  // If no selection, toggle format in UI's active formats
  if (!range) {
    if (!state.document.cursor) {
      return { state, ops: [] };
    }

    // SAFETY: Convert to CRDT position and back for validation against concurrent updates
    const cursorCRDT = positionToCRDT(
      state.document.page,
      state.document.cursor.position,
    );
    if (!cursorCRDT) return { state, ops: [] };

    const position = crdtToPosition(state.document.page, cursorCRDT);
    if (!position) return { state, ops: [] };

    const { blockIndex: blockIndex, textIndex } = position;
    const block = state.document.page.blocks[blockIndex];
    if (!block || block.deleted) return { state, ops: [] };

    if (!isTextualBlock(block)) {
      return { state, ops: [] };
    }

    // Get current active formats or infer from cursor position
    let currentFormats: readonly Mark[];
    if (state.ui.activeMarksMode.type === "explicit") {
      currentFormats = state.ui.activeMarksMode.formats;
    } else {
      // Inherit mode: check formatting at cursor position
      currentFormats = getFormatsAtCharPosition(
        block.charRuns,
        block.formats,
        textIndex,
      );
    }

    const hasFormat = currentFormats.some((f) => f.type === formatType);

    let newFormats: Mark[];
    if (hasFormat) {
      // Remove format
      newFormats = currentFormats.filter((f) => f.type !== formatType);
    } else {
      // Add format
      newFormats = [...currentFormats, { type: formatType }];
    }

    return {
      state: {
        ...state,
        ui: {
          ...state.ui,
          activeMarksMode: { type: "explicit", formats: newFormats },
        },
      },
      ops: [],
    };
  }

  // SAFETY: Convert selection to CRDT and back for validation against concurrent updates
  const crdtRange = selectionRangeToCRDT(state.document.page, range);
  if (!crdtRange) return { state, ops: [] };

  const freshRange = crdtToSelectionRange(state.document.page, crdtRange);
  if (!freshRange) return { state, ops: [] };

  const { start, end } = freshRange;

  if (start.blockIndex === end.blockIndex) {
    // Single block selection
    const block = state.document.page.blocks[start.blockIndex];
    if (!block || block.deleted) return { state, ops: [] };

    if (!isTextualBlock(block)) {
      return { state, ops: [] };
    }

    // A structured mark (inline math) is created, not toggled on chars: the
    // selected text becomes the new attachment's source and the range
    // collapses to the mark's single anchor char. (The guard above already
    // no-ops when the selection touches an existing structured run.)
    if (state.schema.structuredMark(formatType)) {
      const created = createFeatureMarkInRange(
        state.document.page,
        block.id,
        start.textIndex,
        end.textIndex,
        { type: formatType },
        state.CRDTbinding,
        state.schema,
      );
      if (created.ops.length === 0) return { state, ops: [] };
      invalidateBlockCache(created.newPage.blocks[start.blockIndex]);
      let next: EditorState = {
        ...state,
        document: { ...state.document, page: created.newPage },
      };
      next = moveCursorToPosition(
        next,
        start.blockIndex,
        created.startIndex + 1,
      );
      next = updateSelection(next, {
        anchor: {
          blockIndex: start.blockIndex,
          textIndex: created.startIndex,
        },
        focus: {
          blockIndex: start.blockIndex,
          textIndex: created.startIndex + 1,
        },
      });
      return { state: next, ops: [...created.ops] };
    }

    // Check if all characters in the range already have the format
    const hasFormat = allCharsHaveFormat(
      block.charRuns,
      block.formats,
      start.textIndex,
      end.textIndex,
      formatType,
    );

    // Toggle formatting: use helper to apply the op and get the new page
    const { newPage, op } = markCharsInRange(
      state.document.page,
      block.id,
      start.textIndex,
      end.textIndex,
      { type: formatType },
      !hasFormat, // Toggle: if has format, remove it (false); otherwise add it (true)
      state.CRDTbinding,
    );

    invalidateBlockCache(newPage.blocks[start.blockIndex]);

    return {
      state: {
        ...state,
        document: { ...state.document, page: newPage },
      },
      ops: [op],
    };
  } else {
    // Multi-block selection
    const ops: Operation[] = [];
    let pageAcc = state.document.page;

    // First, check if all selected characters across all blocks have the format
    let hasFormat = true;
    for (let i = start.blockIndex; i <= end.blockIndex; i++) {
      const block = pageAcc.blocks[i];
      if (!isTextualBlock(block)) continue;

      let formatStart: number;
      let formatEnd: number;

      if (i === start.blockIndex && i === end.blockIndex) {
        formatStart = start.textIndex;
        formatEnd = end.textIndex;
      } else if (i === start.blockIndex) {
        formatStart = start.textIndex;
        formatEnd = getVisibleLength(block.charRuns);
      } else if (i === end.blockIndex) {
        formatStart = 0;
        formatEnd = end.textIndex;
      } else {
        formatStart = 0;
        formatEnd = getVisibleLength(block.charRuns);
      }

      if (formatStart < formatEnd) {
        const blockHasFormat = allCharsHaveFormat(
          block.charRuns,
          block.formats,
          formatStart,
          formatEnd,
          formatType,
        );
        if (!blockHasFormat) {
          hasFormat = false;
          break;
        }
      }
    }

    // Now apply the formatting to each block
    for (let i = start.blockIndex; i <= end.blockIndex; i++) {
      const block = pageAcc.blocks[i];
      if (!isTextualBlock(block)) continue;

      let formatStart: number;
      let formatEnd: number;

      if (i === start.blockIndex && i === end.blockIndex) {
        formatStart = start.textIndex;
        formatEnd = end.textIndex;
      } else if (i === start.blockIndex) {
        formatStart = start.textIndex;
        formatEnd = getVisibleLength(block.charRuns);
      } else if (i === end.blockIndex) {
        formatStart = 0;
        formatEnd = end.textIndex;
      } else {
        formatStart = 0;
        formatEnd = getVisibleLength(block.charRuns);
      }

      if (formatStart < formatEnd) {
        const { newPage, op } = markCharsInRange(
          pageAcc,
          block.id,
          formatStart,
          formatEnd,
          { type: formatType },
          !hasFormat,
          state.CRDTbinding,
        );
        invalidateBlockCache(newPage.blocks[i]);
        pageAcc = newPage;
        ops.push(op);
      }
    }

    return {
      state: {
        ...state,
        document: { ...state.document, page: pageAcc },
      },
      ops,
    };
  }
}

/**
 * Toggle the `strong` (bold) mark on selected text or at cursor position.
 * If there's no selection, toggles `strong` mode for next typed text.
 */
export function toggleStrong(state: EditorState): ActionResult {
  return toggleFormat(state, "strong");
}

/**
 * Toggle the `emphasis` (italic) mark on selected text or at cursor position.
 * If there's no selection, toggles `emphasis` mode for next typed text.
 */
export function toggleEmphasis(state: EditorState): ActionResult {
  return toggleFormat(state, "emphasis");
}

/**
 * Toggle code formatting on selected text or at cursor position
 * If there's no selection, toggles code mode for next typed text
 */
export function toggleCode(state: EditorState): ActionResult {
  return toggleFormat(state, "code");
}

/**
 * Toggle the `strike` (strike-through) mark on selected text or at cursor
 * position. If there's no selection, toggles `strike` mode for next typed text.
 */
export function toggleStrike(state: EditorState): ActionResult {
  return toggleFormat(state, "strike");
}

/**
 * Convert the block at the cursor to `params.type`, emitting the CRDT ops and
 * placing the caret. A generic document operation — knows nothing about menus:
 * a slash plugin, a toolbar, or a shortcut can all drive it.
 *
 * `deleteFrom`/`deleteTo` describe an optional text range to strip from the
 * source block before converting (e.g. a slash plugin passes the `/filter`
 * range so the trigger text is consumed). They apply to the textual/list
 * conversions; void blocks (image/math/line) always clear all text. Both
 * default to the current caret index, i.e. no deletion.
 */
export function convertBlockAtCursor(
  state: EditorState,
  params: { type: Block["type"]; deleteFrom?: number; deleteTo?: number },
): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };

  // Honor the schema's authoring allow-list — converting to a disallowed type is
  // a clean no-op (a slash/command convert simply does nothing), mirroring the
  // reducer dropping a type it can't model. No-op for an unrestricted schema.
  if (!state.schema.isBlockAllowed(params.type)) return { state, ops: [] };

  // …and the document's shape: a conversion that would leave the block sequence
  // unable to satisfy the schema's `content` expression is refused the same way.
  if (
    !contentAllowsMorph(
      state,
      visibleIndex(
        state.document.page,
        state.document.cursor.position.blockIndex,
      ),
      params.type,
    )
  ) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];
  const blockIndex = state.document.cursor.position.blockIndex;
  const cursorIndex = state.document.cursor.position.textIndex;
  const deleteFrom = params.deleteFrom ?? cursorIndex;
  const deleteTo = params.deleteTo ?? cursorIndex;
  const action = { type: params.type };

  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return { state, ops: [] };

  // Offer every conversion to the owning feature first: a block that owns its
  // content surface through a structured document has no lossless generic morph
  // (core would orphan persisted contentId references), and a
  // structured-authority TARGET type (display math) must be created together
  // with its eager document. An unclaimed dispatch falls through to the generic
  // morph — refused for a block-authoritative source, and for a target that
  // can't keep supplemental attachments reachable.
  const owned = state.actionBus.dispatchState(CONVERT_STRUCTURED_BLOCK, state, {
    blockIndex,
    type: params.type,
  });
  if (owned.claimed) return { state: owned.state, ops: owned.ops };
  if (
    hasStructuredBlockAuthority(block) ||
    !canMorphCarryAttachments(block, {
      textual: hasTextContent(params.type),
      retainsMarks: canHaveFormats(params.type),
    })
  ) {
    return { state, ops: [] };
  }

  // Converting TO a non-textual (atomic) block — image/math/line or any custom
  // void type. One path for all of them: the new block is the target type's
  // default (from its descriptor), the source block's text is cleared and its
  // type morphed, and the caret moves to the next block — creating a trailing
  // paragraph when this was the last block, since the caret can't live inside an
  // atomic block. A new atomic block type becomes slash-convertible with no
  // code here.
  if (!hasTextContent(action.type)) {
    const newBlock = createDefaultBlock(
      action.type,
      block.id,
      block.orderKey ?? "",
    );
    if (!newBlock) return { state, ops: [] };

    invalidateBlockCache(newBlock);

    const newBlocks = [...state.document.page.blocks];
    newBlocks[blockIndex] = newBlock;
    const newPage = { ...state.document.page, blocks: newBlocks };

    // Emit CRDT ops only when morphing from a textual source: clear its text and
    // change its type. (An atomic→atomic slash conversion leaves the source's
    // CRDT type untouched, matching the prior per-type handlers.)
    if (isTextualBlock(block)) {
      const textLength = getVisibleLength(block.charRuns);
      if (textLength > 0) {
        const { op: deleteOp } = deleteCharsInRange(
          state.document.page,
          block.id,
          0,
          textLength,
          state.CRDTbinding,
        );
        ops.push(deleteOp);
      }

      const blockSetOp: BlockSet = {
        op: "block_set",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: block.id,
        field: "type",
        value: action.type,
      };
      ops.push(blockSetOp);
    }

    // Update state
    let newState: EditorState = {
      ...state,
      document: { ...state.document, page: newPage },
    };

    // Move the caret to the next VISIBLE block, creating a trailing paragraph
    // when none exists (the caret can't live inside an atomic block). Index
    // arithmetic won't do: `blocks` keeps tombstones, so `blockIndex + 1` can
    // be a deleted block — the caret would silently stay on the atomic block.
    const nextVisibleIndex = findNextVisibleBlockIndex(newBlocks, blockIndex);
    if (nextVisibleIndex !== null) {
      newState = moveCursorToPosition(newState, nextVisibleIndex, 0);
    } else {
      const newParagraphId = state.CRDTbinding.nextId();
      const orderKey = orderKeyAfter(state.document.page.blocks, block.id);

      const blockInsertOp: BlockInsert = {
        op: "block_insert",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        orderKey,
        blockId: newParagraphId,
        blockType: "paragraph",
      };
      ops.push(blockInsertOp);

      // Replay the op so the paragraph lands at its canonical sorted position,
      // then place the caret by id.
      const pageWithParagraph = applyOps(newPage, [blockInsertOp]);
      newState = {
        ...newState,
        document: { ...newState.document, page: pageWithParagraph },
      };
      const paragraphIndex = findBlockIndex(pageWithParagraph, newParagraphId);
      newState = moveCursorToPosition(
        newState,
        paragraphIndex !== -1 ? paragraphIndex : blockIndex + 1,
        0,
      );
    }

    return { state: newState, ops };
  }

  // Only textual blocks accept slash-triggered text edits below; any
  // non-textual block (image, math, divider, custom void) just closes the
  // slash action. One capability check covers them all — no per-type list.
  if (!isTextualBlock(block)) {
    return { state, ops: [] };
  }

  // Delete the requested trigger range (e.g. a slash plugin's "/filter" text)
  const deleteStart = deleteFrom;
  const deleteEnd = deleteTo;

  // Delete that text using CRDT helper
  let updatedCharRuns = block.charRuns;
  if (deleteEnd > deleteStart) {
    const { newPage: pageAfterDelete, op: deleteOp } = deleteCharsInRange(
      state.document.page,
      block.id,
      deleteStart,
      deleteEnd,
      state.CRDTbinding,
    );
    const updatedBlock = pageAfterDelete.blocks[blockIndex];
    if (isTextualBlock(updatedBlock)) {
      updatedCharRuns = updatedBlock.charRuns;
    }
    ops.push(deleteOp);
  }

  // Update block content and type. The converted block is the target type's
  // default (which carries its own fields — a list's `indent`, a todo's
  // `checked`, a code block's `language` — and preserves the document
  // position via `orderKey`), with the source block's text carried over. Code
  // drops inline marks (it has none); other textual types keep them. No
  // per-type literal — a new textual type converts with no code here.
  const defaults = createDefaultBlock(
    action.type,
    block.id,
    block.orderKey ?? "",
  );
  if (!defaults) return { state, ops: [] };
  const newBlock = carryStructuredContent(
    {
      ...defaults,
      charRuns: updatedCharRuns,
      formats: canHaveFormats(action.type) ? block.formats : [],
    },
    block,
  ) as Block;

  // Invalidate cache only for the changed block
  invalidateBlockCache(newBlock);

  const newBlocks = [...state.document.page.blocks];
  newBlocks[blockIndex] = newBlock;
  const newPage = { ...state.document.page, blocks: newBlocks };

  // Emit CRDT operation for block type change
  const blockSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: block.id,
    field: "type",
    value: action.type,
  };
  ops.push(blockSetOp);

  // Sync the target type's own fields (a list's `indent`, a todo's `checked`,
  // …) as block_set ops, driven by the type's descriptor so a new textual type
  // with extra fields converges with no per-type code here.
  const descriptor = getBlockDescriptor(action.type);
  if (descriptor) {
    for (const field of getBlockFieldNames(action.type)) {
      if (field === "type") continue;
      const value = (newBlock as unknown as Record<string, unknown>)[field];
      if (value === undefined) continue;
      ops.push({
        op: "block_set",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: block.id,
        field,
        value,
      } as BlockSet);
    }
  }

  // Update state
  let newState: EditorState = {
    ...state,
    document: { ...state.document, page: newPage },
  };
  newState = moveCursorToPosition(newState, blockIndex, deleteFrom);

  return { state: newState, ops };
}

/**
 * Indent a list item (increase indent level)
 */
export function indentListItem(state: EditorState): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };

  const ops: Operation[] = [];

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops: [] };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops: [] };

  const { blockIndex: blockIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return { state, ops: [] };

  if (!isListBlock(block)) return { state, ops: [] };

  // Check if we're at max indent level
  const currentIndent = block.indent || 0;
  const maxLevel = 6; // Match styles.list.indent.maxLevel
  if (currentIndent >= maxLevel) return { state, ops: [] };

  const newIndent = currentIndent + 1;

  // Create new block with increased indent
  const newBlock: Block = {
    ...block,
    indent: newIndent,
  };

  invalidateBlockCache(newBlock);

  const newBlocks = [...state.document.page.blocks];
  newBlocks[blockIndex] = newBlock;
  const newPage = { ...state.document.page, blocks: newBlocks };

  // Emit CRDT operation for indent change
  const blockSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: block.id,
    field: "indent",
    value: newIndent,
  };
  ops.push(blockSetOp);

  return {
    state: {
      ...state,
      document: { ...state.document, page: newPage },
    },
    ops,
  };
}

/**
 * Outdent a list item (decrease indent level)
 */
export function outdentListItem(state: EditorState): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };

  const ops: Operation[] = [];

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops: [] };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops: [] };

  const { blockIndex: blockIndex } = position;
  const block = state.document.page.blocks[blockIndex];
  if (!block || block.deleted) return { state, ops: [] };

  if (!isListBlock(block)) return { state, ops: [] };

  const currentIndent = block.indent || 0;
  if (currentIndent === 0) {
    // At base indent - convert to paragraph
    const newBlock: Block = carryStructuredContent(
      {
        id: block.id,
        orderKey: block.orderKey,
        type: "paragraph",
        charRuns: block.charRuns,
        formats: block.formats,
      },
      block,
    );

    invalidateBlockCache(newBlock);

    const newBlocks = [...state.document.page.blocks];
    newBlocks[blockIndex] = newBlock;
    const newPage = { ...state.document.page, blocks: newBlocks };

    // Emit CRDT operation for block type change
    const blockSetOp: BlockSet = {
      op: "block_set",
      id: state.CRDTbinding.nextId(),
      clock: state.CRDTbinding.getClock(),
      pageId: state.CRDTbinding.pageId,
      blockId: block.id,
      field: "type",
      value: "paragraph",
    };
    ops.push(blockSetOp);

    return {
      state: {
        ...state,
        document: { ...state.document, page: newPage },
      },
      ops,
    };
  }

  const newIndent = currentIndent - 1;

  // Decrease indent level
  const newBlock: Block = {
    ...block,
    indent: newIndent,
  };

  invalidateBlockCache(newBlock);

  const newBlocks = [...state.document.page.blocks];
  newBlocks[blockIndex] = newBlock;
  const newPage = { ...state.document.page, blocks: newBlocks };

  // Emit CRDT operation for indent change
  const blockSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: block.id,
    field: "indent",
    value: newIndent,
  };
  ops.push(blockSetOp);

  return {
    state: {
      ...state,
      document: { ...state.document, page: newPage },
    },
    ops,
  };
}

/**
 * Re-point the caret and selection at the blocks they were sitting on. A move
 * re-sorts `page.blocks`, and both carry array indices — left alone they would
 * address whichever blocks slid into their slots.
 */
function withPositionsRebased(
  state: EditorState,
  before: Block[],
  after: Block[],
): EditorState {
  const rebase = (pos: Position): Position => {
    const id = before[pos.blockIndex]?.id;
    if (id === undefined) return pos;
    const blockIndex = after.findIndex((b) => b.id === id);
    return blockIndex === -1 || blockIndex === pos.blockIndex
      ? pos
      : { ...pos, blockIndex };
  };

  const { cursor, selection } = state.document;
  return {
    ...state,
    document: {
      ...state.document,
      cursor: cursor
        ? { ...cursor, position: rebase(cursor.position) }
        : cursor,
      selection: selection
        ? {
            ...selection,
            anchor: rebase(selection.anchor),
            focus: rebase(selection.focus),
          }
        : selection,
    },
  };
}

/**
 * Move blocks so they sit right after `afterBlockId`. Pass `null` to move them
 * to the top of the document. The blocks keep their current order in the
 * document, not the order of `blockIds`. Returns the new state and the edits it
 * made. It does not change `state`.
 *
 * Nothing moves, and `ops` is empty, when no id matches a block, when
 * `afterBlockId` is one of the moved blocks, when `afterBlockId` is missing or
 * deleted, or when the blocks already sit there in one run.
 *
 * If two people move the same block at the same time, the last move wins.
 */
// Each block gets a fresh fractional-index orderKey via one block_set, so
// position converges last-writer-wins like any other block property; no
// neighbour re-anchoring and no dedicated move op. The local page is built by
// replaying the emitted ops through applyOp so local emit and remote apply
// cannot drift.
export function moveBlocks(
  state: EditorState,
  blockIds: readonly string[],
  afterBlockId: string | null,
): ActionResult {
  const page = state.document.page;
  const ordered = sortBlocksByOrder(page.blocks).filter((b) => !b.deleted);
  const moving = ordered.filter((b) => blockIds.includes(b.id));
  if (moving.length === 0) return { state, ops: [] };

  // A block cannot follow itself, nor a sibling travelling with it.
  if (afterBlockId !== null && moving.some((b) => b.id === afterBlockId)) {
    return { state, ops: [] };
  }

  // Refuse to anchor to a target that does not exist (or is tombstoned): the
  // blocks would silently jump to the end of the document.
  if (afterBlockId !== null) {
    const target = findBlock(page, afterBlockId);
    if (!target || target.deleted) return { state, ops: [] };
  }

  // Already sitting as one contiguous run immediately after the requested
  // anchor — nothing to do.
  const firstIndex = ordered.findIndex((b) => b.id === moving[0].id);
  const contiguous = moving.every(
    (b, i) => ordered[firstIndex + i]?.id === b.id,
  );
  const predecessorId = firstIndex > 0 ? ordered[firstIndex - 1].id : null;
  if (contiguous && predecessorId === afterBlockId) return { state, ops: [] };

  const ops: Operation[] = [];
  let newPage = page;
  let anchorId = afterBlockId;
  for (const block of moving) {
    const op: BlockSet = {
      op: "block_set",
      id: state.CRDTbinding.nextId(),
      clock: state.CRDTbinding.getClock(),
      pageId: state.CRDTbinding.pageId,
      blockId: block.id,
      field: "orderKey",
      // Minted against the page as it stands after the previous block landed,
      // so each one chains onto its predecessor and the run keeps its internal
      // order instead of every block piling into the same gap.
      value: orderKeyAfter(newPage.blocks, anchorId),
    };
    newPage = applyOp(newPage, op);
    ops.push(op);
    anchorId = block.id;
  }

  return {
    state: withPositionsRebased(
      { ...state, document: { ...state.document, page: newPage } },
      page.blocks,
      newPage.blocks,
    ),
    ops,
  };
}

/**
 * Move one block so it sits right after `afterBlockId`. Pass `null` to move it
 * to the top. It is {@link moveBlocks} with one id. It returns no edits when
 * the block is already there, or when the block or `afterBlockId` is missing or
 * deleted.
 */
export function moveBlock(
  state: EditorState,
  blockId: string,
  afterBlockId: string | null,
): ActionResult {
  return moveBlocks(state, [blockId], afterBlockId);
}

/**
 * Toggle the checked state of a todo list item
 */
export function toggleTodoChecked(
  state: EditorState,
  blockIndex: number,
): ActionResult {
  const ops: Operation[] = [];

  // SAFETY: Validate blockIndex bounds and check block is not deleted
  if (blockIndex < 0 || blockIndex >= state.document.page.blocks.length) {
    return { state, ops: [] };
  }
  const block = state.document.page.blocks[blockIndex];
  // Gate on the `togglable` capability, not a `todo_list` literal — any block
  // type that declares it carries a `checked` field this can flip.
  if (!block || block.deleted || !isTogglable(block.type)) {
    return { state, ops: [] };
  }
  // A togglable block carries a `checked` field (todo today); read/flip it
  // structurally so this stays type-agnostic.
  const wasChecked = (block as { checked?: boolean }).checked ?? false;

  // Toggle checked state
  const newBlock = { ...block, checked: !wasChecked } as Block;

  invalidateBlockCache(newBlock);

  const newBlocks = [...state.document.page.blocks];
  newBlocks[blockIndex] = newBlock;
  const newPage = { ...state.document.page, blocks: newBlocks };

  // Emit CRDT operation for todo toggle
  const blockSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: block.id,
    field: "checked",
    value: !wasChecked,
  };
  ops.push(blockSetOp);

  return {
    state: {
      ...state,
      document: { ...state.document, page: newPage },
    },
    ops,
  };
}

/**
 * Convert current block to a list type
 */
export function convertToList(
  state: EditorState,
  listType: "bullet_list" | "numbered_list" | "todo_list",
): ActionResult {
  if (!state.document.cursor) return { state, ops: [] };

  // Honor the authoring allow-list. This builds the list block literal directly
  // (bypassing createDefaultBlock/convertBlockAtCursor), so it needs its own
  // gate; a disallowed list type is a clean no-op. No-op when unrestricted.
  if (!state.schema.isBlockAllowed(listType)) return { state, ops: [] };

  // Same shape guard as convertBlockAtCursor — this path builds its list block
  // literal directly, so it re-states the check rather than inheriting one.
  if (
    !contentAllowsMorph(
      state,
      visibleIndex(
        state.document.page,
        state.document.cursor.position.blockIndex,
      ),
      listType,
    )
  ) {
    return { state, ops: [] };
  }

  const ops: Operation[] = [];

  // SAFETY: Convert to CRDT position and back for validation against concurrent updates
  const cursorCRDT = positionToCRDT(
    state.document.page,
    state.document.cursor.position,
  );
  if (!cursorCRDT) return { state, ops: [] };

  const position = crdtToPosition(state.document.page, cursorCRDT);
  if (!position) return { state, ops: [] };

  const { blockIndex: blockIndex } = position;
  const oldBlock = state.document.page.blocks[blockIndex];

  if (!isTextualBlock(oldBlock)) return { state, ops: [] };

  // Create new list block. The literal is rebuilt from scratch, so it must
  // carry the block's attachments explicitly — the `block_set type` reducer
  // keeps them, and a local view that dropped them would render a chip the
  // op log still describes (and fossilize the loss into the next merge).
  let newBlock: Block;
  if (listType === "bullet_list") {
    newBlock = carryStructuredContent(
      {
        id: oldBlock.id,
        type: "bullet_list",
        charRuns: oldBlock.charRuns,
        formats: oldBlock.formats,
        indent: 0,
      },
      oldBlock,
    );
  } else if (listType === "numbered_list") {
    newBlock = carryStructuredContent(
      {
        id: oldBlock.id,
        type: "numbered_list",
        charRuns: oldBlock.charRuns,
        formats: oldBlock.formats,
        indent: 0,
      },
      oldBlock,
    );
  } else {
    newBlock = carryStructuredContent(
      {
        id: oldBlock.id,
        type: "todo_list",
        charRuns: oldBlock.charRuns,
        formats: oldBlock.formats,
        checked: false,
        indent: 0,
      },
      oldBlock,
    );
  }

  invalidateBlockCache(newBlock);

  const newBlocks = [...state.document.page.blocks];
  newBlocks[blockIndex] = newBlock;
  const newPage = { ...state.document.page, blocks: newBlocks };

  // Emit CRDT operation for block type change
  const blockSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: oldBlock.id,
    field: "type",
    value: listType,
  };
  ops.push(blockSetOp);

  // Emit indent property
  const indentSetOp: BlockSet = {
    op: "block_set",
    id: state.CRDTbinding.nextId(),
    clock: state.CRDTbinding.getClock(),
    pageId: state.CRDTbinding.pageId,
    blockId: oldBlock.id,
    field: "indent",
    value: 0,
  };
  ops.push(indentSetOp);

  // Emit checked property for todo lists
  if (listType === "todo_list") {
    const checkedSetOp: BlockSet = {
      op: "block_set",
      id: state.CRDTbinding.nextId(),
      clock: state.CRDTbinding.getClock(),
      pageId: state.CRDTbinding.pageId,
      blockId: oldBlock.id,
      field: "checked",
      value: false,
    };
    ops.push(checkedSetOp);
  }

  return {
    state: {
      ...state,
      document: { ...state.document, page: newPage },
    },
    ops,
  };
}
