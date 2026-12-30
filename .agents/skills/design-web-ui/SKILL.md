---
name: design-web-ui
description: Build or restyle Tasfer app UI so it matches the redesign canvas, including screens, dialogs, sheets, menus, banners and empty states in apps/web on desktop and phone. Use when adding a new screen or overlay, restyling an existing one, picking between a dialog, drawer or sheet, or reviewing a UI change for look and consistency.
---

# Design Tasfer web UI

The redesign canvas is the target look. It draws only some screens. This skill is how to build the rest so they look like they belong. Work from the `apps/web` root; paths below are relative to it.

## Where the design lives

- **Canvas** (maintainers only): https://claude.ai/artifact/JnLm8nWsQTG4inkKCAg463. It draws the macOS window (a page, version history, move page), 22 iPhone screens, the web app, and the site's landing, docs and download pages.
- **Design system** (maintainers only): https://claude.ai/artifact/46p1TYaz4Bkw9iz8gPBf3F. A local copy may exist at `ds-bundle/` in the repo root; it is gitignored.
- **Tokens**: `styles.css`. **Building blocks**: `src/components/ui/`. The class and token names to use are in [building-blocks.md](building-blocks.md); read it before writing any markup.

If the screen is on the canvas, match it. If it is not, find the closest drawn screen and follow the rules below. If you cannot open the links, the rules below are enough.

## The look

Curved grey panels floating on the page colour. The app's own chrome is quiet and in the system font; the document is the only thing in the editor's type. Grey does almost all the work, and green is rare.

## Rules

**Colour**

- Use tokens by name (`bg-background`, `text-muted-foreground`, `var(--primary)`). Do not add new hex values.
- Panels, hover and selection are the text colour mixed faintly into the background: about 5% for a panel, 6% for hover, 10% for the selected row.
- Green (`--primary`) is for the main action of a screen, the caret and focus ring, a "synced" dot, today's date, and the two cases below. Never as decoration or as a generic accent.
- In a calendar or date picker, today is a green number with nothing behind it, and the selected day is a grey circle (`--selected`). Today when selected is the green number on the grey circle.
- Row icons: on phone, the icon at the start of a list row is green, and so is a check mark at its end. On desktop, row icons are grey (`--muted-foreground`). The shared `list-row` does this by itself, so do not set an icon colour on a row. A chevron at the end of a row is always faint grey.
- Menu icons on phone are the text colour. In the small menu above the keyboard (block type) they are green. On desktop, menu icons are grey.
- Avatars that show initials are tinted: the initials in the person's colour on a faint wash of it, or in green when the person has no colour (`avatar-tint`).
- Secondary text, and idle icons outside rows (toolbar and icon buttons), use `--muted-foreground`.
- Red (`--destructive`) is only for actions that delete or cannot be undone. A destructive row is red on phone and desktop, icon included.
- Each space and page has its own colour dot. A page with no colour uses grey, not green.

**Shape**

- Panels are more curved than the controls inside them.
- Desktop: controls and rows 7–8px, sidebar and drawers 18px, dialogs 20px.
- Phone: list cards 26px, bottom sheets 38px, menus 24px, buttons fully round.
- Edges are a 1px inset hairline, not a drop shadow. Only things that float above the page (dialogs, sheets, menus, phone buttons) get a shadow.
- If a building block in `src/components/ui/` has the wrong shape, fix the building block once. Do not override it screen by screen.

**Type**

- Chrome uses the system font: 13px on desktop, 17px on phone. Small labels are 11–12px on desktop and 13px on phone.
- The document, and any preview of it, uses the editor's type: IBM Plex Sans 16px on a 26px line.
- Use weight, not size, to show what matters: 500 for the selected row, 600 for titles.
- Numbers that line up (times, dates, counts) use tabular figures.

**Desktop sizes**

- Sidebar and list rows are 30px tall, with 16px icons and an 8px gap.
- Icon buttons are 28px. Text buttons are 30px tall.
- The document column is at most 720px wide and centred.
- Below about 760px of window width the sidebar goes away.
- In a browser tab there are no window buttons, and the profile sits at the top of the sidebar.

**Phone sizes**

- Nothing you tap is smaller than 44px.
- Top and bottom controls are round or pill-shaped buttons that float over the content. They are solid, with a hairline and a soft shadow: no blur and no see-through fill. The content fades out under them.
- Every list sits inside one curved card. Rows are at least 52px tall, with a hairline between rows that starts after the icon.
- Bottom sheets float 8px in from the screen edges and have a grabber on top.
- The main button in a sheet is a 50px pill, full width.

## Two phone looks

The phone layout is drawn two ways, picked once at startup from the device (`<html data-look>`, `src/lib/platformLook.ts`):

- **Apple**, on Apple devices: the phone rules above. We do not imitate Liquid Glass, because CSS cannot match it and it would ignore older iOS versions and people's transparency settings.
- **Material**, everywhere else: real Material 3, not the Apple screens with another fill.

Material in short:

- Bars dock to the screen edges and are opaque. The top bar is 64px, back is an arrow, the title sits at the start (22/28 regular), actions are bare icon buttons, and the overflow is three vertical dots.
- Home has a search bar at the top with the account avatar in it. The main action of a screen is a FAB in the bottom end corner. A page has a docked bottom bar with the FAB in it.
- Lists are tonal tiles 2px apart with grey 24px icons, no rules between rows and no chevrons. Section labels are 14/20 medium grey.
- Menus are plain lists that drop from their trigger: 48px rows, leading icons, no dimmed screen.
- Bottom sheets dock to the bottom edge with 28px top corners. A task with a choice or a preview is a full-screen dialog with its action as a text button in the bar.
- Single choice is radio buttons, on/off is the Material switch, segmented buttons share one outline, text fields are outlined.
- Nothing is see-through or blurred, on any layout. The same holds for the Apple look's controls.

Build one component tree for both looks. The shared classes and building blocks redraw themselves; use the `apple-phone:` and `material:` variants for the rest, and `usePhoneLook()` only where a control moves or is swapped. The canvas draws 23 screens in each look.

## Which building block to use

| Need | Desktop | Phone |
| --- | --- | --- |
| A short task or a yes/no (rename, move page, confirm) | `Dialog`, centred, about 440px wide | `Drawer` from the bottom |
| Browse with a preview (version history) | Curved sheet from the trailing edge | Bottom sheet |
| A sheet that stays open over content you can still use, or that has an editor inside | Side panel | `BottomSheet` (`ui/bottom-sheet`) |
| A list of actions | `DropdownMenu` | `Drawer`, as `PageSettings` does |
| A hint or a nudge | `NudgeCard` or a banner | Same |

- Switch between the desktop and phone version with `useMobileLayout()`, the way `RenameDialog` does. Do not test the window width yourself.
- Dialog buttons go bottom right: cancel first, main action last and in green.
- One main action per screen or overlay.
- Reuse before you build: check `src/app/components/` for an existing dialog, banner or empty state of the same kind.
- Icons come from `lucide-react`, drawn as strokes, never emoji.
- Use real `<button>` and `<a>` elements, and give icon-only buttons an `aria-label`.
- Use start/end spacing (`ms-`, `pe-`, `text-start`), not left/right.

## Before finishing

- Check light and dark.
- Check desktop, a narrow window, and phone.
- Check that keyboard focus is visible on every control.
- Run user-facing text through the `localize-web-ui` skill.
- Take screenshots with the `run-web` skill. DOM automation cannot see canvas-drawn text.
- If you had to invent a pattern the canvas does not show, say so in your reply so it can be drawn.
