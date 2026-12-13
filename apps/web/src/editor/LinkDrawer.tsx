import React, { useState, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import { Link2, Trash2, ExternalLink } from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "../components/ui/drawer";
import useMobileLayout from "../app/hooks/useMobileLayout";
import { usePreventMobileKeyboard } from "../app/hooks/usePreventMobileKeyboard";
import { useOpenExternalUrl } from "../app/components/ExternalLinkDialog";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/utils";
import { POPUP_PANEL } from "./menuStyles";

interface LinkDrawerProps {
  x: number;
  y: number;
  url?: string;
  selectedText?: string;
  onUpdate: (newUrl: string) => void;
  onClear?: () => void;
  onClose: () => void;
  collisionBoundary?: HTMLElement | null;
  container?: HTMLElement | null;
}

export const LinkDrawer: React.FC<LinkDrawerProps> = ({
  x,
  y,
  url = "",
  selectedText = "",
  onUpdate,
  onClear,
  onClose,
  collisionBoundary,
  container,
}) => {
  const { isMobile } = useMobileLayout();
  const [editedUrl, setEditedUrl] = useState(url || "");
  const { t } = useTranslation();
  const openExternalUrl = useOpenExternalUrl();
  // Prevent keyboard from appearing on mobile when drawer opens
  usePreventMobileKeyboard(isMobile);

  const isCreatingNewLink = !url;

  useEffect(() => {
    setEditedUrl(url || "");
  }, [url]);

  const handleSubmit = () => {
    if (editedUrl.trim() && (!isCreatingNewLink || selectedText)) {
      onUpdate(editedUrl);
      onClose();
    }
  };

  const handleClear = () => {
    if (onClear) {
      onClear();
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      // The field is shared with the desktop popover, where Escape dismisses.
      // In the drawer it is a dismissal like any other and must not discard
      // typing — see `dirty` on the `Drawer` below.
      if (isMobile && hasUnappliedUrl) return;
      onClose();
    } else if (e.key === "Enter" && e.metaKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const isButtonDisabled =
    !editedUrl.trim() || (isCreatingNewLink && !selectedText);

  // A URL typed but not applied yet. The mobile drawer holds itself open while
  // this is true, so a swipe or a backdrop tap cannot discard the typing.
  const hasUnappliedUrl = editedUrl.trim() !== url.trim();

  // Shared content for both drawer and popover
  const openLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    // The field's live value, so this previews what is being typed —
    // still protocol-checked and confirmed like any other open.
    openExternalUrl(editedUrl);
  };

  const content = (
    <>
      {/* Form Fields. Material: a sheet's label, field and button all sit
          24px in from its edges. */}
      <div className="flex flex-col gap-3 material:px-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="link-url"
            className="chrome-text-sm font-medium text-muted-foreground mobile:px-4 material:px-0"
          >
            {t("image.url", "URL")}
          </label>
          <Input
            id="link-url"
            type="url"
            value={editedUrl}
            onChange={(e) => setEditedUrl(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="https://example.com"
            autoFocus={!isMobile}
          />
        </div>

        <Button
          variant="default"
          size={isMobile ? "lg" : "default"}
          onClick={handleSubmit}
          onMouseDown={(e) => e.preventDefault()}
          disabled={isButtonDisabled}
          className="w-full"
        >
          {url ? t("editor.link.updateLink", "Update Link") : t("editor.link.addLink", "Add Link")}
        </Button>
      </div>

      {/* Actions */}
      {url &&
        (isMobile ? (
          // Phone: the other actions are rows in one curved card.
          <div className="list-card">
            <button
              type="button"
              data-icon
              onTouchEnd={(e) => e.stopPropagation()}
              onClick={openLink}
              className="list-row"
            >
              <ExternalLink aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">
                {t("editor.link.openLinkTitle", "Open Link")}
              </span>
            </button>
            {onClear && (
              <button
                type="button"
                data-icon
                onClick={handleClear}
                onMouseDown={(e) => e.preventDefault()}
                className="list-row text-destructive"
              >
                <Trash2 aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  {t("editor.link.clearLink", "Clear Link")}
                </span>
              </button>
            )}
          </div>
        ) : (
          <div className="-mx-3 -mb-3 flex items-center justify-between border-t border-hairline px-2 py-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onTouchEnd={(e) => e.stopPropagation()}
              onClick={openLink}
            >
              <ExternalLink className="text-muted-foreground" />
              {t("editor.link.openLinkTitle", "Open Link")}
            </Button>
            {onClear && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClear}
                onMouseDown={(e) => e.preventDefault()}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 />
                {t("editor.link.clearLink", "Clear Link")}
              </Button>
            )}
          </div>
        ))}
    </>
  );

  // Mobile: use Drawer
  if (isMobile) {
    return (
      <Drawer
        open={true}
        onOpenChange={(open) => !open && onClose()}
        modal={true}
        dirty={hasUnappliedUrl}
        shouldScaleBackground={false}
      >
        <DrawerContent>
          <div className="mx-auto w-full max-w-sm material:max-w-none">
            <DrawerHeader>
              {/* Material: a sheet's title is plain text, no icon. */}
              <DrawerTitle className="flex items-center gap-2">
                <Link2
                  aria-hidden="true"
                  className="size-5 text-muted-foreground material:hidden"
                />
                {url ? t("editor.link.editLinkTitle", "Edit Link") : t("editor.link.addLink", "Add Link")}
              </DrawerTitle>
            </DrawerHeader>
            <div className="flex flex-col gap-4 px-3 pb-4">
              {content}
              {/* The swipe is blocked while the field is dirty, so leaving has
                  to be something the user asks for. Material: a text button
                  at the end of the sheet. */}
              <Button
                variant="ghost"
                onClick={onClose}
                className="w-full material:w-auto material:self-end"
              >
                {t("common.cancel", "Cancel")}
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  // Desktop: use Popover
  return (
    <Popover.Root open={true} modal={false}>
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
            "z-50 w-[320px] max-w-[400px] p-3 pointer-events-auto animate-in fade-in zoom-in-95 duration-150",
          )}
          side="bottom"
          align="start"
          sideOffset={8}
          collisionBoundary={collisionBoundary}
          collisionPadding={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={onClose}
          onPointerDownOutside={onClose}
        >
          <div className="flex flex-col gap-3">
            {/* Header */}
            <div className="flex items-center gap-2">
              <Link2
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <h3 className="font-semibold text-foreground">
                {url ? t("editor.link.editLinkTitle", "Edit Link") : t("editor.link.addLink", "Add Link")}
              </h3>
            </div>
            {content}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
