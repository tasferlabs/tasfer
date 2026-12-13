# Shared styles cheat sheet

The shared layer lives in `apps/web/styles.css` and `apps/web/src/components/ui/`. Use these names instead of inventing new ones.

## Variants

- `mobile:` is the phone layout, the exact query `useMobileLayout()` uses. `desktop:` is the opposite.
- `apple-phone:` and `material:` are the phone layout on that look only (Apple devices, everything else). `apple:` is an Apple device on any layout, for the few dimmed backdrops that blur the page behind them.
- In a CSS module write `:global([data-look="material"]) .yourClass` inside the phone media query.
- `usePhoneLook()` returns `"apple"`, `"material"` or `null` on desktop. Use it only to move or swap a control.
- In a dev build `?look=material` or `?look=apple` forces a look; `?look=auto` clears it.

## Colour utilities (`bg-*`, `border-*`, `text-*`)

- `bg-panel`: panel surface.
- `bg-hover`: row or icon button under the pointer.
- `bg-selected`: the selected row.
- `bg-pressed`: held-down fill, and the quiet fill of secondary phone buttons.
- `border-hairline` / `bg-hairline`: the 1px edge and the rule between rows.
- `bg-bar`: the solid grey fill of floating phone buttons (prefer `surface-bar`, which adds the edge and shadow). Never see-through or blurred.
- `bg-scrim`: dim behind dialogs and sheets. `bg-scrim-soft`: lighter, for a sheet over content you can still use.

## Material surfaces

Defined for every look; only the Material look paints with them.

- `bg-tile`: a list tile, a sheet, a bottom app bar.
- `bg-surface-high`: one step up: a menu, the search bar.
- `border-edge` / `bg-edge`: the outline of a text field or a segmented button.
- `bg-tonal` with `text-on-tonal`: the FAB, a tonal button, the chosen segment, the selected tile.
- `text-accent-text`: green that reads as text (a text button, the chosen tab).
- `shadow-raised-1`, `-2`, `-3`: a raised surface, a menu, a FAB or sheet.

On Material the existing tokens change by themselves: chrome type 16/24, 14/20, 12/16 and a 22/28 regular title; cards 20px, sheets 28px, menus 16px, fields 4px; controls 48px, fields 56px, menu rows 48px.

On Material the shared classes redraw themselves: `bar-button` is a bare 48px icon button, `surface-bar` is opaque, `list-card` and `list-row` are tonal tiles (plain rows inside a sheet), `surface-popup` is the menu surface and `surface-float` the sheet surface.

## Radius utilities (`rounded-*`)

- `rounded-control` 8px, `rounded-control-sm` 7px: desktop controls and rows.
- `rounded-panel` 18px: desktop sidebar, side sheets, cards.
- `rounded-dialog` 20px: desktop dialogs.
- `rounded-card` 26px: phone list cards.
- `rounded-sheet` 38px: phone bottom sheets.
- `rounded-menu` 24px: phone menus.
- `rounded-popup`: menus and popovers, 12px desktop and 24px phone.
- `rounded-field`: text fields, 8px desktop and 22px phone.
- When overriding a building block's radius, write `rounded-(--radius-panel)`, not `rounded-panel`; only the first form replaces the block's own radius.

## Shadows

- `shadow-edge`: inset hairline only.
- `shadow-popup`: hairline plus a soft drop.
- `shadow-float`: hairline plus the big drop.
- `shadow-bar`: the floating button's edge and soft drop.

## Type

- `font-chrome`: the system font. `<body>` already uses it at 13px desktop / 17px phone, so unsized chrome text is right by default.
- `chrome-text` 13/17px, `chrome-text-sm` 12/15px, `chrome-text-xs` 11/13px, `chrome-title` 15/17px semibold. They switch by themselves on phone.
- `font-sans` does nothing useful; use `font-chrome` or drop it.

## Surfaces

- `surface-panel`: panel fill and hairline, no shadow.
- `surface-well`: page colour and hairline, for a field or preview inside a panel.
- `surface-float`: panel, hairline and big shadow (dialog, sheet, drawer).
- `surface-popup`: panel, hairline and soft shadow (menu, popover, tooltip).
- `surface-bar`: a floating phone control's solid fill, edge and soft drop. No blur.

## Sizes that change on phone

- `--control-h` 30/44px, `--control-h-sm` 28/36, `--control-h-xs` 24/28, `--control-h-lg` 36/50, `--control-px` 14/20.
- `--field-h` 32/44, `--field-px` 10/16, `--menu-row-h` 30/46.
- `--radius-button`, `--radius-button-sm`, `--radius-button-xs`: 8/7/6px desktop, fully round on phone.
- Use as `h-(--control-h)`, `size-(--control-h)`, `rounded-(--radius-button)`.

## Recipes

- Desktop panel: `surface-panel rounded-panel` (add `overflow-hidden` if rows touch the edge).
- Phone list card: `list-card` with `list-row` children. The rows may be direct children or each wrapped in an `<li>` (put `list-card` on the `<ul>`); the hairline between rows works both ways, so do not draw your own.
- List row: `list-row` on a `<button>` or `<a>`. Mark the current one with `aria-current`, `aria-selected="true"`, `aria-pressed="true"` or `data-selected`. On phone add `data-icon` when the row starts with an icon, so the divider starts after it.
- Row icons: an `<svg>` directly inside a `list-row` is grey and 16px on desktop, green and 22px on phone. Do not add a colour class to it. A row with `text-destructive` gets a red icon. Give a trailing chevron its own faint grey (`text-muted-foreground/60`, usually by wrapping it in a `<span>`).
- The phone's main action (new page, new event, insert): `bar-button fab`. Apple keeps the round bar button; Material draws the FAB.
- Floating phone button: `bar-button` (44px round); for a pill with text add `w-auto px-4`. Its icon is 22px by default, also when the button is a shared `Button`; do not add `size-[22px]`. An icon with its own `size-*` class, or sized by the screen's own stylesheet, keeps that size.
- Initials avatar: `avatar-tint` on the round mark, plus your own size and font size. Set `--avatar-color` inline for a person who has a colour; without it the mark is green.
- Device count badge: `DeviceCountBadge` (`.device-count-badge`). Its number is drawn in the page colour (`--background`), which reads on the green default and on a person's colour in both themes; set `--badge-color` through the `color` prop, never a text colour.
- Page colour dots: `ColorSwatchGrid` from `src/app/components/ColorPicker.tsx` is the grid alone, for a menu or sheet; `ColorPicker` is the same grid behind a trigger.

## Building-block notes

- `Button`: `default` is the only green one. `secondary` is the grey fill for cancel. `ghost` also lights up on `aria-pressed`. `size="lg"` is the 50px full-width sheet pill on phone.
- On phone, standalone taps use `default`, `icon` or `lg`. The `sm` and `xs` sizes are under 44px there.
- A `Button` given an explicit `h-8` or `size-7` keeps that size on phone too. Remove the override unless it is deliberate.
- `Badge` default is green. Use `secondary` unless it marks a main action.
- `DropdownMenuItem` icons are grey on desktop and the text colour on phone. A phone menu is at least 220px wide, so short labels do not wrap under a 44px trigger.
- `DialogContent`: 440px wide by default, start-aligned header.
- `DrawerContent`: `className` lands on an invisible outer box. Size it there; never set background or radius there.
- `BottomSheet`: `className` lands on the visible panel.
- On Material the blocks redraw themselves: `Drawer` and `BottomSheet` dock to the bottom edge, `Button` `default` is filled, `secondary` is tonal, `outline` is outlined and text-sized `ghost` / `link` are text buttons, `Switch` is the Material switch, `Tabs` is segmented buttons, fields are outlined, menus are plain lists.
- `data-buttons="text"` on a container turns the `Button`s inside it into text buttons on Material. `DialogFooter`, `AlertDialogFooter` and `SheetButtons` already set it.
- `<TabsList variant="underline">`: underlined tabs on Material; the default look elsewhere.
- `DrawerContent fullScreen` (with `handleOnly` on `Drawer`): a full-screen dialog on Material.
- `PhoneSheet` / `ResponsiveDialog` (`src/app/components/PageDialogShell.tsx`): on Material a fitted sheet has the title at the start and its action as a text button at the end; a `tall` one, or `fullScreen`, is a full-screen dialog with the action in the bar.
- `SheetHeader` (same file): the header of a hand-built drawer. Apple draws the round close button, centred title and action pill; Material draws its own. Do not write that header by hand.
- `DateTimePicker` takes an optional leading `icon` for its row.
- A block's own `material:` class beats a caller's plain class; override it with a `material:`-prefixed class.
- Sheets, drawers, menus and dialogs are the panel colour. Do not paint `bg-background` inside them, except with `surface-well`.
