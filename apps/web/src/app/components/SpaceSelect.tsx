import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronsUpDown } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { getRememberedChoice, rememberChoice } from "@/lib/rememberedChoice";
import { useSpaces } from "../contexts/SpaceContext";
import type { ISpace } from "../api/spaces.api";

/**
 * Material's radio button: a 20px ring, green with a dot in it when chosen.
 * Drawn on Material only; the row it sits in is the real control.
 */
function RadioMark({ checked }: { checked: boolean }) {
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

interface SpaceSelectProps {
  /** The chosen space; an empty string while none is settled yet. */
  value: string | null;
  onChange: (spaceId: string) => void;
  /**
   * Remember the chosen space on this device under this key and offer it again
   * the next time a picker with the same key mounts — so someone who always
   * imports into the same space stops re-picking it. Left out, the picker shows
   * whatever the caller defaults to.
   */
  remember?: string;
  /** Defaults to every space the person is a member of. */
  spaces?: ISpace[];
  size?: "sm" | "default";
  /**
   * `list` lays every space out as a row in one curved card, the way the
   * phone's sheets pick from a short list. Defaults to the dropdown.
   */
  variant?: "select" | "list";
  /** Applied to the trigger, which is the whole visible control. */
  className?: string;
  /** Only needed where no visible label names the control. */
  "aria-label"?: string;
}

/**
 * Picks one space out of the ones a person is in. The single place that knows
 * what a space list looks like in a form — and, with `remember`, the only place
 * that decides when a past choice may stand in for the caller's default.
 */
export function SpaceSelect({
  value,
  onChange,
  remember,
  spaces: spacesProp,
  size,
  variant = "select",
  className,
  "aria-label": ariaLabel,
}: SpaceSelectProps) {
  const { t } = useTranslation();
  const { spaces: memberSpaces } = useSpaces();
  const spaces = spacesProp ?? memberSpaces;
  const restored = useRef(false);

  // Spaces arrive a tick after a dialog opens, so a remembered one is only
  // worth restoring once the list is there to vouch for it: a space that has
  // since been deleted must never outrank the caller's own default.
  useEffect(() => {
    if (!remember || restored.current || spaces.length === 0) return;
    restored.current = true;
    const stored = getRememberedChoice(
      remember,
      spaces.map((space) => space.id),
    );
    if (stored && stored !== value) onChange(stored);
  }, [remember, spaces, value, onChange]);

  const handleChange = useCallback(
    (spaceId: string) => {
      if (remember) rememberChoice(remember, spaceId);
      onChange(spaceId);
    },
    [remember, onChange],
  );

  if (variant === "list") {
    return (
      // A pick list: the row itself stays plain (a radio, not a pressed
      // button, so it takes no fill). Apple and desktop mark the choice with
      // a check at the end; Material with a radio button at the start.
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className={cn("list-card", className)}
      >
        {spaces.map((space) => (
          <button
            key={space.id}
            type="button"
            role="radio"
            className="list-row"
            aria-checked={space.id === value}
            onClick={() => handleChange(space.id)}
          >
            <RadioMark checked={space.id === value} />
            <span className="min-w-0 flex-1 truncate">
              {space.name || t("space.untitled", "Untitled space")}
            </span>
            {space.id === value && (
              <Check aria-hidden className="material:hidden" />
            )}
          </button>
        ))}
      </div>
    );
  }

  return (
    <Select value={value ?? ""} onValueChange={handleChange}>
      {/* The drawn pop-up button ends in a small up-down chevron; the shared
          trigger's own arrow is hidden in its favour. */}
      <SelectTrigger
        size={size}
        className={cn("[&>svg:last-child]:hidden", className)}
        aria-label={ariaLabel}
      >
        <SelectValue placeholder={t("space.selectSpace", "Select space")} />
        <ChevronsUpDown
          aria-hidden
          className="size-3.5! text-muted-foreground"
        />
      </SelectTrigger>
      <SelectContent>
        {spaces.map((space) => (
          <SelectItem key={space.id} value={space.id}>
            {space.name || t("space.untitled", "Untitled space")}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
