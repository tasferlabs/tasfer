import React, { useState, useRef, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import {
  Image as ImageIcon,
  Upload,
  Trash2,
  Loader2,
  Link2,
  Camera,
  Check,
  FolderOpen,
  TriangleAlert,
} from "lucide-react";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "../components/ui/drawer";
import useMobileLayout from "../app/hooks/useMobileLayout";
import { usePreventMobileKeyboard } from "../app/hooks/usePreventMobileKeyboard";
import { isNative } from "@/platform/bridge";
import { useTranslation } from "react-i18next";
import { cn } from "../lib/utils";
import { POPUP_PANEL } from "./menuStyles";

// The Upload / URL switch: a small segmented control, a pill on phone.
// Material: segmented buttons that share one outline, 44px tall, the chosen
// one tonal with a check in place of its icon. Hand-built rather than the
// shared `Tabs`, which takes focus on a press; this sheet must leave focus
// where it is.
const MODE_GROUP =
  "flex gap-0.5 rounded-control bg-pressed p-0.5 mobile:rounded-full material:mx-3 material:h-11 material:gap-0 material:overflow-hidden material:border material:border-edge material:bg-transparent material:p-0";
const MODE_BUTTON =
  "group chrome-text-sm flex h-6 flex-1 items-center justify-center gap-1.5 rounded-control-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring aria-pressed:bg-foreground/15 aria-pressed:text-foreground mobile:h-8 mobile:rounded-full [&>svg]:size-3.5 material:h-full material:rounded-none material:text-foreground material:ring-inset material:not-first:border-s material:not-first:border-edge material:aria-pressed:bg-tonal material:aria-pressed:text-on-tonal material:[&>svg]:size-[18px]";
// The segment's own icon, and the check that stands in for it on Material
// while the segment is chosen.
const MODE_ICON = "material:group-aria-pressed:hidden";
const MODE_CHECK = "hidden material:group-aria-pressed:block";

interface ImageUploadPopoverProps {
  x: number;
  y: number;
  onUpload: (file: File) => void;
  onUrlSubmit?: (url: string) => void;
  onDelete?: () => void;
  onClose: () => void;
  uploadStatus?: "idle" | "uploading" | "complete" | "error";
  existingUrl?: string;
  existingAlt?: string;
  collisionBoundary?: HTMLElement | null;
  container?: HTMLElement | null;
}

export const ImageUploadPopover: React.FC<ImageUploadPopoverProps> = ({
  x,
  y,
  onUpload,
  onUrlSubmit,
  onDelete,
  onClose,
  uploadStatus = "idle",
  existingUrl,
  existingAlt: _existingAlt,
  collisionBoundary,
  container,
}) => {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const [imageUrl, setImageUrl] = useState(existingUrl || "");
  // On mobile, always default to 'file' mode to avoid keyboard appearing
  const [uploadMode, setUploadMode] = useState<"file" | "url">(
    isMobile ? "file" : existingUrl ? "url" : "file"
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Prevent keyboard from appearing on mobile when drawer opens
  usePreventMobileKeyboard(isMobile);

  // Listen for native image selection
  useEffect(() => {
    const handleNativeImageSelected = (event: MessageEvent) => {
      if (event.data?.type === "native-image-selected") {
        const dataUrl = event.data.dataUrl;

        if (!dataUrl) return;

        // Convert data URL to File object
        fetch(dataUrl)
          .then((res) => res.blob())
          .then((blob) => {
            const file = new File([blob], "image.jpg", { type: blob.type });

            // Upload file directly without preview
            // Don't close — the upload completion handler will dismiss
            onUpload(file);
          })
          .catch((error) => {
            console.error("Failed to process native image:", error);
          });
      }
    };

    if (isNative()) {
      window.addEventListener("message", handleNativeImageSelected);

      return () => {
        window.removeEventListener("message", handleNativeImageSelected);
      };
    }
  }, [onUpload, onClose]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Upload file directly without preview
      // Don't close — the popover will be dismissed by the upload completion handler
      onUpload(file);
    }
  };

  const handleUrlSubmit = () => {
    if (imageUrl.trim() && onUrlSubmit) {
      onUrlSubmit(imageUrl);
      // Close the popover after submitting
      setTimeout(() => {
        onClose();
      }, 300);
    }
  };

  const handleDelete = () => {
    if (onDelete) {
      onDelete();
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
    } else if (e.key === "Enter" && uploadMode === "url") {
      e.preventDefault();
      handleUrlSubmit();
    }
  };

  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleOpenLibrary = () => {
    window.TasferBridge?.navigation.openPhotoLibrary();
  };

  const handleOpenCamera = () => {
    window.TasferBridge?.navigation.openCamera();
  };

  const native = isNative();

  // A URL typed but not applied yet. The mobile drawer holds itself open while
  // this is true, so a swipe or a backdrop tap cannot discard the typing.
  const hasUnappliedUrl = imageUrl.trim() !== (existingUrl ?? "").trim();

  // Shared content for both drawer and popover
  const content = (
    <>
      {/* Mode Toggle - Only show on non-native platforms */}
      {!native && (
        <div className={MODE_GROUP}>
          <button
            type="button"
            aria-pressed={uploadMode === "file"}
            onClick={() => setUploadMode("file")}
            onMouseDown={(e) => e.preventDefault()}
            className={MODE_BUTTON}
          >
            <Check aria-hidden="true" className={MODE_CHECK} />
            <Upload aria-hidden="true" className={MODE_ICON} />
            {t("image.upload", "Upload")}
          </button>
          <button
            type="button"
            aria-pressed={uploadMode === "url"}
            onClick={() => setUploadMode("url")}
            onMouseDown={(e) => e.preventDefault()}
            className={MODE_BUTTON}
          >
            <Check aria-hidden="true" className={MODE_CHECK} />
            <Link2 aria-hidden="true" className={MODE_ICON} />
            {t("image.url", "URL")}
          </button>
        </div>
      )}

      {/* Upload Area */}
      {native ? (
        // Native platform: Show photo library and camera buttons
        uploadStatus === "uploading" ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8">
            <Loader2
              aria-hidden="true"
              className="size-8 animate-spin text-muted-foreground"
            />
            <span className="chrome-text-sm text-muted-foreground">
              {t("image.uploading", "Uploading image...")}
            </span>
          </div>
        ) : (
          <div className="list-card">
            <button
              type="button"
              data-icon
              onClick={handleOpenLibrary}
              onMouseDown={(e) => e.preventDefault()}
              className="list-row"
            >
              <FolderOpen aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">
                {t("image.openLibrary", "Open Library")}
              </span>
            </button>
            <button
              type="button"
              data-icon
              onClick={handleOpenCamera}
              onMouseDown={(e) => e.preventDefault()}
              className="list-row"
            >
              <Camera aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">
                {t("image.takePhoto", "Take Photo")}
              </span>
            </button>
          </div>
        )
      ) : uploadMode === "file" ? (
        // Web platform: Show file upload. Material: 24px in, 12px corners.
        <div className="material:px-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/gif,image/webp,image/svg+xml"
            onChange={handleFileSelect}
            className="hidden"
          />

          <button
            type="button"
            onClick={triggerFilePicker}
            onMouseDown={(e) => e.preventDefault()}
            disabled={uploadStatus === "uploading"}
            className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-control border border-dashed border-input outline-none transition-colors hover:bg-hover press-fill focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 mobile:h-32 mobile:rounded-card material:rounded-xl"
          >
            {uploadStatus === "uploading" ? (
              <>
                <Loader2
                  aria-hidden="true"
                  className="size-6 animate-spin text-muted-foreground"
                />
                <span className="text-muted-foreground">
                  {t("image.uploading", "Uploading image...")}
                </span>
              </>
            ) : uploadStatus === "error" ? (
              <>
                <TriangleAlert
                  aria-hidden="true"
                  className="size-6 text-destructive"
                />
                <span className="text-destructive">
                  {t("image.uploadFailedRetry", "Upload failed. Click to retry")}
                </span>
              </>
            ) : (
              <>
                <Upload
                  aria-hidden="true"
                  className="size-6 text-muted-foreground"
                />
                <span className="font-medium">
                  {t("image.clickToUpload", "Click to upload image")}
                </span>
                <span className="chrome-text-sm text-muted-foreground">
                  {t(
                    "image.supportedFormats",
                    "JPG, PNG, GIF, WebP, or SVG",
                  )}
                </span>
              </>
            )}
          </button>
        </div>
      ) : (
        // Web platform: Show URL upload. Material: the label, field and
        // button all sit 24px in from the sheet's edges.
        <div className="flex flex-col gap-3 material:px-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="image-url"
              className="chrome-text-sm font-medium text-muted-foreground mobile:px-4 material:px-0"
            >
              {t("image.urlLabel", "Image URL")}
            </label>
            <Input
              id="image-url"
              type="url"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="https://example.com/image.jpg"
            />
          </div>

          <Button
            variant="default"
            size={isMobile ? "lg" : "default"}
            onClick={handleUrlSubmit}
            onMouseDown={(e) => e.preventDefault()}
            disabled={!imageUrl.trim()}
            className="w-full"
          >
            {existingUrl ? t("image.updateImage", "Update Image") : t("image.addImage", "Add Image")}
          </Button>
        </div>
      )}

      {/* Actions */}
      {(existingUrl || uploadStatus === "complete") &&
        (isMobile ? (
          <div className="list-card">
            <button
              type="button"
              data-icon
              onClick={handleDelete}
              onMouseDown={(e) => e.preventDefault()}
              className="list-row text-destructive"
            >
              <Trash2 aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">
                {t("image.removeImage", "Remove Image")}
              </span>
            </button>
          </div>
        ) : (
          <div className="-mx-3 -mb-3 flex items-center justify-start border-t border-hairline px-2 py-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDelete}
              onMouseDown={(e) => e.preventDefault()}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 />
              {t("image.removeImage", "Remove Image")}
            </Button>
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
        <DrawerContent
          onOpenAutoFocus={(e) => {
            // Prevent any focus when drawer opens
            e.preventDefault();
          }}
          onPointerDown={(e) => {
            // Prevent focus on any pointer interaction with the drawer
            const target = e.target as HTMLElement;
            // Only blur if not clicking on an actual input/button we want to interact with
            if (!target.matches("input, button, a")) {
              if (
                document.activeElement instanceof HTMLElement &&
                document.activeElement.getAttribute("aria-hidden") === "true"
              ) {
                document.activeElement.blur();
              }
            }
          }}
        >
          <div className="mx-auto w-full max-w-sm material:max-w-none">
            <DrawerHeader>
              {/* Material: a sheet's title is plain text, no icon. */}
              <DrawerTitle className="flex items-center gap-2">
                <ImageIcon
                  aria-hidden="true"
                  className="size-5 text-muted-foreground material:hidden"
                />
                {existingUrl
                  ? t("image.editImage", "Edit Image")
                  : t("image.addImage", "Add Image")}
              </DrawerTitle>
            </DrawerHeader>
            <div className="flex flex-col gap-4 px-3 pb-4">
              {content}
              {/* The swipe is blocked while the URL field is dirty, so leaving
                  has to be something the user asks for. Material: a text
                  button at the end of the sheet. */}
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
              <ImageIcon
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <h3 className="font-semibold text-foreground">
                {existingUrl
                  ? t("image.editImage", "Edit Image")
                  : t("image.addImage", "Add Image")}
              </h3>
            </div>
            {content}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
