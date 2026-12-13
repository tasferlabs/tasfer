import * as React from "react"

import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        // Material: an outlined field with no fill. Its 56px height and 4px
        // corners come from the `--field-h` / `--radius-field` tokens.
        "chrome-text h-(--field-h) w-full min-w-0 rounded-(--radius-field) border border-input bg-background px-(--field-px) py-1 transition-[color,box-shadow] outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 material:border-edge material:bg-transparent material:focus-visible:border-primary material:aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Input }
