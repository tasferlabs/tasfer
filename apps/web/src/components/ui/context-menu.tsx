import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";
import { type NativeAnchor } from "@/native/nativeUi";
import { mergeRefs, useNativeMenu } from "@/native/useNativeMenu";

// Where the finger or pointer last went down on the trigger: the point a
// system-drawn menu opens at (see useNativeMenu). Unused on the web.
const PressPointContext = React.createContext<React.RefObject<NativeAnchor | null> | null>(
  null,
);

function ContextMenu({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  const point = React.useRef<NativeAnchor | null>(null);
  return (
    <PressPointContext.Provider value={point}>
      <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
    </PressPointContext.Provider>
  );
}

function ContextMenuTrigger({
  onPointerDown,
  onContextMenu,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  const point = React.useContext(PressPointContext);
  const remember = (e: { clientX: number; clientY: number }) => {
    if (point) point.current = { x: e.clientX, y: e.clientY, width: 1, height: 1 };
  };
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      onPointerDown={(event) => {
        remember(event);
        onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        remember(event);
        onContextMenu?.(event);
      }}
      {...props}
    />
  );
}

// Radix's context menu has no `open` prop to set, so a menu the system drew is
// closed the way a person would: Escape.
function pressEscape(content: HTMLElement) {
  content.ownerDocument.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

// Material (the phone layout off Apple devices): the same plain menu as
// `DropdownMenu`: 8px above and below the rows, 12px side padding, grey 24px
// icons, rules with 8px margins.
function ContextMenuContent({
  className,
  onEscapeKeyDown,
  onPointerDown,
  onPointerUp,
  onMouseDown,
  onMouseUp,
  onClick,
  onTouchStart,
  onTouchEnd,
  onContextMenu,
  ref,
  style,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  // In the iOS app the system draws this menu: the content mounts hidden and
  // is only read. Everywhere else `hidden` is false and nothing changes.
  const point = React.useContext(PressPointContext);
  const native = useNativeMenu(() => point?.current ?? null, pressEscape);
  const contentRef = React.useMemo(
    () => mergeRefs(ref, native.ref),
    [ref, native.ref],
  );
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        ref={contentRef}
        style={
          native.hidden
            ? { ...style, visibility: "hidden", pointerEvents: "none" }
            : style
        }
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event);
          event.stopPropagation();
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event);
          event.stopPropagation();
        }}
        onMouseDown={(event) => {
          onMouseDown?.(event);
          event.stopPropagation();
        }}
        onMouseUp={(event) => {
          onMouseUp?.(event);
          event.stopPropagation();
        }}
        onClick={(event) => {
          onClick?.(event);
          event.stopPropagation();
        }}
        onTouchStart={(event) => {
          onTouchStart?.(event);
          event.stopPropagation();
        }}
        onTouchEnd={(event) => {
          onTouchEnd?.(event);
          event.stopPropagation();
        }}
        onContextMenu={(event) => {
          onContextMenu?.(event);
          event.stopPropagation();
        }}
        className={cn(
          "data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 surface-popup chrome-text text-popover-foreground z-50 min-w-40 overflow-hidden rounded-(--radius-popup) p-1 mobile:p-0 material:py-2 duration-100",
          className,
        )}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuItem({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  variant?: "default" | "destructive";
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-variant={variant}
      className={cn(
        "focus:bg-hover data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive not-data-[variant=destructive]:*:[svg]:text-muted-foreground relative flex min-h-(--menu-row-h) cursor-default items-center gap-2 rounded-(--radius-control-sm) px-2 py-1 mobile:gap-3 mobile:rounded-none mobile:px-4 material:px-3 outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 mobile:[&_svg]:size-5 material:[&_svg]:size-6 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn("bg-hairline -mx-1 my-1 h-px mobile:mx-0 mobile:my-0 material:my-2", className)}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
};
