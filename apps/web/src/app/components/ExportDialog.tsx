import { useState } from "react";
import JSZip from "jszip";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, Download } from "lucide-react";
import { ResponsiveDialog, SheetButtons } from "./PageDialogShell";
import { useTranslation } from "react-i18next";
import { usePageSettings } from "../contexts/PageSettingsContext";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { serializeToMarkdown } from "@tasfer/editor";
import { serializeToHTML } from "@tasfer/editor";
import { collectAssetRefs } from "@tasfer/editor";
import { exportBaseName } from "@/lib/exportFileName";
import { renderToSVG } from "@tasfer/math";
import { getTexFontUrl } from "@/fonts";
import { extFromMime, fetchImageBlob } from "@/lib/exportAssets";
import { ASSET_FETCH_CONCURRENCY, mapWithConcurrency } from "@/lib/spaceExport";
import { getPage } from "../api/pages.api";
import type { PageMetadata } from "@tasfer/editor";
import { downloadFile } from "@/downloadFile";
import { getBridge } from "@/platform/bridge";
import { appDataSchema } from "@/appDataSchema";

interface ElectronWindow {
  tasfer?: { invoke(channel: string, ...args: unknown[]): Promise<unknown> };
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ExportDialog({ open, onOpenChange }: ExportDialogProps) {
  const { t } = useTranslation();
  const { currentBlocks, pageId } = usePageSettings();
  const { isMobile } = useMobileLayout();
  // Material shows the PDF preview as a full-screen dialog, which moves the
  // download into its top bar, so this reads the look.
  const material = usePhoneLook() === "material";
  const [isExporting, setIsExporting] = useState(false);
  // Mobile only: the self-contained export HTML held for on-screen preview
  // before the user commits to generating/sharing the PDF. Null = show the
  // format picker; a string = show the preview step. The PDF is generated from
  // this exact HTML, so previewing it is a faithful preview of the export.
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  // Which format the main button will export. PDF first, as before.
  const [format, setFormat] = useState<"pdf" | "markdown">("pdf");

  const handleOpenChange = (next: boolean) => {
    if (!next) setPreviewHtml(null);
    onOpenChange(next);
  };

  const getBaseName = () => exportBaseName(currentBlocks);

  const downloadTextFile = async (
    content: string,
    extension: string,
    mimeType: string,
  ) => {
    const blob = new Blob([content], { type: mimeType });
    await downloadFile(blob, `${getBaseName()}.${extension}`, mimeType);
    handleOpenChange(false);
  };

  const fetchMetadata = async (): Promise<PageMetadata | undefined> => {
    if (!pageId) return undefined;
    try {
      const pageData = await getPage(pageId);
      const meta: PageMetadata = {};
      if (pageData.task) meta.task = true;
      if (pageData.done) meta.done = true;
      if (pageData.scheduledAt) meta.scheduledAt = pageData.scheduledAt;
      if (pageData.duration != null) meta.duration = pageData.duration;
      if (pageData.allDay != null) meta.allDay = pageData.allDay;
      if (pageData.color) meta.color = pageData.color;
      if (pageData.recurrence) meta.recurrence = pageData.recurrence;
      return Object.keys(meta).length > 0 ? meta : undefined;
    } catch {
      return undefined;
    }
  };

  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });

  // Rendered math is `<text>` bound to `TasferTeX_<Variant>` families that the
  // app loads at runtime but the isolated print/PDF context never does. Inline
  // the WOFF2 faces the document actually uses as data-URL `@font-face`s so the
  // exported HTML is self-contained (same reason images become data URLs).
  const buildMathFontFaceCss = async (
    renderedHtml: string,
  ): Promise<string> => {
    const variants = new Set<string>();
    for (const m of renderedHtml.matchAll(
      /font-family="TasferTeX_([\w-]+)"/g,
    )) {
      variants.add(m[1]);
    }
    if (variants.size === 0) return "";

    const faces = await Promise.all(
      [...variants].map(async (variant) => {
        const url = getTexFontUrl(variant);
        if (!url) return null;
        try {
          const response = await fetch(url);
          if (!response.ok) return null;
          const dataUrl = await blobToDataUrl(await response.blob());
          return `@font-face{font-family:'TasferTeX_${variant}';src:url(${dataUrl}) format('woff2');font-display:block;}`;
        } catch {
          return null;
        }
      }),
    );
    return faces.filter((f): f is string => f !== null).join("\n");
  };

  const buildExportHtml = async (): Promise<string> => {
    // Resolve image URLs to data URLs so they survive across windows / native
    // renderers. Fetched together: a ref nothing can supply costs a fixed wait,
    // and serially that wait is paid once per missing image.
    const imageUrlMap = new Map<string, string>();
    const urls = [...collectAssetRefs(currentBlocks, appDataSchema)];
    const dataUrls = await mapWithConcurrency(
      urls,
      ASSET_FETCH_CONCURRENCY,
      async (url) => {
        const blob = await fetchImageBlob(url);
        if (!blob) return null;
        try {
          return await blobToDataUrl(blob);
        } catch {
          return null; // the image just won't render
        }
      },
    );
    for (const [i, url] of urls.entries()) {
      const dataUrl = dataUrls[i];
      if (dataUrl) imageUrlMap.set(url, dataUrl);
    }

    const title = getBaseName();
    const renderReplacement = (
      type: string,
      source: string,
      displayMode: boolean,
    ) => {
      if (type !== "math") throw new Error(`Unsupported replacement: ${type}`);
      return renderToSVG(source, displayMode);
    };
    const html = serializeToHTML(currentBlocks, {
      title,
      imageUrlMap,
      schema: appDataSchema,
      renderReplacement,
    });

    // If the document has math, re-emit with the used faces inlined so the
    // formulas render in the print context. No math → the first pass is final.
    const extraCss = await buildMathFontFaceCss(html);
    if (!extraCss) return html;
    return serializeToHTML(currentBlocks, {
      title,
      imageUrlMap,
      extraCss,
      schema: appDataSchema,
      renderReplacement,
    });
  };

  const printViaWindow = async (html: string) => {
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();

    const triggerPrint = async () => {
      const imgs = Array.from(win.document.images);
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
              }),
        ),
      );
      win.focus();
      win.print();
    };

    if (win.document.readyState === "complete") await triggerPrint();
    else win.addEventListener("load", () => void triggerPrint());
  };

  // Turn the export HTML into a PDF and hand it off (native share sheet, Electron
  // download, or the web print dialog). Shared by the desktop one-tap flow and
  // the mobile preview's confirm button.
  // Turn the export HTML into a PDF and hand it off (native share sheet, Electron
  // download, or the web print dialog). Always called from the preview's confirm
  // button, so `html` is already built — the web fallback's `window.open` runs
  // synchronously inside that click and isn't treated as a blocked popup.
  const deliverPdf = async (html: string) => {
    const baseName = getBaseName();

    // Native (iOS/Android): render PDF in the WebView, then share via system sheet
    const bridge = getBridge();
    if (bridge?.files.htmlToPdf) {
      const pdfBase64 = await bridge.files.htmlToPdf(html);
      if (pdfBase64) {
        const blob = base64ToBlob(pdfBase64, "application/pdf");
        await downloadFile(blob, `${baseName}.pdf`, "application/pdf");
        return;
      }
      // fall through to print-window fallback if native returned null
    }

    // Electron: silent printToPDF in main process, then download via existing flow
    const electron = (window as unknown as ElectronWindow).tasfer;
    if (electron?.invoke) {
      const buf = (await electron.invoke("pdf:generate", html)) as ArrayBuffer;
      const blob = new Blob([buf], { type: "application/pdf" });
      await downloadFile(blob, `${baseName}.pdf`, "application/pdf");
      return;
    }

    // Web fallback: open new window and trigger system print dialog
    await printViaWindow(html);
  };

  // Step 1 (drawer on mobile, dialog on desktop): build the self-contained HTML
  // and switch to the preview so the user sees the document before committing.
  const handlePreviewPdf = async () => {
    setIsExporting(true);
    try {
      setPreviewHtml(await buildExportHtml());
    } finally {
      setIsExporting(false);
    }
  };

  // Step 2: the user has seen the preview and confirmed the download.
  const handleConfirmPdf = async () => {
    if (!previewHtml) return;
    setIsExporting(true);
    try {
      await deliverPdf(previewHtml);
      handleOpenChange(false);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportMarkdown = async () => {
    const metadata = await fetchMetadata();

    // All asset references owned by the blocks (asset hashes, blob:, etc.)
    const assetUrls = collectAssetRefs(currentBlocks, appDataSchema);

    // No images → plain .md download
    if (assetUrls.length === 0) {
      downloadTextFile(
        serializeToMarkdown(currentBlocks, metadata, {
          schema: appDataSchema,
        }),
        "md",
        "text/markdown",
      );
      return;
    }

    // Has images → create ZIP
    setIsExporting(true);
    try {
      const zip = new JSZip();
      const baseName = getBaseName();
      // Map: original URL → ZIP filename (e.g. "image_0.png")
      const urlToFileName = new Map<string, string>();
      let imgIndex = 0;

      // Fetched together for the same reason as above; names are still handed
      // out in url order so the bundle does not depend on completion order.
      const blobs = await mapWithConcurrency(
        assetUrls,
        ASSET_FETCH_CONCURRENCY,
        (url) => fetchImageBlob(url),
      );
      for (const [i, url] of assetUrls.entries()) {
        const blob = blobs[i];
        if (blob) {
          const ext = extFromMime(blob.type);
          const fileName = `image_${imgIndex}.${ext}`;
          urlToFileName.set(url, fileName);
          zip.file(`images/${fileName}`, blob);
          imgIndex++;
        }
      }

      // Asset urls become bundle-relative paths via the serializer itself —
      // no post-hoc rewriting of the markdown string.
      const markdown = serializeToMarkdown(currentBlocks, metadata, {
        schema: appDataSchema,
        mapAssetUrl: (url) => {
          const fileName = urlToFileName.get(url);
          return fileName ? `./images/${fileName}` : url;
        },
      });

      zip.file(`${baseName}.md`, markdown);

      const blob = await zip.generateAsync({ type: "blob" });
      await downloadFile(blob, `${baseName}.zip`, "application/zip");
      handleOpenChange(false);
    } finally {
      setIsExporting(false);
    }
  };

  // Preview step: show the document as it will be exported, then let the user
  // confirm the download or go back to the format picker.
  if (previewHtml !== null) {
    const back = (
      <Button
        variant="secondary"
        size={isMobile ? "lg" : "default"}
        onClick={() => setPreviewHtml(null)}
        disabled={isExporting}
      >
        <ArrowLeft className="rtl:rotate-180" />
        {t("common.back", "Back")}
      </Button>
    );
    const download = (
      <Button
        size={isMobile ? "lg" : "default"}
        onClick={handleConfirmPdf}
        loading={isExporting}
      >
        {/* Material: a text button in the top bar, which carries no icon. */}
        {!isExporting && <Download className="material:hidden" />}
        {t("export.downloadPdf", "Download PDF")}
      </Button>
    );

    return (
      <ResponsiveDialog
        open={open}
        onOpenChange={handleOpenChange}
        title={t("export.previewPdf", "Preview PDF")}
        dialogClassName="sm:max-w-2xl"
        tall
        footer={
          <>
            {back}
            {download}
          </>
        }
        // Apple: Back and Download as two pills under the preview.
        // Material: a full-screen dialog over the export sheet. Its X goes
        // back to that sheet, and Download is the text button in its bar.
        onClose={
          material
            ? () => {
                if (!isExporting) setPreviewHtml(null);
              }
            : undefined
        }
        sheetAction={material ? download : undefined}
        sheetFooter={
          material ? undefined : (
            <SheetButtons>
              {back}
              {download}
            </SheetButtons>
          )
        }
      >
        <iframe
          title={t("export.previewPdf", "Preview PDF")}
          srcDoc={previewHtml}
          sandbox=""
          // The page is always white paper, whatever the app's theme.
          className="h-[65vh] w-full rounded-(--radius-control) border border-hairline bg-white mobile:h-auto mobile:min-h-[50vh] mobile:flex-1 mobile:rounded-[22px] material:rounded-xl"
        />
      </ResponsiveDialog>
    );
  }

  // Format picker: choose, then one main button does it.
  const isPdf = format === "pdf";
  const run = (
    <Button
      size={isMobile ? "lg" : "default"}
      onClick={isPdf ? handlePreviewPdf : handleExportMarkdown}
      loading={isExporting}
      // Material: the sheet's content sits 24px in from its edges.
      className="material:mx-3 material:w-auto"
    >
      {isExporting
        ? t("export.exporting", "Exporting...")
        : isPdf
          ? t("export.previewPdf", "Preview PDF")
          : t("export.title", "Export")}
    </Button>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={
        isMobile
          ? t("export.title", "Export")
          : t("export.document", "Export document")
      }
      description={
        isMobile
          ? undefined
          : t("export.chooseFormat", "Choose a format to export your document")
      }
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => handleOpenChange(false)}
            disabled={isExporting}
          >
            {t("common.cancel", "Cancel")}
          </Button>
          {run}
        </>
      }
      sheetFooter={run}
    >
      <Tabs
        value={format}
        onValueChange={(next) => setFormat(next as "pdf" | "markdown")}
        className="material:mx-3"
      >
        <TabsList
          className="w-full"
          aria-label={t(
            "export.chooseFormat",
            "Choose a format to export your document",
          )}
        >
          <TabsTrigger
            value="markdown"
            className="mobile:text-foreground"
            disabled={isExporting}
          >
            {t("common.markdown", "Markdown")}
          </TabsTrigger>
          <TabsTrigger
            value="pdf"
            className="mobile:text-foreground"
            disabled={isExporting}
          >
            {t("export.pdf", "PDF")}
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </ResponsiveDialog>
  );
}
