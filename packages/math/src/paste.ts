import type { FeaturePasteRule } from "@tasfer/editor/feature-facets";
import {
  balanceBraces,
  escapeStrayCloseBraces,
  isValidLatex,
  normalizeLatex,
} from "@tasfer/tex";

/**
 * Returns `true` when pasted text is clearly LaTeX, for example text with a
 * `\command` or `x_{1}`.
 *
 * Plain words, simple sums, URLs, file names, identifiers such as `my_var`,
 * sentences that mention a symbol, text over several lines, text with `$` and
 * text with unbalanced braces return `false`. They may be valid TeX, but they
 * are not meant as math.
 */
export function isUnambiguousLatexPaste(text: string): boolean {
  const latex = text.trim();
  if (
    !latex ||
    latex.includes("\n") ||
    latex.includes("\r") ||
    latex.includes("$") ||
    !isValidLatex(latex)
  ) {
    return false;
  }

  if (
    balanceBraces(latex).changed ||
    escapeStrayCloseBraces(latex) !== latex ||
    normalizeLatex(latex).changed
  ) {
    return false;
  }

  // URLs and file names are valid TeX but their `_`, `-` and `/` are not math.
  if (
    /[a-z][a-z0-9+.-]*:\/\/|(?:^|[^\w])www\./i.test(latex) ||
    /^[\p{L}\p{N}_.-]+\.[A-Za-z][A-Za-z0-9]{1,4}$/u.test(latex)
  ) {
    return false;
  }

  // What is left once the TeX itself is taken out: command names with a
  // simple argument (`\text{if}`, `\dot{W}`) and braced scripts (`_{pump}`).
  // Words still standing there are prose or an identifier, not math.
  const rest = latex
    .replace(/[_^]\{[^{}]*\}/g, " ")
    .replace(/\\[A-Za-z]+\*?(?:\{[^{}\\]*\})?/g, " ");

  // An escaped `%`, `&`, `#`, `_` or `$` is how prose writes that character
  // ("50\% off"), so it is no sign of math on its own.
  if (/\\[A-Za-z]+/.test(latex) || /\\[^A-Za-z\s%&#_$]/.test(latex)) {
    // "the angle \theta is small" is a sentence that mentions a symbol.
    return !/\p{L}{4,}/u.test(rest) && !/\p{L}{2,}\s+\p{L}{2,}/u.test(rest);
  }

  // From here the only evidence is a `_` or `^`, which identifiers and
  // commands use too (`my_var`, `fix_bug`, `max_len=5`). Math names are short.
  if (/\p{L}{3,}/u.test(rest)) return false;

  if (/(?:^|[^\\])[_^]\{[^{}\n]+\}/u.test(latex)) return true;

  const script = latex.match(/[_^][\p{L}\p{N}]/u);
  if (!script || script.index === undefined) return false;
  const base = latex.slice(0, script.index).match(/[\p{L}\p{N}]+$/u)?.[0];
  return (base?.length ?? 0) <= 1 || /[=+\-*/<>]/.test(latex);
}

/**
 * Paste rule that turns pasted text into an inline formula when the text is
 * clearly LaTeX, such as `\frac{a}{b}` or `x^2` (never a URL or a file name).
 * {@link mathExtension} already includes it.
 *
 * @group Setup
 */
export const mathPasteRule: FeaturePasteRule = {
  id: "math.paste.raw-latex",
  priority: 100,
  requiresMark: "math",
  transform: (text) => {
    const latex = text.trim();
    return isUnambiguousLatexPaste(latex) ? `$${latex}$` : undefined;
  },
};
