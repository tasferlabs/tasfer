"use client"

import * as React from "react"
import { Popover } from "radix-ui"
import { Command } from "cmdk"

import { invariant } from "@shared/invariant"
import { cn } from "@/lib/utils"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

// ── Context ──

interface ComboboxContextValue {
  items: string[]
  value: string | null
  onValueChange: (value: string | null) => void
  open: boolean
  setOpen: (open: boolean) => void
  search: string
  setSearch: (search: string) => void
  disabled?: boolean
}

const ComboboxContext = React.createContext<ComboboxContextValue | null>(null)

function useComboboxContext() {
  const ctx = React.useContext(ComboboxContext)
  invariant(ctx, "Combobox components must be used within <Combobox>")
  return ctx
}

// ── Root ──

function Combobox({
  items,
  value,
  onValueChange,
  disabled,
  modal = true,
  children,
}: {
  items: string[]
  value: string | null
  onValueChange: (value: string | null) => void
  disabled?: boolean
  /**
   * Modal by default, per the layered-surface contract in
   * components/ui/popover.tsx. Pass `false` for a dropdown anchored over the
   * editor canvas, where the dismissing press has to reach the canvas and land
   * its caret rather than being swallowed by an inert backdrop; the effect
   * below then dismisses by hand, because Radix cannot.
   */
  modal?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState("")

  // Reset search when closing
  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      if (!nextOpen) setSearch("")
    },
    [],
  )

  // Outside-press dismissal for the non-modal case, which Radix cannot do for
  // us over the canvas: it defers an outside press to that press's `click`, and
  // the editor's focus hack fires a synthetic click on its hidden input *during*
  // the canvas `mousedown` — which Radix reads as an intercepted interaction and
  // then skips the dismissal. (`handleMouseDown` closes the context menu by hand
  // for the same reason, and TableTools carries the same effect.) Close in the
  // capture phase, ahead of that hack; nothing is prevented, so the press still
  // lands its caret. The modal case keeps Radix's own dismissal untouched.
  React.useEffect(() => {
    if (modal || !open) return
    const dismiss = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      // The trigger is left to Radix so a press on it toggles rather than
      // closing and immediately reopening.
      if (
        target.closest(
          '[data-slot="combobox-trigger"],[data-slot="combobox-content"]',
        )
      ) {
        return
      }
      handleOpenChange(false)
    }
    document.addEventListener("mousedown", dismiss, true)
    return () => document.removeEventListener("mousedown", dismiss, true)
  }, [modal, open, handleOpenChange])

  const ctx = React.useMemo<ComboboxContextValue>(
    () => ({ items, value, onValueChange, open, setOpen: handleOpenChange, search, setSearch, disabled }),
    [items, value, onValueChange, open, handleOpenChange, search, disabled],
  )

  return (
    <ComboboxContext.Provider value={ctx}>
      <Popover.Root modal={modal} open={open} onOpenChange={handleOpenChange}>
        {children}
      </Popover.Root>
    </ComboboxContext.Provider>
  )
}

// ── Input (trigger + search) ──

function ComboboxInput({
  className,
  placeholder,
  disabled: disabledProp,
  showTrigger = true,
  "aria-label": ariaLabel,
  // ..._props
}: React.ComponentProps<"input"> & {
  showTrigger?: boolean
  showClear?: boolean
}) {
  const ctx = useComboboxContext()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const isDisabled = disabledProp ?? ctx.disabled

  return (
    <Popover.Trigger asChild disabled={isDisabled}>
      <div
        data-slot="combobox-trigger"
        aria-label={ariaLabel}
        className={cn(
          "chrome-text flex h-(--field-h) w-full items-center rounded-(--radius-field) border border-input bg-background px-(--field-px) transition-[color,box-shadow]",
          "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring",
          // Material: an outlined field with no fill, like `Input`.
          "material:border-edge material:bg-transparent material:focus-within:border-primary",
          isDisabled && "pointer-events-none opacity-50",
          className,
        )}
        onClick={() => {
          if (!isDisabled) {
            ctx.setOpen(true)
            // Focus input after popover opens
            setTimeout(() => inputRef.current?.focus(), 0)
          }
        }}
      >
        <span className="flex-1 truncate">
          {ctx.value || <span className="text-muted-foreground">{placeholder}</span>}
        </span>
        {showTrigger && (
          <ChevronDownIcon className="ms-1 size-4 shrink-0 text-muted-foreground" />
        )}
      </div>
    </Popover.Trigger>
  )
}

// ── Content (popover dropdown) ──

function ComboboxContent({
  className,
  children,
  ...props
}: {
  className?: string
  children: React.ReactNode
}) {
  const ctx = useComboboxContext()
  const { t } = useTranslation()

  return (
    <Popover.Portal>
      <Popover.Content
        data-slot="combobox-content"
        align="start"
        sideOffset={6}
        className={cn(
          "surface-popup chrome-text z-50 w-(--radix-popover-trigger-width) overflow-hidden rounded-(--radius-popup) text-popover-foreground",
          "animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2",
          className,
        )}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Escape dismisses only this layer; see the layered-surface contract
        // in components/ui/popover.tsx.
        onEscapeKeyDown={(e) => {
          e.stopPropagation()
          ctx.setOpen(false)
        }}
        {...props}
      >
        <Command shouldFilter={true}>
          <Command.Input
            value={ctx.search}
            onValueChange={ctx.setSearch}
            className="chrome-text h-9 w-full border-b border-hairline bg-transparent px-3 outline-none placeholder:text-muted-foreground mobile:h-12 mobile:px-4 material:h-14 material:px-3"
            placeholder={t("editor.search", "Search...")}
          />
          {children}
        </Command>
      </Popover.Content>
    </Popover.Portal>
  )
}

// ── List ──

function ComboboxList({
  className,
  children,
}: {
  className?: string
  children: ((item: string) => React.ReactNode) | React.ReactNode
}) {
  const ctx = useComboboxContext()
  const { t } = useTranslation()

  return (
    <Command.List
      data-slot="combobox-list"
      className={cn(
        // Material: 8px above and below the rows, as in a menu.
        "no-scrollbar max-h-72 overflow-y-auto overscroll-contain p-1 material:px-0 material:py-2",
        className,
      )}
    >
      <Command.Empty className="flex w-full justify-center py-2 text-center text-muted-foreground">
        {t("common.noResults", "No results")}
      </Command.Empty>
      {typeof children === "function"
        ? ctx.items.map((item) => (children as (item: string) => React.ReactNode)(item))
        : children}
    </Command.List>
  )
}

// ── Item ──

function ComboboxItem({
  className,
  children,
  value,
  ...props
}: {
  className?: string
  children: React.ReactNode
  value: string
}) {
  const ctx = useComboboxContext()
  const isSelected = ctx.value === value

  return (
    <Command.Item
      data-slot="combobox-item"
      value={value}
      onSelect={() => {
        ctx.onValueChange(value)
        ctx.setOpen(false)
      }}
      className={cn(
        // Material: a square 48px menu row, the check 24px at its end.
        "relative flex min-h-(--menu-row-h) w-full cursor-default items-center gap-2 rounded-(--radius-control-sm) py-1 pe-8 ps-2 outline-hidden select-none mobile:rounded-[20px] mobile:ps-3 mobile:pe-10 material:gap-3 material:rounded-none material:pe-12 material:[&_svg:not([class*='size-'])]:size-6",
        "data-[selected=true]:bg-hover",
        "data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      {isSelected && (
        <span className="pointer-events-none absolute end-2 flex size-4 items-center justify-center material:end-3 material:size-6">
          <CheckIcon className="pointer-events-none size-4 material:size-6" />
        </span>
      )}
    </Command.Item>
  )
}

// ── Unused but exported for API compatibility ──

function ComboboxGroup({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <Command.Group data-slot="combobox-group" className={cn(className)} {...props}>
      {children}
    </Command.Group>
  )
}

function ComboboxLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="combobox-label"
      className={cn("chrome-text-xs px-2 py-1.5 font-semibold text-muted-foreground mobile:px-3 material:py-2 material:[font-size:var(--chrome-size-sm)] material:[line-height:var(--chrome-leading-sm)] material:font-medium", className)}
      {...props}
    />
  )
}

function ComboboxEmpty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Command.Empty
      data-slot="combobox-empty"
      className={cn(
        "flex w-full justify-center py-2 text-center text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}

function ComboboxSeparator({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <Command.Separator
      data-slot="combobox-separator"
      className={cn("-mx-1 my-1 h-px bg-hairline material:mx-0 material:my-2", className)}
      {...props}
    />
  )
}

function ComboboxCollection({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

function ComboboxValue(props: React.ComponentProps<"span">) {
  return <span {...props} />
}

function ComboboxTrigger(props: React.ComponentProps<"button">) {
  return <button {...props} />
}

function ComboboxChips({ className, children, ...props }: React.ComponentProps<"div">) {
  return <div className={className} {...props}>{children}</div>
}

function ComboboxChip({ className, children, ...props }: React.ComponentProps<"div">) {
  return <div className={className} {...props}>{children}</div>
}

function ComboboxChipsInput(props: React.ComponentProps<"input">) {
  return <input {...props} />
}

function ComboboxClear(props: React.ComponentProps<"button">) {
  return <button {...props} />
}

function useComboboxAnchor() {
  return React.useRef<HTMLDivElement | null>(null)
}

export {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxCollection,
  ComboboxEmpty,
  ComboboxSeparator,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxTrigger,
  ComboboxValue,
  ComboboxClear,
  useComboboxAnchor,
}
