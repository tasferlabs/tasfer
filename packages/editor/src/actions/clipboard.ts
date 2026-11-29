import {
  deleteSelectedText,
  deleteSelectionThroughOwner,
  getSelectionRange,
  insertText,
} from "../actions/actions";
import {
  cloneStructuredBlockContent,
  expandSelectionAroundStructuredMarks,
  resolveStructuredMarkRanges,
} from "../actions/structured-marks";
import type { ContentSelectionSlice } from "../feature-facets";
import type { TextualBlock } from "../nodes/TextNode";
import { invalidateBlockCache } from "../rendering/renderer";
import { documentBlockTypes, visibleIndex } from "../schema-content";
import { clearSelection, moveCursorToPosition } from "../selection";
import { selectionInsideParts } from "../selection-inside";
import { escapeHtml } from "../serlization/codecs/inline";
import { serializeToHTMLFragment } from "../serlization/htmlSerializer";
import type {
  Block,
  Char,
  CharRun,
  Mark,
  MarkSpan,
  Page,
} from "../serlization/loadPage";
import { loadPage } from "../serlization/loadPage";
import {
  type ContentSurroundings,
  normalizeBlocks,
} from "../serlization/normalize";
import { serializeToMarkdown } from "../serlization/serializer";
import { serializeToText } from "../serlization/textSerializer";
import type {
  ActionResult,
  CRDTbinding,
  EditorState,
  Position,
} from "../state-types";
import type {
  BlockInsert,
  BlockSet,
  MarkSet,
  Operation,
  TextInsert,
} from "../state-types";
import { getBlockTextLength } from "../state-utils";
import { isContentSelectionCollapsed } from "../structured-selection";
import { findBlock, findBlockIndex } from "../sync/block-lookup";
import { sortBlocksByOrder } from "../sync/block-order";
import {
  getBlockDescriptor,
  getBlockFieldNames,
  isPreformattedType,
  isTextualBlock,
} from "../sync/block-registry";
import {
  charRunsToChars,
  charsToRuns,
  getVisibleTextFromRuns,
  hasBlockAuthorityContent,
  iterateAllChars,
  iterateVisibleChars,
} from "../sync/char-runs";
import {
  deleteCharsInRange,
  insertCharsAtPosition,
  markCharsInRange,
  orderKeyAfter,
} from "../sync/crdt-utils";
import { createIdGenerator, generateBlockId } from "../sync/id";
import { applyOps, findNextVisibleBlockIndex } from "../sync/reducer";
import type { DataSchema } from "../sync/schema";
import type {
  StructuredContentMap,
  StructuredDocument,
} from "../sync/structured-content";
import {
  carryStructuredContent,
  hasStructuredContent,
} from "../sync/structured-content";
import { attachmentMarkReferences } from "../sync/structured-mark-references";
import TurndownService from "turndown";

function globalGenerateBlockId(binding: CRDTbinding): string {
  return generateBlockId(binding.nextId);
}

/**
 * Ops to recreate a non-textual (atomic) block — image, line, math, or any
 * custom void type — at a new position: one `block_insert` plus a `block_set`
 * per declared field that carries a value. The field set comes from the type's
 * own descriptor (the same field-driven path `inverse.ts` uses to build a
 * `block_insert`'s `initialProps`), so paste round-trips any atomic block type
 * with no per-type code here — that's what lets a block type be added to the
 * editor without editing this file.
 */
export function atomicBlockInsertOps(
  block: Block,
  newBlockId: string,
  orderKey: string,
  binding: CRDTbinding,
): Operation[] {
  const ops: Operation[] = [
    {
      op: "block_insert",
      id: binding.nextId(),
      clock: binding.getClock(),
      pageId: binding.pageId,
      orderKey,
      blockId: newBlockId,
      blockType: block.type,
    },
  ];

  const descriptor = getBlockDescriptor(block.type);
  if (!descriptor) return ops;
  for (const field of getBlockFieldNames(block.type)) {
    if (field === "type") continue;
    const value = descriptor.fields[field].extractForInverse(block);
    if (value === undefined) continue;
    ops.push({
      op: "block_set",
      id: binding.nextId(),
      clock: binding.getClock(),
      pageId: binding.pageId,
      blockId: newBlockId,
      field,
      value,
    } as BlockSet);
  }

  return ops;
}

/**
 * Emit `block_set` ops for every declared, non-type field of `block` onto an
 * already-inserted block (`blockId`). Descriptor-driven, so a new block type's
 * fields sync on paste with no edit here — replaces per-type "set indent / set
 * checked" branches. Fields whose value is `undefined` (genuinely unset, e.g.
 * an image with no explicit width) are skipped.
 */
function pushBlockFieldOps(
  block: Block,
  blockId: string,
  binding: CRDTbinding,
  ops: Operation[],
): void {
  const descriptor = getBlockDescriptor(block.type);
  if (!descriptor) return;
  for (const field of getBlockFieldNames(block.type)) {
    if (field === "type") continue;
    const value = descriptor.fields[field].extractForInverse(block);
    if (value === undefined) continue;
    ops.push({
      op: "block_set",
      id: binding.nextId(),
      clock: binding.getClock(),
      pageId: binding.pageId,
      blockId,
      field,
      value,
    } as BlockSet);
  }
}

/** A pasted block's attachments, re-addressed onto the block hosting them. */
interface AdoptedStructuredContent {
  /** Attachments keyed by their new, target-scoped content ids. */
  readonly structuredContent: StructuredContentMap;
  /** Rewrite a pasted mark so it references the cloned attachment. */
  readonly rewriteMark: (mark: Mark) => Mark;
  /** `document_init` edits that make the clones part of the op log. */
  readonly ops: readonly Operation[];
}

/**
 * Adopt a parsed clipboard block's structured attachments (an inline equation's
 * tree, a display equation's authority document) into the block that will host
 * them.
 *
 * Attachments are block-scoped and the parse minted them in the parser's own
 * namespace, so copying the anchor characters and mark attrs alone leaves every
 * mark pointing at content this document doesn't have — the equation renders as
 * nothing. Cloning also emits the `content_edit` ops the flat text and marks
 * already emit, so a remote peer (or a rebuild from the log) reconstructs the
 * same attachments instead of an orphaned anchor.
 *
 * Returns `undefined` when a document kind has no lossless clone seam; callers
 * abort the paste rather than commit half of it, matching the block-split path.
 */
function adoptPastedStructuredContent(
  source: Block,
  targetBlockId: string,
  state: EditorState,
): AdoptedStructuredContent | undefined {
  const cloned = cloneStructuredBlockContent(
    source,
    targetBlockId,
    state.CRDTbinding,
    state.schema,
  );
  if (!cloned) return undefined;
  return {
    structuredContent: cloned.structuredContent,
    ops: cloned.ops,
    rewriteMark: (mark) =>
      state.schema.cloneStructuredMark(mark.type, {
        mark,
        sourceBlockId: source.id,
        targetBlockId,
        attachments: source.structuredContent,
        clonedContentIds: cloned.clonedContentIds,
      }) ?? mark,
  };
}

/**
 * Whether a pasted block's content can be merged into the character stream of
 * the block the caret sits in.
 *
 * False for atomic (void) blocks, and for a textual block whose content lives
 * in a block-authority attachment rather than in flat characters — a display
 * equation carries no characters to merge, and hanging its authority document
 * on a paragraph would leave content nothing renders. Such a block is inserted
 * as a block of its own instead, the same way an image is.
 */
function mergesIntoHostBlock(block: Block): block is TextualBlock {
  return isTextualBlock(block) && !hasBlockAuthorityContent(block);
}

/**
 * A textual block with no visible characters and no attachments — the empty
 * paragraph the markdown parser emits for a blank line, or the empty block a
 * fresh caret sits in. Used to trim blank-line artifacts from a paste payload
 * and to detect an empty paste host. A block whose only content is a structured
 * attachment (an inline equation anchor renders zero visible text) is NOT empty.
 */
function isEmptyTextBlock(block: Block): boolean {
  return (
    isTextualBlock(block) &&
    !hasStructuredContent(block) &&
    getVisibleTextFromRuns(block.charRuns).length === 0
  );
}

/**
 * URL regex for detecting links in pasted text.
 */
const URL_REGEX_GLOBAL = /https?:\/\/[^\s<>"']+|www\.[^\s<>"']+\.[^\s<>"']+/gi;

/**
 * Detect all URLs in a text range and apply link formatting.
 * Used after pasting to auto-link any URLs in the pasted content.
 */
function autoLinkInRange(
  page: Page,
  blockId: string,
  text: string,
  rangeStart: number,
  rangeEnd: number,
  binding: CRDTbinding,
): { newPage: Page; ops: Operation[] } {
  // `mark_set` ops applied below only append link spans — they never
  // mutate charRuns. So the block's charRuns and the (link-)format spans we
  // need to check are stable across the URL loop; only the accumulated link
  // ops we ourselves emit need to be considered. Hoist the initial lookup
  // out of the loop and track newly-added links locally.
  const initialBlock = findBlock(page, blockId);
  if (!initialBlock || !isTextualBlock(initialBlock)) {
    return { newPage: page, ops: [] };
  }
  const charRuns = initialBlock.charRuns;
  const existingLinkSpans = initialBlock.formats.filter(
    (s) => s.format.type === "link",
  );

  const rangeText = text.slice(rangeStart, rangeEnd);
  const ops: Operation[] = [];
  let pageAcc = page;
  const newLinkRanges: Array<{ start: number; end: number }> = [];

  URL_REGEX_GLOBAL.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_REGEX_GLOBAL.exec(rangeText)) !== null) {
    const urlText = match[0].replace(/[.,;:!?)]+$/, "");
    const start = rangeStart + match.index;
    const end = start + urlText.length;

    let url = urlText;
    if (url.startsWith("www.")) {
      url = "https://" + url;
    }

    // Check if already formatted as link — either by a pre-existing span,
    // or by an auto-link we emitted earlier in this same loop.
    let alreadyLinked = newLinkRanges.some(
      (r) => r.start < end && r.end > start,
    );
    if (!alreadyLinked) {
      for (const span of existingLinkSpans) {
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
        if (spanStart !== -1 && spanStart < end && spanEnd > start) {
          alreadyLinked = true;
          break;
        }
      }
    }

    if (!alreadyLinked) {
      const { newPage, op } = markCharsInRange(
        pageAcc,
        blockId,
        start,
        end,
        { type: "link", attrs: { url } },
        true,
        binding,
      );
      pageAcc = newPage;
      ops.push(op);
      newLinkRanges.push({ start, end });
    }
  }

  return { newPage: pageAcc, ops };
}

/**
 * Get the selected content from the editor state.
 *
 * A formula the selection takes only part of (it starts or ends inside the
 * formula — see `selectionInsideParts`) is copied cut down to that part: the
 * copied block carries a detached formula holding just the selected range in
 * the whole one's place, so every flavor built from these blocks spells the
 * part alone.
 */
function getSelectedContent(
  state: EditorState,
  includeFormats = true,
): ReturnType<typeof getFlatSelectedContent> {
  const selected = getFlatSelectedContent(state, includeFormats);
  const parts = selected ? selectionInsideParts(state) : [];
  if (!selected || parts.length === 0) return selected;
  const blocks = [...selected.blocks];
  for (const part of parts) {
    const source = state.document.page.blocks[part.run.blockIndex];
    const index = blocks.findIndex((block) => block.id === source?.id);
    const contentId = part.selection.anchor.contentId;
    const whole = index === -1 ? undefined : blocks[index].structuredContent;
    const document = whole?.[contentId];
    if (!whole || !document) continue;
    const sliced = state.schema.sliceContentSelection(document, part.selection);
    if (!sliced) continue;
    blocks[index] = {
      ...blocks[index],
      structuredContent: { ...whole, [contentId]: sliced },
    } as Block;
  }
  return { ...selected, blocks };
}

function getFlatSelectedContent(
  state: EditorState,
  // Whether to extract the inline marks covering the selection. The copy/cut
  // payloads need them (markdown/HTML carry formatting); the plain-text mirror
  // does not, and `extractFormatsForChars` is pure overhead on that hot path
  // (it runs on every selection change). Pass `false` to skip it.
  includeFormats = true,
): {
  blocks: Block[];
  isPartial: boolean;
  start: Position;
  end: Position;
} | null {
  const range = getSelectionRange(state);
  if (!range) return null;

  const { start, end } = range;

  // If selection is in a single block
  if (start.blockIndex === end.blockIndex) {
    const block = state.document.page.blocks[start.blockIndex];
    if (!block || block.deleted) return null;
    const textLength = getBlockTextLength(block);

    if (!isTextualBlock(block)) {
      return {
        blocks: [block],
        isPartial: false,
        start,
        end,
      };
    }

    // A node selection (non-collapsed, zero-width — a math/code block held
    // whole, via Backspace from a neighbour or triple-click) means the entire
    // block, not an empty text slice.
    if (start.textIndex === end.textIndex) {
      return {
        blocks: [block],
        isPartial: false,
        start,
        end,
      };
    }

    // Extract the selected portion of chars and formats
    const selectedChars = extractCharsInRange(
      block.charRuns,
      start.textIndex,
      end.textIndex,
    );
    const selectedFormats = includeFormats
      ? extractFormatsForChars(block.formats, selectedChars, block.charRuns)
      : [];

    const partialBlock: Block = {
      ...block,
      charRuns: charsToRuns(selectedChars),
      formats: selectedFormats,
    };

    return {
      blocks: [partialBlock],
      isPartial: start.textIndex > 0 || end.textIndex < textLength,
      start,
      end,
    };
  }

  // Multi-block selection
  const blocks: Block[] = [];

  for (let i = start.blockIndex; i <= end.blockIndex; i++) {
    const block = state.document.page.blocks[i];
    if (!block || block.deleted) continue;
    const textLength = getBlockTextLength(block);

    if (!isTextualBlock(block)) {
      blocks.push(block);
      continue;
    }

    let charRuns = block.charRuns;
    let formats = block.formats;

    if (i === start.blockIndex) {
      // First block - cut from start position
      const chars = extractCharsInRange(
        block.charRuns,
        start.textIndex,
        textLength,
      );
      charRuns = charsToRuns(chars);
      formats = includeFormats
        ? extractFormatsForChars(block.formats, chars, block.charRuns)
        : [];
    } else if (i === end.blockIndex) {
      // Last block - cut to end position
      const chars = extractCharsInRange(block.charRuns, 0, end.textIndex);
      charRuns = charsToRuns(chars);
      formats = includeFormats
        ? extractFormatsForChars(block.formats, chars, block.charRuns)
        : [];
    }
    // Middle blocks - include full content

    const newBlock: Block = {
      ...block,
      charRuns,
      formats,
    };

    blocks.push(newBlock);
  }

  return {
    blocks,
    isPartial: true,
    start,
    end,
  };
}

/**
 * Extract chars in a visible range (accounting for deleted chars)
 * Returns Char[] for compatibility with existing code
 */
function extractCharsInRange(
  charRuns: CharRun[],
  startIndex: number,
  endIndex: number,
): Char[] {
  const result: Char[] = [];
  let visibleCount = 0;

  for (const { id, char } of iterateVisibleChars(charRuns)) {
    if (visibleCount >= startIndex && visibleCount < endIndex) {
      result.push({ id, char, deleted: false });
    }
    visibleCount++;
    if (visibleCount >= endIndex) break;
  }

  return result;
}

/**
 * Extract format spans that apply to the given chars
 */
function extractFormatsForChars(
  formats: MarkSpan[],
  extractedChars: Char[],
  originalCharRuns: CharRun[],
): MarkSpan[] {
  if (extractedChars.length === 0) return [];

  // A span runs between two character identities, and those stay put when the
  // character is deleted. So the span is placed among ALL characters, deleted
  // ones included — a bold run whose first letter was deleted is still bold.
  const ordinals = new Map<string, number>();
  let ordinal = 0;
  for (const { id } of iterateAllChars(originalCharRuns)) {
    ordinals.set(id, ordinal++);
  }
  // Document order, so these ascend.
  const extracted = extractedChars.map((c) => ordinals.get(c.id) ?? -1);

  const result: MarkSpan[] = [];
  for (const span of formats) {
    const startOrdinal = ordinals.get(span.startCharId);
    const endOrdinal = ordinals.get(span.endCharId);
    if (startOrdinal === undefined || endOrdinal === undefined) continue;

    // First extracted char at or after the span's start.
    let low = 0;
    let high = extracted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (extracted[mid] < startOrdinal) low = mid + 1;
      else high = mid;
    }
    const first = low;
    // Last extracted char at or before the span's end.
    high = extracted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (extracted[mid] <= endOrdinal) low = mid + 1;
      else high = mid;
    }
    const last = low - 1;
    if (first > last) continue;

    result.push({
      ...span,
      startCharId: extractedChars[first].id,
      endCharId: extractedChars[last].id,
    });
  }

  return result;
}

/**
 * Convert blocks to plain text. Dispatches through the registry — each block's
 * `outputText` lives on its node — rather than switching on block type here.
 * Feeds the accessibility input mirror (`getSelectionPlainText`); the rich
 * copy/cut payloads are markdown + HTML, not this.
 */
function blocksToPlainText(blocks: Block[], schema: DataSchema): string {
  return serializeToText(blocks, { schema });
}

/**
 * Convert blocks to markdown with formatting
 */
function blocksToMarkdown(blocks: Block[], schema: DataSchema): string {
  // Use the proper serializer that handles inline formatting
  return serializeToMarkdown(blocks, undefined, { schema });
}

/**
 * Marker on a Tasfer-originated clipboard `text/html` payload. It is an HTML
 * comment (invisible to external apps, which just render the fragment that
 * follows) carrying the base64'd canonical Markdown of the selection. On paste
 * back into Tasfer, `parseHTMLToBlocks` decodes this instead of round-tripping
 * the rendered HTML through a generic converter — which is lossy for image sizing, block
 * math, list nesting, and todo `checked` state. base64 keeps the payload free of
 * any `-->`.
 *
 * The match is intentionally *not* anchored to the start of the string: when
 * HTML round-trips through the system clipboard, browsers wrap the fragment in
 * a document shell (`<html><body><!--StartFragment-->…<!--EndFragment-->`), so
 * by paste time our marker is no longer the first thing in the payload. Scanning
 * for it anywhere keeps the lossless internal path working; the base64-only body
 * makes a stray external match effectively impossible.
 */
const TASFER_CLIPBOARD_MARKER_RE = /<!--tasfer-clipboard:([A-Za-z0-9+/=]+)-->/;

function encodeBase64(text: string): string {
  const utf8 = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function encodeClipboardMarkdown(markdown: string): string {
  return `<!--tasfer-clipboard:${encodeBase64(markdown)}-->`;
}

/**
 * Second marker on a Tasfer-originated `text/html` payload: the selection's
 * plain text, markup stripped. `text/plain` carries markdown so plain-text apps
 * keep `**bold**` and bullets, but a Tasfer paste that inserts text as-is (a
 * code block, a table cell, a plain-text paste, a drop) wants the words alone.
 * Written only when it differs from `text/plain`. Older versions ignore it.
 */
const TASFER_CLIPBOARD_TEXT_MARKER_RE =
  /<!--tasfer-clipboard-text:([A-Za-z0-9+/=]+)-->/;

function encodeClipboardPlainText(plainText: string): string {
  return `<!--tasfer-clipboard-text:${encodeBase64(plainText)}-->`;
}

/**
 * The text a paste should insert as-is: the plain text a Tasfer copy recorded
 * in its html, or the clipboard's `text/plain` for anything else.
 */
export function pastedPlainText(text: string, html: string): string {
  const marker = html ? TASFER_CLIPBOARD_TEXT_MARKER_RE.exec(html) : null;
  if (!marker) return text;
  try {
    return decodeClipboardMarkdown(marker[1]);
  } catch {
    return text;
  }
}

function decodeClipboardMarkdown(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * Build the clipboard `text/html` payload. The visible markup is the node-owned
 * export fragment (each block's `html.output` — no per-block-type logic here);
 * it is prefixed with the Tasfer-origin marker carrying `markdown` for lossless
 * internal paste.
 *
 * `preferSource` makes math serialize as its `$$…$$` / `$…$` LaTeX rather than a
 * rendered SVG: external apps prefer `text/html` over the plain-text flavor, so
 * without this a copied equation lands as a non-editable image. File export
 * (which wants the rendered formula) leaves the flag off.
 */
function blocksToHTML(
  blocks: Block[],
  markdown: string,
  schema: DataSchema,
  plainText?: string,
): string {
  return (
    encodeClipboardMarkdown(markdown) +
    (plainText === undefined ? "" : encodeClipboardPlainText(plainText)) +
    serializeToHTMLFragment(blocks, { preferSource: true, schema })
  );
}

/**
 * Host-supplied clipboard transport. When a host sets one on the editor (see
 * `editor.setClipboard`), copy/cut/paste route through it instead of
 * `navigator.clipboard`.
 *
 * Native shells (iOS/Android WebViews) need this: their async `navigator.clipboard`
 * read/write is gated behind a transient-user-activation + permission check that a
 * *programmatic* clipboard op can't satisfy — e.g. a context-menu "Paste" whose
 * action runs in the resolution callback of a native menu, with no live gesture —
 * so it silently rejects. The host wires this to its native bridge, which talks to
 * the platform clipboard directly. The native bridge is text-only, so `read` may
 * return just `text`; the host can still preserve formatting for its own
 * round-trips by stashing the last-written payload and returning its `html` when
 * the clipboard text still matches (see the host adapter).
 */
export interface HostClipboard {
  /** Persist a copied/cut selection's flavors to the platform clipboard. */
  write(payload: ClipboardPayload): Promise<void>;
  /** Read the platform clipboard for a programmatic paste. */
  read(): Promise<ClipboardReadResult>;
}

/** The flavors a copy/cut produces. See {@link buildClipboardPayload}. */
export interface ClipboardPayload {
  /** The selection's visible text with all markup stripped. */
  plainText: string;
  html: string;
  markdown: string;
  /**
   * What goes on the platform clipboard as `text/plain`. A normal copy puts
   * the plain words there (`plainText`), so a paste into a form field or a
   * search box carries no markup. A copy as markdown (Cmd/Ctrl+Shift+C) puts
   * the markdown source instead, keeping `**bold**`, `- ` bullets and `# `
   * headings. Two cases read as their own source: a range inside one code
   * block gives the raw code, and a range inside one block gives that block's
   * inline markdown without its prefix (a word copied out of a bullet is not
   * "- word").
   */
  text: string;
}

/** How {@link buildClipboardPayload} fills {@link ClipboardPayload.text}. */
export interface ClipboardPayloadOptions {
  /** Put the markdown source on `text/plain` instead of the plain words. */
  asMarkdown?: boolean;
}

/** The flavors a programmatic paste can consume, mirroring the clipboard MIME
 * types the `navigator.clipboard` path reads. Both are optional — a text-only
 * native clipboard returns just `text`. */
export interface ClipboardReadResult {
  text?: string;
  html?: string;
}

/** Resolve a nested range through the serializer installed by its feature. */
function getStructuredSelectionSlice(
  state: EditorState,
): ContentSelectionSlice | undefined {
  const selection = state.document.contentSelection;
  if (!selection || isContentSelectionCollapsed(selection)) return undefined;
  const { anchor, focus } = selection;
  if (
    anchor.blockId !== focus.blockId ||
    anchor.contentId !== focus.contentId
  ) {
    return undefined;
  }
  const block = findBlock(state.document.page, focus.blockId);
  const document = block?.structuredContent?.[focus.contentId];
  if (!block || block.deleted || !document) return undefined;
  const slice = state.schema.serializeContentSelection(document, selection);
  if (!slice?.blocks || !block.structuredContent) return slice;
  // A slice block that keeps a structured mark (a table cell's inline formula)
  // still names an attachment of the source block. Carry each one it names
  // across, so the clipboard's Markdown spells the formula and a paste can
  // clone it — the slice's own documents are left as the kind built them.
  return {
    ...slice,
    blocks: slice.blocks.map((sliced) =>
      withReferencedAttachments(sliced, block.structuredContent!, state.schema),
    ),
  };
}

/**
 * `block` plus every attachment from `source` that its structured marks — in
 * its own text or inside its documents' text fields — reference and it lacks.
 */
function withReferencedAttachments(
  block: Block,
  source: StructuredContentMap,
  schema: DataSchema,
): Block {
  const own = block.structuredContent ?? {};
  const wanted = attachmentMarkReferences(own, schema);
  if (isTextualBlock(block)) {
    for (const span of block.formats) {
      for (const id of schema.structuredMarkReferences(span.format.type, {
        mark: span.format,
        attachments: source,
      })) {
        wanted.add(id);
      }
    }
  }
  const adopted: Record<string, StructuredDocument> = {};
  for (const id of wanted) {
    if (!own[id] && source[id]) adopted[id] = source[id];
  }
  if (Object.keys(adopted).length === 0) return block;
  return { ...block, structuredContent: { ...own, ...adopted } } as Block;
}

/**
 * Offer a paste landing in a nested selection to the structured kind that owns
 * it (see `ContentSelectionPaste`). `undefined` when there is no nested range,
 * or its kind declines — the caller then inserts the plain text through the
 * input rules, as typing would.
 */
function pasteIntoContentSelection(
  state: EditorState,
  text: string,
  html: string,
): ActionResult | undefined {
  const selection = state.document.contentSelection;
  if (!selection || selection.anchor.blockId !== selection.focus.blockId) {
    return undefined;
  }
  if (selection.anchor.contentId !== selection.focus.contentId) {
    return undefined;
  }
  const block = findBlock(state.document.page, selection.focus.blockId);
  const document = block?.structuredContent?.[selection.focus.contentId];
  if (!block || block.deleted || !document) return undefined;
  const marker = html ? TASFER_CLIPBOARD_MARKER_RE.exec(html) : null;
  let markdown: string | undefined;
  if (marker) {
    try {
      markdown = decodeClipboardMarkdown(marker[1]);
    } catch {
      markdown = undefined;
    }
  }
  return state.schema.pasteContentSelection({
    state,
    document,
    selection,
    text,
    markdown,
  });
}

/**
 * Paste into a preformatted block (code) as verbatim source. Its text is raw
 * source, not Markdown, so the clipboard must not be parsed into blocks — a
 * pasted file would otherwise break out of the block as headings, lists and
 * paragraphs. Applies only when the whole range sits inside one such block; a
 * node selection (the block held whole) or a range reaching another block takes
 * the normal block paste. `undefined` when the paste doesn't land there.
 */
function pasteIntoPreformattedBlock(
  state: EditorState,
  text: string,
): ActionResult | undefined {
  const cursor = state.document.cursor;
  if (!cursor || !text) return undefined;
  const { blockIndex } = cursor.position;
  const block = state.document.page.blocks[blockIndex];
  if (
    !block ||
    block.deleted ||
    !isTextualBlock(block) ||
    !isPreformattedType(block.type)
  ) {
    return undefined;
  }
  const selection = state.document.selection;
  if (selection && !selection.isCollapsed) {
    const { anchor, focus } = selection;
    if (
      anchor.blockIndex !== blockIndex ||
      focus.blockIndex !== blockIndex ||
      anchor.textIndex === focus.textIndex
    ) {
      return undefined;
    }
  }
  // Source copied on Windows carries CRLF; the block's line break is "\n".
  return insertText(state, text.replace(/\r\n?/g, "\n"));
}

/**
 * Build the clipboard representations of the current selection synchronously.
 * Returns `null` when there is no (non-empty) selection. Used both by the async
 * clipboard writers below and by the native `copy`/`cut` ClipboardEvent
 * handlers, which must call `setData` synchronously within the event.
 */
export function buildClipboardPayload(
  state: EditorState,
  options: ClipboardPayloadOptions = {},
): ClipboardPayload | null {
  const structured = getStructuredSelectionSlice(state);
  if (structured) {
    // A slice that hands back blocks gets the rich flavors those blocks
    // serialize to — the same path a flat selection takes — unless it spells a
    // flavor out itself.
    const blocks =
      structured.blocks && structured.blocks.length > 0
        ? [...structured.blocks]
        : undefined;
    const markdown =
      structured.markdown ??
      (blocks ? blocksToMarkdown(blocks, state.schema) : structured.plainText);
    const html =
      structured.html ??
      (blocks
        ? serializeToHTMLFragment(blocks, {
            preferSource: true,
            schema: state.schema,
          })
        : `<span>${escapeHtml(structured.plainText)}</span>`);
    return {
      plainText: structured.plainText,
      markdown,
      html: encodeClipboardMarkdown(markdown) + html,
      // A nested range (cells of a table) keeps the text its feature chose:
      // tab-separated cells are what a spreadsheet paste expects.
      text: options.asMarkdown ? markdown : structured.plainText,
    };
  }

  state = expandSelectionAroundStructuredMarks(state);
  const selectedContent = getSelectedContent(state);
  if (!selectedContent) return null;
  const { blocks } = selectedContent;
  if (blocks.length === 0) return null;
  const markdown = blocksToMarkdown(blocks, state.schema);
  const plainText = blocksToPlainText(blocks, state.schema);
  const text = options.asMarkdown
    ? markdownTextFlavor(selectedContent, markdown, plainText, state)
    : plainText;
  return {
    plainText,
    // The plain words ride along only when text/plain differs from them.
    html: blocksToHTML(
      blocks,
      markdown,
      state.schema,
      text === plainText ? undefined : plainText,
    ),
    markdown,
    text,
  };
}

/** `text/plain` for a copy as markdown. See {@link ClipboardPayload.text}. */
function markdownTextFlavor(
  selected: NonNullable<ReturnType<typeof getSelectedContent>>,
  markdown: string,
  plainText: string,
  state: EditorState,
): string {
  const { blocks, start, end } = selected;
  const block = blocks.length === 1 ? blocks[0] : undefined;
  // A node selection holds the block whole — copy it as a block.
  const textRange =
    start.blockIndex === end.blockIndex && start.textIndex !== end.textIndex;
  if (!block || !textRange || !isTextualBlock(block)) return markdown;
  if (isPreformattedType(block.type)) return plainText;
  if (!selected.isPartial) return markdown;
  // Keep the block's attachments: an inline chip (a math formula) reads its
  // source from them, and without them it would copy as its placeholder.
  const inline = carryStructuredContent(
    {
      id: block.id,
      orderKey: block.orderKey,
      deleted: false,
      type: "paragraph",
      charRuns: block.charRuns,
      formats: block.formats,
    } as Block,
    block,
  );
  return blocksToMarkdown([inline], state.schema);
}

/**
 * Plain text of the current selection (empty string when nothing is selected).
 * Used to mirror the selection into the accessible input surface so its text
 * matches exactly what a copy would produce.
 *
 * Serializes ONLY plain text — not the full clipboard payload. This runs on
 * every selection change (the input mirror tracks the live selection), so it
 * must not pay for the markdown + HTML + base64 work `buildClipboardPayload`
 * does for an actual copy; that was dominating the render loop during
 * drag-select over a large document.
 */
export function getSelectionPlainText(state: EditorState): string {
  const structured = getStructuredSelectionSlice(state);
  if (structured) return structured.plainText;

  state = expandSelectionAroundStructuredMarks(state);
  const selectedContent = getSelectedContent(state, false);
  if (!selectedContent) return "";
  const { blocks } = selectedContent;
  if (blocks.length === 0) return "";
  return blocksToPlainText(blocks, state.schema);
}

/**
 * Copy selected content to clipboard with formatting
 * Returns true if successful, false otherwise
 */
export async function copySelectionToClipboard(
  state: EditorState,
  clipboard?: HostClipboard,
  options?: ClipboardPayloadOptions,
): Promise<boolean> {
  try {
    const payload = buildClipboardPayload(state, options);
    if (!payload) return false;

    const { text, html } = payload;

    // A host-supplied clipboard (native shells) owns the platform write — the
    // `navigator.clipboard` path below is gated by user activation it can't get.
    if (clipboard) {
      await clipboard.write(payload);
      return true;
    }

    if (navigator.clipboard && navigator.clipboard.write) {
      const clipboardItems = [
        new ClipboardItem({
          // text/plain is for external/plain paste targets (see
          // `ClipboardPayload.text`). Rich Tasfer round-trips use text/html,
          // whose hidden marker carries markdown.
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ];

      await navigator.clipboard.write(clipboardItems);
      return true;
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    return false;
  } catch (error) {
    console.error("Failed to copy to clipboard:", error);
    return false;
  }
}

export async function cutSelectionToClipboard(
  state: EditorState,
  clipboard?: HostClipboard,
): Promise<{ success: boolean; result: ActionResult | null }> {
  try {
    const payload = buildClipboardPayload(state);
    if (!payload) return { success: false, result: null };

    let success = await copySelectionToClipboard(state, clipboard);

    if (success) {
      const result = deleteSelectionThroughOwner(state);
      return { success: true, result };
    }

    return { success: false, result: null };
  } catch (error) {
    console.error("Failed to cut to clipboard:", error);
    return { success: false, result: null };
  }
}

/**
 * Convert text segments with formatting to chars and format spans
 */
function segmentsToCharsAndFormats(
  segments: Array<{ content: string; formats?: Mark[] }>,
): { chars: Char[]; formats: MarkSpan[] } {
  const chars: Char[] = [];
  const formats: MarkSpan[] = [];
  const idGen = createIdGenerator("clipboard");
  const clock = { counter: 0, peerId: "clipboard" };

  for (const segment of segments) {
    const startIdx = chars.length;

    // Create chars for this segment — one per UTF-16 unit, the granularity a
    // CharRun addresses. Iterating by code point would give a pasted emoji a
    // single ID for its two units and desync every ID after it in the run.
    for (let i = 0; i < segment.content.length; i++) {
      chars.push({
        id: idGen(),
        char: segment.content[i],
        deleted: false,
      });
    }

    const endIdx = chars.length - 1;

    // Create format spans for this segment
    if (segment.formats && segment.formats.length > 0 && startIdx <= endIdx) {
      for (const format of segment.formats) {
        formats.push({
          startCharId: chars[startIdx].id,
          endCharId: chars[endIdx].id,
          format,
          clock,
        });
      }
    }
  }

  return { chars, formats };
}

/**
 * Flatten block-level links into inline ones.
 *
 * When an `<a>` wraps block content (e.g. `<a href><h1>Title</h1></a>`, common
 * for card/teaser links), Turndown emits multi-line Markdown:
 *
 *   [\n\n# Title\n\n](https://example.com)
 *
 * That isn't a valid inline link (an inline link can't span a blank line), so
 * Tasfer's block model can't represent it and it renders as a literal `[`, a
 * heading, then `](url)`. We collapse such constructs into a single inline link
 * — `# [Title](https://example.com)` — preserving a leading heading level when
 * the wrapped content was a heading, and joining any other inner lines into the
 * link's visible text.
 */
export function flattenBlockLevelLinks(markdown: string): string {
  return markdown.replace(
    /\[[ \t]*\n+([\s\S]*?)\n+[ \t]*\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g,
    (_match, inner: string, url: string) => {
      const lines = inner.split("\n").map((l) => l.trim());
      const firstNonEmpty = lines.find((l) => l !== "") ?? "";
      const headingMatch = firstNonEmpty.match(/^(#{1,6})\s+/);
      const headingPrefix = headingMatch ? `${headingMatch[1]} ` : "";
      const text = lines
        .map((l) =>
          l
            .replace(/^#{1,6}\s+/, "") // heading marker
            .replace(/^>\s?/, "") // blockquote
            .replace(/^(?:[-*+]|\d+[.)])\s+/, "") // list marker
            .trim(),
        )
        .filter(Boolean)
        .join(" ");
      if (!text) return `[](${url})`;
      return `${headingPrefix}[${text}](${url})`;
    },
  );
}

/**
 * Strip anchor links from pasted Markdown. Any link whose URL carries a
 * `#fragment` — whether a bare `#section` or a full `https://site/page#section`
 * (heading permalinks, table-of-contents entries, the article's own section
 * self-links) — points at an in-page anchor that doesn't exist here, so the
 * editor can't follow it. We unwrap such links to their visible text rather
 * than keep a dead link; a link whose text is only an anchor glyph (a `#`/`¶`/`§`
 * permalink marker) or empty is dropped entirely so no stray symbol is left
 * behind. Images (`![alt](…#…)`) and links to a fragment-less URL are untouched.
 */
export function stripFragmentLinks(markdown: string): string {
  return markdown.replace(
    /(!?)\[([^\]]*)\]\([^)\s]*#[^)\s]*(?:\s+(?:"[^"]*"|'[^']*'))?\)/g,
    (match, bang: string, text: string) => {
      if (bang) return match; // image, not a link — leave alone
      // Glyph-only or empty anchor text (e.g. a permalink `#`) → remove wholly.
      return text.replace(/[#¶§\s]/g, "") === "" ? "" : text;
    },
  );
}

/**
 * Repair inline/block math that the HTML → Markdown conversion mangled.
 *
 * Turndown escapes Markdown
 * metacharacters in text nodes, which includes doubling every backslash
 * (`\degree` → `\\degree`). Because backslashes remain escaped, a
 * LaTeX command inside pasted `$…$` / `$$…$$` math survives with a doubled
 * backslash and renders as a literal `\` (e.g. `100\degree C` shows the
 * backslash instead of `100°C`).
 *
 * Our Markdown dialect treats math content as verbatim LaTeX and never escapes
 * backslashes (the inline-math tokenizer slices the source as-is), so a doubled
 * backslash inside a math span is always the conversion's artifact — collapse
 * each `\\` back to a single `\`. A genuine LaTeX row break `\\` arrives from
 * turndown as `\\\\` and is preserved (collapses back to `\\`). Non-math text
 * is left untouched; the regex only rewrites inside math delimiters, and is a
 * no-op for spans that contain no backslash. Block math (`$$…$$`) is matched
 * first so its `$$` pair is never mistaken for two inline spans.
 */
export function repairMathBackslashes(markdown: string): string {
  return markdown.replace(/\$\$[\s\S]*?\$\$|\$[^\n$]+\$/g, (math) =>
    math.replace(/\\\\/g, "\\"),
  );
}

/** A fenced code block, or an inline code span that stays in one paragraph. */
const MARKDOWN_CODE_RE =
  /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\1[ \t]*$|(`+)(?:(?!\n\n)[\s\S])*?\2(?!`)/gm;

/**
 * Run `rewrite` over the parts of `markdown` that are not code, leaving fenced
 * blocks and inline code spans exactly as they are.
 */
function outsideCode(
  markdown: string,
  rewrite: (prose: string) => string,
): string {
  let result = "";
  let last = 0;
  for (const match of markdown.matchAll(MARKDOWN_CODE_RE)) {
    result += rewrite(markdown.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return result + rewrite(markdown.slice(last));
}

/**
 * Externally pasted images (e.g. the images in a pasted article) show the
 * *whole* image, contained within the content column, rather than an
 * edge-to-edge cover banner — `contain` selects the image node's natural-width
 * layout (see ImageNode `imageWidthMode`). Only fills in a fit the source left
 * unspecified, so an internal copy round-tripping an explicit layout (which
 * comes through the marker branch below) is left untouched.
 */
function containExternalImages(blocks: Block[]): Block[] {
  return blocks.map((b) =>
    b.type === "image" && b.objectFit === undefined
      ? { ...b, objectFit: "contain" as const }
      : b,
  );
}

/** An element as far as its own `style` attribute goes. */
interface StyledElement {
  getAttribute(name: string): string | null;
}

/** The bold and italic an element's own `style` attribute asks for, if any. */
function inlineStyleOf(node: StyledElement): {
  bold: boolean | undefined;
  italic: boolean | undefined;
} {
  const style = node.getAttribute("style") ?? "";
  const weight = /(?:^|;)\s*font-weight\s*:\s*([a-z0-9]+)/i.exec(style)?.[1];
  const slant = /(?:^|;)\s*font-style\s*:\s*([a-z]+)/i.exec(style)?.[1];
  return {
    bold:
      weight === undefined
        ? undefined
        : /^(?:bold|bolder|[6-9]00)$/i.test(weight),
    italic:
      slant === undefined ? undefined : /^(?:italic|oblique)$/i.test(slant),
  };
}

/**
 * The HTML → Markdown converter for pasted content, set up to write the
 * Markdown this editor reads: `*italic*` (not `_italic_`), and bold or italic
 * that the source spelled with a `style` instead of a tag.
 *
 * Google Docs does both: it writes italics as `<span style="font-style:italic">`
 * and wraps the whole selection in a `<b style="font-weight:normal">` that is
 * not bold at all.
 */
function htmlToMarkdownConverter(): TurndownService {
  const converter = new TurndownService({
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    headingStyle: "atx",
    hr: "---",
  });
  // A <b>/<strong> whose own style says it is not bold is a plain wrapper.
  converter.addRule("notBold", {
    filter: (node) =>
      (node.nodeName === "B" || node.nodeName === "STRONG") &&
      inlineStyleOf(node).bold === false,
    replacement: (content) => content,
  });
  converter.addRule("styledSpan", {
    filter: (node) => {
      if (node.nodeName !== "SPAN") return false;
      const { bold, italic } = inlineStyleOf(node);
      return bold === true || italic === true;
    },
    replacement: (content, node) => {
      if (!content.trim()) return content;
      const { bold, italic } = inlineStyleOf(node as unknown as StyledElement);
      // Delimiters hug the text, as Markdown needs; spaces stay outside.
      const lead = /^\s*/.exec(content)![0];
      const trail = /\s*$/.exec(content)![0];
      const marker = (bold ? "**" : "") + (italic ? "*" : "");
      return lead + marker + content.trim() + marker + trail;
    },
  });
  return converter;
}

/**
 * Stands in for a `<br>` while pasted HTML is converted to Markdown, so a line
 * break the source really had can be told apart from the blank line the
 * converter puts between every two blocks. A private-use character: it never
 * appears in real text, and it is removed before the Markdown is parsed.
 */
const LINE_BREAK_SENTINEL = "\uE000";

/** A fenced code block's opening line: the fence, then an optional language. */
const CODE_FENCE_RE = /^\s*(`{3,}|~{3,})/;

/**
 * Remove the blank lines the HTML-to-Markdown converter puts between blocks.
 *
 * The converter separates every two blocks with a blank line, and Tasfer reads
 * each blank line as an empty paragraph — so three pasted paragraphs arrived
 * with an empty one between each. Here every line is already its own block, so
 * the separators carry nothing and are dropped. A blank line the source really
 * had (an empty paragraph, a doubled `<br>`) is marked with
 * {@link LINE_BREAK_SENTINEL} and stays, as one empty line. Lines inside a
 * fenced code block are source and are left alone.
 */
function dropBlockSeparatorLines(markdown: string): string {
  const kept: string[] = [];
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    if (fence !== undefined) {
      kept.push(line);
      if (line.trim() === fence) fence = undefined;
      continue;
    }
    const opening = CODE_FENCE_RE.exec(line);
    if (opening) {
      fence = opening[1];
      kept.push(line);
      continue;
    }
    // Inside a quote the separator is the quote prefix alone ("> ").
    if (line.replace(/^(\s*>)+/, "").trim() === "") continue;
    kept.push(line.replaceAll(LINE_BREAK_SENTINEL, "").trimEnd());
  }
  return kept.join("\n");
}

/**
 * Parse pasted HTML into blocks.
 *
 * Source HTML from the system clipboard (Google Docs, web pages, other
 * editors) is wildly inconsistent, so instead of walking the DOM ourselves we
 * let Turndown normalize it into clean Markdown, then run that Markdown through
 * the same parser the plain-text path uses. This keeps a single, well-tested
 * Markdown -> blocks pipeline without bundling a full article-extraction stack.
 */
export function parseHTMLToBlocks(
  html: string,
  binding: CRDTbinding,
  schema?: DataSchema,
  untypedBlockIds?: Set<string>,
): Block[] {
  if (!html.trim()) return [];

  // Our own copies carry the canonical Markdown in a leading marker comment.
  // Reconstruct from it directly — lossless, and skips generic HTML conversion —
  // rather than parsing the rendered (lossy) HTML.
  const marker = html.match(TASFER_CLIPBOARD_MARKER_RE);
  if (marker) {
    try {
      return parsePlainTextToBlocks(
        decodeClipboardMarkdown(marker[1]),
        binding,
        schema,
        untypedBlockIds,
        true,
      );
    } catch (error) {
      console.error("Failed to decode Tasfer clipboard payload:", error);
      // Fall through to generic HTML handling.
    }
  }

  let markdown: string;
  try {
    markdown = htmlToMarkdownConverter()
      .addRule("lineBreak", {
        filter: "br",
        replacement: () => `${LINE_BREAK_SENTINEL}\n`,
      })
      .turndown(html);
  } catch (error) {
    console.error("Failed to convert pasted HTML to Markdown:", error);
    return [];
  }

  // Code is verbatim: a doubled backslash or a `[text](#anchor)` inside it is
  // the code itself, not something the conversion left behind.
  markdown = outsideCode(markdown, (prose) =>
    repairMathBackslashes(stripFragmentLinks(flattenBlockLevelLinks(prose))),
  );
  markdown = dropBlockSeparatorLines(markdown);
  if (!markdown.trim()) return [];
  return containExternalImages(
    parsePlainTextToBlocks(markdown, binding, schema, untypedBlockIds, true),
  );
}

/**
 * Parse plain text into blocks
 * Respects markdown formatting including inline formats
 */
function parsePlainTextToBlocks(
  text: string,
  binding: CRDTbinding,
  schema?: DataSchema,
  untypedBlockIds?: Set<string>,
  // `true` for text that was written as Markdown (a Tasfer copy, converted
  // HTML), where a backslash escapes the character after it. Plain text from
  // another app was not, so its backslashes are kept: `\\server\share`.
  escapes = false,
): Block[] {
  try {
    // Use the markdown parser to properly handle inline formatting
    const page = loadPage(text, schema, untypedBlockIds, { escapes });
    return page.blocks;
  } catch (error) {
    console.error(
      "Failed to parse markdown, falling back to plain text:",
      error,
    );

    // Fallback: create simple blocks without formatting
    const blocks: Block[] = [];
    const lines = text.split("\n");

    for (const line of lines) {
      let block: Block;
      let blockType: "heading1" | "heading2" | "heading3" | "paragraph";
      let content: string;

      // Check for markdown-style headings
      if (line.startsWith("### ")) {
        blockType = "heading3";
        content = line.slice(4);
      } else if (line.startsWith("## ")) {
        blockType = "heading2";
        content = line.slice(3);
      } else if (line.startsWith("# ")) {
        blockType = "heading1";
        content = line.slice(2);
      } else {
        blockType = "paragraph";
        content = line;
      }

      const { chars, formats } = segmentsToCharsAndFormats([{ content }]);
      block = {
        id: globalGenerateBlockId(binding),
        type: blockType,
        charRuns: charsToRuns(chars),
        formats,
      };

      // Same distinction the parser records: a line with no heading marker is
      // a paragraph only because that is the fallback.
      if (blockType === "paragraph") untypedBlockIds?.add(block.id);

      blocks.push(block);
    }

    return blocks;
  }
}

/** Parse only when a feature recognizes the exact plain clipboard flavor. */
function parseRecognizedPlainTextToBlocks(
  text: string,
  binding: CRDTbinding,
  schema?: DataSchema,
  untypedBlockIds?: Set<string>,
): Block[] {
  const transformed = schema?.transformPastedText(text) ?? text;
  return transformed === text
    ? []
    : parsePlainTextToBlocks(transformed, binding, schema, untypedBlockIds);
}

/**
 * Insert blocks at cursor position
 * If there's a selection, it will be deleted first
 * If no cursor is set, inserts at the end of the document
 */
/**
 * The document types on either side of a paste, so the shape pass judges the
 * payload where it actually lands rather than as a whole document. The caret
 * block counts as "before" — a paste lands at or after it. Both sides are empty
 * for a schema with no `content` expression, which makes the pass a no-op.
 */
function pasteSurroundings(state: EditorState): ContentSurroundings {
  if (!state.schema.content) return { before: [], after: [] };
  const types = documentBlockTypes(state.document.page);
  const caret = state.document.cursor?.position.blockIndex;
  const at =
    caret === undefined
      ? types.length
      : Math.min(visibleIndex(state.document.page, caret) + 1, types.length);
  return { before: types.slice(0, at), after: types.slice(at) };
}

function insertBlocksAtCursor(
  state: EditorState,
  blocks: Block[],
  untypedBlockIds?: Set<string>,
): ActionResult {
  if (blocks.length === 0) return { state, ops: [] };
  state = expandSelectionAroundStructuredMarks(state);

  // Coerce pasted/inserted blocks to the schema's authoring allow-list before any
  // op is emitted — the single parsed->committed boundary for every paste entry
  // point (event paste, plain-text, system clipboard, internal-marker round-trip).
  // A disallowed block is coerced to a plain block (text preserved) or dropped,
  // and disallowed marks are stripped. No-op when unrestricted.
  blocks = normalizeBlocks(blocks, state.schema, pasteSurroundings(state));
  if (blocks.length === 0) return { state, ops: [] };

  // Trim leading/trailing empty text blocks the parser emits for blank lines in
  // the payload (a leading blank line becomes an empty paragraph). Left in, they
  // paste as stray empty lines around the content. Interior blanks are kept —
  // they're intentional spacing. A payload that is only empty blocks is left
  // untouched, so "paste a blank line" still works.
  if (blocks.some((b) => !isEmptyTextBlock(b))) {
    let lead = 0;
    while (lead < blocks.length && isEmptyTextBlock(blocks[lead])) lead++;
    let tail = blocks.length;
    while (tail > lead && isEmptyTextBlock(blocks[tail - 1])) tail--;
    blocks = blocks.slice(lead, tail);
  }

  // A single-block surface (e.g. a TitleEditor) never gains blocks from a paste.
  // Flatten the payload to one line of plain text and insert it inline at the
  // caret via the normal typing path (which also replaces any selection). Block
  // structure and inter-block newlines are dropped — exactly what a one-line
  // title wants. (normalizeBlocks already stripped disallowed marks; this drops
  // the marks too, since plain text carries none.)
  if (state.view.window?.singleBlock) {
    const text = blocksToPlainText(blocks, state.schema)
      .replace(/\s*\n\s*/g, " ")
      .trim();
    return text.length > 0 ? insertText(state, text) : { state, ops: [] };
  }

  const ops: Operation[] = [];

  // Record undo state before modification
  let newState = state;

  // If there's a selection, delete it first
  if (newState.document.selection && !newState.document.selection.isCollapsed) {
    const deleteResult = deleteSelectedText(newState);
    newState = deleteResult.state;
    ops.push(...deleteResult.ops);
  }

  // If no cursor is set, default to the end of the document
  let blockIndex: number;
  let textIndex: number;

  if (!newState.document.cursor) {
    // Insert at the end of the last visible block
    const visibleBlocks = newState.view.visibleBlocks;
    if (visibleBlocks.length === 0) {
      // No visible blocks, create a default position
      blockIndex = 0;
      textIndex = 0;
    } else {
      const lastVisibleBlock = visibleBlocks[visibleBlocks.length - 1];
      const allBlocks = newState.document.page.blocks;
      const lastVisibleBlockIndex = allBlocks.findIndex(
        (b) => b.id === lastVisibleBlock.id,
      );
      blockIndex = lastVisibleBlockIndex !== -1 ? lastVisibleBlockIndex : 0;
      textIndex = getBlockTextLength(lastVisibleBlock);
    }
  } else {
    blockIndex = newState.document.cursor.position.blockIndex;
    textIndex = newState.document.cursor.position.textIndex;
  }

  // Ensure cursor position is valid
  if (blockIndex < 0 || blockIndex >= newState.document.page.blocks.length) {
    // Fallback to last visible block
    const visibleBlocks = newState.view.visibleBlocks;
    if (visibleBlocks.length === 0) {
      blockIndex = 0;
      textIndex = 0;
    } else {
      const lastVisibleBlock = visibleBlocks[visibleBlocks.length - 1];
      const allBlocks = newState.document.page.blocks;
      const lastVisibleBlockIndex = allBlocks.findIndex(
        (b) => b.id === lastVisibleBlock.id,
      );
      blockIndex = lastVisibleBlockIndex !== -1 ? lastVisibleBlockIndex : 0;
      textIndex = getBlockTextLength(lastVisibleBlock);
    }
  }
  let currentBlock = newState.document.page.blocks[blockIndex];

  // Pasting into a truly empty block (no text, no attachments) drops the content
  // in place: the empty host adopts the first pasted block's type and fields
  // instead of forcing that block to merge into the host's type — which would,
  // e.g., turn a pasted checklist's first item into a plain paragraph. The rest
  // of the payload inserts after as usual. Skipped when the types already match
  // (nothing to adopt) or the first block can't merge (an atomic block inserts
  // as its own block regardless).
  //
  // Only a type the *source* declared is worth adopting. Unformatted text parses
  // as a paragraph because that is the fallback, not because anything asked for
  // one, so adopting it would let a default silently discard the type the user
  // chose — pasting prose into an empty heading would erase the heading. Those
  // blocks are reported in `untypedBlockIds` and leave the host's type alone.
  const firstPasted = blocks[0];
  if (
    isEmptyTextBlock(currentBlock) &&
    mergesIntoHostBlock(firstPasted) &&
    firstPasted.type !== currentBlock.type &&
    !untypedBlockIds?.has(firstPasted.id) &&
    state.schema.isBlockAllowed(firstPasted.type)
  ) {
    const retypeOps: Operation[] = [
      {
        op: "block_set",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: currentBlock.id,
        field: "type",
        value: firstPasted.type,
      } as BlockSet,
    ];
    // Carry the pasted block's declared fields (indent, checked, …) onto the
    // host — descriptor-driven, so a new list type needs no code here.
    pushBlockFieldOps(
      firstPasted,
      currentBlock.id,
      state.CRDTbinding,
      retypeOps,
    );
    ops.push(...retypeOps);
    const retypedPage = applyOps(
      newState.document.page,
      retypeOps,
      state.schema,
    );
    newState = {
      ...newState,
      document: { ...newState.document, page: retypedPage },
    };
    currentBlock = retypedPage.blocks[blockIndex];
  }

  // A container block can opt in (via `Node.absorbsPastedParagraphs`) to
  // absorb pasted plain paragraphs into its own type, so multi-line plain text
  // pasted inside e.g. a quote continues the quote as more quote blocks
  // instead of breaking out into paragraphs. Richer parsed types (headings,
  // lists, code, …) keep their type. Guarded by the schema so a host block
  // that arrived from a permissive peer never mints disallowed blocks.
  const hostAbsorbsParagraphs =
    isTextualBlock(currentBlock) &&
    state.schema.isBlockAllowed(currentBlock.type) &&
    state.nodes.get(currentBlock.type)?.absorbsPastedParagraphs === true;
  if (hostAbsorbsParagraphs) {
    blocks = blocks.map((b) =>
      b.type === "paragraph" ? ({ ...b, type: currentBlock.type } as Block) : b,
    );
  }

  // If pasting a single block
  if (blocks.length === 1) {
    // Pasting a single standalone block — an atomic block (image, line, any
    // custom void type) or a display equation (see `mergesIntoHostBlock`):
    // insert it after the current block. Descriptor-driven via
    // `atomicBlockInsertOps`, so a new type pastes for free with no per-type
    // code here.
    if (!mergesIntoHostBlock(blocks[0])) {
      const atomicBlock = blocks[0];
      const newBlockId = globalGenerateBlockId(state.CRDTbinding);
      const orderKey = orderKeyAfter(
        newState.document.page.blocks,
        currentBlock.id,
      );
      // The block's own ops are minted before its attachments and emitted in
      // that same order (see `pushAtomicBlockOps`).
      const blockOps = atomicBlockInsertOps(
        atomicBlock,
        newBlockId,
        orderKey,
        state.CRDTbinding,
      );
      const adopted = adoptPastedStructuredContent(
        atomicBlock,
        newBlockId,
        state,
      );
      if (!adopted) return { state, ops: [] };
      const newAtomicBlock: Block = {
        ...atomicBlock,
        id: newBlockId,
        orderKey,
        ...(Object.keys(adopted.structuredContent).length > 0
          ? { structuredContent: adopted.structuredContent }
          : {}),
      };
      invalidateBlockCache(newAtomicBlock);

      ops.push(...blockOps, ...adopted.ops);

      // Insert the block at its canonical sorted position — `blocks` keeps
      // tombstones, and a tombstone tied on the current block's orderKey means
      // "after the current block" is NOT `blockIndex + 1` on every replica.
      const newBlocks = sortBlocksByOrder([
        ...newState.document.page.blocks,
        newAtomicBlock,
      ]);

      newState = {
        ...newState,
        document: {
          ...newState.document,
          page: { ...newState.document.page, blocks: newBlocks },
        },
      };

      // Move cursor to the next visible block after the inserted atomic block
      // (or onto the atomic block itself when it's the document tail).
      const atomicIndex = findBlockIndex(newState.document.page, newBlockId);
      const nextVisibleIndex = findNextVisibleBlockIndex(
        newBlocks,
        atomicIndex,
      );
      newState = moveCursorToPosition(
        newState,
        nextVisibleIndex ?? atomicIndex,
        0,
      );

      return { state: clearSelection(newState), ops };
    }

    // Can't paste into non-text blocks
    if (!isTextualBlock(currentBlock)) {
      return { state, ops: [] };
    }

    const pasteBlock = blocks[0];
    const pasteText = getVisibleTextFromRuns(pasteBlock.charRuns);

    // Nothing to paste (e.g. an empty source block): keep any selection-delete
    // ops already collected and leave the caret in place — don't insert an empty
    // run or run the format/autolink passes over zero chars.
    if (pasteText.length === 0) {
      return { state: clearSelection(newState), ops };
    }

    // Re-address the pasted block's attachments (e.g. an inline equation's
    // tree) onto the host block before any mark references them.
    const adoptedPasted = adoptPastedStructuredContent(
      pasteBlock,
      currentBlock.id,
      state,
    );
    if (!adoptedPasted) return { state, ops: [] };
    // Emitted in the order they were minted: ahead of the text insert below.
    ops.push(...adoptedPasted.ops);

    // Insert the pasted text at cursor position
    const { newPage: pageAfterInsert, op: insertOp } = insertCharsAtPosition(
      newState.document.page,
      currentBlock.id,
      textIndex,
      pasteText,
      state.CRDTbinding,
    );
    ops.push(insertOp);

    // Apply formatting from pasted block (manual op construction since the
    // format spans are computed from the paste-block's existing char IDs,
    // not from index ranges).
    let pageAcc = pageAfterInsert;
    if (adoptedPasted.ops.length > 0) {
      pageAcc = applyOps(pageAcc, [...adoptedPasted.ops], state.schema);
    }
    const pasteChars: Char[] = [];
    for (const { id, char } of iterateVisibleChars(pasteBlock.charRuns)) {
      pasteChars.push({ id, char, deleted: false });
    }

    const insertedChars = charRunsToChars(insertOp.charRuns);
    for (const pasteFormat of pasteBlock.formats) {
      const pasteStartIdx = pasteChars.findIndex(
        (c) => c.id === pasteFormat.startCharId,
      );
      const pasteEndIdx = pasteChars.findIndex(
        (c) => c.id === pasteFormat.endCharId,
      );

      if (pasteStartIdx !== -1 && pasteEndIdx !== -1) {
        const newStartCharId = insertedChars[pasteStartIdx]?.id;
        const newEndCharId = insertedChars[pasteEndIdx]?.id;

        if (newStartCharId && newEndCharId) {
          const charIds = insertedChars
            .slice(pasteStartIdx, pasteEndIdx + 1)
            .map((c) => c.id);
          const formatOp: MarkSet = {
            op: "mark_set",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: currentBlock.id,
            charIds,
            format: adoptedPasted.rewriteMark(pasteFormat.format),
            value: true,
          };
          ops.push(formatOp);
          pageAcc = applyOps(pageAcc, [formatOp], state.schema);
        }
      }
    }

    // Auto-detect URLs in pasted text (only for portions not already
    // link-formatted). Skipped when the schema forbids the link mark (no-op when
    // unrestricted).
    if (state.schema.isMarkAllowed("link")) {
      const insertedBlock = pageAcc.blocks.find(
        (b: Block) => b.id === currentBlock.id,
      );
      const fullText =
        insertedBlock && isTextualBlock(insertedBlock)
          ? getVisibleTextFromRuns(insertedBlock.charRuns)
          : "";
      const autoLinkResult = autoLinkInRange(
        pageAcc,
        currentBlock.id,
        fullText,
        textIndex,
        textIndex + pasteText.length,
        state.CRDTbinding,
      );
      pageAcc = autoLinkResult.newPage;
      ops.push(...autoLinkResult.ops);
    }

    invalidateBlockCache(pageAcc.blocks[blockIndex]);

    newState = {
      ...newState,
      document: { ...newState.document, page: pageAcc },
    };

    // Move cursor to end of pasted text
    newState = moveCursorToPosition(
      newState,
      blockIndex,
      textIndex + pasteText.length,
    );

    return { state: clearSelection(newState), ops };
  } else {
    // Pasting multiple blocks - split current block and insert pasted blocks
    if (!isTextualBlock(currentBlock)) {
      return { state, ops: [] };
    }

    const currentTextLength = getBlockTextLength(currentBlock);

    // Extract chars before and after cursor
    const beforeChars = extractCharsInRange(
      currentBlock.charRuns,
      0,
      textIndex,
    );
    const afterChars = extractCharsInRange(
      currentBlock.charRuns,
      textIndex,
      currentTextLength,
    );
    const afterFormats = extractFormatsForChars(
      currentBlock.formats,
      afterChars,
      currentBlock.charRuns,
    );
    const afterContainsStructuredMark = resolveStructuredMarkRanges(
      currentBlock,
      state.schema,
    ).some((run) => run.endIndex > textIndex);
    const cloneAfterStructuredContent = (targetBlockId: string) =>
      afterContainsStructuredMark
        ? cloneStructuredBlockContent(
            currentBlock,
            targetBlockId,
            state.CRDTbinding,
            state.schema,
          )
        : {
            structuredContent: {},
            clonedContentIds: {},
            ops: [] as const,
          };

    // Delete text after cursor in current block
    let pasteWorkPage = newState.document.page;
    if (textIndex < currentTextLength) {
      const { newPage: p, op: deleteOp } = deleteCharsInRange(
        pasteWorkPage,
        currentBlock.id,
        textIndex,
        currentTextLength,
        state.CRDTbinding,
      );
      pasteWorkPage = p;
      ops.push(deleteOp);
    }

    // Emit the ops to recreate a non-textual (atomic) block — image, line, or
    // any custom void type — at a new position, and re-address any attachments
    // it owns onto the new block. The per-field work is descriptor-driven in
    // `atomicBlockInsertOps`, so there is no per-type code here: a new atomic
    // block type round-trips through paste for free. Returns the attachments to
    // hang on the cloned block, or `undefined` when they can't be cloned.
    const pushAtomicBlockOps = (
      block: Block,
      newBlockId: string,
      orderKey: string,
    ): StructuredContentMap | undefined => {
      // Mint the block's own ops FIRST: `getClock()` ticks per call, so ops
      // created here carry ascending clocks. An attachment stamped before the
      // `block_insert` that hosts it sorts ahead of that block on a rebuild
      // from the log, where it would target a block that doesn't exist yet.
      const blockOps = atomicBlockInsertOps(
        block,
        newBlockId,
        orderKey,
        state.CRDTbinding,
      );
      const adopted = adoptPastedStructuredContent(block, newBlockId, state);
      if (!adopted) return undefined;
      ops.push(...blockOps, ...adopted.ops);
      return adopted.structuredContent;
    };

    const firstPastedBlock = blocks[0];
    const lastPastedBlock = blocks[blocks.length - 1];
    const resultBlocks: Block[] = [];
    const blocksWithResults = () => [
      ...newState.document.page.blocks.slice(0, blockIndex),
      ...resultBlocks,
      ...newState.document.page.blocks.slice(blockIndex + 1),
    ];
    let lastInsertedBlockId = currentBlock.id;

    // Spill any after-cursor content (the text that followed the paste point in
    // the current block) into a trailing block anchored after `anchorId`.
    // Atomic blocks can't hold a caret/text, so when the last pasted block is
    // atomic this preserves the original tail. No-op when there's no live
    // after-content. Type-agnostic, so every atomic block type behaves the same.
    // The tail is the host block's own content, so it keeps the host type when
    // the host absorbs pasted paragraphs (quote tail stays a quote); otherwise
    // it spills into a paragraph.
    const trailingSpillType = hostAbsorbsParagraphs
      ? currentBlock.type
      : "paragraph";
    const appendTrailingParagraph = (anchorId: string): boolean => {
      const visibleAfter = afterChars.filter((c) => !c.deleted);
      if (visibleAfter.length === 0) return true;

      const trailingBlockId = globalGenerateBlockId(state.CRDTbinding);
      const orderKey = orderKeyAfter(blocksWithResults(), anchorId);
      // Stamped before the tail's attachments so the block always sorts ahead
      // of them on a rebuild from the log (see `pushAtomicBlockOps`).
      const afterBlockInsertOp: BlockInsert = {
        op: "block_insert",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        orderKey,
        blockId: trailingBlockId,
        blockType: trailingSpillType,
      };
      const clonedContent = cloneAfterStructuredContent(trailingBlockId);
      if (!clonedContent) return false;
      const newAfterChars: Char[] = visibleAfter.map((c) => ({
        id: state.CRDTbinding.nextId(),
        char: c.char,
        deleted: false,
      }));

      const oldToNew = new Map<string, string>();
      visibleAfter.forEach((oldChar, idx) => {
        oldToNew.set(oldChar.id, newAfterChars[idx].id);
      });

      const newAfterFormats: MarkSpan[] = afterFormats
        .map((f) => {
          const newStartId = oldToNew.get(f.startCharId);
          const newEndId = oldToNew.get(f.endCharId);
          if (newStartId && newEndId) {
            return {
              ...f,
              startCharId: newStartId,
              endCharId: newEndId,
              format:
                state.schema.cloneStructuredMark(f.format.type, {
                  mark: f.format,
                  sourceBlockId: currentBlock.id,
                  targetBlockId: trailingBlockId,
                  attachments: currentBlock.structuredContent,
                  clonedContentIds: clonedContent.clonedContentIds,
                }) ?? f.format,
              clock: state.CRDTbinding.getClock(),
            };
          }
          return null;
        })
        .filter((f): f is MarkSpan => f !== null);

      const afterBlock: Block = {
        id: trailingBlockId,
        orderKey,
        type: trailingSpillType,
        charRuns: charsToRuns(newAfterChars),
        formats: newAfterFormats,
        ...(Object.keys(clonedContent.structuredContent).length > 0
          ? { structuredContent: clonedContent.structuredContent }
          : {}),
      } as Block;
      invalidateBlockCache(afterBlock);

      ops.push(afterBlockInsertOp);
      ops.push(...clonedContent.ops);

      const textInsertOp: TextInsert = {
        op: "text_insert",
        id: state.CRDTbinding.nextId(),
        clock: state.CRDTbinding.getClock(),
        pageId: state.CRDTbinding.pageId,
        blockId: trailingBlockId,
        afterCharId: null,
        charRuns: charsToRuns(newAfterChars),
      };
      ops.push(textInsertOp);

      for (const format of newAfterFormats) {
        const startIdx = newAfterChars.findIndex(
          (c) => c.id === format.startCharId,
        );
        const endIdx = newAfterChars.findIndex(
          (c) => c.id === format.endCharId,
        );
        if (startIdx !== -1 && endIdx !== -1) {
          const charIds = newAfterChars
            .slice(startIdx, endIdx + 1)
            .map((c) => c.id);
          const formatOp: MarkSet = {
            op: "mark_set",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: trailingBlockId,
            charIds,
            format: format.format,
            value: true,
          };
          ops.push(formatOp);
        }
      }

      resultBlocks.push(afterBlock);
      lastInsertedBlockId = trailingBlockId;
      return true;
    };

    // Handle first block
    if (mergesIntoHostBlock(firstPastedBlock)) {
      // Merge first pasted block's content with current block
      const firstPastedText = getVisibleTextFromRuns(firstPastedBlock.charRuns);
      const beforeLength = beforeChars.filter((c) => !c.deleted).length;
      // Its attachments move onto the host block, so its marks must reference
      // the clones rather than the parser-namespace originals.
      const adoptedFirst = adoptPastedStructuredContent(
        firstPastedBlock,
        currentBlock.id,
        state,
      );
      if (!adoptedFirst) return { state, ops: [] };
      // Emitted in the order they were minted: ahead of the text insert below.
      ops.push(...adoptedFirst.ops);
      // Skip the insert when the first pasted block contributes no visible chars
      // (e.g. an empty source block) — inserting an empty run would throw in the
      // CRDT layer. The current block then just keeps its before-cursor content,
      // and the format pass below finds no inserted chars to map onto.
      let firstInsertedCharRuns: CharRun[] = [];
      if (firstPastedText.length > 0) {
        const { newPage: pageAfterFirstInsert, op: firstInsertOp } =
          insertCharsAtPosition(
            pasteWorkPage,
            currentBlock.id,
            beforeLength,
            firstPastedText,
            state.CRDTbinding,
          );
        pasteWorkPage = pageAfterFirstInsert;
        ops.push(firstInsertOp);
        firstInsertedCharRuns = firstInsertOp.charRuns;
      }
      const firstBlockInPage = pasteWorkPage.blocks.find(
        (b) => b.id === currentBlock.id,
      );
      const firstBlockCharRuns =
        firstBlockInPage && isTextualBlock(firstBlockInPage)
          ? firstBlockInPage.charRuns
          : [];

      // Apply formats from first pasted block to inserted chars. The host
      // keeps every character it had (the tail is only tombstoned), so it keeps
      // its own spans as they are — exactly what a peer rebuilds from the ops.
      // A span the caret sits inside therefore covers the pasted text too, the
      // same as typing there.
      let firstBlockFormats = currentBlock.formats;
      // Convert firstPastedBlock.charRuns to Char[] for finding indices
      const firstPasteChars: Char[] = [];
      for (const { id, char } of iterateVisibleChars(
        firstPastedBlock.charRuns,
      )) {
        firstPasteChars.push({ id, char, deleted: false });
      }
      for (const pasteFormat of firstPastedBlock.formats) {
        const pasteStartIdx = firstPasteChars.findIndex(
          (c) => c.id === pasteFormat.startCharId,
        );
        const pasteEndIdx = firstPasteChars.findIndex(
          (c) => c.id === pasteFormat.endCharId,
        );

        if (pasteStartIdx !== -1 && pasteEndIdx !== -1) {
          const insertedChars = charRunsToChars(firstInsertedCharRuns);
          const newStartCharId = insertedChars[pasteStartIdx]?.id;
          const newEndCharId = insertedChars[pasteEndIdx]?.id;

          if (newStartCharId && newEndCharId) {
            const format = adoptedFirst.rewriteMark(pasteFormat.format);
            const newSpan: MarkSpan = {
              startCharId: newStartCharId,
              endCharId: newEndCharId,
              format,
              clock: state.CRDTbinding.getClock(),
            };
            firstBlockFormats = [...firstBlockFormats, newSpan];

            const charIds = insertedChars
              .slice(pasteStartIdx, pasteEndIdx + 1)
              .map((c) => c.id);
            const formatOp: MarkSet = {
              op: "mark_set",
              id: state.CRDTbinding.nextId(),
              clock: state.CRDTbinding.getClock(),
              pageId: state.CRDTbinding.pageId,
              blockId: currentBlock.id,
              charIds,
              format,
              value: true,
            };
            ops.push(formatOp);
          }
        }
      }

      const firstBlock: Block = {
        ...currentBlock,
        charRuns: firstBlockCharRuns,
        formats: firstBlockFormats,
        // The host keeps its own attachments (the tail's equations still live
        // here until the trailing block clones them) and gains the pasted ones.
        ...(Object.keys(adoptedFirst.structuredContent).length > 0 ||
        currentBlock.structuredContent
          ? {
              structuredContent: {
                ...currentBlock.structuredContent,
                ...adoptedFirst.structuredContent,
              },
            }
          : {}),
      };
      invalidateBlockCache(firstBlock);
      resultBlocks.push(firstBlock);
    } else {
      // Standalone first pasted block — image/line/custom void, or a display
      // equation. The current block keeps the before-cursor content; the
      // standalone block is inserted right after it. One path for every such
      // type (no per-type branch): the block is cloned with fresh ids and its
      // ops come from the descriptor-driven helper.
      // Same block a peer rebuilds from the ops: every character it had, the
      // tail tombstoned, and its spans untouched.
      const hostAfterDelete = findBlock(pasteWorkPage, currentBlock.id);
      const firstBlock: Block = {
        ...currentBlock,
        charRuns:
          hostAfterDelete && isTextualBlock(hostAfterDelete)
            ? hostAfterDelete.charRuns
            : charsToRuns(beforeChars),
      };
      invalidateBlockCache(firstBlock);
      resultBlocks.push(firstBlock);

      const newAtomicBlockId = globalGenerateBlockId(state.CRDTbinding);
      const orderKey = orderKeyAfter(blocksWithResults(), currentBlock.id);
      const adoptedAtomic = pushAtomicBlockOps(
        firstPastedBlock,
        newAtomicBlockId,
        orderKey,
      );
      if (!adoptedAtomic) return { state, ops: [] };
      const newAtomicBlock: Block = {
        ...firstPastedBlock,
        id: newAtomicBlockId,
        orderKey,
        ...(firstPastedBlock.structuredContent
          ? { structuredContent: adoptedAtomic }
          : {}),
      };
      invalidateBlockCache(newAtomicBlock);
      resultBlocks.push(newAtomicBlock);
      lastInsertedBlockId = newAtomicBlockId;
    }

    // Handle middle blocks (all blocks except first and last)
    const middleBlocks = blocks.slice(1, -1);
    for (const block of middleBlocks) {
      const newBlockId = globalGenerateBlockId(state.CRDTbinding);

      if (!isTextualBlock(block)) {
        // Atomic middle block (image/line/math/custom void): clone with fresh
        // ids, ops from the descriptor-driven helper — no per-type branch.
        const orderKey = orderKeyAfter(
          blocksWithResults(),
          lastInsertedBlockId,
        );
        const adoptedAtomic = pushAtomicBlockOps(block, newBlockId, orderKey);
        if (!adoptedAtomic) return { state, ops: [] };
        const newAtomicBlock: Block = {
          ...block,
          id: newBlockId,
          orderKey,
          ...(block.structuredContent
            ? { structuredContent: adoptedAtomic }
            : {}),
        };
        invalidateBlockCache(newAtomicBlock);
        resultBlocks.push(newAtomicBlock);
        lastInsertedBlockId = newBlockId;
      } else if (isTextualBlock(block)) {
        // The block's own insert is stamped before its attachments (see
        // `pushAtomicBlockOps`) so a rebuild from the log never sees an
        // attachment for a block that doesn't exist yet.
        const orderKey = orderKeyAfter(
          blocksWithResults(),
          lastInsertedBlockId,
        );
        const blockInsertOp: BlockInsert = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey,
          blockId: newBlockId,
          blockType: block.type as any,
        };
        const adoptedMiddle = adoptPastedStructuredContent(
          block,
          newBlockId,
          state,
        );
        if (!adoptedMiddle) return { state, ops: [] };

        // Generate new chars with new IDs for CRDT sync
        const visibleOldChars: Array<{ id: string; char: string }> = [];
        for (const { id, char } of iterateVisibleChars(block.charRuns)) {
          visibleOldChars.push({ id, char });
        }

        const newChars: Char[] = visibleOldChars.map((c) => ({
          id: state.CRDTbinding.nextId(),
          char: c.char,
          deleted: false,
        }));

        // Build a mapping from old char IDs to new char IDs for format spans
        const oldToNewCharIdMap = new Map<string, string>();
        visibleOldChars.forEach((oldChar, idx) => {
          oldToNewCharIdMap.set(oldChar.id, newChars[idx].id);
        });

        // Map formats to use new char IDs
        const newFormats: MarkSpan[] = block.formats
          .map((f) => {
            const newStartId = oldToNewCharIdMap.get(f.startCharId);
            const newEndId = oldToNewCharIdMap.get(f.endCharId);
            if (newStartId && newEndId) {
              return {
                ...f,
                startCharId: newStartId,
                endCharId: newEndId,
                format: adoptedMiddle.rewriteMark(f.format),
                clock: state.CRDTbinding.getClock(),
              };
            }
            return null;
          })
          .filter((f): f is MarkSpan => f !== null);

        const newBlock: Block = {
          ...block,
          id: newBlockId,
          // `block` is parsed from the clipboard — its order points at a
          // parser-namespace id that doesn't exist in this document.
          orderKey,
          charRuns: charsToRuns(newChars),
          formats: newFormats,
          // Same for its attachments: keep the clones addressed to this block,
          // not the parser-namespace originals the spread carried in.
          ...(block.structuredContent
            ? { structuredContent: adoptedMiddle.structuredContent }
            : {}),
        };
        invalidateBlockCache(newBlock);

        ops.push(blockInsertOp);
        ops.push(...adoptedMiddle.ops);

        // Add text_insert operation for the block's content
        if (newChars.length > 0) {
          const charRuns = charsToRuns(newChars);
          const textInsertOp: TextInsert = {
            op: "text_insert",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: newBlockId,
            afterCharId: null, // Insert at beginning of new block
            charRuns: charRuns,
          };
          ops.push(textInsertOp);
        }

        // Add mark_set operations for each format span
        for (const format of newFormats) {
          const startIdx = newChars.findIndex(
            (c) => c.id === format.startCharId,
          );
          const endIdx = newChars.findIndex((c) => c.id === format.endCharId);
          if (startIdx !== -1 && endIdx !== -1) {
            const charIds = newChars
              .slice(startIdx, endIdx + 1)
              .map((c) => c.id);
            const formatOp: MarkSet = {
              op: "mark_set",
              id: state.CRDTbinding.nextId(),
              clock: state.CRDTbinding.getClock(),
              pageId: state.CRDTbinding.pageId,
              blockId: newBlockId,
              charIds,
              format: format.format,
              value: true,
            };
            ops.push(formatOp);
          }
        }

        // Sync the block's declared fields (e.g. list indent/checked)
        pushBlockFieldOps(newBlock, newBlockId, state.CRDTbinding, ops);

        resultBlocks.push(newBlock);
        lastInsertedBlockId = newBlockId;
      }
    }

    // Handle last block (if different from first block)
    if (blocks.length > 1) {
      if (mergesIntoHostBlock(lastPastedBlock)) {
        // Last block: pasted content + after content from current block
        const lastBlockId = globalGenerateBlockId(state.CRDTbinding);
        const lastOrderKey = orderKeyAfter(
          blocksWithResults(),
          lastInsertedBlockId,
        );
        // Stamped before either set of attachments below, so the block sorts
        // ahead of them on a rebuild (see `pushAtomicBlockOps`).
        const lastBlockInsertOp: BlockInsert = {
          op: "block_insert",
          id: state.CRDTbinding.nextId(),
          clock: state.CRDTbinding.getClock(),
          pageId: state.CRDTbinding.pageId,
          orderKey: lastOrderKey,
          blockId: lastBlockId,
          blockType: lastPastedBlock.type as any,
        };
        const clonedContent = cloneAfterStructuredContent(lastBlockId);
        if (!clonedContent) return { state, ops: [] };
        // This block carries two sets of attachments: the ones it was pasted
        // with, and the ones the host's after-cursor tail brings along.
        const adoptedLast = adoptPastedStructuredContent(
          lastPastedBlock,
          lastBlockId,
          state,
        );
        if (!adoptedLast) return { state, ops: [] };

        // Generate new chars with new IDs for pasted content
        const visiblePastedChars: Array<{ id: string; char: string }> = [];
        for (const { id, char } of iterateVisibleChars(
          lastPastedBlock.charRuns,
        )) {
          visiblePastedChars.push({ id, char });
        }
        const newPastedChars: Char[] = visiblePastedChars.map((c) => ({
          id: state.CRDTbinding.nextId(),
          char: c.char,
          deleted: false,
        }));

        // Build mapping from old pasted char IDs to new IDs
        const pastedOldToNewMap = new Map<string, string>();
        visiblePastedChars.forEach((oldChar, idx) => {
          pastedOldToNewMap.set(oldChar.id, newPastedChars[idx].id);
        });

        // Generate new chars with new IDs for after content
        const visibleAfterChars = afterChars.filter((c) => !c.deleted);
        const newAfterChars: Char[] = visibleAfterChars.map((c) => ({
          id: state.CRDTbinding.nextId(),
          char: c.char,
          deleted: false,
        }));

        // Build mapping from old after char IDs to new IDs
        const afterOldToNewMap = new Map<string, string>();
        visibleAfterChars.forEach((oldChar, idx) => {
          afterOldToNewMap.set(oldChar.id, newAfterChars[idx].id);
        });

        // Combine all chars for the new block
        const allNewChars = [...newPastedChars, ...newAfterChars];

        // Map pasted formats to use new char IDs
        const newPastedFormats: MarkSpan[] = lastPastedBlock.formats
          .map((f) => {
            const newStartId = pastedOldToNewMap.get(f.startCharId);
            const newEndId = pastedOldToNewMap.get(f.endCharId);
            if (newStartId && newEndId) {
              return {
                ...f,
                startCharId: newStartId,
                endCharId: newEndId,
                format: adoptedLast.rewriteMark(f.format),
                clock: state.CRDTbinding.getClock(),
              };
            }
            return null;
          })
          .filter((f): f is MarkSpan => f !== null);

        // Map after formats to use new char IDs
        const newAfterFormats: MarkSpan[] = afterFormats
          .map((f) => {
            const newStartId = afterOldToNewMap.get(f.startCharId);
            const newEndId = afterOldToNewMap.get(f.endCharId);
            if (newStartId && newEndId) {
              return {
                ...f,
                startCharId: newStartId,
                endCharId: newEndId,
                format:
                  state.schema.cloneStructuredMark(f.format.type, {
                    mark: f.format,
                    sourceBlockId: currentBlock.id,
                    targetBlockId: lastBlockId,
                    attachments: currentBlock.structuredContent,
                    clonedContentIds: clonedContent.clonedContentIds,
                  }) ?? f.format,
                clock: state.CRDTbinding.getClock(),
              };
            }
            return null;
          })
          .filter((f): f is MarkSpan => f !== null);

        const allNewFormats = [...newPastedFormats, ...newAfterFormats];

        const lastBlock: Block = {
          ...lastPastedBlock,
          id: lastBlockId,
          // `lastPastedBlock` is parsed from the clipboard — its order
          // points at a parser-namespace id that doesn't exist here.
          orderKey: lastOrderKey,
          charRuns: charsToRuns(allNewChars),
          formats: allNewFormats,
          ...(Object.keys(clonedContent.structuredContent).length > 0 ||
          lastPastedBlock.structuredContent
            ? {
                structuredContent: {
                  ...adoptedLast.structuredContent,
                  ...clonedContent.structuredContent,
                },
              }
            : {}),
        };
        invalidateBlockCache(lastBlock);

        ops.push(lastBlockInsertOp);
        // In minting order: the tail's clones were minted before the pasted
        // block's own attachments.
        ops.push(...clonedContent.ops, ...adoptedLast.ops);

        // Add text_insert operation for the block's content
        if (allNewChars.length > 0) {
          const charRuns = charsToRuns(allNewChars);
          const textInsertOp: TextInsert = {
            op: "text_insert",
            id: state.CRDTbinding.nextId(),
            clock: state.CRDTbinding.getClock(),
            pageId: state.CRDTbinding.pageId,
            blockId: lastBlockId,
            afterCharId: null, // Insert at beginning of new block
            charRuns: charRuns,
          };
          ops.push(textInsertOp);
        }

        // Add mark_set operations for each format span
        for (const format of allNewFormats) {
          const startIdx = allNewChars.findIndex(
            (c) => c.id === format.startCharId,
          );
          const endIdx = allNewChars.findIndex(
            (c) => c.id === format.endCharId,
          );
          if (startIdx !== -1 && endIdx !== -1) {
            const charIds = allNewChars
              .slice(startIdx, endIdx + 1)
              .map((c) => c.id);
            const formatOp: MarkSet = {
              op: "mark_set",
              id: state.CRDTbinding.nextId(),
              clock: state.CRDTbinding.getClock(),
              pageId: state.CRDTbinding.pageId,
              blockId: lastBlockId,
              charIds,
              format: format.format,
              value: true,
            };
            ops.push(formatOp);
          }
        }

        // Sync the block's declared fields (e.g. list indent/checked)
        pushBlockFieldOps(lastBlock, lastBlockId, state.CRDTbinding, ops);

        resultBlocks.push(lastBlock);
        lastInsertedBlockId = lastBlockId;
      } else {
        // Re-create the standalone block (image, line, custom void type, or a
        // display equation) at the new position, then spill any after-cursor
        // content into a trailing paragraph — it can't hold the tail text.
        // Type-agnostic: a new atomic type pastes for free.
        const newAtomicBlockId = globalGenerateBlockId(state.CRDTbinding);
        const orderKey = orderKeyAfter(
          blocksWithResults(),
          lastInsertedBlockId,
        );
        const adoptedAtomic = pushAtomicBlockOps(
          lastPastedBlock,
          newAtomicBlockId,
          orderKey,
        );
        if (!adoptedAtomic) return { state, ops: [] };
        const newAtomicBlock: Block = {
          ...lastPastedBlock,
          id: newAtomicBlockId,
          orderKey,
          ...(lastPastedBlock.structuredContent
            ? { structuredContent: adoptedAtomic }
            : {}),
        };
        invalidateBlockCache(newAtomicBlock);
        resultBlocks.push(newAtomicBlock);
        lastInsertedBlockId = newAtomicBlockId;
        if (!appendTrailingParagraph(newAtomicBlockId)) {
          return { state, ops: [] };
        }
      }
    } else {
      // Single-block paste: the block itself was already handled above. If the
      // pasted block stands alone and the cursor had after-content, spill it
      // into a trailing paragraph (such a block can't hold the tail text).
      if (!mergesIntoHostBlock(firstPastedBlock)) {
        if (!appendTrailingParagraph(lastInsertedBlockId)) {
          return { state, ops: [] };
        }
      }
    }

    const newBlocks = [
      ...newState.document.page.blocks.slice(0, blockIndex),
      ...resultBlocks,
      ...newState.document.page.blocks.slice(blockIndex + 1),
    ];

    newState = {
      ...newState,
      document: {
        ...newState.document,
        page: { ...newState.document.page, blocks: newBlocks },
      },
    };

    // Move cursor to appropriate position
    const lastResultBlockIndex = blockIndex + resultBlocks.length - 1;
    const lastResultBlock = resultBlocks[resultBlocks.length - 1];
    if (isTextualBlock(lastResultBlock)) {
      const lastBlockText = getVisibleTextFromRuns(lastResultBlock.charRuns);
      // If the last block has after-cursor content, position cursor at the start of it
      const afterTextLength = afterChars.filter((c) => !c.deleted).length;
      const cursorPosition = lastBlockText.length - afterTextLength;
      newState = moveCursorToPosition(
        newState,
        lastResultBlockIndex,
        Math.max(0, cursorPosition),
      );
    } else {
      // For non-textual last block, move cursor to the next block if it exists
      if (lastResultBlockIndex + 1 < newBlocks.length) {
        newState = moveCursorToPosition(newState, lastResultBlockIndex + 1, 0);
      } else {
        newState = moveCursorToPosition(newState, lastResultBlockIndex, 0);
      }
    }

    return { state: clearSelection(newState), ops };
  }
}

/**
 * Paste content from ClipboardEvent with HTML formatting (Ctrl+V)
 * This uses the paste event's clipboardData, which doesn't require permission
 */
/**
 * Insert a fresh image block holding a pasted file (e.g. a screenshot). Returns
 * the index of the created block so the host can dispatch `IMAGE_PASTE` and
 * upload + rewrite the temporary blob url. Shared by the synchronous
 * `ClipboardEvent` path and the async {@link pasteFromSystemClipboard} path.
 */
function insertPastedImageBlock(
  state: EditorState,
  imageFile: File,
): (ActionResult & { pastedImageBlockIndex?: number }) | null {
  // Honor the authoring allow-list: don't create an image block (or leak a blob
  // url) when the image type is disallowed. No-op when unrestricted.
  if (!state.schema.isBlockAllowed("image")) return null;
  const blobUrl = URL.createObjectURL(imageFile);
  const result = insertBlocksAtCursor(state, [
    {
      id: globalGenerateBlockId(state.CRDTbinding),
      type: "image",
      url: blobUrl,
      alt: imageFile.name || "Pasted image",
      // Pasted images display contained at their natural size within the
      // content column, not edge-to-edge. `contain` selects the image node's
      // natural-width layout (see ImageNode `imageWidthMode`); leaving width
      // unset keeps it responsive rather than baking in a pixel width.
      objectFit: "contain",
    },
  ]);
  if (!result) return null;
  // Find the image block by its blob URL (more reliable than cursor math,
  // since the cursor gets clamped when the image is inserted at the end)
  const pastedImageBlockIndex = result.state.document.page.blocks.findIndex(
    (b) => b.type === "image" && b.url === blobUrl,
  );
  return {
    ...result,
    pastedImageBlockIndex:
      pastedImageBlockIndex >= 0 ? pastedImageBlockIndex : undefined,
  };
}

export function pasteFromClipboardEvent(
  state: EditorState,
  event: ClipboardEvent,
  extractedData?: { html: string; text: string; imageFile: File | null } | null,
): (ActionResult & { pastedImageBlockIndex?: number }) | null {
  // Use extracted data if provided (from immediate event handler)
  // Otherwise try to get from event (may be empty if not called synchronously)
  let html = "";
  let text = "";
  let imageFile: File | null = null;

  if (extractedData) {
    html = extractedData.html;
    text = extractedData.text;
    imageFile = extractedData.imageFile;
  } else {
    const clipboardData = event.clipboardData;
    if (!clipboardData) {
      console.error("Failed to paste from clipboard event: no clipboard data");
      return null;
    }
    html = clipboardData.getData("text/html");
    text = clipboardData.getData("text/plain") || clipboardData.getData("text");
  }

  state = expandSelectionAroundStructuredMarks(state);
  const plain = pastedPlainText(text, html);

  // A nested selection is owned by its feature, not by the flat block parser.
  // Paste the plain flavor through the same input-rule transaction as typing so
  // it can replace a structured range and preserve tree invariants.
  if (
    state.document.contentSelection ||
    state.schema.ownsInput("before-insert", state, plain)
  ) {
    const owned = pasteIntoContentSelection(state, plain, html);
    if (owned) return owned;
    return plain ? insertText(state, plain) : null;
  }

  const verbatim = pasteIntoPreformattedBlock(state, plain);
  if (verbatim) return verbatim;

  // Collects the blocks whose type the source never declared — see the empty-host
  // retype in `insertBlocksAtCursor`. One set per paste; only one branch fills it.
  const untypedBlockIds = new Set<string>();

  // Recognize external plain LaTeX before HTML conversion can escape it. Our
  // own rich payload must take the marker path below so prose that happens to
  // be valid LaTeX round-trips without becoming a math mark.
  if (text && !TASFER_CLIPBOARD_MARKER_RE.test(html)) {
    const blocks = parseRecognizedPlainTextToBlocks(
      text,
      state.CRDTbinding,
      state.schema,
      untypedBlockIds,
    );
    if (blocks.length > 0)
      return insertBlocksAtCursor(state, blocks, untypedBlockIds);
  }

  // Try to get HTML first
  if (html) {
    const blocks = parseHTMLToBlocks(
      html,
      state.CRDTbinding,
      state.schema,
      untypedBlockIds,
    );
    if (blocks.length > 0) {
      return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
  }

  // Handle pasted image file (e.g. screenshot from clipboard)
  if (imageFile) {
    return insertPastedImageBlock(state, imageFile);
  }

  // Fallback to plain text
  if (text) {
    const blocks = parsePlainTextToBlocks(
      text,
      state.CRDTbinding,
      state.schema,
      untypedBlockIds,
    );
    if (blocks.length > 0) {
      return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
  }

  return null;
}

/**
 * Insert an already-built {@link ClipboardPayload} at the caret — the in-app
 * counterpart to {@link pasteFromClipboardEvent} for content that never reached
 * the platform clipboard, i.e. a dragged selection being dropped.
 *
 * It takes the same marker-carrying HTML path a Tasfer-to-Tasfer paste does, so
 * a drop preserves marks, block types and math exactly like copy/paste rather
 * than through a second, subtly different code path. Returns `null` when nothing
 * could be parsed out of the payload.
 */
export function insertClipboardPayload(
  state: EditorState,
  payload: ClipboardPayload,
): ActionResult | null {
  state = expandSelectionAroundStructuredMarks(state);

  // A nested selection is owned by its feature, not by the flat block parser —
  // same hand-off the paste path makes.
  if (
    state.document.contentSelection ||
    state.schema.ownsInput("before-insert", state, payload.plainText)
  ) {
    const owned = pasteIntoContentSelection(
      state,
      payload.plainText,
      payload.html,
    );
    if (owned) return owned;
    return payload.plainText ? insertText(state, payload.plainText) : null;
  }

  const verbatim = pasteIntoPreformattedBlock(state, payload.plainText);
  if (verbatim) return verbatim;

  // See the empty-host retype in `insertBlocksAtCursor`.
  const untypedBlockIds = new Set<string>();

  if (payload.html) {
    const blocks = parseHTMLToBlocks(
      payload.html,
      state.CRDTbinding,
      state.schema,
      untypedBlockIds,
    );
    if (blocks.length > 0) {
      return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
  }

  if (payload.plainText) {
    const blocks = parsePlainTextToBlocks(
      payload.plainText,
      state.CRDTbinding,
      state.schema,
      untypedBlockIds,
    );
    if (blocks.length > 0) {
      return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
  }

  return null;
}

/**
 * Paste content from ClipboardEvent as plain text only (Ctrl+Shift+V)
 * This uses the paste event's clipboardData, which doesn't require permission
 */
export function pasteFromClipboardEventAsPlainText(
  state: EditorState,
  event: ClipboardEvent,
): Promise<ActionResult | null> {
  return new Promise((resolve) => {
    try {
      const clipboardData = event.clipboardData;
      if (!clipboardData) {
        resolve(null);
        console.error(
          "Failed to paste from clipboard event: no clipboard data",
        );
        return;
      }

      // A Tasfer copy's text/plain is markdown; a plain paste wants the words
      // alone, which the copy recorded in its html.
      const text = pastedPlainText(
        clipboardData.getData("text/plain") || clipboardData.getData("text"),
        clipboardData.getData("text/html"),
      );
      if (!text) {
        resolve(null);
        console.error("Failed to paste from clipboard event: no text");
        return;
      }

      state = expandSelectionAroundStructuredMarks(state);

      if (
        state.document.contentSelection ||
        state.schema.ownsInput("before-insert", state, text)
      ) {
        // Plain-text paste: offered to the owning kind without the rich
        // flavor, so a grid still spreads across cells but carries no marks.
        resolve(
          pasteIntoContentSelection(state, text, "") ?? insertText(state, text),
        );
        return;
      }

      const verbatim = pasteIntoPreformattedBlock(state, text);
      if (verbatim) {
        resolve(verbatim);
        return;
      }

      const untypedBlockIds = new Set<string>();
      const blocks = parseRecognizedPlainTextToBlocks(
        text,
        state.CRDTbinding,
        state.schema,
        untypedBlockIds,
      );
      const parsed =
        blocks.length > 0
          ? blocks
          : parsePlainTextToBlocks(
              text,
              state.CRDTbinding,
              state.schema,
              untypedBlockIds,
            );

      if (parsed.length === 0) {
        resolve(null);
        return;
      }

      resolve(insertBlocksAtCursor(state, parsed, untypedBlockIds));
    } catch (error) {
      console.error("Failed to paste plain text from clipboard event:", error);
      resolve(null);
    }
  });
}

/**
 * Paste content by reading the system clipboard via the async `navigator.clipboard`
 * API (used by the imperative `editor.paste()`, e.g. a context-menu "Paste").
 *
 * Cmd/Ctrl+V flows through the synchronous {@link pasteFromClipboardEvent} on the
 * contenteditable surface instead; this path is for programmatic pastes that have
 * no `ClipboardEvent` to read from. Prefers `read()` so HTML formatting survives,
 * mirroring the event path, and falls back to plain text.
 *
 * A host-supplied `clipboard` (native shells) takes over the read entirely: the
 * `navigator.clipboard` read below is gated by a user activation a programmatic
 * paste — e.g. one fired from a native context-menu callback — doesn't have, so
 * it rejects and nothing pastes. The native clipboard is typically text-only, so
 * the image branch is web-only.
 */
export async function pasteFromSystemClipboard(
  state: EditorState,
  clipboard?: HostClipboard,
): Promise<
  | (ActionResult & { pastedImageBlockIndex?: number; pastedImageFile?: File })
  | null
> {
  try {
    state = expandSelectionAroundStructuredMarks(state);
    let html = "";
    let text = "";
    let imageBlob: Blob | null = null;
    let imageType = "";
    // See the empty-host retype in `insertBlocksAtCursor`.
    const untypedBlockIds = new Set<string>();

    if (clipboard) {
      try {
        const read = await clipboard.read();
        html = read.html ?? "";
        text = read.text ?? "";
      } catch (error) {
        console.error("Failed to read host clipboard:", error);
      }
      const plain = pastedPlainText(text, html);
      if (
        state.document.contentSelection ||
        state.schema.ownsInput("before-insert", state, plain)
      ) {
        const owned = pasteIntoContentSelection(state, plain, html);
        if (owned) return owned;
        return plain ? insertText(state, plain) : null;
      }
      const verbatim = pasteIntoPreformattedBlock(state, plain);
      if (verbatim) return verbatim;
      if (text) {
        const blocks = parseRecognizedPlainTextToBlocks(
          text,
          state.CRDTbinding,
          state.schema,
          untypedBlockIds,
        );
        if (blocks.length > 0)
          return insertBlocksAtCursor(state, blocks, untypedBlockIds);
      }
      // HTML first (matches the navigator path) so a Tasfer round-trip stays
      // lossless via the html marker; otherwise fall back to plain text.
      if (html) {
        const blocks = parseHTMLToBlocks(
          html,
          state.CRDTbinding,
          state.schema,
          untypedBlockIds,
        );
        if (blocks.length > 0)
          return insertBlocksAtCursor(state, blocks, untypedBlockIds);
      }
      if (text) {
        const blocks = parsePlainTextToBlocks(
          text,
          state.CRDTbinding,
          state.schema,
          untypedBlockIds,
        );
        if (blocks.length > 0)
          return insertBlocksAtCursor(state, blocks, untypedBlockIds);
      }
      return null;
    }

    if (navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (!html && item.types.includes("text/html")) {
            html = await (await item.getType("text/html")).text();
          }
          if (!text && item.types.includes("text/plain")) {
            text = await (await item.getType("text/plain")).text();
          }
          if (!imageBlob) {
            const type = item.types.find((t) => t.startsWith("image/"));
            if (type) {
              imageBlob = await item.getType(type);
              imageType = type;
            }
          }
        }
      } catch {
        // read() can reject (permissions / unsupported MIME types) — fall back
        // to readText() below.
      }
    }

    if (!html && !text && !imageBlob && navigator.clipboard?.readText) {
      text = await navigator.clipboard.readText();
    }

    const plain = pastedPlainText(text, html);
    if (
      state.document.contentSelection ||
      state.schema.ownsInput("before-insert", state, plain)
    ) {
      const owned = pasteIntoContentSelection(state, plain, html);
      if (owned) return owned;
      return plain ? insertText(state, plain) : null;
    }

    const verbatim = pasteIntoPreformattedBlock(state, plain);
    if (verbatim) return verbatim;

    if (text) {
      const blocks = parseRecognizedPlainTextToBlocks(
        text,
        state.CRDTbinding,
        state.schema,
        untypedBlockIds,
      );
      if (blocks.length > 0)
        return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }

    // Prefer HTML (matches the synchronous Cmd/Ctrl+V path): an image copied
    // from a web page carries both `text/html` with an `<img>` and the bytes.
    if (html) {
      const blocks = parseHTMLToBlocks(
        html,
        state.CRDTbinding,
        state.schema,
        untypedBlockIds,
      );
      if (blocks.length > 0)
        return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
    // Pasted raw image (e.g. a screenshot) — insert a block and report the file
    // so the caller can dispatch IMAGE_PASTE to upload + rewrite the blob url.
    if (imageBlob) {
      const ext = (imageType || imageBlob.type).split("/")[1] || "png";
      const file = new File([imageBlob], `Pasted image.${ext}`, {
        type: imageType || imageBlob.type || "image/png",
      });
      const result = insertPastedImageBlock(state, file);
      return result ? { ...result, pastedImageFile: file } : null;
    }
    if (text) {
      const blocks = parsePlainTextToBlocks(
        text,
        state.CRDTbinding,
        state.schema,
        untypedBlockIds,
      );
      if (blocks.length > 0)
        return insertBlocksAtCursor(state, blocks, untypedBlockIds);
    }
    return null;
  } catch (error) {
    console.error("Failed to paste from system clipboard:", error);
    return null;
  }
}
