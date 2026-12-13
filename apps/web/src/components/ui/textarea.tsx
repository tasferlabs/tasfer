import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        // Material: an outlined field with no fill, 56px for a single line.
        "chrome-text flex field-sizing-content min-h-16 w-full rounded-(--radius-field) border border-input bg-background px-(--field-px) py-2 mobile:py-3 transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 material:py-4 material:border-edge material:bg-transparent material:focus-visible:border-primary material:aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
