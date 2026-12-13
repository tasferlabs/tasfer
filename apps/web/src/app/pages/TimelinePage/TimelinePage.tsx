import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DateTime } from "luxon";
import {
  Box,
  ChevronRight,
  File,
  FileText,
  Folder,
  FolderPlus,
  Lock,
  Pencil,
  PencilLine,
  RotateCcw,
  UserPlus,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { TimelineIcon } from "../../components/TimelineIcon";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getPlatform } from "@/platform";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TopActionBarPortal } from "../../layout/TopActionBarSlot";
import { TitlePreview } from "../../TitlePreview";
import { useSpaces } from "../../contexts/SpaceContext";
import useResponsive from "../../hooks/useResponsive";
import useMobileLayout from "../../hooks/useMobileLayout";
import usePhoneLook from "../../hooks/usePhoneLook";
import useLocalStorage from "../../hooks/useLocalStorage";
import {
  useGetArchivedPages,
  useRestorePage,
  type ArchivedPageItem,
} from "../../api/pages.api";
import {
  useGetArchivedSpaces,
  useGetSpaceHistory,
  useUnarchiveSpace,
  type ArchivedSpaceItem,
  type SpaceHistoryEntry,
} from "../../api/spaces.api";
import TimelinePreview from "./TimelinePreview";
import clsx from "clsx";
import type { TFunction } from "i18next";
import style from "./TimelinePage.module.css";

/**
 * A single Timeline row: an archived space or page, which can be restored, or
 * a change to a space's settings, which is only a record.
 */
type TimelineEntry =
  | { kind: "space"; at: string; space: ArchivedSpaceItem }
  | { kind: "page"; at: string; page: ArchivedPageItem }
  | { kind: "setting"; at: string; change: SpaceHistoryEntry };

const settingIcons = {
  created: FolderPlus,
  renamed: PencilLine,
  madePersonal: Lock,
  memberJoined: UserPlus,
} satisfies Record<SpaceHistoryEntry["kind"], unknown>;

/** The phone draws a rename as a plain pencil. */
const mobileSettingIcons = { ...settingIcons, renamed: Pencil };

/** What a settings change did, as one line. */
function describeChange(t: TFunction, change: SpaceHistoryEntry): string {
  // The starter space is created without a name.
  const named = (name: string) => name || t("space.untitled", "Untitled space");
  switch (change.kind) {
    case "created":
      return change.personal
        ? t("timeline.createdPersonal", "Created personal space “{{name}}”", {
            name: named(change.name),
          })
        : t("timeline.created", "Created space “{{name}}”", {
            name: named(change.name),
          });
    case "renamed":
      return t("timeline.renamed", "Renamed “{{from}}” to “{{to}}”", {
        from: named(change.from),
        to: named(change.to),
      });
    case "madePersonal":
      return t("timeline.madePersonal", "Made “{{name}}” personal", {
        name: named(change.name),
      });
    case "memberJoined":
      return t("timeline.memberJoined", "{{member}} joined “{{name}}”", {
        member: change.memberName,
        name: named(change.name),
      });
  }
}

/**
 * Which of this person's devices joined. Many devices share a person's name, so
 * the note they wrote is what tells them apart.
 */
function joinedDeviceNote(change: SpaceHistoryEntry): string | null {
  return change.kind === "memberJoined" ? change.memberNote : null;
}

/**
 * Who made a settings change. A join already names the person, so it gets no
 * author line.
 */
function describeAuthor(
  t: TFunction,
  change: SpaceHistoryEntry,
): string | null {
  if (change.kind === "memberJoined") return null;
  if (change.byYou) return t("timeline.byYou", "You");
  return change.byName ?? t("timeline.byUnknown", "Someone");
}

/** Identifies a settings change across spaces. */
const changeKey = (change: SpaceHistoryEntry) =>
  `${change.spaceId}-${change.id}`;

/**
 * What the Timeline knows about a settings change. A change is only a record,
 * so unlike an archived page or space there is nothing to restore.
 */
function ChangeDetails({
  change,
  spaceName,
  mobile,
}: {
  change: SpaceHistoryEntry;
  /** The space's name today, when it is still around. */
  spaceName: string | null;
  mobile: boolean;
}) {
  const { t, i18n } = useTranslation();
  const Icon = (mobile ? mobileSettingIcons : settingIcons)[change.kind];
  const at = DateTime.fromISO(change.at).setLocale(i18n.language);
  const author = describeAuthor(t, change);
  const note = joinedDeviceNote(change);
  const recorded = change.kind === "renamed" ? change.to : change.name;
  const rows: [label: string, value: string][] = [];
  if (at.isValid) {
    rows.push([
      t("timeline.detailWhen", "When"),
      at.toLocaleString(DateTime.DATETIME_MED),
    ]);
  }
  rows.push([
    t("timeline.detailSpace", "Space"),
    spaceName || recorded || t("space.untitled", "Untitled space"),
  ]);
  if (author) rows.push([t("timeline.detailBy", "Changed by"), author]);
  if (change.kind === "memberJoined") {
    rows.push([t("timeline.detailMember", "Who joined"), change.memberName]);
  }
  if (note) rows.push([t("timeline.detailDevice", "Device"), note]);

  return (
    <div className={clsx(style.spaceSheet, style.changeSheet)}>
      <span className={style.spaceSheetIcon}>
        <Icon width={26} height={26} aria-hidden />
      </span>
      <h2 className={style.spaceSheetTitle}>{describeChange(t, change)}</h2>
      <dl className={style.details}>
        {rows.map(([label, value]) => (
          <div key={label} className={style.detailRow}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A run of rows that happened in the same stretch of time. */
type TimelineGroup = { key: string; label: string; entries: TimelineEntry[] };

/**
 * Split the newest-first stream into dated runs for display: today, then one
 * run per month. The labels come from the locale's own calendar words, so no
 * strings of ours are involved.
 */
function groupByDate(entries: TimelineEntry[], locale: string): TimelineGroup[] {
  const now = DateTime.now();
  const groups: TimelineGroup[] = [];
  for (const entry of entries) {
    const at = DateTime.fromISO(entry.at).setLocale(locale);
    let key = "";
    let label = "";
    if (at.isValid) {
      if (at.hasSame(now, "day")) {
        key = "today";
        label = now.setLocale(locale).toRelativeCalendar({ unit: "days" }) ?? "";
      } else {
        key = at.toFormat("yyyy-LL");
        label = at.toFormat(at.hasSame(now, "year") ? "LLLL" : "LLLL yyyy");
      }
    }
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else groups.push({ key, label, entries: [entry] });
  }
  return groups;
}

export default function TimelinePage() {
  const { t, i18n } = useTranslation();
  const { spaces } = useSpaces();
  const { isMobile } = useMobileLayout();
  // The Material phone look docks its sheets and lists their actions as rows.
  const material = usePhoneLook() === "material";
  const isFine = useResponsive("(pointer: fine)");

  const { data: archived, isLoading } = useGetArchivedPages();
  const { data: archivedSpaces, isLoading: spacesLoading } =
    useGetArchivedSpaces();
  const { data: history, isLoading: historyLoading } = useGetSpaceHistory();
  const queryClient = useQueryClient();

  // A device note shows on join rows, and can be edited on any of this
  // person's devices, so re-read the history when one changes.
  useEffect(
    () =>
      getPlatform().devices.onChange(() => {
        queryClient.invalidateQueries({ queryKey: ["spaces", "history"] });
      }),
    [queryClient],
  );
  const { mutate: restorePage, isPending } = useRestorePage();
  const { mutate: unarchiveSpace, isPending: isRestoringSpace } =
    useUnarchiveSpace();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A space row opens a small restore view: a sheet on the phone, the preview
  // pane on desktop. Restore is a deliberate action there, not an inline button.
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  // A settings change opens its details: a sheet on the phone, the preview
  // pane on desktop, where it takes the place of the selected page.
  const [selectedChangeKey, setSelectedChangeKey] = useState<string | null>(
    null,
  );
  // One thing is open at a time.
  const selectPage = (id: string) => {
    setSelectedChangeKey(null);
    setSelectedSpaceId(null);
    setSelectedId(id);
  };
  const selectChange = (change: SpaceHistoryEntry) => {
    setSelectedId(null);
    setSelectedSpaceId(null);
    setSelectedChangeKey(changeKey(change));
  };
  const selectSpace = (id: string) => {
    setSelectedId(null);
    setSelectedChangeKey(null);
    setSelectedSpaceId(id);
  };

  // Resizable list pane, mirroring the main app sidebar. Width is persisted and
  // only adjustable with a fine pointer; coarse pointers fall back to the CSS
  // clamp. The list pane is inline-start, so width grows toward the pointer
  // (flipped in RTL where its inline-start edge is on the right).
  const isRtl = i18n.dir() === "rtl";
  const listPaneRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useLocalStorage("archive-list-width", 320);
  const [isResizing, setIsResizing] = useState(false);

  const startResizing = useCallback(() => setIsResizing(true), []);
  const stopResizing = useCallback(() => setIsResizing(false), []);
  const resize = useCallback(
    (e: MouseEvent) => {
      if (!listPaneRef.current) return;
      const rect = listPaneRef.current.getBoundingClientRect();
      // Same as the main app sidebar: track the pointer and let CSS
      // min/max-width clamp the result (flipped in RTL).
      const newWidth = isRtl ? rect.right - e.clientX : e.clientX - rect.left;
      setListWidth(newWidth);
    },
    [isRtl, setListWidth],
  );

  useEffect(() => {
    if (!isResizing) return;
    window.addEventListener("mousemove", resize);
    window.addEventListener("mouseup", stopResizing);
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [isResizing, resize, stopResizing]);

  // Resolve a page's owning space to a display label. Archived-space pages are
  // filtered out upstream, so any unresolved space_id is a genuinely space-less
  // page.
  const spaceName = useMemo(
    () => new Map(spaces.map((s) => [s.id, s.name])),
    [spaces],
  );

  // The Timeline is one chronological stream: archived spaces and pages and
  // space settings changes are interleaved purely by when they happened,
  // newest first. ISO-8601 timestamps compare correctly as strings, so no Date
  // parsing is needed.
  const entries = useMemo<TimelineEntry[]>(() => {
    const out: TimelineEntry[] = [];
    for (const space of archivedSpaces ?? []) {
      out.push({ kind: "space", at: space.archivedAt, space });
    }
    for (const page of archived ?? []) {
      out.push({ kind: "page", at: page.archivedAt, page });
    }
    for (const change of history ?? []) {
      out.push({ kind: "setting", at: change.at, change });
    }
    out.sort((a, b) => b.at.localeCompare(a.at));
    return out;
  }, [archived, archivedSpaces, history]);

  const groups = useMemo(
    () => groupByDate(entries, i18n.language),
    [entries, i18n.language],
  );

  const selected = useMemo(
    () => archived?.find((p) => p.id === selectedId) ?? null,
    [archived, selectedId],
  );

  const selectedChange = useMemo(
    () => history?.find((c) => changeKey(c) === selectedChangeKey) ?? null,
    [history, selectedChangeKey],
  );
  const selectedChangeSpace = selectedChange
    ? (spaceName.get(selectedChange.spaceId) ?? null)
    : null;

  const selectedSpace = useMemo(
    () => archivedSpaces?.find((s) => s.id === selectedSpaceId) ?? null,
    [archivedSpaces, selectedSpaceId],
  );

  // On large screens, auto-select the first page so the preview pane isn't
  // empty on arrival. On touch the preview is a drawer, so leave it closed.
  useEffect(() => {
    if (isMobile || selectedChangeKey || selectedSpaceId) return;
    if (!selectedId && archived && archived.length > 0) {
      setSelectedId(archived[0].id);
    }
  }, [isMobile, selectedId, selectedChangeKey, selectedSpaceId, archived]);

  // Drop the selection if its page is no longer archived (restored here or by a peer).
  useEffect(() => {
    if (selectedId && archived && !archived.some((p) => p.id === selectedId)) {
      setSelectedId(null);
    }
  }, [archived, selectedId]);

  // Same for the space restore view: close it once the space is restored.
  useEffect(() => {
    if (
      selectedSpaceId &&
      archivedSpaces &&
      !archivedSpaces.some((s) => s.id === selectedSpaceId)
    ) {
      setSelectedSpaceId(null);
    }
  }, [archivedSpaces, selectedSpaceId]);

  const isEmpty =
    !isLoading && !spacesLoading && !historyLoading && entries.length === 0;
  const relative = (iso: string) =>
    DateTime.fromISO(iso).toRelative({ locale: i18n.language }) ?? "";

  // Phone rows: how long ago for today, the day itself for anything older,
  // as the dated groups they sit under read ("Archived Nov 30").
  const mobileWhen = (iso: string) => {
    const at = DateTime.fromISO(iso).setLocale(i18n.language);
    if (!at.isValid) return "";
    const now = DateTime.now();
    if (at.hasSame(now, "day")) return at.toRelative() ?? "";
    return at.toLocaleString(
      at.hasSame(now, "year")
        ? { month: "short", day: "numeric" }
        : { month: "short", day: "numeric", year: "numeric" },
    );
  };

  function handleRestore(id: string) {
    restorePage({ id });
    if (selectedId === id) setSelectedId(null);
  }

  function restoreSpace(id: string) {
    unarchiveSpace(id);
    setSelectedSpaceId(null);
  }

  const spaceRestore = selectedSpace && (
    <div className={style.spaceSheet}>
      <span className={style.spaceSheetIcon}>
        <Folder width={26} height={26} aria-hidden />
      </span>
      <h2 className={style.spaceSheetTitle}>
        {selectedSpace.name || t("space.untitled", "Untitled space")}
      </h2>
      <p className={style.spaceSheetMeta}>
        {t("archive.archivedAgo", "Archived {{time}}", {
          time:
            DateTime.fromISO(selectedSpace.archivedAt).toRelative({
              locale: i18n.language,
            }) ?? "",
        })}
      </p>
      <p className={style.spaceSheetHint}>
        {t(
          "archive.spaceRestoreHint",
          "Restoring brings the space and its pages back.",
        )}
      </p>
      {material ? (
        // Material: a sheet's action is a plain row with its icon at the
        // start, not a pill.
        <button
          type="button"
          className={clsx("list-row", style.sheetAction)}
          onClick={() => restoreSpace(selectedSpace.id)}
          disabled={isRestoringSpace}
        >
          <RotateCcw aria-hidden />
          {t("archive.restore", "Restore")}
        </button>
      ) : (
        <Button
          size={isMobile ? "lg" : undefined}
          className={style.spaceSheetButton}
          onClick={() => restoreSpace(selectedSpace.id)}
          disabled={isRestoringSpace}
        >
          <RotateCcw data-icon="inline-start" aria-hidden />
          {t("archive.restore", "Restore")}
        </Button>
      )}
    </div>
  );

  const list = (
    <TooltipProvider delayDuration={300}>
      <div
        className={style.list}
        role="listbox"
        aria-label={t("timeline.title", "Timeline")}
      >
        {groups.map((group) => (
          <div
            key={group.key}
            className={style.group}
            role="group"
            aria-labelledby={
              group.label ? `timeline-group-${group.key}` : undefined
            }
          >
            {group.label && (
              <div
                id={`timeline-group-${group.key}`}
                className={style.groupLabel}
              >
                {group.label}
              </div>
            )}
            {group.entries.map((entry) => {
              if (entry.kind === "setting") {
                const { change } = entry;
                const Icon = settingIcons[change.kind];
                const author = describeAuthor(t, change);
                const note = joinedDeviceNote(change);
                return (
                  <div
                    key={`setting-${changeKey(change)}`}
                    role="option"
                    aria-selected={changeKey(change) === selectedChangeKey}
                    tabIndex={0}
                    className={clsx(
                      "list-row",
                      style.row,
                      style.pageRow,
                      style.settingRow,
                    )}
                    onClick={() => selectChange(change)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectChange(change);
                      }
                    }}
                  >
                    <Icon aria-hidden />
                    <span className={style.settingText}>
                      {note ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              className={clsx(
                                style.settingTitle,
                                style.hasNote,
                              )}
                            >
                              {describeChange(t, change)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{note}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <span className={style.settingTitle}>
                          {describeChange(t, change)}
                        </span>
                      )}
                      <span className={style.rowMeta}>
                        {author && (
                          <>
                            {author}
                            <span className={style.mobileDot} aria-hidden>
                              {" · "}
                            </span>
                          </>
                        )}
                        {relative(change.at)}
                      </span>
                    </span>
                  </div>
                );
              }

              if (entry.kind === "space") {
                const { space } = entry;
                return (
                  <div
                    key={`space-${space.id}`}
                    role="option"
                    aria-selected={space.id === selectedSpaceId}
                    tabIndex={0}
                    className={clsx("list-row", style.row, style.pageRow)}
                    onClick={() => selectSpace(space.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectSpace(space.id);
                      }
                    }}
                  >
                    <Folder aria-hidden />
                    <span className={style.rowTitle}>
                      {space.name || t("space.untitled", "Untitled space")}
                    </span>
                    <span className={style.rowMeta}>
                      {relative(space.archivedAt)}
                    </span>
                  </div>
                );
              }

              const { page } = entry;
              const isActive = page.id === selectedId;
              const space = page.spaceId
                ? (spaceName.get(page.spaceId) ?? null)
                : null;
              // The row itself is the selection target: it opens the preview,
              // where Restore is.
              return (
                <div
                  key={`page-${page.id}`}
                  role="option"
                  aria-selected={isActive}
                  tabIndex={0}
                  className={clsx("list-row", style.row, style.pageRow)}
                  style={
                    page.color
                      ? ({ "--row-accent": page.color } as React.CSSProperties)
                      : undefined
                  }
                  onClick={() => selectPage(page.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectPage(page.id);
                    }
                  }}
                >
                  <FileText className={style.pageIcon} aria-hidden />
                  <span className={style.rowTitle}>
                    <TitlePreview title={page.title} titleMd={page.titleMd} />
                  </span>
                  {space && <span className={style.rowSpace}>{space}</span>}
                  <span className={style.rowMeta}>
                    {relative(page.archivedAt)}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </TooltipProvider>
  );

  // Touch-first list. Each row's single job is to open the item; restore is a
  // deliberate action inside the drawer, so there is no inline button to mis-tap.
  const mobileList = (
    <div className={style.mobileList}>
      {groups.map((group) => (
        <section key={group.key} className={style.mobileGroup}>
          {group.label && (
            <h2
              id={`timeline-group-${group.key}`}
              className={style.mobileGroupLabel}
            >
              {group.label}
            </h2>
          )}
          <ul
            className={clsx("list-card", style.mobileCard)}
            aria-labelledby={
              group.label ? `timeline-group-${group.key}` : undefined
            }
            aria-label={
              group.label ? undefined : t("timeline.title", "Timeline")
            }
          >
            {group.entries.map((entry) => {
              if (entry.kind === "setting") {
                const { change } = entry;
                const Icon = mobileSettingIcons[change.kind];
                // Touch has no hover, so the device note sits in the sub line.
                const author =
                  describeAuthor(t, change) ?? joinedDeviceNote(change);
                return (
                  <li key={`setting-${changeKey(change)}`}>
                    <button
                      type="button"
                      className={clsx("list-row", style.mobileRow)}
                      data-icon
                      onClick={() => selectChange(change)}
                    >
                      <Icon aria-hidden />
                      <span className={style.mobileText}>
                        <span
                          className={clsx(
                            style.mobileTitle,
                            style.mobileTitleWrap,
                          )}
                        >
                          {describeChange(t, change)}
                        </span>
                        <span className={style.mobileSub}>
                          {author && (
                            <>
                              <span className={style.mobileSubLabel}>
                                {author}
                              </span>
                              <span className={style.mobileDot} aria-hidden>
                                ·
                              </span>
                            </>
                          )}
                          <span className={style.mobileTime}>
                            {mobileWhen(change.at)}
                          </span>
                        </span>
                      </span>
                      <ChevronRight
                        className={style.mobileChevron}
                        aria-hidden
                      />
                    </button>
                  </li>
                );
              }

              const isSpace = entry.kind === "space";
              const accent =
                entry.kind === "page" ? entry.page.color : undefined;
              const title = isSpace ? (
                entry.space.name || t("space.untitled", "Untitled space")
              ) : (
                <TitlePreview
                  title={entry.page.title}
                  titleMd={entry.page.titleMd}
                />
              );
              // Second line: an owning-space label for pages, a type label for
              // spaces.
              const label =
                entry.kind === "page"
                  ? entry.page.spaceId && spaceName.has(entry.page.spaceId)
                    ? // The starter space has no name yet; it still gets a label.
                      spaceName.get(entry.page.spaceId) ||
                      t("space.untitled", "Untitled space")
                    : null
                  : t("archive.typeSpace", "Space");
              const time = t("archive.archivedAgo", "Archived {{time}}", {
                time: mobileWhen(entry.at),
              });
              return (
                <li
                  key={`${entry.kind}-${isSpace ? entry.space.id : entry.page.id}`}
                >
                  <button
                    type="button"
                    className={clsx("list-row", style.mobileRow)}
                    data-icon
                    style={
                      accent
                        ? ({ "--row-accent": accent } as React.CSSProperties)
                        : undefined
                    }
                    onClick={() =>
                      isSpace
                        ? selectSpace(entry.space.id)
                        : selectPage(entry.page.id)
                    }
                  >
                    {isSpace ? (
                      <Box aria-hidden />
                    ) : (
                      <File className={style.pageIcon} aria-hidden />
                    )}
                    <span className={style.mobileText}>
                      <span className={style.mobileTitle}>{title}</span>
                      <span className={style.mobileSub}>
                        {label && (
                          <>
                            <span className={style.mobileSubLabel}>
                              {label}
                            </span>
                            <span className={style.mobileDot} aria-hidden>
                              ·
                            </span>
                          </>
                        )}
                        <span className={style.mobileTime}>{time}</span>
                      </span>
                    </span>
                    <ChevronRight className={style.mobileChevron} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );

  return (
    <div className={style.container}>
      <TopActionBarPortal>
        {isMobile ? (
          <span className={style.mobileHeader}>
            <b>{t("timeline.title", "Timeline")}</b>
            <span>{t("timeline.subtitle", "Archive and changes")}</span>
          </span>
        ) : (
          <span className={style.headerTitle} data-window-drag>
            {t("timeline.title", "Timeline")}
          </span>
        )}
        {!isMobile && selected && (
          <div className={style.headerPreview}>
            <span className={style.headerSelMeta}>
              {t("archive.archivedAgo", "Archived {{time}}", {
                time:
                  DateTime.fromISO(selected.archivedAt).toRelative({
                    locale: i18n.language,
                  }) ?? "",
              })}
            </span>
            <Button
              onClick={() => handleRestore(selected.id)}
              disabled={isPending}
            >
              <RotateCcw data-icon="inline-start" aria-hidden />
              {t("archive.restore", "Restore")}
            </Button>
          </div>
        )}
      </TopActionBarPortal>

      {isEmpty ? (
        <div className={style.empty}>
          <span className={style.emptyIcon}>
            <TimelineIcon width={28} height={28} />
          </span>
          <p className={style.emptyTitle}>
            {t("timeline.empty", "Nothing here yet")}
          </p>
          <p className={style.emptyHint}>
            {t(
              "timeline.emptyHint",
              "Changes to your spaces show up here. So do pages and spaces you archive, and you can restore them.",
            )}
          </p>
        </div>
      ) : isMobile ? (
        <>
          {mobileList}
          <Drawer
            open={selected !== null}
            onOpenChange={(open) => !open && setSelectedId(null)}
          >
            <DrawerContent>
              <DrawerTitle className="sr-only">
                {selected?.title || t("common.untitled", "Untitled")}
              </DrawerTitle>
              {selected && (
                <TimelinePreview
                  item={selected}
                  restoring={isPending}
                  onRestore={() => handleRestore(selected.id)}
                />
              )}
            </DrawerContent>
          </Drawer>
          <Drawer
            open={selectedChange !== null}
            onOpenChange={(open) => !open && setSelectedChangeKey(null)}
          >
            {/* Material sheets are as tall as what they hold. */}
            <DrawerContent fit={material}>
              <DrawerTitle className="sr-only">
                {selectedChange && describeChange(t, selectedChange)}
              </DrawerTitle>
              {selectedChange && (
                <ChangeDetails
                  change={selectedChange}
                  spaceName={selectedChangeSpace}
                  mobile
                />
              )}
            </DrawerContent>
          </Drawer>
          <Drawer
            open={selectedSpace !== null}
            onOpenChange={(open) => !open && setSelectedSpaceId(null)}
          >
            <DrawerContent fit={material}>
              <DrawerTitle className="sr-only">
                {selectedSpace?.name || t("space.untitled", "Untitled space")}
              </DrawerTitle>
              {selectedSpace && spaceRestore}
            </DrawerContent>
          </Drawer>
        </>
      ) : (
        <div className={clsx(style.split, isResizing && style.resizing)}>
          <div
            ref={listPaneRef}
            className={style.listPane}
            style={isFine ? { width: listWidth } : undefined}
          >
            <ScrollArea className={style.listScroll}>{list}</ScrollArea>
          </div>
          <div className={style.previewPane}>
            {isFine && (
              <div
                className={style.resizer}
                onMouseDown={startResizing}
                role="separator"
                aria-orientation="vertical"
                aria-label={t("timeline.resizeList", "Resize list")}
              />
            )}
            {selectedChange ? (
              <div className={style.detailsPane}>
                <ChangeDetails
                  change={selectedChange}
                  spaceName={selectedChangeSpace}
                  mobile={false}
                />
              </div>
            ) : selectedSpace ? (
              <div className={style.detailsPane}>{spaceRestore}</div>
            ) : selected ? (
              <TimelinePreview
                item={selected}
                restoring={isPending}
                onRestore={() => handleRestore(selected.id)}
                showHeader={false}
              />
            ) : (
              <div className={style.previewEmpty}>
                <span className={style.emptyIcon}>
                  <TimelineIcon width={24} height={24} />
                </span>
                <p>
                  {t(
                    "timeline.selectPrompt",
                    "Select an archived page to preview it",
                  )}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
