import * as Popover from "@radix-ui/react-popover";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Check,
  Table,
  X,
} from "lucide-react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TableAlign, TableInsertSide, TableShape } from "@tasfer/table";
import { cn } from "@/lib/utils";
import {
  DRAWN_MENU_PANEL_PADDING as MENU_PANEL_PADDING,
  DRAWN_MENU_ROW as MENU_ROW,
  DRAWN_MENU_ROW_ICON as MENU_ROW_ICON,
  DRAWN_MENU_SEPARATOR as MENU_SEPARATOR,
  DRAWN_POPUP_PANEL as POPUP_PANEL,
  MENU_ROW_IDLE,
} from "./menuStyles";

/** A row of the grid, lying flat, and a column of it, standing. */
const ROW_BAR =
  "M5 9h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z";
const COLUMN_BAR =
  "M10 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z";

/**
 * The row and column glyphs. "Select" is the bar alone; "add" is the bar that
 * is there now, pushed aside, with a plus on the side the new one lands. The
 * icon set has no such glyphs, so they are drawn here in its style (24px grid,
 * round strokes).
 */
const LINE_ICONS = {
  row: [ROW_BAR],
  column: [COLUMN_BAR],
  "row-above": [
    "M5 14h14a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z",
    "M12 5v6",
    "M9 8h6",
  ],
  "row-below": [
    "M5 5h14a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
    "M12 13v6",
    "M9 16h6",
  ],
  "column-before": [
    "M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
    "M5 12h6",
    "M8 9v6",
  ],
  "column-after": [
    "M6 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
    "M13 12h6",
    "M16 9v6",
  ],
};

function LineIcon({ kind }: { kind: keyof typeof LINE_ICONS }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {LINE_ICONS[kind].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

interface TableToolsProps {
  /** The grid at the caret — the source of truth for every control's state. */
  shape: TableShape;
  /** The active cell's box, in the overlay layer's coordinates. */
  anchor: { x: number; y: number; width: number; height: number };
  /** The whole grid's box, so the grip can stay over the table. */
  grid: { x: number; y: number; width: number; height: number };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsertRow: (side: TableInsertSide) => void;
  onDeleteRow: () => void;
  onInsertColumn: (side: TableInsertSide) => void;
  onDeleteColumn: () => void;
  /** Move the caret's column so it ends up at `to`. */
  onMoveColumn: (to: number) => void;
  onAlign: (align: TableAlign | null) => void;
  /** Select the caret's whole row, ready to copy, cut or format. */
  onSelectRow: () => void;
  /** Select the caret's whole column. */
  onSelectColumn: () => void;
  /** Portal target for the menu — the editor's own overlay container. */
  container?: HTMLElement | null;
}

/** One command row in the menu. */
interface TableToolsRow {
  id: string;
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
  /** Marks the alignment the column already has — rendered with a check. */
  active?: boolean;
  destructive?: boolean;
}

/**
 * The table's structural controls, reached from a grip beside the cell the
 * caret is in.
 *
 * This replaces a dialog, and the reason is the same one that shaped the
 * commands themselves: every one of them is relative to the current cell. A
 * dialog made the user leave that cell to act on it, and gave back no view of
 * what they were about to change. The grip sits on the grid, follows the caret
 * from cell to cell, and never takes focus — it and every row suppress
 * `mousedown`, so the caret stays where it is and the commands keep their
 * target.
 *
 * The commands read as a menu rather than a strip of glyphs: they are named
 * operations ("Add row above", "Align center"), and a row of unlabeled arrows
 * asked the user to decode which arrow meant which axis. So the grip opens a
 * popover menu built like the canvas context menu (named rows, a check-marked
 * state) in the look the redesign canvas draws for it, beside the grip rather
 * than over the cell. It goes away the way that menu does, too: a press
 * outside dismisses it, wherever it lands. A press on another cell still moves
 * the caret there (the menu never swallows it), so the grip is waiting in the
 * new cell, one click from the same commands.
 *
 * On a phone this surface is not rendered at all: the keyboard toolbar carries
 * the identical command set in a panel above the bar, where a thumb can reach it
 * (see the table menu in `mobileToolbar.ts`).
 */
export function TableTools({
  shape,
  anchor,
  grid,
  open,
  onOpenChange,
  onInsertRow,
  onDeleteRow,
  onInsertColumn,
  onDeleteColumn,
  onMoveColumn,
  onAlign,
  onSelectRow,
  onSelectColumn,
  container,
}: TableToolsProps) {
  const { t } = useTranslation();
  const gripRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState({ left: anchor.x, top: anchor.y });

  // Dismissal over the canvas, which Radix cannot do for us. It defers an
  // outside press to that press's `click`, and the editor's focus hack fires a
  // synthetic click on its hidden input *during* the canvas `mousedown` — which
  // Radix reads as an intercepted interaction and then skips the dismissal
  // (`handleMouseDown` closes the context menu by hand for the same reason).
  // Presses that leave the grid were closing this menu anyway, but only because
  // the host tears it down when the caret leaves the table; a press on a sibling
  // cell keeps the caret in the grid, so the menu just followed the caret to its
  // new cell instead of going away. Close it here, in the capture phase, ahead
  // of the focus hack. Nothing is prevented, so the press still lands its caret.
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (gripRef.current?.contains(target)) return;
      if (contentRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    document.addEventListener("mousedown", dismiss, true);
    return () => document.removeEventListener("mousedown", dismiss, true);
  }, [open, onOpenChange]);

  // The host renders this inside a box already positioned at the active cell, so
  // these offsets are relative to that cell, not the page.
  //
  // Sit above the cell, and stay inside the grid horizontally — beside a cell in
  // the last column the grip would otherwise hang off the table's edge.
  useLayoutEffect(() => {
    const width = gripRef.current?.offsetWidth ?? 0;
    const height = gripRef.current?.offsetHeight ?? 0;
    const GAP = 4;
    // Tucked in from the cell's edge, so it reads as that cell's handle.
    const INSET = 8;
    const gridLeft = grid.x - anchor.x;
    const gridRight = gridLeft + grid.width;
    const left = Math.min(
      Math.max(gridLeft, INSET),
      Math.max(gridLeft, gridRight - width),
    );
    // Above the cell, unless the table's top row is where the caret is and the
    // grip would leave the document — then below it, the flip a tooltip makes.
    const above = -(height + GAP);
    const room = anchor.y + above >= 0;
    setOffset({ left, top: room ? above : anchor.height + GAP });
  }, [anchor.x, anchor.y, anchor.height, grid.x, grid.width]);

  /** Never surrender the caret: the commands act on the cell it is in. */
  const hold = (event: React.MouseEvent) => event.preventDefault();

  // A command that cannot run is left out rather than greyed out — the rule the
  // canvas context menu already follows. Only the deletes can be impossible: a
  // table's last row and last column have nothing to fall back to.
  const rowCommands: TableToolsRow[] = [
    {
      id: "row-select",
      label: t("editor.table.selectRow", "Select row"),
      icon: <LineIcon kind="row" />,
      onSelect: onSelectRow,
    },
    {
      id: "row-above",
      label: t("editor.table.addRowAbove", "Add row above"),
      icon: <LineIcon kind="row-above" />,
      onSelect: () => onInsertRow("before"),
    },
    {
      id: "row-below",
      label: t("editor.table.addRowBelow", "Add row below"),
      icon: <LineIcon kind="row-below" />,
      onSelect: () => onInsertRow("after"),
    },
    ...(shape.rows > 1
      ? [
          {
            id: "row-delete",
            label: t("editor.table.removeRow", "Remove row"),
            icon: <X />,
            onSelect: onDeleteRow,
            destructive: true,
          },
        ]
      : []),
  ];

  const columnCommands: TableToolsRow[] = [
    {
      id: "column-select",
      label: t("editor.table.selectColumn", "Select column"),
      icon: <LineIcon kind="column" />,
      onSelect: onSelectColumn,
    },
    {
      id: "column-before",
      label: t("editor.table.addColumnBefore", "Add column before"),
      icon: <LineIcon kind="column-before" />,
      onSelect: () => onInsertColumn("before"),
    },
    {
      id: "column-after",
      label: t("editor.table.addColumnAfter", "Add column after"),
      icon: <LineIcon kind="column-after" />,
      onSelect: () => onInsertColumn("after"),
    },
    // A move with nowhere to go is left out the way an impossible delete is:
    // the first column cannot go left, nor the last right. The grid is laid out
    // left to right whichever way the UI reads, so these are physical sides.
    ...(shape.columnIndex > 0
      ? [
          {
            id: "column-left",
            label: t("editor.table.moveColumnLeft", "Move column left"),
            icon: <ArrowLeft />,
            onSelect: () => onMoveColumn(shape.columnIndex - 1),
          },
        ]
      : []),
    ...(shape.columnIndex < shape.columns - 1
      ? [
          {
            id: "column-right",
            label: t("editor.table.moveColumnRight", "Move column right"),
            icon: <ArrowRight />,
            onSelect: () => onMoveColumn(shape.columnIndex + 1),
          },
        ]
      : []),
    ...(shape.columns > 1
      ? [
          {
            id: "column-delete",
            label: t("editor.table.removeColumn", "Remove column"),
            icon: <X />,
            onSelect: onDeleteColumn,
            destructive: true,
          },
        ]
      : []),
  ];

  const alignCommands: TableToolsRow[] = [
    {
      id: "align-default",
      label: t("editor.table.alignDefault", "Default alignment"),
      icon: <AlignJustify />,
      onSelect: () => onAlign(null),
      active: shape.align === null,
    },
    {
      id: "align-left",
      label: t("editor.table.alignLeft", "Align left"),
      icon: <AlignLeft />,
      onSelect: () => onAlign("left"),
      active: shape.align === "left",
    },
    {
      id: "align-center",
      label: t("editor.table.alignCenter", "Align center"),
      icon: <AlignCenter />,
      onSelect: () => onAlign("center"),
      active: shape.align === "center",
    },
    {
      id: "align-right",
      label: t("editor.table.alignRight", "Align right"),
      icon: <AlignRight />,
      onSelect: () => onAlign("right"),
      active: shape.align === "right",
    },
  ];

  return (
    <div
      ref={gripRef}
      className="absolute z-10"
      style={{ left: offset.left, top: offset.top, pointerEvents: "auto" }}
    >
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        <Popover.Trigger asChild>
          <button
            type="button"
            onMouseDown={hold}
            aria-label={t("editor.table.tools", "Table tools")}
            title={t("editor.table.tools", "Table tools")}
            className={cn(
              "flex size-6 items-center justify-center rounded-(--radius-button-xs) bg-panel outline-none transition-colors [box-shadow:inset_0_0_0_1px_var(--hairline),0_4px_12px_color-mix(in_oklab,var(--float-shade)_56%,transparent)] focus-visible:ring-3 focus-visible:ring-ring",
              open
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Table
              aria-hidden="true"
              className="size-3.5 [stroke-width:var(--icon-stroke)]"
            />
          </button>
        </Popover.Trigger>
        <Popover.Portal container={container}>
          <Popover.Content
            ref={contentRef}
            className={cn(
              POPUP_PANEL,
              MENU_PANEL_PADDING,
              "z-50 flex w-56 flex-col pointer-events-auto animate-in fade-in zoom-in-95 duration-100",
            )}
            // Beside the grip, top edges level, so the menu covers neither the
            // cell being changed nor the rows above it.
            side="right"
            align="start"
            sideOffset={8}
            collisionBoundary={container}
            collisionPadding={10}
            // Focus stays on the editor's hidden input: the commands act on the
            // caret's cell, and the user keeps typing into it with the menu up.
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onMouseDown={hold}
          >
            <Rows rows={rowCommands} />
            <Separator />
            <Rows rows={columnCommands} />
            <Separator />
            <Rows rows={alignCommands} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

function Separator() {
  return <div aria-hidden className={cn(MENU_SEPARATOR, "shrink-0")} />;
}

/**
 * A group of command rows. The menu stays open after each one: these commands
 * come in runs — three rows, then align the column — and every row re-reads the
 * grid's live shape, so the check mark and the deletes follow each edit.
 */
function Rows({ rows }: { rows: TableToolsRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <button
          key={row.id}
          type="button"
          onClick={row.onSelect}
          aria-pressed={row.active}
          className={cn(
            MENU_ROW,
            "shrink-0",
            MENU_ROW_IDLE,
            // A delete is red, icon included; it lights up grey like the rest.
            row.destructive && "text-destructive",
          )}
        >
          <span
            className={cn(MENU_ROW_ICON, row.destructive && "text-destructive")}
          >
            {row.icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{row.label}</span>
          {row.active && (
            // The chosen alignment is marked by a green tick, not by colour or
            // weight on the row itself.
            <Check
              aria-hidden="true"
              strokeWidth={2.2}
              className="size-[15px] shrink-0 text-primary"
            />
          )}
        </button>
      ))}
    </>
  );
}
