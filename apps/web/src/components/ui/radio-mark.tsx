import { cn } from "@/lib/utils";

/**
 * Material's radio button: a 20px ring, green with a dot in it when chosen.
 * Drawn on Material only; the row it sits in is the real control.
 */
export function RadioMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mx-0.5 hidden size-5 shrink-0 place-items-center rounded-full border-2 material:grid",
        checked ? "border-primary" : "border-muted-foreground",
      )}
    >
      {checked && <span className="size-2.5 rounded-full bg-primary" />}
    </span>
  );
}
