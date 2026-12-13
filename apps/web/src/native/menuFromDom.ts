/**
 * Reads a web menu that is mounted but not shown, so the system can draw it.
 *
 * The app's menus are React trees: Radix items in some, plain buttons in
 * others. Rather than have every menu describe itself twice, the shared menu
 * components mount the web menu hidden, this file reads its rows off the DOM,
 * and a pick in the system menu clicks the matching hidden row. The web menu
 * stays the single source of what a menu holds and does.
 *
 * What it understands:
 * - rows: Radix menu items, `role="menuitem*"`, `<button>`, `<a href>`
 * - separators: `role="separator"`, `<hr>`
 * - labels: Radix labels and plain text between rows (they title a section)
 * - checked: `aria-checked`, `aria-pressed`, Radix `data-state="checked"`
 * - red: `data-variant="destructive"` or a "destructive" class
 * - buttons drawn side by side → a row of tiles
 * - bare colour dots → a colour strip (a dot offered twice is shown once)
 * - a fold-out button (`aria-expanded`) with radio rows under it → a submenu
 * - Radix sub-menus (one level)
 *
 * A menu holding anything else that takes input (a switch, a text field, a
 * slider) cannot be drawn by the system: `readMenu` returns null and the web
 * menu is shown instead. A menu can also opt out with
 * `data-native-menu="off"` on any element inside it, and a row can name its
 * icon with `data-native-icon="<lucide name>"`.
 */

import {
  buildNativeMenuModel,
  type RawMenuNode,
} from "./menuModel";
import type { NativeMenuElement } from "./nativeUi";

const SEPARATOR = '[role="separator"], hr';
const ITEM =
  '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], button, a[href]';
const SUB_TRIGGER = '[data-slot="dropdown-menu-sub-trigger"]';
const SUB_CONTENT = '[data-slot="dropdown-menu-sub-content"]';
const LABEL = '[data-slot="dropdown-menu-label"]';
/** Controls a system menu has no row for. */
const UNSUPPORTED =
  'input, textarea, select, [role="switch"], [role="slider"], [role="tablist"], [contenteditable="true"], canvas, iframe, [data-native-menu="off"]';
/** Text that is not part of a row's name. */
const NOT_TITLE = 'kbd, [aria-hidden="true"], .sr-only, svg';
/** Icons that show state, not what the row is. */
const STATE_ICONS = new Set([
  "check",
  "chevron-right",
  "chevron-down",
  "chevron-left",
  "loader-circle",
  "loader",
]);

export interface ReadMenu {
  model: NativeMenuElement[];
  /** The hidden web row behind each system row. */
  targets: Map<string, HTMLElement>;
}

function isGone(el: Element): boolean {
  if ((el as HTMLElement).hidden === true) return true;
  const view = el.ownerDocument.defaultView;
  return view?.getComputedStyle(el).display === "none";
}

/** The row's words, in reading order, skipping key hints and hidden text. */
function textParts(el: Element): string[] {
  const parts: string[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.replace(/\s+/g, " ").trim();
    if (!text) continue;
    // Only a match inside the row counts, not one above it.
    const hit = node.parentElement?.closest(NOT_TITLE);
    if (hit && hit !== el && el.contains(hit)) continue;
    parts.push(text);
  }
  return parts;
}

/** The lucide name of the row's own icon, e.g. "trash-2". */
function iconName(el: Element): string | undefined {
  const named = el.getAttribute("data-native-icon");
  if (named) return named;
  for (const svg of el.querySelectorAll("svg")) {
    // lucide writes two classes per icon; the second is its real name
    // ("trash2" then "trash-2").
    let found: string | undefined;
    for (const cls of svg.classList) {
      if (!cls.startsWith("lucide-")) continue;
      const name = cls.slice("lucide-".length);
      if (!STATE_ICONS.has(name)) found = name;
    }
    if (found) return found;
  }
  return undefined;
}

/**
 * Any CSS colour as `#RRGGBB`, or undefined when it is fully see-through.
 * The colour is painted on one pixel and read back, so every notation the
 * browser knows (rgb, oklch, color-mix…) comes out the same way.
 */
function toHex(color: string, doc: Document): string | undefined {
  if (!color || color === "transparent") return undefined;
  const canvas = doc.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  if (a === 0) return undefined;
  // Undo the alpha the canvas multiplied in, so a soft colour keeps its hue.
  const hex = (n: number) =>
    Math.min(255, Math.round((n * 255) / a))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function readInto(
  root: Element,
  out: RawMenuNode[],
  targets: Map<string, HTMLElement>,
): boolean {
  for (const el of root.children) {
    if (isGone(el)) continue;
    if (el.matches(UNSUPPORTED)) return false;
    if (el.matches(SUB_CONTENT)) continue;

    if (el.matches(SEPARATOR)) {
      out.push({ kind: "separator" });
      continue;
    }

    if (el.matches(SUB_TRIGGER)) {
      const contentId = el.getAttribute("aria-controls");
      const content = contentId
        ? el.ownerDocument.getElementById(contentId)
        : null;
      const children: RawMenuNode[] = [];
      if (!content || !readInto(content, children, targets)) return false;
      out.push({
        kind: "submenu",
        title: textParts(el).join(" "),
        icon: iconName(el),
        children,
      });
      continue;
    }

    if (el.matches(ITEM)) {
      if (el.querySelector(UNSUPPORTED)) return false;
      const parts = textParts(el);
      const win = el.ownerDocument.defaultView;
      const bare = parts.length === 0 && !el.querySelector("svg");
      const color = bare
        ? toHex(win?.getComputedStyle(el).backgroundColor ?? "", el.ownerDocument)
        : undefined;
      const title =
        parts[0] ??
        el.getAttribute("aria-label") ??
        el.querySelector(".sr-only")?.textContent?.trim() ??
        "";
      if (!title && !color) continue;
      // An icon-only fold-out button that `unfoldMenu` opened: what it showed
      // is read as rows of its own, so the button itself is not a row.
      if (parts.length === 0 && el.getAttribute("aria-expanded") === "true") {
        continue;
      }

      const role = el.getAttribute("role");
      const id = `m${targets.size}`;
      targets.set(id, el as HTMLElement);
      out.push({
        kind: "item",
        id,
        title,
        subtitle: parts.length > 1 ? parts.slice(1).join(" · ") : undefined,
        icon: iconName(el),
        color,
        enabled: !(
          (el as HTMLButtonElement).disabled ||
          el.getAttribute("aria-disabled") === "true" ||
          el.hasAttribute("data-disabled")
        ),
        destructive:
          el.getAttribute("data-variant") === "destructive" ||
          // A class of its own, not a variant like
          // `aria-invalid:border-destructive`.
          Array.from(el.classList).some(
            (c) => /destructive/i.test(c) && !c.includes(":"),
          ),
        checked:
          el.getAttribute("aria-checked") === "true" ||
          el.getAttribute("aria-pressed") === "true" ||
          el.getAttribute("data-state") === "checked",
        role:
          role === "menuitemradio"
            ? "radio"
            : role === "menuitemcheckbox"
              ? "checkbox"
              : "item",
        expander:
          el.hasAttribute("aria-expanded") && !el.hasAttribute("aria-haspopup"),
        top: Math.round(el.getBoundingClientRect().top),
      });
      continue;
    }

    if (el.matches(LABEL)) {
      // A label only for screen readers names the whole menu, not a section.
      if (el.matches(".sr-only")) continue;
      const title = textParts(el).join(" ");
      if (title) out.push({ kind: "label", title });
      continue;
    }

    // Plain text sitting between rows titles what follows it.
    const ownText = Array.from(el.childNodes).some(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
    );
    if (ownText && !el.querySelector(ITEM)) {
      if (!el.matches(".sr-only")) {
        out.push({ kind: "label", title: textParts(el).join(" ") });
      }
      continue;
    }

    if (!readInto(el, out, targets)) return false;
  }
  return true;
}

/**
 * Open every fold-out row, so the choices under it are in the DOM to read.
 * Resolves once React has drawn them.
 *
 * A click can be eaten: the drag library swallows the first click in the
 * moment after a hold, which is how a page row's menu opens on a phone. So a
 * row that is still folded is tried again, a few times, a little later.
 */
export async function unfoldMenu(content: HTMLElement): Promise<void> {
  const FOLDED =
    'button[aria-expanded="false"]:not([aria-haspopup]):not([data-slot])';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const folded = content.querySelectorAll<HTMLElement>(FOLDED);
    if (folded.length === 0) return;
    if (attempt > 0) await new Promise<void>((r) => setTimeout(r, 60));
    if (!content.isConnected) return;
    folded.forEach((el) => el.click());
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
}

/** The system menu for this web menu, or null when it must stay web. */
export function readMenu(content: HTMLElement): ReadMenu | null {
  const nodes: RawMenuNode[] = [];
  const targets = new Map<string, HTMLElement>();
  if (!readInto(content, nodes, targets)) return null;
  const model = buildNativeMenuModel(nodes);
  return model ? { model, targets } : null;
}
