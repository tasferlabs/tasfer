import { useState } from "react";
import { useTranslation } from "react-i18next";
import useResponsive from "@/app/hooks/useResponsive";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Plus } from "lucide-react";
import clsx from "clsx";

const PRESET_COLORS = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#EAB308",
  "#84CC16",
  "#22C55E",
  "#14B8A6",
  "#06B6D4",
  "#3B82F6",
  "#6366F1",
  "#8B5CF6",
  "#A855F7",
  "#D946EF",
  "#EC4899",
  "#F43F5E",
];

interface ColorPickerProps {
  color: string | null | undefined;
  onChange: (color: string | null) => void;
}

// The ring the chosen dot wears on Material. There a menu and a sheet are
// two different tonal steps, so the gap between dot and ring is left open
// (an outline 2px off the dot) instead of painted in the panel colour.
const materialRing =
  "material:aria-pressed:shadow-none material:aria-pressed:outline-2 material:aria-pressed:outline-offset-2 material:aria-pressed:outline-current material:aria-pressed:outline-solid";

// Round dots, as the page menus draw them. The chosen one wears a ring of
// its own colour, set off from the dot by a gap of the panel colour.
const swatch = `aspect-square w-full cursor-pointer rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring aria-pressed:shadow-[0_0_0_2px_var(--panel),0_0_0_4px_currentColor] ${materialRing}`;

/**
 * The grid of page colour dots on its own, for a menu or sheet that already
 * has a place for it. `ColorPicker` wraps the same grid in a trigger.
 */
export function ColorSwatchGrid({ color, onChange }: ColorPickerProps) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t("common.color", "Color")}
      className="grid w-full max-w-sm grid-cols-8 gap-2.5 p-1 mobile:gap-3"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        // No colour is grey, never green.
        className={clsx(swatch, "bg-current text-(--page-color-default)")}
        aria-pressed={!color}
        onClick={() => onChange(null)}
        aria-label={t("editor.defaultColor", "Default color")}
      />
      {PRESET_COLORS.map((hex) => (
        <button
          key={hex}
          type="button"
          className={clsx(swatch, "bg-current")}
          aria-pressed={color?.toUpperCase() === hex.toUpperCase()}
          style={{ color: hex }}
          onClick={() => onChange(hex)}
          aria-label={t("editor.selectColor", "Select color {{color}}", {
            color: hex,
          })}
        />
      ))}
    </div>
  );
}

/** The few colours the short row offers before "more": one of each family. */
const ROW_COLORS = ["#EF4444", "#F59E0B", "#22C55E", "#3B82F6", "#A855F7"];

// A 26px dot of the short row. The chosen one wears the same ring as the
// grid's. On phone the dot keeps its drawn size and the tap area grows around
// it to 44px (48px on Material).
const rowDot = `relative size-[26px] shrink-0 cursor-pointer rounded-full bg-current outline-none after:absolute after:-inset-[9px] material:after:-inset-[11px] focus-visible:ring-3 focus-visible:ring-ring aria-pressed:shadow-[0_0_0_2px_var(--panel),0_0_0_4px_currentColor] ${materialRing}`;

/**
 * Page colours as one short row for a menu: no colour, five colours, and a
 * round "more" button that opens the whole grid under the row.
 */
export function ColorSwatchRow({ color, onChange }: ColorPickerProps) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const current = color?.toUpperCase();
  // A colour picked from the full grid takes the last dot, so the row always
  // shows what the page has.
  const dots =
    current && !ROW_COLORS.includes(current)
      ? [...ROW_COLORS.slice(0, -1), current]
      : ROW_COLORS;

  return (
    <div className="flex flex-col" onClick={(e) => e.stopPropagation()}>
      <div
        role="group"
        aria-label={t("common.color", "Color")}
        className="flex items-center justify-between px-4 py-3"
      >
        <button
          type="button"
          className={clsx(rowDot, "text-(--page-color-default)")}
          aria-pressed={!color}
          onClick={() => onChange(null)}
          aria-label={t("editor.defaultColor", "Default color")}
        />
        {dots.map((hex) => (
          <button
            key={hex}
            type="button"
            className={rowDot}
            aria-pressed={current === hex}
            style={{ color: hex }}
            onClick={() => onChange(hex)}
            aria-label={t("editor.selectColor", "Select color {{color}}", {
              color: hex,
            })}
          />
        ))}
        <button
          type="button"
          className="relative grid size-[26px] shrink-0 cursor-pointer place-items-center rounded-full bg-pressed text-foreground outline-none after:absolute after:-inset-[9px] material:after:-inset-[11px] hover:bg-selected focus-visible:ring-3 focus-visible:ring-ring aria-expanded:bg-selected material:aria-expanded:bg-tonal material:aria-expanded:text-on-tonal"
          aria-expanded={showAll}
          aria-label={t("editor.chooseColor", "Choose color")}
          onClick={() => setShowAll((v) => !v)}
        >
          <Plus aria-hidden className="size-3.5" />
        </button>
      </div>
      {showAll && (
        <div className="px-3 pb-3">
          <ColorSwatchGrid color={color} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

export function ColorPicker({ color, onChange }: ColorPickerProps) {
  const { t } = useTranslation();
  const isCoarse = useResponsive("(pointer: coarse)");
  const [open, setOpen] = useState(false);

  // Picking a colour keeps the picker open; clearing it closes.
  const grid = (
    <ColorSwatchGrid
      color={color}
      onChange={(next) => {
        onChange(next);
        if (next === null) setOpen(false);
      }}
    />
  );

  const trigger = (
    <button
      type="button"
      className="color-picker-trigger"
      aria-label={t("editor.pickColor", "Pick color")}
      onClick={(e) => e.stopPropagation()}
    >
      <span
        className="color-picker-blob"
        style={{
          backgroundColor: color || "var(--page-color-default)",
          opacity: color ? 1 : 0.3,
        }}
      />
    </button>
  );

  if (isCoarse) {
    return (
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent>
          {/* Apple centres the title; Material sets it at the start, with
              the dots 24px in from the sheet's edges like it. */}
          <DrawerHeader className="items-center material:items-start">
            <DrawerTitle>{t("editor.chooseColor", "Choose color")}</DrawerTitle>
          </DrawerHeader>
          <div className="flex justify-center px-4 pb-6 material:px-5">
            {grid}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 max-w-full p-3"
        collisionPadding={8}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {grid}
      </PopoverContent>
    </Popover>
  );
}
