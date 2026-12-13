/**
 * Host-side bridge: map this app's CSS custom properties to the editor's
 * semantic theme tokens.
 *
 * The `@tasfer/editor` engine is headless — it never reads the DOM for
 * styling. Appearance is supplied per instance as an `EditorTheme` at mount and
 * updated via `editor.setTheme(...)`. This app drives colors from `--editor-*`
 * (and base `--primary` / `--muted` / …) CSS variables that flip with the
 * `.dark` class, so we read those here and translate them into `ThemeTokens`.
 *
 * Values are passed through verbatim (e.g. `oklch(...)`), exactly as the canvas
 * consumed them before — canvas `fillStyle` accepts them. Variables that aren't
 * defined are omitted, so the editor's neutral defaults apply for those.
 */

import { isTouchOnlyDevice } from "@tasfer/editor/internal";
import type { EditorTheme, ThemeTokens } from "@tasfer/editor";

/**
 * Image resize drag-handle inset for touch devices, in CSS px (default is 16).
 *
 * At the default inset the left/right handles' touch hit region lands in two
 * danger zones near the viewport edges: the custom scrollbar's 32px touch
 * target (`scrollbar.touchTargetWidth`) on the right, and the Android system
 * back-gesture zone (left/right, up to ~40px at high sensitivity). Pushing the
 * handles further in from the image edge clears both. The engine's hit-test
 * honors this per-instance inset (`getDragHandleAtPoint`), so the grabbable
 * region moves with the painted bar. Desktop keeps the tighter default — a
 * mouse has no edge-gesture or fat-finger scrollbar-target conflict.
 */
const TOUCH_IMAGE_HANDLE_INSET = 40;

/**
 * Touch handles are short, rounded grips rather than the desktop full-length
 * bars (vertical 100px / bottom 200px). At the inset required to clear the edge
 * danger zones, a long bar floats across the middle of the image like a divider;
 * a compact centered grip reads as an intentional resize affordance instead.
 * The engine's hit-test honors these same per-instance styles, so the grab area
 * tracks the painted grip (still comfortably tappable with the 12px touch
 * tolerance the engine adds on each side).
 */
const TOUCH_IMAGE_HANDLE_LENGTH = 64;
const TOUCH_IMAGE_HANDLE_BOTTOM_LENGTH = 88;
/**
 * Thicker than the desktop 6px bar: a grip aimed at a thumb has to be visible
 * as a target from arm's length, not just hittable. With the engine's 12px
 * touch tolerance on each side this makes the grab band ~34px across, in line
 * with the rest of the app's touch targets.
 */
const TOUCH_IMAGE_HANDLE_THICKNESS = 10;
const TOUCH_IMAGE_HANDLE_RADIUS = 5;
/** Slightly translucent so the grips rest lightly over photo content. */
const TOUCH_IMAGE_HANDLE_OPACITY = 0.85;

/**
 * token key → CSS custom property it reads from.
 *
 * Typed as a TOTAL record over {@link ThemeTokens} (not `Partial`): adding a
 * token to the engine forces a decision here — map it to a `--editor-*` variable
 * or explicitly opt out with `null` (keep the engine's neutral default). This
 * prevents a new semantic color from silently keeping a light-mode default in
 * dark mode, which is exactly what the code-syntax colors did before they were
 * mapped below.
 */
const TOKEN_VARS: Record<keyof ThemeTokens, string | null> = {
  text: "--editor-text",
  heading: "--editor-heading",
  placeholder: "--editor-placeholder",
  background: "--background",
  foreground: "--foreground",
  border: "--border",
  muted: "--muted",
  mutedForeground: "--muted-foreground",
  primary: "--primary",
  primaryForeground: "--primary-foreground",
  destructive: "--destructive",
  destructiveForeground: "--destructive-foreground",
  cursor: "--editor-cursor",
  selection: "--editor-selection",
  selectionUnfocused: "--editor-selection-unfocused",
  remoteCursorLabelText: "--editor-remote-cursor-label-text",
  codeBackground: "--editor-code-bg",
  codeText: "--editor-code-text",
  link: "--editor-link",
  linkHover: "--editor-link-hover",
  coverImageOverlay: "--editor-cover-image-overlay",
  scrollbarTrack: "--editor-scrollbar-track",
  scrollbarThumb: "--editor-scrollbar-thumb",
  scrollbarThumbHover: "--editor-scrollbar-thumb-hover",
  scrollbarThumbActive: "--editor-scrollbar-thumb-active",
  // Code-block syntax highlighting — previously unmapped, so these silently kept
  // the engine's light-mode defaults regardless of `.dark`. Now theme-driven.
  codeKeyword: "--editor-code-keyword",
  codeString: "--editor-code-string",
  codeComment: "--editor-code-comment",
  codeNumber: "--editor-code-number",
  codeFunction: "--editor-code-function",
  mathErrorBackground: "--editor-math-error-bg",
  // Unrenderable-block fallback box: the engine's neutral translucent gray reads
  // correctly on both surfaces, so keep it (deliberately no CSS variable).
  unknownBlockBackground: null,
  unknownBlockBorder: null,
  unknownBlockText: null,
};

/**
 * Read the current `--editor-*` CSS variables off the document root into editor
 * theme tokens. Call after the `.dark` class (or any themed CSS var) changes.
 */
export function readEditorTokens(): Partial<ThemeTokens> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {};
  }
  const cs = getComputedStyle(document.documentElement);
  const tokens: Partial<Record<keyof ThemeTokens, string>> = {};
  for (const key of Object.keys(TOKEN_VARS) as (keyof ThemeTokens)[]) {
    const cssVar = TOKEN_VARS[key];
    if (!cssVar) continue; // token intentionally left to the engine default
    const value = cs.getPropertyValue(cssVar).trim();
    if (value) tokens[key] = value;
  }
  return tokens;
}

function readTodoCheckboxBorderColor(tokens: Partial<ThemeTokens>): string {
  if (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  ) {
    return "oklch(1 0 0 / 34%)";
  }
  return tokens.border ?? "oklch(0.92 0.004 286.32)";
}

/**
 * Phone layout, by the same rule the page uses for its side gutters (see
 * `horizontalPaddingForWidth`): the window is 768px wide or less.
 */
export function isPhoneLayout(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

/** Read one CSS custom property off the document root ("" when unset). */
function readCssVar(name: string): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return "";
  }
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

/**
 * The document's look that depends on colour tokens or is the same at every
 * density: the quote as a plain grey rule (no card), inline code as a faint
 * chip in the text colour, dim list markers, and the peer caret label. Sizes
 * that scale with the density setting live in `editorThemeForDensity`.
 */
function documentStyles(
  tokens: Partial<ThemeTokens>,
): NonNullable<EditorTheme["styles"]> {
  const phone = isPhoneLayout();
  // The chip sits on the row-hover wash (the pressed wash on phones).
  const chip = readCssVar(phone ? "--pressed" : "--hover");
  // Block cards (code, equation, table) are panels, so they curve more than
  // the 7–8px controls: 12px on desktop, 16px on phone.
  const blockRadius = phone ? 16 : 12;
  // Inline chips (code, inline equation) share one small corner.
  const chipRadius = 5;
  return {
    blocks: {
      code: { borderRadius: blockRadius },
      math: { hoverBorderRadius: blockRadius },
      table: { borderRadius: blockRadius },
      quote: {
        ...(tokens.mutedForeground ? { color: tokens.mutedForeground } : {}),
        ...(tokens.border ? { accentColor: tokens.border } : {}),
        // No card: only the rule on the start edge and the indented text.
        backgroundOpacity: 0,
        borderRadius: 0,
        accentWidth: 3,
        paddingX: 0,
        placeholder: { fontScale: 1 },
      },
    },
    textFormats: {
      code: {
        ...(tokens.text ? { color: tokens.text } : {}),
        ...(chip ? { backgroundColor: chip } : {}),
        // 3, not the drawn 5: the engine paints the chip's padding over the
        // neighbouring space instead of making room for it.
        padding: 3,
        borderRadius: chipRadius,
      },
      inlineMath: { borderRadius: chipRadius },
    },
    list: {
      bullet: {
        ...(tokens.mutedForeground ? { color: tokens.mutedForeground } : {}),
      },
      numbered: {
        ...(tokens.mutedForeground ? { color: tokens.mutedForeground } : {}),
      },
      todo: {
        checkboxBorderColor: readTodoCheckboxBorderColor(tokens),
        checkboxSize: phone ? 18 : 16,
      },
      // Checkbox to text: 10px on desktop (2px inset + 16px box + 10px = 28px
      // gutter). Bullets and numbers share this one gutter.
      marker: { textGap: 4 },
    },
    remoteCursor: {
      // 3px so the bar's rounded ends are visible; at 2px they vanish.
      caretWidth: 3,
      labelFontSize: 10.5,
      labelPadding: 4,
      labelBorderRadius: 5,
      labelGap: 0,
    },
  };
}

/** Build an `EditorTheme` from the current CSS variables (for `mountEditor`). */
export function cssVarsToTheme(): EditorTheme {
  const tokens = readEditorTokens();
  return {
    tokens,
    styles: {
      ...documentStyles(tokens),
      // On touch, keep the image resize handles clear of the scrollbar touch
      // target and the platform edge-gesture zone (see TOUCH_IMAGE_HANDLE_INSET),
      // and render them as compact grips rather than full-length bars.
      ...(isTouchOnlyDevice()
        ? {
            imageResize: {
              dragHandles: {
                vertical: {
                  inset: TOUCH_IMAGE_HANDLE_INSET,
                  length: TOUCH_IMAGE_HANDLE_LENGTH,
                  thickness: TOUCH_IMAGE_HANDLE_THICKNESS,
                  borderRadius: TOUCH_IMAGE_HANDLE_RADIUS,
                  opacity: TOUCH_IMAGE_HANDLE_OPACITY,
                },
                horizontal: {
                  length: TOUCH_IMAGE_HANDLE_BOTTOM_LENGTH,
                  thickness: TOUCH_IMAGE_HANDLE_THICKNESS,
                  borderRadius: TOUCH_IMAGE_HANDLE_RADIUS,
                  opacity: TOUCH_IMAGE_HANDLE_OPACITY,
                },
              },
            },
          }
        : {}),
    },
  };
}
