import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
} from "@/components/ui/drawer";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { History } from "lucide-react";
import { Fragment, useState, useMemo, useCallback } from "react";
import { RelativeDate } from "@/components/ui/relative-date";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { formatDatePreferred } from "@/lib/dateTimePreferences";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import { cn } from "@/lib/utils";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { useConfirmation } from "./ConfirmationDialog";
import { SheetHeader as PhoneSheetHeader } from "./PageDialogShell";
import { usePageSettings } from "../contexts/PageSettingsContext";
import { useAuth } from "../contexts/AuthContext";
import {
  useCreatePage,
  useGetPage,
  useGetPageVersions,
  useVersionBlocks,
  type IVersion,
} from "../api/pages.api";
import { useGetSpaceMembers } from "../api/spaces.api";
import { getPlatform } from "@/platform";
import { extractTitleFromBlocks } from "@tasfer/editor/internal";
import { SnapshotPreview } from "./SnapshotPreview";
import { versionCharDelta, versionLabel } from "./versionLabel";

/**
 * Radix wraps a ScrollArea's children in a `display: table` div, which sizes to
 * its widest child rather than to the column. Left alone, a row's `w-full`
 * resolves against that expanded width, so a long label pushes the row past the
 * panel instead of truncating inside it. The app sidebar overrides the same
 * quirk in its CSS module (Layout.module.css).
 *
 * Radix's own `min-width: 100%` on that div is left alone — as a block it means
 * "fill the viewport", which is what a short list wants.
 */
const SCROLL_VIEWPORT_BLOCK =
  "[&_[data-radix-scroll-area-viewport]>div]:!block";

/**
 * Maps the CRDT peer ids on a version entry to the person who was editing.
 * A peer id is a device public key, and one human owns several devices, so the
 * lookup goes through the space roster rather than naming the device.
 */
function useVersionAuthors(spaceId: string | null) {
  const { user } = useAuth();
  const { data: people } = useGetSpaceMembers(spaceId ?? undefined);

  return useMemo(() => {
    const byDevice = new Map<string, string>();
    for (const person of people ?? []) {
      for (const device of person.devices) {
        byDevice.set(device.id, person.userName);
      }
    }
    return {
      selfKey: user?.id ?? null,
      nameFor: (peerId: string) => byDevice.get(peerId) ?? null,
    };
  }, [people, user?.id]);
}

interface VersionRowProps {
  version: IVersion;
  selected: boolean;
  authorName: string | null;
  onSelect: (version: IVersion) => void;
}

function VersionRow({
  version,
  selected,
  authorName,
  onSelect,
}: VersionRowProps) {
  const { t } = useTranslation();
  const delta = versionCharDelta(version, t);
  const label = versionLabel(version, t);
  // When, how much, and who: one quiet line, the parts set off by dots.
  const meta = [
    version.createdAt > 0 && (
      <RelativeDate key="when" date={new Date(version.createdAt)} />
    ),
    delta && <span key="delta">{delta}</span>,
    authorName && (
      <span key="who" className="truncate">
        {authorName}
      </span>
    ),
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={() => onSelect(version)}
      aria-pressed={selected}
      // `list-row` brings the hover, selected and focus looks, and on phone the
      // hairline between rows. A version is two lines of text and no icon, a
      // little more curved on desktop than a one-line row. Material: a 72px
      // two-line tile, regular weight, and the chosen one tonal (from
      // `list-row`).
      className="list-row min-w-0 flex-col items-stretch justify-center gap-[3px] py-2 font-medium desktop:rounded-[10px] desktop:px-2.5 mobile:gap-0.5 mobile:py-[11px] material:min-h-[72px] material:gap-0 material:py-2 material:font-normal"
    >
      {/* A label naming a heading can outrun the column; the row shows what
          fits and the title carries the rest. */}
      <span className="block truncate" title={label}>
        {label}
      </span>
      <span className="flex min-w-0 items-center gap-x-1 text-[12px] leading-4 font-normal text-muted-foreground tabular-nums mobile:text-[13px] mobile:leading-[18px] material:text-[14px] material:leading-5">
        {meta.map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <span aria-hidden>·</span>}
            {part}
          </Fragment>
        ))}
      </span>
    </button>
  );
}

interface VersionListProps {
  versions: IVersion[];
  isLoading?: boolean;
  selectedId?: string;
  spaceId: string | null;
  onSelect: (version: IVersion) => void;
}

function VersionList({
  versions,
  isLoading,
  selectedId,
  spaceId,
  onSelect,
}: VersionListProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  // Re-render when this person changes a date or time setting on any device.
  useDateTimePrefs();
  const { selfKey, nameFor } = useVersionAuthors(spaceId);

  // A date heading only where the day actually turns over — the list is short
  // enough now that bucketing it into "last 5 minutes / last hour / earlier"
  // would split a handful of rows across more headings than rows. Each day is
  // its own group, so on phone it can sit in its own card.
  const days = useMemo(() => {
    let lastDay: string | null = null;
    const groups: {
      heading: number | null;
      rows: { version: IVersion; authorName: string | null }[];
    }[] = [];
    for (const version of versions) {
      const day =
        version.createdAt > 0
          ? new Date(version.createdAt).toDateString()
          : null;
      const heading =
        day !== null && day !== lastDay ? version.createdAt : null;
      if (day !== null) lastDay = day;

      // Name the author only when it wasn't just this device: on a page nobody
      // else has touched, repeating the owner's name on every row is noise.
      const others = version.peerIds.filter((id) => id !== selfKey);
      const authorName = others.length > 0 ? nameFor(others[0]) : null;

      if (heading !== null || groups.length === 0) {
        groups.push({ heading, rows: [] });
      }
      groups[groups.length - 1].rows.push({ version, authorName });
    }
    return groups;
  }, [versions, selfKey, nameFor]);

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-12 text-center">
        <div className="mb-3 size-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
        <p className="text-muted-foreground">
          {t("snapshot.loading", "Loading versions...")}
        </p>
      </div>
    );
  }

  if (versions.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-12 text-center">
        <History className="mb-3 size-8 text-muted-foreground/50" />
        <p className="text-muted-foreground">
          {t("snapshot.noSnapshots", "No version history available")}
        </p>
        <p className="chrome-text-sm mt-1 text-muted-foreground/70">
          {t(
            "snapshot.createdAutomatically",
            "Versions are derived from your edit history",
          )}
        </p>
      </div>
    );
  }

  return (
    <ScrollArea className={cn("flex-1 overflow-hidden", SCROLL_VIEWPORT_BLOCK)}>
      <div className="flex min-w-0 flex-col gap-3 px-0.5 pb-1 mobile:gap-[18px] mobile:px-0 mobile:pb-0 material:gap-4">
        {days.map((day) => (
          <div
            key={day.rows[0].version.id}
            className="flex min-w-0 flex-col mobile:gap-2"
          >
            {day.heading !== null && (
              // Material: a section label, 14/20 medium.
              <p className="chrome-text-xs flex h-[26px] items-center px-2 font-semibold text-muted-foreground tabular-nums mobile:h-auto mobile:px-4 mobile:font-normal material:text-[14px] material:leading-5 material:font-medium">
                {formatDatePreferred(new Date(day.heading), {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </p>
            )}
            {/* Phone: each day's versions sit in one curved card. */}
            <div className={isMobile ? "list-card" : "flex flex-col gap-px"}>
              {day.rows.map(({ version, authorName }) => (
                <VersionRow
                  key={version.id}
                  version={version}
                  selected={version.id === selectedId}
                  authorName={authorName}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}

interface SnapshotRestoreProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Restrict recovery to forking. Used from the corrupted-page screen, where
   * restoring in place cannot recover the page — the persisted op-log rebuilds
   * to the same broken state — so Fork (a clean new page) is the only option.
   */
  forkOnly?: boolean;
}

export function SnapshotRestore({
  open: controlledOpen,
  onOpenChange,
  forkOnly,
}: SnapshotRestoreProps) {
  const { t, i18n } = useTranslation();
  const [internalOpen, setInternalOpen] = useState(false);
  const [selected, setSelected] = useState<IVersion | null>(null);
  const { isMobile } = useMobileLayout();
  // Material swaps the bottom sheet for a full-screen dialog, so this reads
  // the look. Everything else Material changes is in the classes.
  const material = usePhoneLook() === "material";
  const isRtl = i18n.dir() === "rtl";
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = onOpenChange || setInternalOpen;

  const { onRestoreSnapshot, pageId } = usePageSettings();
  // A fork lands next to its source, and the version authors are that space's
  // members.
  const { data: page } = useGetPage(pageId ?? undefined);
  const pageSpaceId = page?.spaceId ?? null;
  const { getConfirmation } = useConfirmation();
  const { mutateAsync: createPage, isPending: isForking } = useCreatePage();

  const { data: versions, isLoading } = useGetPageVersions(
    open ? (pageId ?? undefined) : undefined,
  );

  // Content is built for the one entry the user opened, not for all of them.
  const { data: selectedBlocks, isLoading: isLoadingBlocks } = useVersionBlocks(
    pageId ?? undefined,
    selected?.id,
  );

  // The entry this one followed. The list runs newest-first, so the version
  // before the selected one sits *after* it.
  const previousVersionId = useMemo(() => {
    if (!versions || !selected) return undefined;
    const index = versions.findIndex((v) => v.id === selected.id);
    return index >= 0 ? versions[index + 1]?.id : undefined;
  }, [versions, selected]);

  // Fetched so the preview can point at what this version changed instead of
  // leaving the reader to spot the difference.
  const { data: previousBlocks } = useVersionBlocks(
    pageId ?? undefined,
    previousVersionId,
  );

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) setSelected(null);
    setOpen(newOpen);
  };

  const handleRestore = useCallback(async () => {
    if (!selectedBlocks || selectedBlocks.length === 0) return;

    const confirmed = await getConfirmation({
      title: t("snapshot.restoreVersion", "Restore this version?"),
      description: t(
        "snapshot.willReplace",
        "This will replace your current content with the selected version. This is done by appending new operations — nothing is lost.",
      ),
      cancelText: t("common.cancel", "Cancel"),
      confirmText: t("common.restore", "Restore"),
    });

    if (!confirmed) return;

    // Restore by appending CRDT operations (append-only, no data is lost)
    onRestoreSnapshot?.(selectedBlocks);
    setSelected(null);
    setOpen(false);
  }, [selectedBlocks, getConfirmation, t, onRestoreSnapshot, setOpen]);

  const handleFork = useCallback(async () => {
    if (!pageSpaceId || !selectedBlocks || selectedBlocks.length === 0) return;

    const titleFromSnapshot = extractTitleFromBlocks(selectedBlocks);
    const sourceTitle = titleFromSnapshot || t("common.version", "Version");
    const forkTitle = t("snapshot.forkTitle", "{{title}} fork", {
      title: sourceTitle,
    });

    const forkedPage = await createPage({
      title: forkTitle,
      parentId: null,
      spaceId: pageSpaceId,
    });

    const platform = getPlatform();
    // Persist the forked content as ops; the first page open rebuilds the
    // blocks from them and writes a snapshot whose version-vector token
    // matches. Pre-saving a snapshot here would have no matching token (the
    // ops' clocks are minted inside writeBlocks), so it would be discarded on
    // open anyway.
    await platform.ops.writeBlocks(forkedPage.id, selectedBlocks);

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["pages"] }),
      queryClient.invalidateQueries({ queryKey: ["page", forkedPage.id] }),
    ]);

    setSelected(null);
    setOpen(false);
    navigate(`/page/${forkedPage.id}`);
  }, [
    pageSpaceId,
    selectedBlocks,
    createPage,
    navigate,
    queryClient,
    setOpen,
    t,
  ]);

  const list = (
    <VersionList
      versions={versions ?? []}
      isLoading={isLoading}
      selectedId={selected?.id}
      spaceId={pageSpaceId}
      onSelect={setSelected}
    />
  );

  const preview = selected ? (
    <SnapshotPreview
      version={selected}
      blocks={selectedBlocks ?? null}
      previousBlocks={previousBlocks ?? null}
      isLoading={isLoadingBlocks}
      onRestore={handleRestore}
      onFork={handleFork}
      isForking={isForking}
      forkOnly={forkOnly}
      hideActions={isMobile}
    />
  ) : null;

  const description = forkOnly
    ? t("snapshot.forkPrevious", "Fork a previous version into a new page")
    : t("snapshot.restorePrevious", "Restore a previous version of this page");

  if (isMobile) {
    // Same guards the preview's own buttons use on desktop.
    const noContent = !selectedBlocks || selectedBlocks.length === 0;
    const forkButtonLabel = isForking
      ? t("snapshot.forking", "Forking...")
      : t("snapshot.fork", "Fork");
    const hasVersions = !isLoading && (versions?.length ?? 0) > 0;

    return (
      <Drawer
        open={open}
        onOpenChange={handleOpenChange}
        // A full-screen dialog is closed with its X, not dragged away.
        handleOnly={material}
      >
        {/* Apple: a sheet as tall as its content; a long list scrolls inside
            it. Material: a full-screen dialog. */}
        <DrawerContent fit={!material} fullScreen className="flex flex-col">
          {/* Close on the leading side, the title, and the sheet's one main
              action on the trailing side: a pill on Apple, a text button in
              the bar on Material. */}
          <PhoneSheetHeader
            title={t("snapshot.versionHistory", "Version history")}
            onLeading={() => handleOpenChange(false)}
            fullScreen
            action={
              forkOnly ? (
                <Button onClick={handleFork} disabled={isForking || noContent}>
                  {forkButtonLabel}
                </Button>
              ) : (
                <Button onClick={handleRestore} disabled={noContent}>
                  {t("common.restore", "Restore")}
                </Button>
              )
            }
          />
          <DrawerDescription className="sr-only">
            {description}
          </DrawerDescription>
          {/* The ScrollArea sizes off its parent, so the parent has to be a
              column flex box with a real height — otherwise the list grows to
              its content and gets clipped by the drawer with no scrollbar. */}
          <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-hidden px-3 pt-1.5 pb-[30px] material:gap-4 material:px-4 material:pt-2 material:pb-4">
            {/* The preview takes its room only once a version is picked.
                Material: a 12px outlined card. */}
            {preview && (
              <div className="surface-well flex h-[236px] shrink-0 flex-col overflow-hidden rounded-(--radius-card) material:h-[228px] material:rounded-xl">
                {preview}
              </div>
            )}
            {/* Material: the dialog fills the screen, so the list is only as
                tall as its rows and Fork sits right under it; a long list
                still shrinks and scrolls. */}
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-hidden",
                hasVersions && "material:flex-initial",
              )}
            >
              {list}
            </div>
            {!forkOnly && hasVersions && (
              <Button
                variant="secondary"
                size="lg"
                className="w-full shrink-0"
                onClick={handleFork}
                disabled={isForking || noContent}
              >
                {forkButtonLabel}
              </Button>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      {/* The shared sheet floats 8px inside the window with its own height;
          only the width is set here. It opens as the list alone, and grows to
          nearly the whole window (up to 1152px) once a version is picked and
          there is something to preview. On the macOS app it stops short of
          the window buttons instead of sliding under them, leaving the same
          28px after them that the window leaves before them. */}
      <SheetContent
        side={isRtl ? "left" : "right"}
        className={cn(
          "!max-w-none transition-[width] motion-reduce:transition-none",
          selected
            ? "!w-[min(calc(100%-1rem),1152px)] [body.electron-mac_&]:!w-[min(calc(100%-1.5rem-var(--mac-traffic-light-inset)),1152px)]"
            : "!w-[min(calc(100%-1rem),340px)]",
        )}
      >
        <SheetHeader className="shrink-0 gap-[3px] pe-12">
          <SheetTitle>
            {t("snapshot.versionHistory", "Version history")}
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 gap-2.5 px-2.5 pb-2.5">
          {/* The preview well: page colour inside the grey sheet. */}
          {preview && (
            <div className="surface-well min-w-0 flex-1 overflow-hidden rounded-[12px]">
              {preview}
            </div>
          )}
          {/* Alone, the list fills the slim sheet. Beside the preview it keeps
              its own column, slimmer in a narrow window. */}
          <div
            className={cn(
              "flex flex-col overflow-hidden",
              preview ? "w-64 shrink-0 lg:w-80" : "min-w-0 flex-1",
            )}
          >
            {list}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
