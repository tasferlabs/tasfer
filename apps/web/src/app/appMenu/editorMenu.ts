/**
 * What the Mac menu bar can do to the open page's text: the state that greys
 * out and ticks its items, and the commands behind them.
 *
 * The slash menu, the right-click menu and the keyboard toolbar offer the same
 * actions; this is their menu-bar counterpart.
 */

import { INDENT_LIST_ITEM, OUTDENT_LIST_ITEM } from "@tasfer/editor";
import { canHaveFormats } from "@tasfer/editor/internal";
import {
  linkFromSelection,
  openLinkMenuForSelection,
  type AppEditor,
} from "@/editorSchema";
import {
  selectionSpansTableCells,
  tableContextForCaret,
} from "@/editor/tableContext";

/** The block types the Format submenu turns the caret's line into. */
export const FORMAT_BLOCK_TYPES = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "bullet_list",
  "numbered_list",
  "todo_list",
  "quote",
] as const;

/** The blocks the Insert menu adds. */
export const INSERT_BLOCK_TYPES = [
  "image",
  "table",
  "math",
  "code",
  "line",
] as const;

export type FormatBlockType = (typeof FORMAT_BLOCK_TYPES)[number];
export type InsertBlockType = (typeof INSERT_BLOCK_TYPES)[number];

/** The inline marks the Format submenu toggles, by schema name. */
export const FORMAT_MARKS = [
  "strong",
  "emphasis",
  "strike",
  "code",
  "math",
] as const;

export type FormatMark = (typeof FORMAT_MARKS)[number];

export interface EditorMenuState {
  /** Whether text is selected, so there is something to copy. */
  readonly hasSelection: boolean;
  /** Whether the page can be changed. The rest is only offered when it can. */
  readonly editable: boolean;
  /** The marks that can be toggled here. */
  readonly availableMarks: readonly FormatMark[];
  /** The marks that are on at the caret or across the selection. */
  readonly activeMarks: readonly FormatMark[];
  readonly canLink: boolean;
  /** Whether the caret's block is text that can become another kind of text. */
  readonly canChangeBlock: boolean;
  /** The caret's block type; headings carry their level ("heading2"). */
  readonly blockType: string | null;
  readonly inList: boolean;
}

/**
 * Read the menu state off an editor, or `null` when the menu should offer
 * nothing: the editor is not focused, so the person is typing somewhere else,
 * or a popover over the page holds it.
 */
export function readEditorMenuState(editor: AppEditor): EditorMenuState | null {
  const state = editor.state;
  if (!state.isFocused || state.mode === "suspended") return null;

  // The engine hands headings out as "heading" plus a level, which its types
  // do not say.
  const block: {
    type: string;
    attrs?: Record<string, unknown>;
  } | null = editor.query.block();
  const blockType =
    block?.type === "heading"
      ? `heading${Number(block.attrs?.level)}`
      : (block?.type ?? null);
  const inTable = tableContextForCaret(editor) !== null;
  const inMath = state.activeMarks.has("math") || blockType === "math";
  // A table block carries no marks itself, but its cells hold ordinary text
  // that does. Nothing inside a formula takes another mark.
  const formats =
    blockType !== null && (canHaveFormats(blockType) || inTable) && !inMath;

  const availableMarks: FormatMark[] = formats
    ? ["strong", "emphasis", "strike", "code"]
    : [];
  // A formula is one piece of text, so not over a selection across cells.
  if (
    (formats && !selectionSpansTableCells(editor)) ||
    state.activeMarks.has("math")
  ) {
    availableMarks.push("math");
  }

  return {
    hasSelection: !state.selection.empty || editor.query.selectedText() !== "",
    editable: !state.isReadonlyBase,
    availableMarks,
    activeMarks: FORMAT_MARKS.filter((mark) => state.activeMarks.has(mark)),
    canLink:
      editor.query.marks("selection").some((mark) => mark.name === "link") ||
      (formats && linkFromSelection(editor) !== null),
    canChangeBlock: FORMAT_BLOCK_TYPES.some((type) => type === blockType),
    blockType,
    inList:
      blockType === "bullet_list" ||
      blockType === "numbered_list" ||
      blockType === "todo_list",
  };
}

/** Toggle a mark over the selection, or for the next text typed. */
export function toggleMark(editor: AppEditor, mark: FormatMark): void {
  editor.change((c) => c.setMark(mark));
}

/** Turn the caret's line into another kind of text. */
export function formatBlock(editor: AppEditor, type: FormatBlockType): void {
  // Picking the ticked one again would change nothing but still take up an
  // undo step.
  if (readEditorMenuState(editor)?.blockType === type) return;
  editor.change((c) => c.setBlock({ type }));
}

export function indentList(editor: AppEditor): void {
  editor.dispatch(INDENT_LIST_ITEM);
}

export function outdentList(editor: AppEditor): void {
  editor.dispatch(OUTDENT_LIST_ITEM);
}

/** Edit the link at the selection, or make one from the selected text. */
export function editLink(editor: AppEditor): void {
  const caret = editor.view.coordsAtPos("caret");
  openLinkMenuForSelection(
    editor,
    caret?.x ?? 0,
    caret ? caret.y + caret.height : 0,
  );
}

/**
 * Add a block at the caret. An empty line becomes the block, the way the slash
 * menu makes one. A line with text in it is left alone and the block goes
 * under it: turning that line into an image or a divider would delete its text.
 */
export function insertBlock(editor: AppEditor, type: InsertBlockType): void {
  const here = editor.query.block();
  if (!here) return;
  const reuse = here.type === "paragraph" && here.text === "";
  editor.change((c) => {
    if (!reuse) {
      const id = `b-${c.identities.nextId()}`;
      c.insertBlock(
        { type: "paragraph", id },
        { block: here.id, side: "after" },
      );
      c.select({ block: id, offset: 0 });
    }
    c.setBlock({ type });
  });
}
