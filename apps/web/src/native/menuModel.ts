/**
 * Turns the rows read off a web menu into the model a system menu is drawn
 * from. Pure: `menuFromDom.ts` does the reading, this decides the shape.
 */

import type { NativeMenuAction, NativeMenuElement } from "./nativeUi";

/** One thing found in the web menu, in the order it is drawn. */
export type RawMenuNode =
  | {
      kind: "item";
      id: string;
      title: string;
      subtitle?: string;
      /** lucide icon name, e.g. "trash-2". */
      icon?: string;
      /** `#RRGGBB` when the item is a bare colour dot. */
      color?: string;
      enabled: boolean;
      destructive: boolean;
      checked: boolean;
      role: "item" | "radio" | "checkbox";
      /** A row that folds the radio rows after it in and out. */
      expander: boolean;
      /** Top edge in pixels: items with the same top sit side by side. */
      top: number;
    }
  | { kind: "separator" }
  | { kind: "label"; title: string }
  | { kind: "submenu"; title: string; icon?: string; children: RawMenuNode[] };

type RawItem = Extract<RawMenuNode, { kind: "item" }>;

/**
 * SF Symbol for each lucide icon the app's menus use. An icon missing here
 * gives a text-only row, which is fine.
 */
const SF_SYMBOL_BY_LUCIDE: Record<string, string> = {
  archive: "archivebox",
  bold: "bold",
  code: "chevron.left.forwardslash.chevron.right",
  "code-xml": "chevron.left.forwardslash.chevron.right",
  "grid-3x3": "square.grid.3x3",
  hash: "number",
  italic: "italic",
  list: "list.bullet",
  "list-ordered": "list.number",
  "list-todo": "checklist",
  minus: "minus",
  move: "arrow.up.and.down.and.arrow.left.and.right",
  pause: "pause",
  play: "play",
  quote: "text.quote",
  scissors: "scissors",
  sigma: "sum",
  "spell-check": "textformat.abc.dottedunderline",
  strikethrough: "strikethrough",
  table: "tablecells",
  type: "textformat",
  "archive-restore": "arrow.uturn.backward",
  "arrow-down-to-line": "square.and.arrow.down",
  "arrow-right-left": "arrow.left.arrow.right",
  "book-plus": "text.book.closed",
  calendar: "calendar",
  clipboard: "doc.on.clipboard",
  clock: "clock",
  copy: "doc.on.doc",
  download: "square.and.arrow.down",
  eye: "eye",
  "eye-off": "eye.slash",
  "file-plus": "doc.badge.plus",
  "file-text": "doc.text",
  folder: "folder",
  "folder-input": "folder",
  "folder-plus": "folder.badge.plus",
  history: "clock.arrow.circlepath",
  image: "photo",
  info: "info.circle",
  link: "link",
  "log-out": "rectangle.portrait.and.arrow.right",
  pencil: "pencil",
  "pencil-line": "pencil",
  plus: "plus",
  search: "magnifyingglass",
  settings: "gearshape",
  share: "square.and.arrow.up",
  "share-2": "square.and.arrow.up",
  "square-pen": "square.and.pencil",
  star: "star",
  trash: "trash",
  "trash-2": "trash",
  upload: "square.and.arrow.up",
  user: "person",
  "user-plus": "person.badge.plus",
  users: "person.2",
  x: "xmark",
};

/** The SF Symbol for a lucide icon name, if we have one. */
export function sfSymbolFor(lucideName: string | undefined): string | undefined {
  return lucideName ? SF_SYMBOL_BY_LUCIDE[lucideName] : undefined;
}

function toAction(item: RawItem): NativeMenuAction {
  const action: NativeMenuAction = {
    type: "action",
    id: item.id,
    title: item.title,
  };
  if (item.subtitle) action.subtitle = item.subtitle;
  const icon = sfSymbolFor(item.icon);
  if (item.color) action.color = item.color;
  else if (icon) action.icon = icon;
  if (!item.enabled) action.enabled = false;
  if (item.destructive) action.destructive = true;
  if (item.checked) action.checked = true;
  return action;
}

/**
 * A web menu may offer a colour twice: a few favourites, then the whole set.
 * Keep each once, where the whole set has it, so the strip reads in order.
 */
function uniqueColors(dots: RawItem[]): RawItem[] {
  const last = new Map<string, number>();
  const checked = new Set<string>();
  dots.forEach((dot, index) => {
    const key = dot.color!.toLowerCase();
    last.set(key, index);
    if (dot.checked) checked.add(key);
  });
  return dots
    .filter((dot, index) => last.get(dot.color!.toLowerCase()) === index)
    .map((dot) =>
      checked.has(dot.color!.toLowerCase()) ? { ...dot, checked: true } : dot,
    );
}

/** Shape one separator-to-separator stretch of the menu. */
function buildRun(nodes: RawMenuNode[]): NativeMenuElement[] {
  const out: NativeMenuElement[] = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.kind === "submenu") {
      const children = buildSections(node.children);
      if (children.length > 0) {
        const icon = sfSymbolFor(node.icon);
        out.push({
          type: "submenu",
          title: node.title,
          ...(icon ? { icon } : {}),
          children,
        });
      }
      i += 1;
      continue;
    }
    if (node.kind !== "item") {
      i += 1;
      continue;
    }

    // A fold-out row and the choices under it: one submenu.
    if (node.expander) {
      let end = i + 1;
      while (end < nodes.length) {
        const next = nodes[end];
        if (next.kind !== "item" || next.role !== "radio") break;
        end += 1;
      }
      if (end > i + 1) {
        const icon = sfSymbolFor(node.icon);
        out.push({
          type: "submenu",
          title: node.title,
          ...(node.subtitle ? { subtitle: node.subtitle } : {}),
          ...(icon ? { icon } : {}),
          children: (nodes.slice(i + 1, end) as RawItem[]).map(toAction),
        });
        i = end;
        continue;
      }
    }

    // Colour dots next to each other: one strip.
    if (node.color) {
      let end = i + 1;
      while (end < nodes.length) {
        const next = nodes[end];
        if (next.kind !== "item" || !next.color) break;
        end += 1;
      }
      out.push({
        type: "group",
        layout: "palette",
        children: uniqueColors(nodes.slice(i, end) as RawItem[]).map(toAction),
      });
      i = end;
      continue;
    }

    // Buttons drawn side by side: one row of tiles.
    let end = i + 1;
    while (end < nodes.length) {
      const next = nodes[end];
      if (
        next.kind !== "item" ||
        next.color ||
        next.expander ||
        Math.abs(next.top - node.top) > 2
      )
        break;
      end += 1;
    }
    if (end > i + 1) {
      out.push({
        type: "group",
        layout: "row",
        children: (nodes.slice(i, end) as RawItem[]).map(toAction),
      });
      i = end;
      continue;
    }

    out.push(toAction(node));
    i += 1;
  }
  return out;
}

function buildSections(nodes: RawMenuNode[]): NativeMenuElement[] {
  // A separator or a label starts a new section; the label names it.
  const sections: { title?: string; nodes: RawMenuNode[] }[] = [{ nodes: [] }];
  for (const node of nodes) {
    if (node.kind === "separator") {
      sections.push({ nodes: [] });
    } else if (node.kind === "label") {
      sections.push({ title: node.title, nodes: [] });
    } else {
      sections[sections.length - 1].nodes.push(node);
    }
  }

  const built = sections
    .map((s) => ({ title: s.title, children: buildRun(s.nodes) }))
    .filter((s) => s.children.length > 0);

  if (built.length === 1 && !built[0].title) return built[0].children;
  return built.map((s) => ({
    type: "group" as const,
    layout: "section" as const,
    ...(s.title ? { title: s.title } : {}),
    children: s.children,
  }));
}

/** The system menu for these rows, or null when there is nothing to pick. */
export function buildNativeMenuModel(
  nodes: RawMenuNode[],
): NativeMenuElement[] | null {
  const model = buildSections(nodes);
  return model.length > 0 ? model : null;
}
