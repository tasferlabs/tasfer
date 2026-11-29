/**
 * Selection adapters of the math kind — the interactive half of the math
 * structured-kind adapters: the clipboard projection of a selected range and
 * the resolver that snaps committed ranges construct-atomic.
 *
 * This deliberately lives OUTSIDE `./data`: both adapters run the
 * tree-selection bridge, which needs the `@tasfer/tex` layout engine, and
 * their only consumers are main-thread selection and clipboard flows. Keeping
 * them here lets the worker-safe `@tasfer/math/data` entry register
 * the rest of math without ever reaching the layout/paint stack.
 * `mathExtension()` installs them; hosts that assemble their schema by hand
 * add {@link mathContentSelectionKind} to their `structuredKinds`.
 */

import {
  MATH_STRUCTURED_KIND,
  parseMathDocumentInit,
  structuredToMathDocument,
} from "./structured";
import { getMathTreeRangeText } from "./tree-edit";
import {
  contentPointToMathTreeCaret,
  mathContentSelectionFromSourceOffset,
  mathSourceOffsetFromContentPoint,
  mathSourceRangeFromContentSelection,
  snapMathContentSelection,
} from "./tree-selection";
import type { StateResult } from "@tasfer/editor/action-bus";
import { insertText } from "@tasfer/editor/actions/actions";
import type {
  ContentEdgeRange,
  ContentEdgeRangeCtx,
  ContentSelectionCtx,
  ContentSelectionPasteCtx,
  ContentSelectionSlice,
} from "@tasfer/editor/feature-facets";
import type { ContentSelection } from "@tasfer/editor/structured-selection";
import type { StructuredKindSpec } from "@tasfer/editor/sync/schema";
import type { StructuredDocument } from "@tasfer/editor/sync/structured-content";
import { printMathDocument } from "@tasfer/tex/data";

/**
 * Turns a selection inside a formula into clipboard text. Plain text and
 * Markdown both get the selected LaTeX. Returns undefined when the selection
 * cannot be copied as LaTeX.
 */
export function serializeMathContentSelection({
  document,
  selection,
}: ContentSelectionCtx): ContentSelectionSlice | undefined {
  const anchor = contentPointToMathTreeCaret(document, selection.anchor);
  const focus = contentPointToMathTreeCaret(document, selection.focus);
  if (!anchor || !focus) return undefined;
  const selected = getMathTreeRangeText(document, { anchor, focus });
  if (selected.handled) {
    return { plainText: selected.text, markdown: selected.text };
  }

  // A whole semantic child (for example a selected fraction) is not literal
  // raw text, but its canonical source projection is a lossless clipboard
  // representation. Cross-slot ranges remain rejected by the range resolver.
  if (selected.reason !== "unsupported-position") return undefined;
  const math = structuredToMathDocument(document);
  const range = mathSourceRangeFromContentSelection(document, selection);
  if (!math || !range) return undefined;
  const source = printMathDocument(math).slice(range.from, range.to);
  return { plainText: source, markdown: source };
}

/**
 * Keeps a selection inside a formula from cutting a fraction, root or other
 * construct in half. If a drag, shift+click or API range would end inside a
 * construct its start is not in, the selection grows to cover that construct
 * whole (see {@link snapMathContentSelection}). The editor calls it for every
 * selection that is not just a caret.
 */
export function resolveMathContentSelection({
  document,
  selection,
}: ContentSelectionCtx): ContentSelection | undefined {
  const boundary = selection.initialBoundary;
  if (!boundary) return snapMathContentSelection(document, selection);

  const start = mathSourceOffsetFromContentPoint(document, boundary.start);
  const end = mathSourceOffsetFromContentPoint(document, boundary.end);
  const focus = mathSourceOffsetFromContentPoint(document, selection.focus);
  if (start === null || end === null || focus === null) {
    return snapMathContentSelection(document, selection);
  }

  let adjusted: ContentSelection;
  if (focus < start) {
    adjusted = { ...selection, anchor: boundary.end };
  } else if (focus > end) {
    adjusted = { ...selection, anchor: boundary.start };
  } else if (focus - start < end - focus) {
    adjusted = {
      ...selection,
      anchor: boundary.end,
      focus: boundary.start,
    };
  } else {
    adjusted = {
      ...selection,
      anchor: boundary.start,
      focus: boundary.end,
    };
  }

  const snapped = snapMathContentSelection(document, adjusted) ?? adjusted;
  return {
    ...snapped,
    unsnapped: { anchor: adjusted.anchor, focus: adjusted.focus },
  };
}

/**
 * A detached formula holding only the selected range of `document` — what a
 * copy of a text selection that takes part of an inline formula carries in
 * the formula's place.
 */
export function sliceMathContentSelection(
  ctx: ContentSelectionCtx,
): StructuredDocument | undefined {
  const source = serializeMathContentSelection(ctx)?.plainText;
  if (!source) return undefined;
  return parseMathDocumentInit(source, {
    contentId: ctx.document.rootId,
    authority: ctx.document.authority === "block" ? "block" : "supplemental",
  }).document;
}

/**
 * The part of a formula between a stop inside it and its start or end — what
 * a text selection that runs out of the formula takes of it. A root, fraction
 * or other construct the stop sits in is taken whole, like any range inside a
 * formula, so the part can come out as the whole formula or as nothing of it.
 */
export function mathContentEdgeRange({
  document,
  blockId,
  contentId,
  point,
  edge,
}: ContentEdgeRangeCtx): ContentEdgeRange | undefined {
  const math = structuredToMathDocument(document);
  if (!math) return undefined;
  const length = printMathDocument(math).length;
  const edgePoint = mathContentSelectionFromSourceOffset(
    blockId,
    contentId,
    document,
    edge === "start" ? 0 : length,
  )?.focus;
  if (!edgePoint) return undefined;
  const raw: ContentSelection = { anchor: point, focus: edgePoint };
  const selection = snapMathContentSelection(document, raw) ?? raw;
  const from = mathSourceOffsetFromContentPoint(document, selection.anchor);
  const to = mathSourceOffsetFromContentPoint(document, selection.focus);
  if (from === null || to === null) return undefined;
  const size = Math.abs(to - from);
  return {
    selection,
    covers: size === 0 ? "none" : size >= length ? "all" : "part",
  };
}

/**
 * A paste into a formula. A formula copied whole arrives wrapped in its
 * delimiters (`$y^2$`, or `$$…$$` for a block one); inside another formula
 * those are not part of the math, so only what is between them is typed in.
 * Anything else is left to the editor, which types the text as it is.
 */
function pasteIntoMath({
  state,
  text,
}: ContentSelectionPasteCtx): StateResult | undefined {
  const pasted = text.trim();
  const wrapped =
    /^\$\$([\s\S]+)\$\$$/.exec(pasted) ?? /^\$([^$\n]+)\$$/.exec(pasted);
  const source = wrapped?.[1].trim();
  // Two formulas side by side (`$a$ and $b$`) are not one wrapped formula.
  if (!source || source.includes("$")) return undefined;
  return insertText(state, source);
}

/**
 * How math handles selection, copy and paste. {@link mathExtension} adds it for you.
 * Add it to `structuredKinds` only when you build an interactive schema by
 * hand.
 *
 * @group Setup
 */
export const mathContentSelectionKind = {
  kind: MATH_STRUCTURED_KIND,
  contentSelection: serializeMathContentSelection,
  resolveSelection: resolveMathContentSelection,
  edgeRange: mathContentEdgeRange,
  sliceSelection: sliceMathContentSelection,
  paste: pasteIntoMath,
} as const satisfies StructuredKindSpec;
