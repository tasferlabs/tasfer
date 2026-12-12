// Class strings shared by the editor's own floating surfaces (context menu,
// slash menu, math menu, table tools, link and image popovers). These are
// hand-built on Radix Popover rather than `ui/dropdown-menu`, because they must
// not take focus from the editor's hidden input, so they repeat the shared
// menu's look here: the panel colour with a hairline and a soft drop, 12px
// corners (24px on phone), and 30px rows (46px on phone).

/** The floating panel of a menu or popover. Add padding, width and z-index. */
export const POPUP_PANEL =
  "surface-popup chrome-text text-popover-foreground rounded-(--radius-popup) select-none outline-hidden";

/** Padding for a panel that holds `MENU_ROW`s. Phone rows run edge to edge. */
export const MENU_PANEL_PADDING = "p-1 mobile:p-0";

/** One row of a menu. Pair with `MENU_ROW_IDLE` or `MENU_ROW_ACTIVE`. */
export const MENU_ROW =
  "flex w-full min-h-(--menu-row-h) items-center gap-2 px-2 py-1 text-start rounded-(--radius-control-sm) outline-hidden transition-colors mobile:gap-3 mobile:rounded-none mobile:px-4";

/** A row at rest: lights up under the pointer and while held. */
export const MENU_ROW_IDLE = "hover:bg-hover active:bg-pressed";

/** The row the keyboard, pointer or a drag is on. */
export const MENU_ROW_ACTIVE = "bg-hover";

/** A row that cannot be used. */
export const MENU_ROW_DISABLED = "opacity-50 cursor-not-allowed";

/** The icon slot at the start of a row: 16px, 20px on phone, in grey. */
export const MENU_ROW_ICON =
  "flex size-4 shrink-0 items-center justify-center text-muted-foreground mobile:size-5 [&>svg]:size-full";

/** A small heading above a group of rows. */
export const MENU_LABEL =
  "chrome-text-xs px-2 py-1.5 font-semibold text-muted-foreground mobile:px-4";

// ── Popups drawn on the redesign canvas ────────────────────────────────────
// The link popover, the table tools and the math menu follow their drawings:
// the panel colour with a hairline and a deep drop, 14px corners, 6px of
// padding, and 26px rows with 15px icons. Phone keeps the shared look above.
// Only those three use these; the other menus keep the constants above.

export const DRAWN_POPUP_PANEL =
  "chrome-text bg-panel text-popover-foreground rounded-[14px] [box-shadow:inset_0_0_0_1px_var(--hairline),0_18px_44px_color-mix(in_oklab,var(--float-shade)_89%,transparent)] mobile:rounded-(--radius-popup) mobile:[box-shadow:var(--shadow-popup)] select-none outline-hidden";

export const DRAWN_MENU_PANEL_PADDING = "p-1.5 mobile:p-0";

export const DRAWN_MENU_ROW =
  "flex w-full min-h-[26px] items-center gap-2 px-2 py-0.5 text-start rounded-(--radius-control-sm) outline-hidden transition-colors mobile:min-h-(--menu-row-h) mobile:gap-3 mobile:rounded-none mobile:px-4 mobile:py-1";

/**
 * A taller row that leads with a tile (the math menu's preview): 9px corners
 * and a 10px gap. Set the height where it is used.
 */
export const DRAWN_MENU_TILE_ROW =
  "flex w-full shrink-0 items-center gap-2.5 px-2 text-start rounded-[9px] outline-hidden transition-colors mobile:gap-3 mobile:rounded-none mobile:px-4";

/**
 * The icon slot at the start of a row: 15px, 20px on phone, in grey, drawn at
 * the lighter line weight the shared menus give their icons.
 */
export const DRAWN_MENU_ROW_ICON =
  "flex size-[15px] shrink-0 items-center justify-center text-muted-foreground mobile:size-5 [&>svg]:size-full [&>svg]:[stroke-width:var(--icon-stroke)]";

/** The rule between groups of rows: inset on desktop, edge to edge on phone. */
export const DRAWN_MENU_SEPARATOR =
  "mx-1 my-[5px] h-px bg-hairline mobile:mx-0 mobile:my-1";
