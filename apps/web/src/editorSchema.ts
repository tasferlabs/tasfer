import {
  canRepositionImage,
  CodeMark,
  type ContentSelection,
  type Editor,
  EmphasisMark,
  ImageNode,
  isRepositioning,
  LineNode,
  LinkMark,
  ListNode,
  type MarkOverlayCtx,
  type MarkStyle,
  type MarkStyleCtx,
  QuoteNode,
  type NodeActivateCtx,
  type NodeActivation,
  type NodeRegionCtx,
  type MountedEditor,
  Schema,
  type SchemaDefinitionOf,
  StrikeMark,
  StrongMark,
  type TasferEditor,
  TextNode,
} from "@tasfer/editor";
import type { NodeOverlay } from "@tasfer/editor/internal";
import { CODE_LANGUAGE_OVERLAY, CodeNode } from "@tasfer/code";
import {
  mathContentSelectionKind,
  mathInputRules,
  mathPasteRule,
  MathMark,
  MathNode,
} from "@tasfer/math";
import {
  createTableInputRule,
  TableNode,
  tableContentSelectionKind,
} from "@tasfer/table";
import { appDataSchema } from "./appDataSchema";
import { getPlatform } from "@/platform";

/**
 * The app's image node: this device stores images by content hash (not as a
 * loadable URL), so the block's `url` is a content-addressed reference. The
 * engine never resolves assets itself — we override `resolveUrl` to map that
 * reference to a loadable blob URL via the platform asset store. Resolution is
 * lazy (called at image-load time) and per-instance (no module global).
 */
class TasferImageNode extends ImageNode {
  protected override resolveUrl(url: string): Promise<string> {
    return getPlatform().assets.getUrl(url);
  }

  // A placeholder image (no URL yet) opens the upload popover on click; an image
  // that already has a URL falls through to the engine's default (select block).
  override activate(c: NodeActivateCtx): NodeActivation | null {
    const block = c.block;
    if (block.type !== "image" || block.url) return null;
    return { key: "image-upload" };
  }

  /**
   * Declare the image upload/edit popover as a host overlay slot whenever the
   * active menu targets this block. The engine collects this through
   * `editor.host.collectOverlays()` and stays framework-free; the web app maps the
   * `"image-upload"` key to the React `ImageUploadPopover` (see `NODE_OVERLAYS`
   * in MountedEditor). The anchor is the canvas/container-space point the menu
   * was opened at; the upload status rides along as the overlay payload.
   */
  override overlays(c: NodeRegionCtx): readonly NodeOverlay[] {
    const { state } = c;
    const block = c.block;
    const menu = state.ui.activeMenu;
    const result: NodeOverlay[] = [];

    const menuOpen =
      menu.type === "overlay" &&
      menu.key === "image-upload" &&
      menu.blockId === c.block.id;

    // Upload/edit popover (drawer on mobile) when the menu targets this block.
    if (menuOpen) {
      const uploadStatus =
        (
          state.ui.nodeViewState[block.id] as
            { uploadStatus?: "uploading" | "error" } | undefined
        )?.uploadStatus ?? "idle";
      result.push({
        key: "image-upload",
        blockId: c.block.id,
        rect: { x: menu.x, y: menu.y },
        data: { uploadStatus },
      });
    }

    // Hover chrome (download / edit / reposition buttons) over a non-placeholder
    // image while it's hovered, while its upload menu is open, or while it is in
    // reposition mode — landed on the image box.
    //
    // Suppressed while a resize drag is in progress (the engine records the
    // active handle in this block's transient view-state).
    //
    // Reposition mode PINS the chrome: once the block is in it, hover no longer
    // gates anything. Hover-out would otherwise strand the user mid-task with no
    // Done or Cancel to reach for — and the pointer necessarily leaves the image
    // during a pan that drags past its edge.
    const isResizing = !!(
      state.ui.nodeViewState[block.id] as
        { resizeHandle?: "left" | "right" | "bottom" } | undefined
    )?.resizeHandle;
    const repositioning = isRepositioning(state, block.id);
    const hovered =
      state.ui.imageHover?.blockIndex === c.blockIndex && !isResizing;

    if (
      block.type === "image" &&
      block.url &&
      (hovered || menuOpen || repositioning)
    ) {
      const box = this.displayBox(c);
      result.push({
        key: "image-hover",
        blockId: c.block.id,
        rect: box,
        // The reposition affordance is offered only when the crop actually has
        // room to move; the engine owns that test since it holds the decoded
        // image. `blockIndex` rides along because the mode's actions are
        // addressed by index, which the React overlay cannot derive itself.
        data: {
          repositioning,
          canReposition: canRepositionImage(block, box.width, box.height),
          blockIndex: c.blockIndex,
        },
      });
    }

    return result;
  }
}

/**
 * Open the image upload/edit popover declared by {@link TasferImageNode}. The
 * typed opener lives next to the overlay's owner; it builds the opaque
 * opaque payload and hands it to the editor's generic `openOverlay`. The anchor
 * `(x, y)` is in canvas/container space (the overlay shifts it into viewport
 * space — see `ImageUploadOverlay`). Used by the host toolbar / edit-button path;
 * a placeholder image opens the same overlay via {@link TasferImageNode.activate}.
 */
export function openImageUploadMenu(
  editor: AppEditor,
  blockId: string,
  x: number,
  y: number,
): void {
  editor.host.openOverlay({ key: "image-upload", blockId, x, y });
}

/**
 * The app's link mark: the built-in {@link LinkMark} rendering, plus the link
 * hover tooltip and the link edit/create popover (drawer on mobile), declared as
 * host overlay slots. The tooltip rides the engine's `linkHover` hover state; the
 * editor rides the generic `"link-edit"` overlay. The web app maps the
 * `"link-tooltip"` / `"link-edit"` keys to the React components (`NODE_OVERLAYS`).
 */
class TasferLinkMark extends LinkMark {
  /** A link keeps the colour of the text around it; only its underline is tinted. */
  override style({ styles }: MarkStyleCtx): MarkStyle {
    const link = styles.textFormats.link;
    return {
      underline: { color: link.color, thickness: link.underlineThickness },
    };
  }

  override overlays(c: MarkOverlayCtx): readonly NodeOverlay[] {
    const menu = c.state.ui.activeMenu;
    // The edit popover must take precedence over the hover tooltip. Opening the
    // popover does not synchronously clear linkHover, so checking hover first
    // leaves the tooltip mounted until the pointer moves again.
    if (menu.type === "overlay" && menu.key === "link-edit") {
      return [
        {
          key: "link-edit",
          blockId: menu.blockId,
          rect: { x: menu.x, y: menu.y },
          data: menu.data,
        },
      ];
    }

    const { linkHover } = c.state.ui;
    if (linkHover) {
      const blockId =
        c.state.document.page.blocks[linkHover.position.blockIndex]?.id ?? "";
      return [
        {
          key: "link-tooltip",
          blockId,
          rect: { x: linkHover.x, y: linkHover.y },
          data: {
            url: linkHover.url,
            text: linkHover.text,
            startIndex: linkHover.startIndex,
            endIndex: linkHover.endIndex,
            content: linkHover.content,
          },
        },
      ];
    }
    return [];
  }
}

/** Host payload carried by the `"link-edit"` overlay (the engine treats it as
 * opaque `data`; the opener writes it and the React popover reads it). */
export interface LinkEditOverlayData {
  blockId: string;
  startIndex: number;
  endIndex: number;
  url: string;
  text: string;
  selectedText?: string;
  /**
   * The link's range when it lives in text inside a block's structured content
   * (a table cell) — then the target of every write instead of the flat
   * `startIndex`/`endIndex`, and stable across concurrent edits.
   */
  content?: ContentSelection;
}

/**
 * The link the popover would create from the live selection, or `null` when
 * the selection cannot become one: a caret, an image, or a range across
 * several table cells. Covers a flat text range and a range inside one cell.
 */
export function linkFromSelection(
  editor: AppEditor,
): Omit<LinkEditOverlayData, "url" | "text"> | null {
  const content = editor.state.contentSelection;
  if (content) {
    const { anchor, focus } = content;
    if (
      anchor.kind !== "text" ||
      focus.kind !== "text" ||
      anchor.nodeId !== focus.nodeId ||
      anchor.field !== focus.field ||
      editor.query.textFields(focus.blockId).length === 0
    ) {
      return null;
    }
    const selectedText = editor.query.selectedText();
    if (!selectedText) return null;
    return {
      blockId: focus.blockId,
      startIndex: 0,
      endIndex: 0,
      selectedText,
      content: { anchor, focus },
    };
  }

  const range = editor.state.selection.range;
  if (!range || typeof range !== "object" || !("from" in range)) return null;
  const { from, to } = range;
  if (
    typeof from !== "object" ||
    "side" in from ||
    typeof to !== "object" ||
    "side" in to
  ) {
    return null;
  }
  const block = editor.query.block(from);
  if (!block || block.type === "image") return null;
  const startIndex = from.offset ?? 0;
  const endIndex = to.offset ?? 0;
  if (startIndex === endIndex && from.block === to.block) return null;
  return {
    blockId: block.id,
    startIndex,
    endIndex,
    selectedText: block.text.substring(startIndex, endIndex),
  };
}

/**
 * Open the link edit/create popover declared by {@link TasferLinkMark}. Pass
 * empty `url`/`text` with `selectedText` to create a new link from a selection.
 * Co-located with the overlay's owner; builds the opaque payload and hands it to
 * the editor's generic `openOverlay`. The anchor `(x, y)` is in canvas/container
 * space (the overlay shifts it into viewport space).
 */
export function openLinkEditMenu(
  editor: AppEditor,
  args: LinkEditOverlayData & { x: number; y: number },
): void {
  const { x, y, blockId, ...data } = args;
  editor.host.openOverlay({
    key: "link-edit",
    blockId,
    x,
    y,
    data: { blockId, ...data },
  });
}

/**
 * Open the link popover for the live selection: edit (or clear) the link the
 * selection touches when there is one, otherwise create one from the selected
 * text. Reads the whole selection, not just the caret, so a range that ends
 * exactly on a link's last character still finds it. Returns `false` when there
 * is neither a link nor text to wrap.
 */
export function openLinkMenuForSelection(
  editor: AppEditor,
  x: number,
  y: number,
): boolean {
  const link = editor.query.marks("selection").find((m) => m.name === "link");
  if (link) {
    openLinkEditMenu(editor, {
      blockId: link.block,
      startIndex: link.from,
      endIndex: link.to,
      url: (link.attrs.url as string | undefined) ?? "",
      text: link.text,
      content: link.content,
      x,
      y,
    });
    return true;
  }
  const target = linkFromSelection(editor);
  if (!target) return false;
  openLinkEditMenu(editor, { ...target, url: "", text: "", x, y });
  return true;
}

/**
 * The app's code node: the built-in {@link CodeNode} plus a menu-driven `open`
 * flag on its {@link CODE_LANGUAGE_OVERLAY} slot. The engine node emits that slot for
 * every visible code block (the language chip is always available); this override
 * additionally marks it open whenever the active menu targets this block, so the
 * language picker can be opened as a drawer/sheet from the mobile keyboard
 * toolbar — not only via the chip's own tap. The flag rides the descriptor's
 * `data`, so toggling it re-renders the React overlay (see `CodeLanguageOverlay`
 * in MountedEditor).
 */
class TasferCodeNode extends CodeNode {
  override overlays(c: NodeRegionCtx): readonly NodeOverlay[] {
    const base = super.overlays(c);
    if (base.length === 0) return base;
    const menu = c.state.ui.activeMenu;
    return base.map((o) =>
      o.key === CODE_LANGUAGE_OVERLAY
        ? {
            ...o,
            // Merge, don't replace: the engine slot already carries `readonly`,
            // and dropping it here would re-arm the picker in a readonly doc.
            data: {
              ...(o.data as object | undefined),
              open:
                menu.type === "overlay" &&
                menu.key === CODE_LANGUAGE_OVERLAY &&
                menu.blockId === o.blockId,
            },
          }
        : o,
    );
  }
}

/**
 * Open the language-picker drawer declared by {@link TasferCodeNode}. Co-located
 * with the overlay's owner; hands the block off to the editor's generic
 * `openOverlay`. The picker is a bottom sheet on mobile, so the `(x, y)` anchor
 * is unused — pass `(0, 0)`. Used by the host keyboard toolbar's "code language"
 * button.
 */
export function openCodeLanguageMenu(editor: AppEditor, blockId: string): void {
  editor.host.openOverlay({ key: CODE_LANGUAGE_OVERLAY, blockId, x: 0, y: 0 });
}

/**
 * The block + inline-mark set this app supports.
 *
 * Declared explicitly here instead of relying on the engine's built-in
 * `baseSchema` default, so the host owns its schema: adding a custom block type
 * (`defineNode`) or mark (`defineMark`) — or dropping one the app doesn't want —
 * is a one-line edit in this file. It mirrors the built-in set, except the image
 * node is our hash-resolving {@link TasferImageNode}.
 *
 * The CRDT + serialization half is the app-owned `appDataSchema`: core data
 * plus the math and table data facets, each carried by the spec that owns it.
 * The interactive schema adds math's tree input and paste rules, the table's
 * cell-input rule (with markdown shortcuts turned on), both clipboard selection serializers (math's needs the tex
 * layout engine, and neither is any use to a worker, which never holds a
 * selection), and the matching rendering node/mark view list. Reducers and workers do not need those authoring facets
 * to replay the resulting structured operations.
 */
export const appSchema = new Schema(
  appDataSchema
    .extend({
      structuredKinds: [mathContentSelectionKind, tableContentSelectionKind],
    })
    .withFeatures({
      // Cells opt into the inline markdown shortcuts: typing `**bold**` in a
      // cell formats it the way it does in a paragraph, and Backspace right
      // after takes the wrap back so the literal syntax stays typable. The
      // table package leaves this off by default (a grid of shell snippets
      // would not want it); this app is a Markdown editor, so it does.
      inputRules: [
        ...mathInputRules,
        createTableInputRule({ markdownShortcuts: true }),
      ],
      pasteRules: [mathPasteRule],
    }),
  [
    new LineNode(),
    new TasferImageNode(),
    new MathNode(),
    new QuoteNode(),
    new TextNode(),
    new ListNode(),
    new TasferCodeNode(),
    new TableNode(),
  ],
  [
    new StrongMark(),
    new EmphasisMark(),
    new StrikeMark(),
    new CodeMark(),
    new TasferLinkMark(),
    new MathMark(),
  ],
);

/** Public editor types specialized to the feature set this app installed. */
export type AppSchemaDefinition = SchemaDefinitionOf<typeof appSchema>;
export type AppEditor = Editor<AppSchemaDefinition>;
/** The editor with the `doc` it shows, as a mounted page hands it out. */
export type AppTasferEditor = TasferEditor<AppSchemaDefinition>;
export type AppMountedEditor = MountedEditor<AppSchemaDefinition>;
