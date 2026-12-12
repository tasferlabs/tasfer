import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";

import { cn } from "@/lib/utils";
import { useKeyboardMotion } from "@/app/hooks/useKeyboardInset";
import usePhoneLook from "@/app/hooks/usePhoneLook";

// Input types that do NOT raise the soft keyboard, so focusing them should not
// expand the drawer.
const NON_KEYBOARD_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "range",
  "color",
  "file",
  "image",
]);

/**
 * Whether focusing `node` raises the soft keyboard: a text-like `<input>`, a
 * `<textarea>`, or any contenteditable surface (which is how our editor takes
 * text input). Used to expand the drawer on focus, since keyboard-height
 * detection is unreliable on some platforms (e.g. iOS native posts no inset).
 */
function raisesKeyboard(node: EventTarget | null): boolean {
  const el = node as HTMLElement | null;
  if (!el || el.nodeType !== 1) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") {
    return !NON_KEYBOARD_INPUT_TYPES.has((el as HTMLInputElement).type);
  }
  return el.isContentEditable === true;
}

function Drawer({
  dirty = false,
  dismissible = true,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root> & {
  /**
   * The drawer holds input the user has typed but not committed. While set, the
   * drawer refuses every accidental dismissal — swipe-down, backdrop tap and
   * Escape — so a stray gesture cannot throw the edit away.
   *
   * Vaul implements this by swallowing *all* Radix-initiated closes, `DrawerClose`
   * included, so a dirty drawer must offer its own way out: a Cancel/Save button
   * that drives the owner's `open` state (controlled `open` still closes it).
   */
  dirty?: boolean;
}) {
  // `DrawerContent` owns keyboard-inset handling itself (see `useKeyboardInset`
  // and the `expanded`/`paddingBottom` geometry below), so vaul's built-in
  // input repositioning is redundant here — and actively harmful. Vaul's
  // `isInput` treats our canvas editor's contenteditable as a text field, then
  // (a) writes an inline `style.height`/`style.bottom` onto the drawer that
  // overrides our `h-auto` + `top`/`bottom` geometry (leaving dead space and a
  // stranded footer), and (b) applies focus/scroll transforms that fight the
  // iOS focus gesture so the soft keyboard never settles open. Disable it and
  // let our own inset logic be the single source of truth. Still overridable.
  return (
    <DrawerPrimitive.Root
      data-slot="drawer"
      repositionInputs={false}
      dismissible={dismissible && !dirty}
      {...props}
    />
  );
}

function DrawerTrigger({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        "data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 bg-scrim fixed inset-0 z-50",
        className
      )}
      {...props}
    />
  );
}

function DrawerContent({
  className,
  children,
  fit = false,
  fullScreen = false,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content> & {
  /**
   * Phone bottom drawer only: be as tall as the content, as the canvas draws
   * its sheets, instead of near full height. It still stops short of the top
   * of the screen and scrolls inside when the content is longer. Leave it off
   * for a drawer whose content has no height of its own (an editor, a list
   * that fills the sheet).
   */
  fit?: boolean;
  /**
   * Material only (the phone layout off Apple devices): cover the whole
   * screen as a full-screen dialog instead of a bottom sheet. The page colour
   * edge to edge, no round corners, no grabber. The content brings its own
   * top bar (see `SheetHeader`). It does nothing on glass or desktop. Pair it
   * with `handleOnly` on the `Drawer`, so a swipe on the content scrolls
   * instead of dragging the dialog away.
   */
  fullScreen?: boolean;
}) {
  // Mobile bottom drawer geometry, driven by the live keyboard inset:
  //   • Keyboard closed — leave a gap above the drawer (a peek of background, so
  //     it reads as a tall sheet rather than a full-screen takeover).
  //   • Keyboard open — expand to the top edge and reserve the keyboard's height
  //     as bottom padding, so content (and footers) stay above it. A `fixed`
  //     drawer does not follow the visual viewport on iOS, hence the manual
  //     reservation. The inset is 0 on desktop and iOS native (its WebView
  //     resizes), where this collapses to the plain safe-area sheet.
  const { inset: keyboardInset, timing: keyboardTiming } = useKeyboardMotion();
  const keyboardOpen = keyboardInset > 0;
  const safeTop = "var(--safe-area-inset-top, env(safe-area-inset-top, 0px))";
  const safeBottom =
    "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))";

  // Keyboard-height detection is unreliable on some platforms, so also expand
  // the moment a text input or the editor inside the drawer takes focus — the
  // keyboard is about to open and the field needs the room. `onFocus`/`onBlur`
  // bubble in React, so these fire for any focusable descendant.
  const [inputFocused, setInputFocused] = React.useState(false);
  const handleFocus = React.useCallback((event: React.FocusEvent) => {
    if (raisesKeyboard(event.target)) setInputFocused(true);
  }, []);
  const handleBlur = React.useCallback((event: React.FocusEvent) => {
    // Stay expanded if focus is moving to another text field (e.g. tabbing
    // between inputs); collapse once it leaves editable content.
    if (!raisesKeyboard(event.relatedTarget)) setInputFocused(false);
  }, []);

  // Material draws a task with a choice or a preview as a full-screen dialog.
  // The surface is swapped for another, so this reads the look; everything
  // else Material changes about the sheet is in the classes below.
  const full = usePhoneLook() === "material" && fullScreen;

  // Expand (flush to the top) when the keyboard is open OR an input is focused.
  // A full-screen dialog is always flush to the top.
  const expanded = full || keyboardOpen || inputFocused;
  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay />
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        className={cn(
          // Bottom drawers are near-full-screen on mobile so content (and any
          // text input) still has room once the soft keyboard opens, matching
          // the command palette. The top offset (`--drawer-top`) leaves a peek
          // of background when the keyboard is closed and collapses to 0 when it
          // opens; height is `auto` so the top/bottom edges define it. They
          // collapse back to a bottom sheet on `desktop:` — not `md:`, which a
          // phone in landscape also matches while having none of the room.
          //
          // This element is the drawer's geometry only and paints nothing: the
          // panel you see is the `drawer-panel` child, which floats 8px in
          // from the edges. Keeping the two apart lets vaul slide the whole
          // box off screen (no sliver left behind) and leaves the keyboard and
          // safe-area maths below exactly as they were.
          "chrome-text text-foreground flex h-full flex-col outline-none data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:top-[var(--drawer-top,0px)] data-[vaul-drawer-direction=bottom]:h-auto data-[vaul-drawer-direction=bottom]:desktop:top-auto data-[vaul-drawer-direction=bottom]:desktop:h-full data-[vaul-drawer-direction=bottom]:desktop:mt-24 data-[vaul-drawer-direction=bottom]:desktop:max-h-[90vh] data-[vaul-drawer-direction=left]:inset-y-0 data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=right]:inset-y-0 data-[vaul-drawer-direction=right]:right-0 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=top]:mb-24 data-[vaul-drawer-direction=top]:max-h-[95vh] data-[vaul-drawer-direction=left]:sm:max-w-sm data-[vaul-drawer-direction=right]:sm:max-w-sm group/drawer-content fixed z-50",
          fit &&
            "data-[vaul-drawer-direction=bottom]:mobile:top-auto data-[vaul-drawer-direction=bottom]:mobile:max-h-[calc(100dvh-var(--drawer-top,0px))]",
          // A full-screen dialog is the one case where this box paints: the
          // page colour has to reach under the status bar and to both sides.
          // A docked Material sheet has nothing under it, so the strip vaul
          // keeps below the drawer (seen when the sheet is pulled up past its
          // rest) takes the sheet's colour. `!` because vaul's own rule for
          // that strip is not in a layer.
          full
            ? "bg-background"
            : "data-[vaul-drawer-direction=bottom]:material:after:bg-panel!",
          className
        )}
        style={
          {
            // Top offset for the mobile bottom drawer (see `top-[var(--drawer-top)]`
            // above; the md+ sheet resets `top` to auto so this is ignored there).
            // Collapsed: notch + a peek. Expanded: flush to the top to reclaim it.
            "--drawer-top": expanded ? "0px" : `calc(${safeTop} + 2rem)`,
            // Clear the notch only when expanded flush to the top; otherwise the
            // top offset already sits below it.
            paddingTop: expanded ? safeTop : undefined,
            // Landscape puts the notch on a side edge, which a full-width
            // bottom drawer runs straight into. Physical sides — the insets
            // describe the device, not the writing direction.
            paddingLeft:
              "var(--safe-area-inset-left, env(safe-area-inset-left, 0px))",
            paddingRight:
              "var(--safe-area-inset-right, env(safe-area-inset-right, 0px))",
            // While the keyboard is open, reserve its height so content stays
            // above it; otherwise fall back to the safe-area inset (home
            // indicator). Either way, also clear `--keyboard-toolbar-height` —
            // the editor's mobile formatting toolbar is a global `fixed` overlay
            // that rides above the keyboard, so a footer (e.g. Save/Cancel) would
            // otherwise hide behind it. The var is 0 while the toolbar is
            // unmounted and grows live when its "more" panel opens a second row,
            // so the footer stays clear at any toolbar height. On iOS native the
            // keyboard inset is ~0 but the toolbar still overlays, hence adding
            // it in both branches.
            //
            // The safe-area part is paid inside the floating panel instead
            // (see its `paddingBottom`), so the panel itself reaches down to
            // 8px from the screen edge and only its content clears the home
            // indicator. The total reserved below the content is unchanged.
            //
            // The keyboard's own height is reserved by the spacer after the
            // panel rather than here, so it can ride the keyboard's animation:
            // vaul owns this element's `transition` (it rewrites it on every
            // drag), so a padding transition here would not survive.
            paddingBottom: "var(--keyboard-toolbar-height, 0px)",
          } as React.CSSProperties
        }
        {...props}
        onFocus={handleFocus}
        onBlur={handleBlur}
      >
        <div
          data-slot="drawer-panel"
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-hidden",
            full
              ? "[--drawer-edge:0px]"
              : // Glass and desktop: a curved panel floating 8px in from the
                // edges. Material: a bottom sheet docks to the bottom edge,
                // full width, with only its top corners round (28px, from
                // `--radius-sheet`). `--drawer-edge` is how far the panel
                // stays from the screen edge; the padding below reads it.
                "surface-float m-2 rounded-(--radius-panel) mobile:rounded-(--radius-sheet) group-data-[vaul-drawer-direction=bottom]/drawer-content:mt-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:material:m-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:material:rounded-b-none group-data-[vaul-drawer-direction=bottom]/drawer-content:material:[--drawer-edge:0px]",
          )}
          style={{
            // The panel's own bottom margin already covers that much of the
            // home-indicator inset: 8px where it floats, nothing where it is
            // docked.
            paddingBottom: keyboardOpen
              ? undefined
              : `max(0px, calc(${safeBottom} - var(--drawer-edge, 8px)))`,
            transition: keyboardTiming && `padding-bottom ${keyboardTiming}`,
          }}
        >
          {/* Grabber: 36×5 on glass, Material's 32×4 with 22px above and
              below. A full-screen dialog has none. */}
          {!full && (
            <div className="mx-auto mt-2 hidden h-[5px] w-9 shrink-0 rounded-full bg-foreground/20 group-data-[vaul-drawer-direction=bottom]/drawer-content:block material:my-[22px] material:h-1 material:w-8 material:bg-muted-foreground/50" />
          )}
          <div className="flex-1 overflow-y-auto flex flex-col">{children}</div>
        </div>
        {/* Keyboard reservation: as tall as the keyboard, growing and shrinking
            on the keyboard's own timing where the platform reports it. */}
        <div
          aria-hidden
          className="shrink-0"
          style={{
            height: keyboardInset,
            transition: keyboardTiming && `height ${keyboardTiming}`,
          }}
        />
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "gap-0.5 px-5 pt-4 pb-3 group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:gap-1 md:text-start flex flex-col",
        // Material: the grabber already leaves 22px above; text sits 24px in.
        "material:gap-1 material:px-6 material:pt-0 material:pb-2",
        className
      )}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn(
        "gap-2.5 px-4 pt-3 pb-5 mt-auto flex flex-col material:gap-2 material:px-6 material:pb-4",
        className
      )}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      // Material: titles are 22/28 (from the tokens) and regular weight.
      className={cn("chrome-title text-foreground material:font-normal", className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("chrome-text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
