/**
 * Shared inline-content rendering for codecs.
 *
 * One segment-grouping pass (formerly duplicated between serializer.ts and
 * htmlSerializer.ts) plus a renderer per format. Orchestrators bind the right
 * renderer into `OutputCtx.inline`, so codec output functions are
 * format-agnostic about rich text.
 */

import { resolveMarkRunsFromChars } from "../../mark-runs";
import { titleInlineMarkdownProjection } from "../../sync/block-registry";
import {
  findTitleBlock,
  getVisibleTextFromRuns,
  iterateAllChars,
  iterateVisibleChars,
} from "../../sync/char-runs";
import type { DataSchema } from "../../sync/schema";
import type { StructuredContentMap } from "../../sync/structured-content";
import {
  type Block,
  type CharRun,
  type Mark,
  markKey,
  type MarkRange,
} from "../loadPage";
import type { MarkHtmlCtx } from "./mark-codec";
import type { ReplacementRenderer } from "./types";

export interface Segment {
  text: string;
  formats?: Mark[];
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function formatKeysToFormats(
  keys: Set<string>,
  formatsByKey: ReadonlyMap<string, Mark>,
): Mark[] | undefined {
  if (keys.size === 0) return undefined;
  const formats: Mark[] = [];
  for (const key of keys) {
    const format = formatsByKey.get(key);
    if (format) formats.push(format);
  }
  return formats.length > 0 ? formats : undefined;
}

/** Group visible chars into runs of identical formatting. */
export function groupSegments(
  charRuns: CharRun[],
  formats: readonly MarkRange[],
): Segment[] {
  const visibleChars: string[] = [];
  for (const { char } of iterateVisibleChars(charRuns)) {
    visibleChars.push(char);
  }

  if (visibleChars.length === 0) return [];

  // Resolve each mark to its surviving visible-char range through the SAME
  // tombstone-tolerant resolver the render/caret path uses
  // ({@link resolveMarkRunsFromChars}, keyed off document-order ordinals over all
  // chars). The former strict `findIndex` over only visible chars dropped a whole
  // span the instant either endpoint char was tombstoned — so an inline-math chip
  // whose leading/trailing char had been deleted during editing lost its "math"
  // mark on the way out and serialized as raw `$…$` LaTeX (visible to the reader
  // in the exported PDF/Markdown), even though the canvas still painted it typeset.
  // Going through the same resolver keeps export and render in agreement.
  const runs = resolveMarkRunsFromChars(iterateAllChars(charRuns), formats);
  const formatKeys: Set<string>[] = visibleChars.map(() => new Set<string>());
  const formatsByKey = new Map<string, Mark>();
  for (const run of runs) {
    const format: Mark = {
      type: run.name,
      ...(Object.keys(run.attrs).length > 0 ? { attrs: run.attrs } : {}),
    };
    const key = markKey(format);
    formatsByKey.set(key, format);
    for (let i = run.startIndex; i < run.endIndex; i++) formatKeys[i].add(key);
  }

  const segments: Segment[] = [];
  let currentChars: string[] = [];
  let currentFormatKeys = new Set<string>();

  for (let i = 0; i < visibleChars.length; i++) {
    const charFormats = formatKeys[i];
    if (setsEqual(currentFormatKeys, charFormats)) {
      currentChars.push(visibleChars[i]);
    } else {
      if (currentChars.length > 0) {
        segments.push({
          text: currentChars.join(""),
          formats: formatKeysToFormats(currentFormatKeys, formatsByKey),
        });
      }
      currentChars = [visibleChars[i]];
      currentFormatKeys = new Set(charFormats);
    }
  }

  if (currentChars.length > 0) {
    segments.push({
      text: currentChars.join(""),
      formats: formatKeysToFormats(currentFormatKeys, formatsByKey),
    });
  }

  return segments;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeAttr(s: string): string {
  return escapeHtml(s);
}

/**
 * Markdown inline rendering: `**bold**`, `*italic*`, `[text](url)`, … Each
 * mark's delimiters come from its {@link MarkCodec} on the schema, so the set
 * of marks is data-driven rather than a hardcoded `format.type === …` chain.
 * Marks with no markdown codec (custom marks) are emitted as their text.
 */
export function inlineToMarkdown(
  charRuns: CharRun[],
  formats: readonly MarkRange[],
  schema: DataSchema,
  attachments?: StructuredContentMap,
): string {
  const segments = groupSegments(charRuns, formats);
  let content = "";
  for (const segment of segments) {
    let text = segmentMarkdownText(segment, schema, attachments);
    if (segment.formats) {
      for (const format of segment.formats) {
        const codec = schema.getMarkCodec(format.type);
        if (codec) text = codec.toMarkdown(text, format);
      }
    }
    content += text;
  }
  return content;
}

/**
 * A segment's text as Markdown source, before its marks wrap it. Text the user
 * typed is escaped, so a literal `*` stays a `*` when the Markdown is read
 * back. A structured segment (a formula's source) and a segment under a
 * verbatim mark (inline code) are already source, and are left as they are.
 */
function segmentMarkdownText(
  segment: Segment,
  schema: DataSchema,
  attachments: StructuredContentMap | undefined,
): string {
  const text = resolveStructuredSegmentText(segment, schema, attachments);
  if (text !== segment.text) return text;
  for (const mark of segment.formats ?? []) {
    if (
      schema.resolveStructuredMark(mark.type, { mark, attachments }) !==
      undefined
    ) {
      return text;
    }
    if (schema.getMarkCodec(mark.type)?.verbatim) return text;
  }
  return escapeMarkdownText(text, schema);
}

/** ASCII punctuation: the characters a backslash can escape in Markdown. */
const MARKDOWN_PUNCTUATION = /[!-/:-@[-`{-~]/;

/**
 * Escape the characters in `text` that Markdown would read as formatting, so
 * the text reads back exactly as written. Only what the reader would act on is
 * escaped: a `[` that could open a link, a `~` that could open a strike, a `<`
 * that could open a tag, and whatever an installed feature would recognize
 * (the `$` of a formula). The rest of the text is left readable.
 */
export function escapeMarkdownText(text: string, schema: DataSchema): string {
  if (!MARKDOWN_PUNCTUATION.test(text)) return text;

  // Characters an installed feature would start an inline construct at. Once
  // one is found, every occurrence is escaped, so no pairing is left to match.
  const featureChars = new Set<string>();
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (featureChars.has(char) || !MARKDOWN_PUNCTUATION.test(char)) continue;
    if (
      schema.matchSyntax("inline", {
        source: text,
        offset: i,
        startOfLine: false,
      })
    ) {
      featureChars.add(char);
    }
  }

  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    // `undefined` at the end of the run: what follows is unknown (a mark's
    // delimiter, most likely), so treat it as the risky case.
    const after = text[i + 1];
    let escape = featureChars.has(char);
    if (char === "*" || char === "`") {
      escape = true;
    } else if (char === "\\") {
      escape = after === undefined || MARKDOWN_PUNCTUATION.test(after);
    } else if (char === "~") {
      escape = after === undefined || after === "~";
    } else if (char === "<") {
      escape = after === undefined || /[A-Za-z]/.test(after);
    } else if (char === "[") {
      const rest = text.slice(i + 1);
      escape = !rest.includes("]") || rest.includes("](");
    }
    out += escape ? `\\${char}` : char;
  }
  return out;
}

/**
 * Escape the start of a line that holds plain text, so it is not read as a
 * heading, list item, quote, rule or a feature's block. `text` is inline
 * Markdown that is already escaped.
 */
export function escapeMarkdownLineStart(
  text: string,
  schema: DataSchema,
): string {
  if (/^(?:#{1,6} |[-+] |-{3,}$|>)/.test(text)) return `\\${text}`;
  const numbered = /^(\d+)\. /.exec(text);
  if (numbered) return `${numbered[1]}\\${text.slice(numbered[1].length)}`;
  if (
    text !== "" &&
    schema.matchSyntax("block", { source: text, offset: 0, startOfLine: true })
  ) {
    return `\\${text}`;
  }
  return text;
}

/**
 * HTML inline rendering: `<strong>`, `<em>`, `<a href>`, math via injected
 * renderer. Each mark's HTML comes from its {@link MarkCodec.html} on the
 * schema — a replacement mark (math) wins the run, otherwise the run's marks
 * wrap in ascending `priority` (innermost first), reproducing the prior fixed
 * nesting without a hardcoded per-mark chain.
 */
export function inlineToHtml(
  charRuns: CharRun[],
  formats: readonly MarkRange[],
  schema: DataSchema,
  renderReplacement?: ReplacementRenderer,
  preferSource?: boolean,
  attachments?: StructuredContentMap,
): string {
  const segments = groupSegments(charRuns, formats);
  return segments
    .map((seg) => {
      const text = resolveStructuredSegmentText(seg, schema, attachments);
      const escaped = escapeHtml(text);
      if (!seg.formats) return escaped;

      const ctx: MarkHtmlCtx = {
        text,
        escapeHtml,
        escapeAttr,
        renderReplacement,
        preferSource,
      };
      const entries = seg.formats
        .map((mark) => ({ html: schema.getMarkCodec(mark.type)?.html, mark }))
        .filter((e): e is { html: NonNullable<typeof e.html>; mark: Mark } =>
          Boolean(e.html),
        );

      // A replacement mark (inline math) renders the whole run.
      const replacement = entries.find((e) => e.html.replace);
      if (replacement)
        return replacement.html.render(escaped, replacement.mark, ctx);

      // Otherwise wrap innermost-first by priority.
      entries.sort((a, b) => a.html.priority - b.html.priority);
      let html = escaped;
      for (const { html: codec, mark } of entries) {
        html = codec.render(html, mark, ctx);
      }
      return html;
    })
    .join("");
}

/**
 * Plain text rendering: visible characters, formatting dropped — except marks
 * that declare a {@link MarkCodec.toText} projection (inline math keeps its
 * `$…$` delimiters so the LaTeX survives a plain-text paste). Data-driven
 * through the schema, so there is no per-mark-type chain here.
 */
export function inlineToText(
  charRuns: CharRun[],
  formats: readonly MarkRange[],
  schema: DataSchema,
  attachments?: StructuredContentMap,
): string {
  const segments = groupSegments(charRuns, formats);
  let content = "";
  for (const segment of segments) {
    let text = resolveStructuredSegmentText(segment, schema, attachments);
    if (segment.formats) {
      for (const format of segment.formats) {
        const toText = schema.getMarkCodec(format.type)?.toText;
        if (toText) text = toText(text, format);
      }
    }
    content += text;
  }
  return content;
}

function resolveStructuredSegmentText(
  segment: Segment,
  schema: DataSchema,
  attachments: StructuredContentMap | undefined,
): string {
  for (const mark of segment.formats ?? []) {
    const source = schema.resolveStructuredMark(mark.type, {
      mark,
      attachments,
    });
    if (source !== undefined) return source;
  }
  return segment.text;
}

const MAX_TITLE_MARKDOWN_VISIBLE_LENGTH = 100;

/**
 * The document title as inline MARKDOWN — the rich sibling of
 * `extractTitleFromBlocks` (which returns the same title block's visible text
 * with all marks stripped). Both read the block chosen by
 * {@link findTitleBlock}, so the plain and rich projections of a page's title
 * always describe the same content. Hosts persist this next to the plain title
 * to drive rich title previews (sidebar rows, cards) without loading the doc.
 *
 * `maxLength` caps the VISIBLE length like the plain extractor, with one
 * difference: a formatted run is emitted whole or not at all — slicing inside
 * a mark's delimiters can corrupt its source (half a math run's LaTeX). The
 * last run kept may therefore soft-overflow the cap, bounded at 2×.
 */
export function extractTitleMarkdownFromBlocks(
  blocks: Block[] | undefined,
  schema: DataSchema,
  maxLength: number = MAX_TITLE_MARKDOWN_VISIBLE_LENGTH,
): string {
  const block = findTitleBlock(blocks);
  if (!block) return "";

  // A block whose source needs projecting into an inline context (a math
  // block's LaTeX becomes an inline `$…$` run) is emitted whole or not at all,
  // like a formatted run: slicing inside projected source corrupts it. The
  // source lives in the block's authority document (its flat text is empty),
  // resolved through the kind's `source` adapter.
  const project = titleInlineMarkdownProjection(block.type);
  if (project) {
    const authority = Object.values(block.structuredContent ?? {}).find(
      (document) => document.authority === "block",
    );
    const structured = authority
      ? schema.structuredContentSource(authority)
      : undefined;
    const text = (structured ?? getVisibleTextFromRuns(block.charRuns)).trim();
    if (!text || text.length > maxLength * 2) return "";
    return project(text);
  }

  const segments = groupSegments(block.charRuns ?? [], block.formats ?? []);
  let out = "";
  let visible = 0;
  for (const segment of segments) {
    if (visible >= maxLength) break;

    if (!segment.formats) {
      const text = segment.text.slice(0, maxLength - visible);
      out += escapeMarkdownText(text, schema);
      visible += text.length;
      continue;
    }

    // Resolve a structured segment (an inline chip's anchor char) to its
    // canonical source so the projection carries real content and the cap
    // counts what the reader sees.
    const resolved = resolveStructuredSegmentText(
      segment,
      schema,
      block.structuredContent,
    );
    if (visible + resolved.length > maxLength * 2) break;
    let text = segmentMarkdownText(segment, schema, block.structuredContent);
    for (const format of segment.formats) {
      const codec = schema.getMarkCodec(format.type);
      if (codec) text = codec.toMarkdown(text, format);
    }
    out += text;
    visible += resolved.length;
  }

  return out.trim();
}
