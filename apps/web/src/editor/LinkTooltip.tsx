import { Edit2, ExternalLink } from "lucide-react";
import React, { useRef, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenExternalUrl } from "../app/components/ExternalLinkDialog";
import { cn } from "../lib/utils";
import { DRAWN_POPUP_PANEL as POPUP_PANEL } from "./menuStyles";

// The tooltip's two text buttons: the ghost button of the link popover this
// card turns into (30px tall, 14px icon).
const ACTION_BUTTON =
  "chrome-text flex h-(--control-h) items-center gap-1.5 rounded-(--radius-button) px-2 font-medium outline-none transition-colors hover:bg-hover press-fill focus-visible:ring-3 focus-visible:ring-ring [&>svg]:size-3.5 [&>svg]:text-muted-foreground [&>svg]:[stroke-width:var(--icon-stroke)]";

interface LinkTooltipProps {
  url: string;
  linkText: string;
  x: number;
  y: number;
  onEdit?: () => void;
  onOpen?: () => void;
  /**
   * Called when the pointer leaves the popover. The engine deliberately keeps
   * `ui.linkHover` set once the pointer crosses from the canvas onto this
   * (interactive) popover, so the popover owns its own dismissal: leaving it in
   * any direction — including the flip-above / edge-clamped layouts — clears the
   * hover here.
   */
  onDismiss?: () => void;
}

export const LinkTooltip: React.FC<LinkTooltipProps> = ({
  url,
  linkText,
  x,
  y,
  onEdit,
  onOpen,
  onDismiss,
}) => {
  const { t } = useTranslation();
  const openExternalUrl = useOpenExternalUrl();
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x, y, transform: "translateY(4px)" });

  useLayoutEffect(() => {
    if (!tooltipRef.current) return;

    const tooltip = tooltipRef.current;
    const rect = tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const PADDING = 8; // Padding from viewport edges
    const LINK_HEIGHT = 24; // Approximate height of the link element

    let finalX = x;
    let finalY = y;
    let transformY = 4; // Default: position below the link

    // Check if tooltip goes below viewport
    if (y + rect.height + PADDING > viewportHeight) {
      // Position above the link instead
      transformY = -(rect.height + LINK_HEIGHT);
    }

    // Check horizontal boundaries
    if (x + rect.width + PADDING > viewportWidth) {
      finalX = viewportWidth - rect.width - PADDING;
    }
    if (x < PADDING) {
      finalX = PADDING;
    }

    setPosition({
      x: finalX,
      y: finalY,
      transform: `translateY(${transformY}px)`,
    });
  }, [x, y]);

  // Without an `onOpen` override this goes through the app's confirmation +
  // protocol check; a caller supplying `onOpen` owns the same guarantees.
  const handleOpen = () => (onOpen ? onOpen() : openExternalUrl(url));

  return (
    <div
      ref={tooltipRef}
      className="fixed z-50 pointer-events-auto select-none"
      style={{
        left: position.x,
        top: position.y,
        transform: position.transform,
      }}
      onMouseEnter={(e) => e.stopPropagation()}
      onMouseLeave={(e) => {
        e.stopPropagation();
        onDismiss?.();
      }}
    >
      <div
        className={cn(
          POPUP_PANEL,
          // Laid out like the link popover: 12px of padding, the heading
          // ruled off from what is under it.
          "flex flex-col gap-1.5 overflow-hidden px-3 pt-3 pb-1.5 animate-in fade-in-0 zoom-in-95 duration-150 pointer-events-auto",
        )}
      >
        {/* Link Preview */}
        <div className="border-b border-hairline pb-2.5">
          <div className="flex items-center gap-2">
            <ExternalLink
              aria-hidden="true"
              className="size-[15px] shrink-0 text-muted-foreground [stroke-width:var(--icon-stroke)]"
            />
            <span className="max-w-[280px] truncate font-medium">
              {linkText}
            </span>
          </div>
          <div className="chrome-text-sm mt-0.5 max-w-[280px] truncate text-muted-foreground">
            {url}
          </div>
        </div>

        {/* Actions */}
        <div className="-mx-1.5 flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleOpen}
            onMouseDown={(e) => e.preventDefault()}
            className={ACTION_BUTTON}
            title={t("editor.link.openLink", "Open link")}
          >
            <ExternalLink aria-hidden="true" />
            <span>{t("common.open", "Open")}</span>
          </button>

          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              onMouseDown={(e) => e.preventDefault()}
              className={ACTION_BUTTON}
              title={t("editor.link.editLink", "Edit link")}
            >
              <Edit2 aria-hidden="true" />
              <span>{t("common.edit", "Edit")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
