import React, { useState, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useTranslation } from "react-i18next";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import { Link, Trash } from "lucide-react";
import { cn } from "../lib/utils";
import { DRAWN_POPUP_PANEL as POPUP_PANEL } from "./menuStyles";

interface LinkEditPopoverProps {
  x: number;
  y: number;
  url: string;
  onUpdate: (newUrl: string) => void;
  onClear: () => void;
  onClose: () => void;
  collisionBoundary?: HTMLElement | null;
  container?: HTMLElement | null;
}

export const LinkEditPopover: React.FC<LinkEditPopoverProps> = ({
  x,
  y,
  url,
  onUpdate,
  onClear,
  onClose,
  collisionBoundary,
  container,
}) => {
  const { t } = useTranslation();
  const [editedUrl, setEditedUrl] = useState(url);

  useEffect(() => {
    setEditedUrl(url);
  }, [url]);

  const handleUrlChange = (newUrl: string) => {
    setEditedUrl(newUrl);
    onUpdate(newUrl);
  };

  const handleClear = () => {
    onClear();
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <Popover.Root open={true} onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor
        style={{
          position: "fixed",
          left: `${x}px`,
          top: `${y}px`,
          width: 1,
          height: 1,
        }}
      />
      <Popover.Portal container={container}>
        <Popover.Content
          className={cn(
            POPUP_PANEL,
            "z-50 flex w-[340px] flex-col gap-2.5 p-3 pointer-events-auto animate-in fade-in zoom-in-95 duration-150",
          )}
          side="bottom"
          align="start"
          // The anchor sits 2px under the link's line; the panel hangs 6px
          // below that line.
          sideOffset={4}
          collisionBoundary={collisionBoundary}
          collisionPadding={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {/* Header, ruled off from the field */}
          <div className="flex items-center gap-2 border-b border-hairline pb-2.5">
            <Link
              aria-hidden="true"
              className="size-[15px] shrink-0 text-muted-foreground [stroke-width:var(--icon-stroke)]"
            />
            <h3 className="font-semibold text-foreground">
              {t("editor.link.editLinkTitle", "Edit Link")}
            </h3>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="link-url" className="font-medium text-foreground">
              {t("image.url", "URL")}
            </label>
            <Input
              id="link-url"
              type="url"
              value={editedUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="https://example.com"
              // The address is drawn at the label's weight.
              className="font-medium"
              autoFocus
            />
          </div>

          <Button
            variant="ghost"
            onClick={handleClear}
            onMouseDown={(e) => e.preventDefault()}
            // 7px + the button's own 1px edge: the icon lines up with the
            // field above.
            className="-ms-1.5 self-start px-[7px] text-destructive hover:text-destructive"
          >
            <Trash className="size-3.5 [stroke-width:var(--icon-stroke)]" />
            {t("editor.link.clearLink", "Clear Link")}
          </Button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
