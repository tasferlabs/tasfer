import JSZip from "jszip";
import { normalizeRecurrence } from "@/platform/recurrence";
import {
  DropZone,
  OptionList,
  OptionRow,
  ResponsiveDialog,
} from "./PageDialogShell";
import { Upload, FileUp, FilePlus, Replace } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usePageSettings } from "../contexts/PageSettingsContext";
import useMobileLayout from "../hooks/useMobileLayout";
import { tokenizePage } from "@tasfer/editor";
import { getPlatform } from "@/platform";
import { parsePage } from "@tasfer/editor";
import {
  parseFrontmatter,
  type PageMetadata,
} from "@tasfer/editor";
import { useState, useRef, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useCreatePage, updatePage } from "../api/pages.api";
import { uploadImage } from "../api/images.api";
import { useNewPageSpaceId } from "../hooks/useNewPageSpaceId";
import { deriveTitles } from "@/lib/pageTitle";
import { isPageEmpty } from "@/lib/isPageEmpty";
import { type Block } from "@tasfer/editor";
import { appDataSchema } from "@/appDataSchema";

interface ImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Guess MIME type from file extension */
function guessMimeType(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
  };
  return map[ext || ""] || "application/octet-stream";
}

export function ImportDialog({ open, onOpenChange }: ImportDialogProps) {
  const { t } = useTranslation();
  const { onRestoreSnapshot, currentBlocks } = usePageSettings();
  const { isMobile } = useMobileLayout();
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingBlocks, setPendingBlocks] = useState<Block[] | null>(null);
  const [pendingMetadata, setPendingMetadata] = useState<
    PageMetadata | undefined
  >(undefined);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const newPageSpaceId = useNewPageSpaceId();

  const { mutate: createPage, isPending: isCreating } = useCreatePage({
    onSuccess: async (newPage) => {
      if (pendingBlocks) {
        // Write imported blocks as CRDT ops and update metadata
        const platform = getPlatform();
        await platform.ops.writeBlocks(newPage.id, pendingBlocks);
        await updatePage({
          id: newPage.id,
          ...(pendingMetadata?.task && { task: true }),
          ...(pendingMetadata?.done && { done: true }),
          ...(pendingMetadata?.color && { color: pendingMetadata.color }),
          ...(pendingMetadata?.scheduledAt && {
            scheduledAt: pendingMetadata.scheduledAt,
          }),
          ...(pendingMetadata?.duration != null && {
            duration: pendingMetadata.duration,
          }),
          ...(pendingMetadata?.allDay != null && {
            allDay: pendingMetadata.allDay,
          }),
          ...(normalizeRecurrence(pendingMetadata?.recurrence) && {
            recurrence: normalizeRecurrence(pendingMetadata?.recurrence),
          }),
        });
        queryClient.invalidateQueries({
          queryKey: ["pages", { parentId: null }],
        });
        // Navigate to the new page
        navigate(`/page/${newPage.id}`);
      }
      resetState();
      onOpenChange(false);
    },
    onError: () => {
      setError(t("error.failedToCreatePage", "Failed to create new page"));
    },
  });

  const resetState = useCallback(() => {
    setError(null);
    setPendingBlocks(null);
    setPendingMetadata(undefined);
    setShowConfirmation(false);
    setIsDragging(false);
  }, []);

  // Reset state when dialog opens
  useEffect(() => {
    if (open) {
      resetState();
    }
  }, [open, resetState]);

  const handleClose = useCallback(
    (open: boolean) => {
      if (!open) {
        resetState();
      }
      onOpenChange(open);
    },
    [onOpenChange, resetState],
  );

  const processFile = useCallback(
    async (file: File) => {
      setError(null);

      const isZip = file.name.endsWith(".zip");
      const isMd = file.name.endsWith(".md") || file.name.endsWith(".txt");

      if (!isZip && !isMd) {
        setError(
          t(
            "import.pleaseSelectFile",
            "Please select a .md, .txt, or .zip file",
          ),
        );
        return;
      }

      try {
        let markdown: string;

        if (isZip) {
          // Process ZIP: extract images, upload them, rewrite URLs in markdown
          const zipData = await file.arrayBuffer();
          const zip = await JSZip.loadAsync(zipData);

          // Find image files in images/ folder
          const imageEntries: Array<{
            fileName: string;
            entry: JSZip.JSZipObject;
          }> = [];
          zip.forEach((relativePath, entry) => {
            if (!entry.dir && relativePath.startsWith("images/")) {
              const fileName = relativePath.split("/").pop()!;
              imageEntries.push({ fileName, entry });
            }
          });

          // Upload each image and build fileName → asset-id map
          const imageUrlMap = new Map<string, string>();
          for (const { fileName, entry } of imageEntries) {
            try {
              const blob = await entry.async("blob");
              const mimeType = guessMimeType(fileName);
              const imageFile = new File([blob], fileName, { type: mimeType });
              const uploaded = await uploadImage(imageFile);
              imageUrlMap.set(fileName, uploaded.id);
            } catch {
              // Skip images that fail to upload
            }
          }

          // Find the .md file in the ZIP (prefer shallowest level)
          const mdFiles: string[] = [];
          zip.forEach((relativePath, entry) => {
            if (!entry.dir && relativePath.endsWith(".md")) {
              mdFiles.push(relativePath);
            }
          });

          if (mdFiles.length === 0) {
            setError(
              t("import.noMarkdownInZip", "No markdown file found in the ZIP"),
            );
            return;
          }

          // Prefer the shallowest .md file (root-level)
          mdFiles.sort((a, b) => a.split("/").length - b.split("/").length);
          const mdEntry = zip.file(mdFiles[0]);
          if (!mdEntry) {
            setError(
              t("import.noMarkdownInZip", "No markdown file found in the ZIP"),
            );
            return;
          }

          const mdContent = await mdEntry.async("string");

          // Rewrite relative images/ links (./images/, ../images/, …) → asset id
          markdown = mdContent.replace(
            /(?:\.\.?\/)+images\/([^)"/?#\s]+)/g,
            (match: string, fileName: string) => {
              return imageUrlMap.get(fileName) || match;
            },
          );
        } else {
          markdown = await file.text();
        }

        const { content: body, metadata } = parseFrontmatter(markdown);
        const tokens = tokenizePage(body, appDataSchema);
        const page = parsePage(tokens, appDataSchema);

        // Check if current page has content
        if (!isPageEmpty(currentBlocks)) {
          // Show confirmation dialog
          setPendingBlocks(page.blocks);
          setPendingMetadata(metadata);
          setShowConfirmation(true);
        } else {
          // Page is empty, directly replace
          if (onRestoreSnapshot) {
            onRestoreSnapshot(page.blocks);
            onOpenChange(false);
          }
        }
      } catch (error) {
        console.error("Failed to parse imported file:", error);
        setError(t("error.failedToParseFile", "Failed to parse the file"));
      }
    },
    [onRestoreSnapshot, onOpenChange, currentBlocks, t],
  );

  const handleReplaceCurrent = useCallback(() => {
    if (pendingBlocks && onRestoreSnapshot) {
      onRestoreSnapshot(pendingBlocks);
      resetState();
      onOpenChange(false);
    }
  }, [pendingBlocks, onRestoreSnapshot, onOpenChange, resetState]);

  const handleCreateNew = useCallback(() => {
    if (pendingBlocks && newPageSpaceId) {
      createPage({
        ...deriveTitles(pendingBlocks),
        parentId: null,
        spaceId: newPageSpaceId,
      });
    }
  }, [pendingBlocks, createPage, newPageSpaceId]);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);

      const file = e.dataTransfer.files[0];
      if (file) {
        processFile(file);
      }
    },
    [processFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        processFile(file);
      }
      // Reset input so the same file can be selected again
      e.target.value = "";
    },
    [processFile],
  );

  const handleButtonClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".md,.txt,.zip"
      onChange={handleFileSelect}
      className="hidden"
    />
  );

  const errorLine = error && (
    <p className="text-destructive mobile:px-3">{error}</p>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={handleClose}
      title={
        showConfirmation
          ? t("import.options", "Import options")
          : t("import.document", "Import document")
      }
      description={
        showConfirmation
          ? t(
              "import.contentExistsWhat",
              "This page already has content. What would you like to do?",
            )
          : t("import.fileTypes", "Import a markdown, text, or zip file.")
      }
    >
      {showConfirmation ? (
        <>
          {errorLine}
          <OptionList>
            <OptionRow
              icon={<FilePlus aria-hidden />}
              title={t("page.createNewPage", "Create new page")}
              hint={t("import.intoNewPage", "Import into a new page")}
              onClick={handleCreateNew}
              disabled={isCreating}
            />
            <OptionRow
              icon={<Replace aria-hidden />}
              title={t("import.replaceCurrent", "Replace current")}
              hint={t("import.replaceContent", "Replace this page's content")}
              onClick={handleReplaceCurrent}
            />
          </OptionList>
        </>
      ) : isMobile ? (
        <>
          {errorLine}
          <OptionList>
            <OptionRow
              icon={<FileUp aria-hidden />}
              title={t("import.selectFile", "Select file")}
              hint=".md, .txt, .zip"
              onClick={handleButtonClick}
            />
          </OptionList>
        </>
      ) : (
        <>
          <DropZone
            dragging={isDragging}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onClick={handleButtonClick}
          >
            <Upload
              className="mb-2 size-7 text-muted-foreground"
              aria-hidden
            />
            <span className="font-medium">
              {isDragging
                ? t("import.dropFile", "Drop file here")
                : t("import.dragAndDropFile", "Drag and drop a file here")}
            </span>
            <span className="text-muted-foreground">
              {t("import.orClickToSelect", "or click to select")}
            </span>
            <span className="chrome-text-xs mt-1 text-muted-foreground">
              .md, .txt, .zip
            </span>
          </DropZone>
          {errorLine}
        </>
      )}

      {fileInput}
    </ResponsiveDialog>
  );
}
