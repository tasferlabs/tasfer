import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowRightLeft,
  Check,
  ChevronRight,
  Folder,
  History,
  Image as ImageIcon,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Search,
  Share,
  Type,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { getPage, useDeletePage, useGetPage } from "../api/pages.api";
import { MovePageDialog } from "./MovePageDialog";
import { RenameDialog } from "./RenameDialog";
import {
  usePageSettings,
  type FontStyle,
} from "../contexts/PageSettingsContext";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { useConfirmation } from "./ConfirmationDialog";
import { useArchivedToast } from "../hooks/useArchivedToast";
import { useActionCenter } from "../contexts/ActionCenterContext";
// import { ShareDialog } from "./ShareDialog";

/** Matches the sidebar's resize curve so panel motion stays consistent. */
const MENU_EASE = [0.32, 0.72, 0, 1] as const;

/** Each group of the menu settles in just behind the one above it. */
const SECTION_VARIANTS = {
  hidden: { opacity: 0, y: -4 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.15, ease: MENU_EASE },
  },
};

const SECTION_LIST_VARIANTS = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.025, delayChildren: 0.02 } },
};

const ExportDialog = lazy(() =>
  import("./ExportDialog").then((module) => ({ default: module.ExportDialog })),
);
const ImportDialog = lazy(() =>
  import("./ImportDialog").then((module) => ({ default: module.ImportDialog })),
);
const SnapshotRestore = lazy(() =>
  import("./SnapshotRestore").then((module) => ({
    default: module.SnapshotRestore,
  })),
);

export function PageSettings() {
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [showMoveDialog, setShowMoveDialog] = useState(false);
  // const [showShareDialog, setShowShareDialog] = useState(false);
  const { id: pageId } = useParams<{ id: string }>();
  const { data: page } = useGetPage(pageId);

  return (
    <>
      <PageSettingsImpl
        setShowVersionHistory={setShowVersionHistory}
        setShowExportDialog={setShowExportDialog}
        setShowImportDialog={setShowImportDialog}
        setShowRenameDialog={setShowRenameDialog}
        setShowMoveDialog={setShowMoveDialog}
        setShowShareDialog={() => {}}
      />
      <Suspense fallback={null}>
        {showVersionHistory && (
          <SnapshotRestore open onOpenChange={setShowVersionHistory} />
        )}
        {showExportDialog && (
          <ExportDialog open onOpenChange={setShowExportDialog} />
        )}
        {showImportDialog && (
          <ImportDialog open onOpenChange={setShowImportDialog} />
        )}
      </Suspense>
      <RenameDialog
        pageId={pageId}
        open={showRenameDialog}
        onOpenChange={setShowRenameDialog}
      />
      {pageId && page?.spaceId && (
        <MovePageDialog
          pages={[{ id: pageId, parentId: page.parentId }]}
          sourceSpaceId={page.spaceId}
          open={showMoveDialog}
          onOpenChange={setShowMoveDialog}
        />
      )}
      {/* {pageId && (
        <ShareDialog
          pageId={pageId}
          open={showShareDialog}
          onOpenChange={setShowShareDialog}
        />
      )} */}
    </>
  );
}

function PageSettingsImpl({
  setShowVersionHistory,
  setShowExportDialog,
  setShowImportDialog,
  setShowRenameDialog,
  setShowMoveDialog,
  // setShowShareDialog,
}: {
  setShowVersionHistory: (open: boolean) => void;
  setShowExportDialog: (open: boolean) => void;
  setShowImportDialog: (open: boolean) => void;
  setShowRenameDialog: (open: boolean) => void;
  setShowMoveDialog: (open: boolean) => void;
  setShowShareDialog: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Phone: whether the font choices are showing under the font row.
  const [fontOpen, setFontOpen] = useState(false);
  const {
    fontStyle,
    setFontStyle,
    editorWidth,
    setEditorWidth,
    showWordCount,
    setShowWordCount,
    wordCount,
    permission,
    onOpenFind,
    onAddCover,
  } = usePageSettings();
  const isViewOnly = permission === "view";
  const { isMobile } = useMobileLayout();
  // Material draws the same menu as a plain list: every row starts with its
  // icon, and Find, Move and Export are rows like the rest.
  const material = usePhoneLook() === "material";
  const reduceMotion = useReducedMotion();
  // Scoped per instance: a module-level id would let two mounted menus share
  // one highlight and animate it between them.
  const fontHighlightId = useId();

  // Page operations
  const { id: currentPageId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { getConfirmation } = useConfirmation();

  const { mutate: deletePage, isPending: isDeleting } = useDeletePage({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      // Leave the archived page, but open nothing in its place.
      navigate("/page");
      setOpen(false);
    },
  });

  const showArchivedToast = useArchivedToast();

  const handleDelete = async () => {
    if (!currentPageId) return;
    const id = currentPageId;

    // Same rule as the sidebar: one page with nothing under it is a small,
    // easily reversed step, so it goes at once and leaves an Undo behind. A
    // page with subpages takes more out of view, and still asks first.
    let hasChildren = true;
    try {
      hasChildren = (await getPage(id)).hasChildren;
    } catch {
      // Asking first is still safe if page details are unavailable.
    }

    if (!hasChildren) {
      deletePage(
        { id },
        { onSuccess: () => showArchivedToast(id, { reopen: true }) },
      );
      return;
    }

    const confirmed = await getConfirmation({
      title: t("page.archivePage", "Archive Page"),
      description: t(
        "page.confirmArchivePage",
        "Archiving deletes nothing. This page and its subpages move to the Timeline, where you can restore them anytime.",
      ),
      cancelText: t("common.cancel", "Cancel"),
      confirmText: t("common.archive", "Archive"),
    });

    if (confirmed) deletePage({ id });
  };

  // The command palette runs the same actions as this menu. Archive is read
  // through a ref so the palette always gets the current page's, without the
  // commands being handed over again on every render.
  const { registerPageCommands } = useActionCenter();
  const archiveRef = useRef(handleDelete);
  useEffect(() => {
    archiveRef.current = handleDelete;
  });
  useEffect(
    () =>
      registerPageCommands({
        find: onOpenFind ?? undefined,
        exportPage: () => setShowExportDialog(true),
        versionHistory: () => setShowVersionHistory(true),
        ...(isViewOnly
          ? {}
          : {
              move: () => setShowMoveDialog(true),
              rename: () => setShowRenameDialog(true),
              archive: () => void archiveRef.current(),
            }),
      }),
    [
      registerPageCommands,
      onOpenFind,
      isViewOnly,
      setShowExportDialog,
      setShowVersionHistory,
      setShowMoveDialog,
      setShowRenameDialog,
    ],
  );

  // // Dev-only: force this page into the corrupted-recovery state by appending a
  // // block_delete for every visible block. The deletes are minted with counters
  // // strictly greater than the op-log frontier so they win the HLC sort and the
  // // rebuild yields zero visible blocks (the app's definition of "corrupted").
  // // Persisting to the op-log only takes effect on the next open, so we reload.
  // const handleCorruptPage = async () => {
  //   if (!currentPageId) return;
  //   const confirmed = await getConfirmation({
  //     title: t("dev.corruptPage", "Corrupt this page?"),
  //     description: t(
  //       "dev.corruptPageDescription",
  //       "Dev only: soft-deletes every block in this page's op-log so it rebuilds to the corrupted-recovery screen. The page then reloads.",
  //     ),
  //     cancelText: t("common.cancel", "Cancel"),
  //     confirmText: t("dev.corrupt", "Corrupt"),
  //   });
  //   if (!confirmed) return;

  //   const platform = getPlatform();
  //   const ops = await platform.ops.load(currentPageId);
  //   const maxCounter = ops.reduce((m, o) => Math.max(m, o.clock.counter), 0);
  //   const peerId = "__devcorrupt__";
  //   const deleteOps: Operation[] = currentBlocks
  //     .filter((b) => !b.deleted)
  //     .map((b, i) => {
  //       const counter = maxCounter + 1 + i;
  //       return {
  //         op: "block_delete",
  //         blockId: b.id,
  //         id: `${peerId}:${counter}`,
  //         clock: { counter, peerId },
  //         pageId: currentPageId,
  //       };
  //     });
  //   if (deleteOps.length === 0) return;

  //   await platform.ops.persist(currentPageId, deleteOps);
  //   window.location.reload();
  // };

  // Phone: a round 44px bar button, like every control that floats at the
  // top of a phone screen; on Material a bare icon button with the three
  // vertical dots. Desktop: a quiet 28px icon button.
  const triggerButton = isMobile ? (
    <Button
      variant="unstyled"
      size="unstyled"
      className="bar-button text-foreground"
    >
      {material ? <MoreVertical /> : <MoreHorizontal />}
      <span className="sr-only">{t("page.settings", "Page settings")}</span>
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
    >
      <MoreVertical className="h-4 w-4" />
      <span className="sr-only">{t("page.settings", "Page settings")}</span>
    </Button>
  );

  const fontOptions: Array<{
    value: FontStyle;
    label: string;
    className: string;
  }> = [
    {
      value: "default",
      label: t("common.default", "Default"),
      className: "font-chrome",
    },
    {
      value: "serif",
      label: t("settings.fontSerif", "Serif"),
      className: "font-serif",
    },
  ];

  const wordCountLabel = t("common.wordCount", {
    count: wordCount,
    defaultValue_one: "{{count, number}} word",
    defaultValue_other: "{{count, number}} words",
  });

  // One of the big buttons along the top of the menu: icon over label.
  const tile =
    "flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1 rounded-(--radius-control) bg-pressed px-1 pt-2 pb-1.5 chrome-text-xs mobile:text-[12px] mobile:leading-4 outline-none transition-colors hover:bg-selected focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 mobile:rounded-2xl mobile:pt-[9px] mobile:pb-[7px] [&_svg]:size-[18px] mobile:[&_svg]:size-[22px]";
  // One row of the menu: label first, icon or control at the end. Material:
  // the icon is grey, 24px and moves to the start of the row.
  const row =
    "flex min-h-(--menu-row-h) w-full items-center gap-2 rounded-(--radius-control-sm) px-2 text-start mobile:gap-3 mobile:rounded-none mobile:px-4 material:px-3";
  const actionRow = `${row} cursor-pointer outline-none transition-colors hover:bg-hover press-fill focus-visible:bg-hover focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 desktop:[&_svg]:text-muted-foreground mobile:[&_svg]:size-5 material:[&_svg]:order-first material:[&_svg]:size-6 material:[&_svg]:text-muted-foreground`;
  // Find, Move and Export: big buttons along the top, or plain rows on
  // Material.
  const quickAction = material ? actionRow : tile;
  const quickLabel = material ? "flex-1" : "max-w-full truncate";
  // A value at the end of a row: the font's name, the word count.
  const rowValue =
    "text-[15px] text-muted-foreground material:text-(length:--chrome-size-sm) material:leading-(--chrome-leading-sm)";
  // A check mark that says a row is on. Material: at the start of the row, in
  // the text colour, with its room kept while the row is off.
  const rowCheck = "material:text-foreground!";
  // Between groups: a hairline on desktop, the phone menu's thicker band, a
  // hairline with room around it on Material.
  const divider = (
    <motion.div
      variants={SECTION_VARIANTS}
      role="separator"
      className="my-1 h-px bg-hairline mobile:my-0 mobile:h-[7px] material:my-2 material:h-px"
    />
  );

  const content = (
    <motion.div
      className="flex flex-col p-1 mobile:p-0"
      // The stagger reads well on a pointer; on phone the menu's own pop
      // already carries the motion.
      initial={isMobile || reduceMotion ? false : "hidden"}
      animate="visible"
      variants={SECTION_LIST_VARIANTS}
    >
      <motion.div
        variants={SECTION_VARIANTS}
        className="flex gap-1.5 p-1 mobile:p-2 material:flex-col material:gap-0 material:p-0"
      >
        <button
          type="button"
          className={quickAction}
          onClick={() => {
            onOpenFind?.();
            setOpen(false);
          }}
        >
          <Search aria-hidden />
          <span className={quickLabel}>{t("page.find", "Find")}</span>
        </button>
        {!isViewOnly && (
          <button
            type="button"
            className={quickAction}
            onClick={() => {
              setShowMoveDialog(true);
              setOpen(false);
            }}
          >
            <Folder aria-hidden />
            <span className={quickLabel}>{t("common.move", "Move")}</span>
          </button>
        )}
        <button
          type="button"
          className={quickAction}
          onClick={() => {
            setShowExportDialog(true);
            setOpen(false);
          }}
        >
          <Share aria-hidden />
          <span className={quickLabel}>{t("export.title", "Export")}</span>
        </button>
      </motion.div>

      {divider}

      <motion.div variants={SECTION_VARIANTS} className="flex flex-col">
        {/* <button
          type="button"
          className={actionRow}
          onClick={() => {
            setShowShareDialog(true);
            setOpen(false);
          }}
        >
          <span className="flex-1">{t("common.share", "Share")}</span>
          <Share2 aria-hidden />
        </button> */}
        {!isViewOnly && (
          <button
            type="button"
            className={actionRow}
            onClick={() => {
              setShowRenameDialog(true);
              setOpen(false);
            }}
          >
            <span className="flex-1">{t("common.rename", "Rename")}</span>
            <Pencil aria-hidden />
          </button>
        )}
        {!isViewOnly && (
          <button
            type="button"
            className={actionRow}
            onClick={() => {
              setShowImportDialog(true);
              setOpen(false);
            }}
          >
            <span className="flex-1">
              {t("page.replacePage", "Replace page")}
            </span>
            <ArrowRightLeft aria-hidden />
          </button>
        )}
        {/* Phone only: desktop keeps "Add cover" above the title. The row is
            there only while the page has no cover and can be edited. */}
        {isMobile && !isViewOnly && onAddCover && (
          <button
            type="button"
            className={actionRow}
            onClick={() => {
              setOpen(false);
              onAddCover();
            }}
          >
            <span className="flex-1">{t("image.addCover", "Add cover")}</span>
            <ImageIcon aria-hidden />
          </button>
        )}
        <button
          type="button"
          className={actionRow}
          onClick={() => {
            setShowVersionHistory(true);
            setOpen(false);
          }}
        >
          <span className="flex-1">
            {t("snapshot.versionHistory", "Version history")}
          </span>
          <History aria-hidden />
        </button>
      </motion.div>

      {divider}

      <motion.div variants={SECTION_VARIANTS} className="flex flex-col">
        {isMobile ? (
          <>
            {/* Phone: one row naming the font; a tap opens the choices under
                it, the picked one checked. Material leads the row with an
                icon and ends it with a small solid arrow. */}
            <button
              type="button"
              className={actionRow}
              aria-expanded={fontOpen}
              onClick={() => setFontOpen((v) => !v)}
            >
              {/* Not just hidden on apple-phone: the iOS system menu reads this
                  row's icon off the DOM, and the row has none there. */}
              {material && <Type aria-hidden />}
              <span className="flex-1">
                {t("settings.fontStyle", "Font style")}
              </span>
              <span className={rowValue}>
                {fontOptions.find((o) => o.value === fontStyle)?.label}
              </span>
              <span className="text-muted-foreground/60">
                <ChevronRight
                  aria-hidden
                  className={`transition-transform motion-reduce:transition-none material:fill-current ${
                    fontOpen ? "rotate-90" : "rtl:rotate-180"
                  }`}
                />
              </span>
            </button>
            {fontOpen &&
              fontOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={fontStyle === option.value}
                  className={`${actionRow} ps-8`}
                  onClick={() => setFontStyle(option.value)}
                >
                  <span className={`flex-1 ${option.className}`}>
                    {option.label}
                  </span>
                  <Check
                    aria-hidden
                    className={`${rowCheck} ${
                      fontStyle === option.value ? "" : "invisible"
                    }`}
                  />
                </button>
              ))}
          </>
        ) : (
          <div className={row}>
            <span id={`${fontHighlightId}-font-label`} className="flex-1">
              {t("settings.fontStyle", "Font style")}
            </span>
            <div
              role="group"
              aria-labelledby={`${fontHighlightId}-font-label`}
              className="flex h-(--control-h-xs) gap-0.5 rounded-(--radius-control-sm) bg-pressed p-0.5 mobile:h-9 mobile:rounded-[18px]"
            >
              {fontOptions.map((option) => (
                <motion.button
                  key={option.value}
                  type="button"
                  aria-pressed={fontStyle === option.value}
                  onClick={() => setFontStyle(option.value)}
                  whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                  className={`relative cursor-pointer rounded-[5px] px-2 chrome-text-sm after:absolute after:inset-x-0 after:-inset-y-1.5 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring mobile:rounded-2xl mobile:px-3 ${
                    fontStyle === option.value
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {/* The selected fill is one element that slides between the
                      two, so picking a font reads as a move rather than two
                      independent repaints. */}
                  {fontStyle === option.value && (
                    <motion.span
                      layoutId={`${fontHighlightId}-font-selection`}
                      className="pointer-events-none absolute inset-0 rounded-[inherit] bg-foreground/15"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { duration: 0.2, ease: MENU_EASE }
                      }
                    />
                  )}
                  <span className={`relative ${option.className}`}>
                    {option.label}
                  </span>
                </motion.button>
              ))}
            </div>
          </div>
        )}

        {/* Full-width toggle is desktop/wide-device only: on mobile the column
            already fills the viewport, so there is no width to trade off. */}
        {!isMobile && (
          <div className={row}>
            <label htmlFor="full-width-toggle" className="flex-1">
              {t("settings.fullWidth", "Full width")}
            </label>
            <Switch
              id="full-width-toggle"
              checked={editorWidth === "wide"}
              onCheckedChange={(checked) =>
                setEditorWidth(checked ? "wide" : "narrow")
              }
            />
          </div>
        )}

        {isMobile ? (
          // Phone: the row is the switch; a check says it is on, at the end
          // on Apple and at the start on Material.
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={showWordCount}
            className={`${actionRow} py-1`}
            onClick={() => setShowWordCount(!showWordCount)}
          >
            <span className="min-w-0 flex-1">
              {t("settings.showWordCount", "Show word count")}
            </span>
            <span className={`shrink-0 tabular-nums ${rowValue}`}>
              {wordCountLabel}
            </span>
            <Check
              aria-hidden
              className={`${rowCheck} ${showWordCount ? "" : "invisible"}`}
            />
          </button>
        ) : (
          <div className={row}>
            <label htmlFor="word-count-toggle" className="min-w-0 flex-1">
              {t("settings.showWordCount", "Show word count")}
            </label>
            <span className="chrome-text-sm shrink-0 text-muted-foreground tabular-nums">
              {wordCountLabel}
            </span>
            <Switch
              id="word-count-toggle"
              checked={showWordCount}
              onCheckedChange={setShowWordCount}
            />
          </div>
        )}
      </motion.div>

      {!isViewOnly && (
        <>
          {divider}
          <motion.div variants={SECTION_VARIANTS} className="flex flex-col">
            <button
              type="button"
              className={`${actionRow} text-destructive desktop:[&_svg]:text-destructive! material:[&_svg]:text-destructive!`}
              onClick={handleDelete}
              disabled={isDeleting}
            >
              <span className="flex-1">{t("common.archive", "Archive")}</span>
              <Archive aria-hidden />
            </button>
          </motion.div>
        </>
      )}

      {/* {devToolsEnabled && !isViewOnly && (
        <button
          type="button"
          className={`${actionRow} text-destructive`}
          onClick={handleCorruptPage}
        >
          <span className="flex-1">
            {t("dev.corruptPageAction", "Corrupt this page")}
          </span>
          <Bug aria-hidden />
        </button>
      )} */}
    </motion.div>
  );

  // Desktop and phone share one pull-down menu. On phone it is the Apple
  // menu that hangs from the top bar's button; on Material the shared menu
  // redraws it as a plain opaque list with its own room above and below.
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{triggerButton}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={isMobile && !material ? 16 : 8}
        className={
          isMobile
            ? "surface-bar w-[262px] p-0 material:w-[264px]"
            : "w-[264px] p-0"
        }
      >
        <DropdownMenuLabel className="sr-only">
          {t("page.settingsTitle", "Page Settings")}
        </DropdownMenuLabel>
        {content}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
