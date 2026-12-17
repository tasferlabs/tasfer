import * as React from "react"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { hasNativeMenus } from "@/native/nativeUi"
import { anchorOf, mergeRefs, useNativeMenu } from "@/native/useNativeMenu"

// Material (the phone layout off Apple devices): a plain menu. The surface
// (`surface-popup`, 16px corners) and the 48px rows come from the shared
// tokens; the classes here add the 8px padding above and below, 12px side
// padding, grey 24px icons 12px from the label, rules with 8px margins, and
// the check of a checked row in the icon's place at the start.

// The menu's open state, for the parts that open or close it themselves: the
// trigger (a finger opens it on the tap, see DropdownMenuTrigger) and the
// content where the system draws the menu (see useNativeMenu).
const MenuStateContext = React.createContext<{
  open: boolean
  setOpen: (open: boolean) => void
} | null>(null)

function DropdownMenu({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [inner, setInner] = React.useState(defaultOpen ?? false)
  const controlled = openProp !== undefined
  const open = controlled ? openProp : inner
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!controlled) setInner(next)
      onOpenChange?.(next)
    },
    [controlled, onOpenChange]
  )
  const state = React.useMemo(() => ({ open, setOpen }), [open, setOpen])
  return (
    <MenuStateContext.Provider value={state}>
      <DropdownMenuPrimitive.Root
        data-slot="dropdown-menu"
        {...props}
        open={open}
        onOpenChange={setOpen}
      />
    </MenuStateContext.Provider>
  )
}

// Where the menu hangs from: Radix labels the content with its trigger.
function triggerAnchor(content: HTMLElement) {
  const id = content.getAttribute("aria-labelledby")
  const trigger = id ? content.ownerDocument.getElementById(id) : null
  return trigger ? anchorOf(trigger) : null
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
  )
}

// Radix opens a menu the moment it is pressed. With a finger that is too
// early: a swipe that starts on the trigger would open the menu instead of
// scrolling. So a finger opens it on the tap, which the browser only reports
// when the touch did not become a scroll. (Radix's Select does the same.) A
// mouse still opens it on the press, and the keyboard is untouched.
function DropdownMenuTrigger({
  onPointerDown,
  onClick,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const menu = React.useContext(MenuStateContext)
  const touchedRef = React.useRef(false)
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
      onPointerDown={(e) => {
        onPointerDown?.(e)
        touchedRef.current = e.pointerType === "touch" || e.pointerType === "pen"
        // Radix skips its own opening when the press is already handled.
        if (touchedRef.current) e.preventDefault()
      }}
      onClick={(e) => {
        onClick?.(e)
        if (!touchedRef.current) return
        touchedRef.current = false
        if (!props.disabled) menu?.setOpen(!menu.open)
      }}
    />
  )
}

function DropdownMenuContent({
  className,
  align = "start",
  sideOffset = 4,
  onEscapeKeyDown,
  ref,
  style,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  // In the iOS app the system draws this menu: the content mounts hidden and
  // is only read. Everywhere else `hidden` is false and nothing changes.
  const menu = React.useContext(MenuStateContext)
  const native = useNativeMenu(triggerAnchor, () => menu?.setOpen(false))
  const contentRef = React.useMemo(
    () => mergeRefs(ref, native.ref),
    [ref, native.ref]
  )
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        ref={contentRef}
        style={
          native.hidden
            ? { ...style, visibility: "hidden", pointerEvents: "none" }
            : style
        }
        sideOffset={sideOffset}
        align={align}
        // Escape dismisses only this layer; see the layered-surface contract
        // in components/ui/popover.tsx.
        onEscapeKeyDown={(e) => {
          onEscapeKeyDown?.(e)
          e.stopPropagation()
        }}
        className={cn("data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 surface-popup chrome-text text-popover-foreground min-w-32 mobile:min-w-[220px] rounded-(--radius-popup) p-1 mobile:p-0 material:py-2 duration-100 z-50 max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto data-[state=closed]:overflow-hidden", className )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "focus:bg-hover data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:*:[svg]:text-destructive desktop:not-data-[variant=destructive]:*:[svg]:text-muted-foreground material:not-data-[variant=destructive]:*:[svg]:text-muted-foreground gap-2 rounded-(--radius-control-sm) px-2 min-h-(--menu-row-h) py-1 mobile:gap-3 mobile:rounded-none mobile:px-4 material:px-3 [&_svg:not([class*='size-'])]:size-4 mobile:[&_svg:not([class*='size-'])]:size-5 material:[&_svg:not([class*='size-'])]:size-6 group/dropdown-menu-item relative flex cursor-default items-center outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:ps-8 mobile:data-[inset]:ps-12 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "focus:bg-hover gap-2 rounded-(--radius-control-sm) min-h-(--menu-row-h) py-1 pe-8 ps-2 mobile:gap-3 mobile:rounded-none mobile:pe-12 mobile:ps-4 material:pe-3 material:ps-12 [&_svg:not([class*='size-'])]:size-4 mobile:[&_svg:not([class*='size-'])]:size-5 material:[&_svg:not([class*='size-'])]:size-6 relative flex cursor-default items-center outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className
      )}
      checked={checked}
      {...props}
    >
      <span
        className="pointer-events-none absolute end-2 mobile:end-4 material:start-3 material:end-auto flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon
          />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "focus:bg-hover gap-2 rounded-(--radius-control-sm) min-h-(--menu-row-h) py-1 pe-8 ps-2 mobile:gap-3 mobile:rounded-none mobile:pe-12 mobile:ps-4 material:pe-3 material:ps-12 [&_svg:not([class*='size-'])]:size-4 mobile:[&_svg:not([class*='size-'])]:size-5 material:[&_svg:not([class*='size-'])]:size-6 relative flex cursor-default items-center outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        className="pointer-events-none absolute end-2 mobile:end-4 material:start-3 material:end-auto flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon
          />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn("chrome-text-xs text-muted-foreground px-2 py-1.5 mobile:px-4 font-semibold data-[inset]:ps-8 material:px-3 material:py-2 material:[font-size:var(--chrome-size-sm)] material:[line-height:var(--chrome-leading-sm)] material:font-medium material:data-[inset]:ps-12", className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("bg-hairline -mx-1 my-1 h-px mobile:mx-0 mobile:my-0 material:my-2", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn("chrome-text-sm text-muted-foreground ms-auto tabular-nums", className)}
      {...props}
    />
  )
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "focus:bg-hover data-open:bg-selected *:[svg]:text-muted-foreground gap-2 rounded-(--radius-control-sm) px-2 min-h-(--menu-row-h) py-1 mobile:gap-3 mobile:rounded-none mobile:px-4 material:px-3 [&_svg:not([class*='size-'])]:size-4 mobile:[&_svg:not([class*='size-'])]:size-5 material:[&_svg:not([class*='size-'])]:size-6 flex cursor-default items-center outline-hidden select-none data-[inset]:ps-8 mobile:data-[inset]:ps-12 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ms-auto" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.SubContent
      data-slot="dropdown-menu-sub-content"
      // The system menu needs the sub-menu's rows before it is opened.
      forceMount={hasNativeMenus() ? true : undefined}
      className={cn("data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 surface-popup chrome-text text-popover-foreground min-w-[96px] rounded-(--radius-popup) p-1 mobile:p-0 material:py-2 duration-100 z-50 origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden", className )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
