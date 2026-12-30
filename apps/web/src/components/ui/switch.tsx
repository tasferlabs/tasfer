import * as React from "react"
import * as SwitchPrimitive from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"
import { triggerHaptic } from "@/platform/bridge"
import { touchPressKind } from "./press"

function Switch({
  className,
  size = "default",
  onCheckedChange,
  onPointerDown,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  // Whether the last press on this switch came from a finger. A phone's own
  // switch gives a light tick when it flips; a mouse or keyboard gets none.
  const touchedRef = React.useRef(false)

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        // A pill with a white knob, as the phone draws it: 51×31 on phone,
        // scaled down to 36×22 on desktop. Green only while on. The `after`
        // box widens the tap target past the pill.
        "data-[state=checked]:bg-primary data-[state=unchecked]:bg-foreground/15 focus-visible:ring-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 shrink-0 rounded-full p-0.5 focus-visible:ring-[3px] aria-invalid:ring-[3px] data-[size=default]:h-[22px] data-[size=default]:w-9 data-[size=default]:mobile:h-[31px] data-[size=default]:mobile:w-[51px] data-[size=sm]:h-[18px] data-[size=sm]:w-[30px] data-[size=sm]:mobile:h-6 data-[size=sm]:mobile:w-10 peer group/switch relative inline-flex touch-manipulation items-center transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 mobile:after:-inset-y-2.5 cursor-pointer data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        // Material: a 52×32 track (40×24 for `sm`). Off, it is outlined with
        // a small grey knob; on, it is green with a larger knob.
        "material:p-1 data-[size=default]:material:h-8 data-[size=default]:material:w-[52px] data-[size=sm]:material:p-[3px] material:data-[state=unchecked]:bg-surface-high material:data-[state=unchecked]:shadow-[inset_0_0_0_2px_var(--muted-foreground)]",
        className
      )}
      {...props}
      onCheckedChange={(checked) => {
        if (touchedRef.current) triggerHaptic("light")
        onCheckedChange?.(checked)
      }}
      onPointerDown={(event) => {
        touchedRef.current = touchPressKind(event.pointerType) !== null
        onPointerDown?.(event)
      }}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        // The knob travels the track's inner width minus its own: `--travel`
        // is set per size below (track − knob − 4px of padding).
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-[0_2px_4px_oklch(0_0_0/0.25)] ring-0 transition-transform group-data-[size=default]/switch:size-[18px] group-data-[size=default]/switch:[--travel:14px] group-data-[size=default]/switch:mobile:size-[27px] group-data-[size=default]/switch:mobile:[--travel:20px] group-data-[size=sm]/switch:size-[14px] group-data-[size=sm]/switch:[--travel:12px] group-data-[size=sm]/switch:mobile:size-5 group-data-[size=sm]/switch:mobile:[--travel:16px] data-[state=unchecked]:translate-x-0 data-[state=checked]:ltr:translate-x-(--travel) data-[state=checked]:rtl:-translate-x-(--travel)",
          // Material: the knob is flat, grows when on (16px to 24px, or 12px
          // to 18px for `sm`) and sits 4px further in while off.
          "material:shadow-none material:transition-[translate,width,height,margin,background-color] material:data-[state=unchecked]:ms-1 material:data-[state=unchecked]:bg-muted-foreground material:data-[state=checked]:bg-primary-foreground group-data-[size=default]/switch:material:data-[state=unchecked]:size-4 group-data-[size=default]/switch:material:data-[state=checked]:size-6 group-data-[size=default]/switch:material:[--travel:20px] group-data-[size=sm]/switch:material:data-[state=unchecked]:ms-[3px] group-data-[size=sm]/switch:material:data-[state=unchecked]:size-3 group-data-[size=sm]/switch:material:data-[state=checked]:size-[18px] group-data-[size=sm]/switch:material:[--travel:16px]",
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
