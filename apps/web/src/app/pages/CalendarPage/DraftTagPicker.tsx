import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderTree,
  History,
  Search,
  X,
} from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import i18next from "i18next";
import { useTranslation } from "react-i18next";
import {
  getPages,
  useGetPages,
  useSearchPages,
  type IListPage,
  type ISearchPage,
} from "../../api/pages.api";
import { useOwnPrefsStore } from "@/app/contexts/OwnPrefsContext";
import {
  forgetParent,
  getRecentParents,
  PARENT_USAGE_PREF_PREFIX,
  type RecentParent,
} from "@/lib/parentUsage";
import { usePrefEntries } from "@/lib/usePrefEntries";
import { cn } from "@/lib/utils";
import { TitlePreview } from "../../TitlePreview";
import style from "./CalendarPage.module.css";

/** The slice of a page the drill path needs; ancestors carry no list metadata. */
type DrillEntry = {
  id: string;
  title: string;
  titleMd?: string;
  color?: string | null;
};

/** How many shortcut tags the "Recent" row offers before it starts scrolling. */
const RECENT_LIMIT = 6;

/** One tag in the picker: a live page row, plus the shortcut that surfaced it. */
type Tag = { page: IListPage; recent?: RecentParent };

/** One rendered row of tags — the shortcut row, or a level of the drill path. */
type TagRowModel = {
  key: string;
  recent: boolean;
  tags: Tag[];
  inheritedColor: string | null;
  openId: string | null;
  /** Index into the drill path; the shortcut row has none. */
  levelIndex?: number;
};

/**
 * A Google-Calendar-style drill-down parent picker for the event draft. The
 * draft's parent page is chosen from horizontally-scrollable rows of "tags":
 *
 *   • A "Recent" row leads with the parents this person files events under
 *     most, on any of their devices (see `@/lib/parentUsage`), so the page a
 *     run of events belongs under is one tap away instead of a drill from the
 *     top every time.
 *   • Row 0 lists the space's top-level pages.
 *   • Tapping a tag selects it as the parent — any page can hold sub-pages, so a
 *     branch is as valid a choice as a leaf.
 *   • A tag that HAS sub-pages also drills in on that same tap: a new row of its
 *     children drops down below (the rows above it stay, so the drill path reads
 *     top-to-bottom), leaving a deeper choice one tap away. Picking a child
 *     replaces the selection and closes the rows below it.
 *   • Tapping the selected tag again deselects it (back to root / no parent) and
 *     collapses the branch it opened.
 *
 * The rows are one keyboard widget rather than a run of tab stops: Tab moves in
 * and out of the picker as a whole, and the arrow keys move between tags. With
 * dozens of pages in a space, tabbing tag by tag would bury the rest of the
 * draft behind them.
 *
 * Drill state is intentionally local and ephemeral: the picker is mounted only
 * while a draft is open, so a fresh draft starts back at the top level. When it
 * mounts with a selection already made (e.g. picked via DraftParentSearch, or
 * pre-filled from the last used parent), the drill path opens to the selection's
 * ancestors so it appears selected in context.
 *
 * `full` draws it as a page list instead, one level at a time: see
 * {@link DraftTagList}.
 */
export function DraftTagPicker({
  full,
  ...props
}: DraftTagPickerProps & {
  /**
   * Draw the picker as a full-width page list that shows one level at a time,
   * for a sheet with room for it, instead of rows of tags.
   */
  full?: boolean;
}) {
  return full ? <DraftTagList {...props} /> : <DraftTagRows {...props} />;
}

interface DraftTagPickerProps {
  spaceId: string | null;
  value: ISearchPage | null;
  onChange: (page: ISearchPage | null) => void;
  /**
   * A page that cannot be the parent — itself, when the picker re-parents an
   * existing page. Hiding it hides its whole subtree too: rows only ever list
   * the children of a page the user drilled into, and a hidden tag can't be.
   */
  excludeId?: string;
}

/**
 * The `full` look of {@link DraftTagPicker}: the pages inside the chosen
 * parent as one card of full-width rows, like a space's page list on the
 * phone. Tapping a row makes that page the parent and shows its sub-pages in
 * place of the list; a page with none shows an empty card, since it can still
 * hold the new page.
 *
 * It keeps no state of its own: `value` is the level on screen (null for the
 * space's top level). The host steps back up by handing in the parent of
 * `value`, which {@link parentOf} builds.
 */
function DraftTagList({
  spaceId,
  value,
  onChange,
  excludeId,
}: DraftTagPickerProps) {
  const { t } = useTranslation();
  const { data } = useGetPages(spaceId, value?.id ?? null);
  const pages = excludeId ? data?.filter((p) => p.id !== excludeId) : data;
  // A page with no colour of its own takes its nearest coloured ancestor's,
  // which for every row here is the level on screen or one above it.
  const inherited =
    value?.color ??
    [...(value?.path ?? [])].reverse().find((p) => p.color)?.color ??
    null;

  // Nothing until the level has loaded: an empty card would read as "no pages".
  if (!pages) return null;

  return (
    <div
      className="list-card"
      role="group"
      aria-label={t("calendar.parentPage", "Parent page")}
    >
      {pages.map((page) => {
        const color = page.color ?? inherited;
        return (
          <button
            key={page.id}
            type="button"
            className="list-row"
            onClick={() =>
              onChange({
                id: page.id,
                title: page.title,
                titleMd: page.titleMd,
                parentId: page.parentId,
                spaceId: page.spaceId ?? spaceId,
                color: page.color ?? null,
                path: value
                  ? [
                      ...(value.path ?? []),
                      {
                        id: value.id,
                        title: value.title ?? "",
                        titleMd: value.titleMd ?? undefined,
                        color: value.color,
                      },
                    ]
                  : [],
              })
            }
          >
            <span
              aria-hidden
              className="inline-block size-2.5 shrink-0 rounded-full"
              style={{
                backgroundColor: color || "var(--page-color-default)",
                opacity: color ? 1 : 0.3,
              }}
            />
            <span className="block min-w-0 flex-1 truncate text-start">
              <TitlePreview title={page.title} titleMd={page.titleMd} />
            </span>
            {/* Every row opens: any page can hold the new one. Material rows
                carry no chevron. */}
            <span className="text-muted-foreground/60 material:hidden">
              <ChevronRight aria-hidden className="size-3.5 rtl:-scale-x-100" />
            </span>
          </button>
        );
      })}
      {pages.length === 0 && (
        <p className="px-4 py-4 text-center text-muted-foreground">
          {t("page.noPagesHere", "No pages here")}
        </p>
      )}
    </div>
  );
}

/**
 * The page one level above `page` in a `full` {@link DraftTagPicker}, rebuilt
 * from the path the picker handed out; null when `page` sits at the top level.
 */
export function parentOf(page: ISearchPage): ISearchPage | null {
  const path = page.path ?? [];
  const parent = path[path.length - 1];
  if (!parent) return null;
  return {
    id: parent.id,
    title: parent.title,
    titleMd: parent.titleMd,
    parentId: path[path.length - 2]?.id ?? null,
    spaceId: page.spaceId,
    color: parent.color ?? null,
    path: path.slice(0, -1),
  };
}

function DraftTagRows({
  spaceId,
  value,
  onChange,
  excludeId,
}: DraftTagPickerProps) {
  const { t } = useTranslation();
  // The pages we've drilled into (each has children). `drillPath[i]` is the
  // opened page whose children fill row `i + 1`; row 0 is always the top level.
  const [drillPath, setDrillPath] = useState<DrillEntry[]>(() =>
    (value?.path ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      titleMd: p.titleMd,
      color: p.color,
    })),
  );
  const levels: (string | null)[] = useMemo(
    () => [null, ...drillPath.map((p) => p.id)],
    [drillPath],
  );

  // The shortcut row is offered for a NEW page only. Re-parenting an existing
  // one must never offer a page inside its own subtree — that would cut the
  // subtree loose — and a stored shortcut carries no live ancestor chain to
  // prove it isn't one. The drill rows get that for free by hiding `excludeId`.
  const prefs = useOwnPrefsStore();
  // Watched so the row re-ranks when the stats land from the database or move
  // on another of the person's devices.
  const usageEntries = usePrefEntries(
    prefs,
    `${PARENT_USAGE_PREF_PREFIX}${spaceId ?? ""}.`,
  );
  // Shortcuts found to point at a deleted page. This device can only drop them
  // from its own tally; another device's copy stays until that device notices,
  // so they are skipped here to give their slots to live pages meanwhile.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const recents = useMemo(
    () =>
      excludeId
        ? []
        : getRecentParents(prefs, spaceId, { limit: RECENT_LIMIT, skip: gone }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `usageEntries` is the trigger
    [prefs, spaceId, excludeId, gone, usageEntries],
  );

  // One query per drill row, plus one per distinct shortcut parent: a shortcut
  // reads its live title, color and children out of its own parent's row, so a
  // renamed page shows its new name and a deleted one drops out by itself. The
  // keys match useGetPages, so rows the sidebar or a sibling picker already
  // loaded come from cache.
  const loadParents = useMemo(() => {
    const ids = [...levels];
    for (const r of recents)
      if (!ids.includes(r.parentId)) ids.push(r.parentId);
    return ids;
  }, [levels, recents]);

  const results = useQueries({
    queries: loadParents.map((parentId) => ({
      queryKey: ["pages", { spaceId, parentId, includeTasks: false }],
      queryFn: () => getPages(spaceId!, parentId),
      enabled: !!spaceId,
    })),
  });

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, IListPage[] | undefined>();
    loadParents.forEach((parentId, i) => map.set(parentId, results[i]?.data));
    return map;
  }, [loadParents, results]);

  // A shortcut whose page is gone frees its slot for a live one. Only act once
  // the row it would live in has actually loaded — an absent row means "not
  // known yet", not "deleted".
  useEffect(() => {
    if (!spaceId) return;
    const dead = recents.filter((r) => {
      const siblings = childrenOf.get(r.parentId);
      return siblings && !siblings.some((p) => p.id === r.id);
    });
    if (dead.length === 0) return;
    for (const r of dead) forgetParent(prefs, spaceId, r.id);
    setGone((prev) => new Set([...prev, ...dead.map((r) => r.id)]));
  }, [prefs, spaceId, recents, childrenOf]);

  const recentTags: Tag[] = useMemo(() => {
    const tags: Tag[] = [];
    for (const r of recents) {
      const live = childrenOf.get(r.parentId)?.find((p) => p.id === r.id);
      if (live) tags.push({ page: live, recent: r });
    }
    return tags;
  }, [recents, childrenOf]);

  const allRows: TagRowModel[] = useMemo(() => {
    const built: TagRowModel[] = [];

    if (recentTags.length > 0) {
      built.push({
        key: "__recent__",
        recent: true,
        tags: recentTags,
        inheritedColor: null,
        openId: null,
      });
    }

    // Color inherited by each row's tags when they have no color of their own,
    // matching the sidebar: a page falls back to its nearest colored ancestor.
    // Row 0 (top level) has no ancestor, so it inherits nothing.
    let inherited: string | null = null;
    levels.forEach((parentId, i) => {
      const rowInherited = inherited;
      const opened = drillPath[i];
      if (opened) inherited = opened.color ?? inherited;
      const pages = childrenOf.get(parentId);
      const visible = excludeId
        ? pages?.filter((p) => p.id !== excludeId)
        : pages;
      if (!visible || visible.length === 0) return;
      built.push({
        key: parentId ?? "__root__",
        recent: false,
        tags: visible.map((page) => ({ page })),
        inheritedColor: i === 0 ? null : rowInherited,
        openId: drillPath[i]?.id ?? null,
        levelIndex: i,
      });
    });

    return built;
  }, [recentTags, childrenOf, levels, drillPath, excludeId]);

  // What is actually on screen — and so what the arrow keys move through.
  const rows: TagRowModel[] = useMemo(() => {
    const shown = [...allRows];
    // An event filed under a page the rows never showed (a stale stored path
    // the tree can't reopen) must still show its answer. The chosen parent
    // stays on screen as a row of its own — tapping it clears the choice,
    // exactly as tapping it anywhere else would.
    if (
      value &&
      !shown.some((r) => r.tags.some((t) => t.page.id === value.id))
    ) {
      shown.push({
        key: "__selection__",
        recent: false,
        tags: [
          {
            page: {
              id: value.id,
              title: value.title ?? "",
              titleMd: value.titleMd ?? undefined,
              parentId: value.parentId,
              order: 0,
              // Unknown, and moot: a lone selection is nothing to drill from.
              hasChildren: false,
              spaceId: value.spaceId,
              color: value.color,
            },
          },
        ],
        inheritedColor:
          [...(value.path ?? [])].reverse().find((p) => p.color)?.color ?? null,
        openId: null,
      });
    }
    return shown;
  }, [allRows, value]);

  // ── Roving focus ──
  //
  // One tab stop for the whole picker; the arrows move between tags. The stop
  // sits on the chosen parent when there is one, so tabbing in lands on the
  // answer rather than at the far left of a long row.
  const [cursor, setCursor] = useState<{ row: number; col: number } | null>(
    null,
  );
  // Set only while a key is moving the cursor, so pointer and Tab focus update
  // the roving index without the effect yanking focus back.
  const keyNavRef = useRef(false);
  const buttonsRef = useRef(new Map<string, HTMLButtonElement | null>());

  const selectedPos = useMemo(() => {
    if (!value) return null;
    for (let row = 0; row < rows.length; row++) {
      const col = rows[row]!.tags.findIndex((tag) => tag.page.id === value.id);
      if (col >= 0) return { row, col };
    }
    return null;
  }, [rows, value]);

  // Rows come and go as branches open and close, so a stored cursor is clamped
  // back onto a tag that exists rather than trusted.
  const raw = cursor ?? selectedPos ?? { row: 0, col: 0 };
  const row = Math.min(raw.row, Math.max(0, rows.length - 1));
  const col = Math.min(raw.col, Math.max(0, (rows[row]?.tags.length ?? 1) - 1));

  useEffect(() => {
    if (!keyNavRef.current) return;
    keyNavRef.current = false;
    const el = buttonsRef.current.get(`${row}:${col}`);
    // focus() on its own scrolls an off-screen tag to the center in Chromium,
    // so leave the scrolling to scrollIntoView, which moves it just enough.
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [row, col]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const rowTags = rows[row]?.tags.length ?? 0;
      if (rowTags === 0) return;
      // Rows read start-to-end, so "next" follows the writing direction.
      const forward = i18next.dir() === "rtl" ? "ArrowLeft" : "ArrowRight";
      const back = forward === "ArrowRight" ? "ArrowLeft" : "ArrowRight";

      let next: { row: number; col: number } | null = null;
      if (e.key === forward) {
        next = { row, col: Math.min(col + 1, rowTags - 1) };
      } else if (e.key === back) {
        next = { row, col: Math.max(col - 1, 0) };
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const nextRow = Math.min(
          Math.max(row + (e.key === "ArrowDown" ? 1 : -1), 0),
          rows.length - 1,
        );
        next = {
          row: nextRow,
          col: Math.min(col, (rows[nextRow]?.tags.length ?? 1) - 1),
        };
      } else if (e.key === "Home") {
        next = { row, col: 0 };
      } else if (e.key === "End") {
        next = { row, col: rowTags - 1 };
      }
      if (!next) return;

      e.preventDefault();
      keyNavRef.current = true;
      setCursor(next);
    },
    [rows, row, col],
  );

  // A selection can also arrive from outside the rows: a new draft opens
  // pre-tagged with the last parent it was filed under, with the picker already
  // mounted, so it cannot reopen the branch by remounting the way a search pick
  // does. When the chosen page's own row isn't open, reopen the path down to it
  // — a parent lit nowhere reads as no parent at all.
  const valueId = value?.id;
  const valueParentId = value?.parentId ?? null;
  const valuePath = value?.path;
  // Before paint, so a pre-filled parent is never briefly stranded in the lone
  // selection row on its way to being lit in the tree.
  useLayoutEffect(() => {
    if (!valueId || levels.includes(valueParentId)) return;
    const next = (valuePath ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      titleMd: p.titleMd,
      color: p.color,
    }));
    setDrillPath((prev) =>
      prev.length === next.length && prev.every((p, i) => p.id === next[i]!.id)
        ? // An ancestor chain that doesn't lead to the page (a stale stored
          // path) would otherwise re-run this forever.
          prev
        : next,
    );
  }, [valueId, valueParentId, valuePath, levels]);

  // ── Picking ──

  const select = (page: IListPage, ancestors: DrillEntry[]) => {
    // Select it, and — if it has sub-pages — open them as the next row so a
    // deeper choice stays one tap away without losing this one.
    setDrillPath(
      page.hasChildren
        ? [
            ...ancestors,
            {
              id: page.id,
              title: page.title,
              titleMd: page.titleMd,
              color: page.color,
            },
          ]
        : ancestors,
    );
    onChange({
      id: page.id,
      title: page.title,
      titleMd: page.titleMd,
      parentId: page.parentId,
      spaceId: page.spaceId ?? null,
      color: page.color ?? null,
      path: ancestors.map((p) => ({
        id: p.id,
        title: p.title,
        titleMd: p.titleMd,
        color: p.color,
      })),
    });
  };

  const pick = (rowModel: TagRowModel, tag: Tag) => {
    // Tapping the current choice again undoes it: no parent, and the branch it
    // opened collapses with it.
    if (value?.id === tag.page.id) {
      setDrillPath(
        rowModel.levelIndex === undefined
          ? []
          : drillPath.slice(0, rowModel.levelIndex),
      );
      onChange(null);
      return;
    }
    if (rowModel.levelIndex !== undefined) {
      // Anything drilled BELOW this level is replaced by this new choice.
      select(tag.page, drillPath.slice(0, rowModel.levelIndex));
      return;
    }
    // A shortcut jumps straight to a page that may sit deep in the tree, so it
    // brings the whole branch with it: the rows reopen down the page's ancestor
    // chain, leaving it selected in context rather than out of nowhere.
    select(
      tag.page,
      (tag.recent?.path ?? []).map((p) => ({
        id: p.id,
        title: p.title,
        titleMd: p.titleMd,
        color: p.color,
      })),
    );
  };

  // Both sections answer the same question, so each row is drawn the same way
  // wherever it sits; `rowIndex` is its place in the visible grid, which is
  // what the arrow keys move through.
  const renderRow = (rowModel: TagRowModel, rowIndex: number) => (
    <ScrollableTagRow
      key={rowModel.key}
      tagCount={rowModel.tags.length}
      nested={
        !rowModel.recent &&
        rowModel.levelIndex !== undefined &&
        rowModel.levelIndex !== 0
      }
    >
      {rowModel.tags.map((tag, colIndex) => {
        const page = tag.page;
        const isSelected = page.id === value?.id;
        const isOpen = page.id === rowModel.openId;
        const inherited = tag.recent
          ? ([...tag.recent.path].reverse().find((p) => p.color)?.color ?? null)
          : rowModel.inheritedColor;
        const resolvedColor = page.color ?? inherited;
        const key = `${rowIndex}:${colIndex}`;
        return (
          <button
            key={page.id}
            ref={(el) => {
              buttonsRef.current.set(key, el);
            }}
            type="button"
            tabIndex={rowIndex === row && colIndex === col ? 0 : -1}
            aria-pressed={isSelected}
            className={cn(
              style.draftTag,
              isSelected && style.draftTagSelected,
              isOpen && style.draftTagOpen,
            )}
            // The desktop popover tints the whole tag with this instead of
            // showing the dot.
            style={
              resolvedColor
                ? { ["--tag-color" as string]: resolvedColor }
                : undefined
            }
            onFocus={() => setCursor({ row: rowIndex, col: colIndex })}
            onClick={() => pick(rowModel, tag)}
          >
            <span
              className={style.draftTagDot}
              style={{
                backgroundColor: resolvedColor || "var(--page-color-default)",
                opacity: resolvedColor ? 1 : 0.3,
              }}
            />
            <span className={style.draftTagLabel}>
              <TitlePreview
                title={page.title}
                titleMd={page.titleMd}
                mathFontSize={12}
              />
            </span>
            {!rowModel.recent && page.hasChildren && (
              // Selected and open are independent now that a branch can be
              // both: the fill says "this is the parent", the chevron says
              // whether its children are showing below.
              <ChevronRight
                size={13}
                className={cn(
                  style.draftTagChevron,
                  isOpen && style.draftTagChevronOpen,
                )}
              />
            )}
          </button>
        );
      })}
    </ScrollableTagRow>
  );

  return (
    <div
      className={style.draftTagLevels}
      role="group"
      aria-label={t("calendar.parentPage", "Parent page")}
      onKeyDown={handleKeyDown}
    >
      {recentTags.length > 0 && (
        <div className={style.draftTagSectionLabel}>
          <History size={11} aria-hidden />
          {t("common.recent", "Recent")}
        </div>
      )}
      {rows
        .filter((r) => r.recent)
        .map((rowModel) => renderRow(rowModel, rows.indexOf(rowModel)))}

      <div
        className={cn(
          style.draftTagLevelGroup,
          // Only needs the gap when there is something above to part from.
          recentTags.length > 0 && style.draftTagLevelGroupParted,
        )}
      >
        {/* Named only when there is a shortcut section to tell it apart from. */}
        {recentTags.length > 0 && (
          <div className={style.draftTagSectionLabel}>
            <FolderTree size={11} aria-hidden />
            {t("calendar.allPages", "All pages")}
          </div>
        )}
        {rows
          .filter((r) => !r.recent && r.key !== "__selection__")
          .map((rowModel) => renderRow(rowModel, rows.indexOf(rowModel)))}
      </div>

      {/* The chosen parent, when neither section is showing it. */}
      {rows
        .filter((r) => r.key === "__selection__")
        .map((rowModel) => renderRow(rowModel, rows.indexOf(rowModel)))}
    </div>
  );
}

/**
 * One horizontally scrolling row of tags, flanked by arrow buttons once it has
 * more tags than fit. A swipe or trackpad scrolls the row just as well; the
 * arrows are for a mouse wheel that only scrolls vertically, and for anyone who
 * wouldn't guess the row scrolls at all. They stay out of the tab order — the
 * picker's arrow keys already walk the tags and bring each one into view.
 *
 * The arrows sit beside the row rather than over it, so they never cover a tag.
 * The forward arrow stays in place once the row overflows, disabled at the end.
 * The back arrow shows only once the row has left its start, so the first tag
 * lines up with the rows around it; its room is taken out of the scroll as it
 * comes and given back as it goes, so the tags hold still rather than jump.
 */
function ScrollableTagRow({
  nested,
  tagCount,
  children,
}: {
  nested: boolean;
  /** Re-measures when tags come or go, which resizes the content, not the row. */
  tagCount: number;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  // Where the first tag sat on screen at the last measure, so the row can be
  // scrolled to hold it there when the back arrow comes or goes.
  const anchorRef = useRef<number | null>(null);
  // A forward click's destination, from where the row starts without the back
  // arrow, while that click is still bringing the arrow in.
  const pendingRef = useRef<number | null>(null);
  const [overflow, setOverflow] = useState({
    any: false,
    back: false,
    forward: false,
  });

  const measure = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    anchorRef.current =
      el.firstElementChild?.getBoundingClientRect().left ?? null;
    // RTL rows scroll from 0 into negative offsets, so the distance from the
    // start is the magnitude either way.
    const fromStart = Math.abs(el.scrollLeft);
    const next = {
      any: el.scrollWidth > el.clientWidth + 1,
      // Counted from where the row starts without the arrow: while it shows,
      // the first stretch of scroll is the arrow's own room.
      back: fromStart - backArrowRoom(el, backRef.current) > 1,
      forward: fromStart + el.clientWidth < el.scrollWidth - 1,
    };
    setOverflow((prev) =>
      prev.any === next.any &&
      prev.back === next.back &&
      prev.forward === next.forward
        ? prev
        : next,
    );
  }, []);

  // The back arrow just came or went, moving the row's start by its room.
  // Scroll by the same amount so the first tag — and every tag after it —
  // stays where it was on screen.
  const backShownRef = useRef(false);
  useLayoutEffect(() => {
    if (backShownRef.current === overflow.back) return;
    backShownRef.current = overflow.back;
    const el = rowRef.current;
    const first = el?.firstElementChild;
    if (!el || !first || anchorRef.current === null) return;
    el.scrollLeft += first.getBoundingClientRect().left - anchorRef.current;
    // Moving the scroll cut short the click that brought the arrow in; carry
    // on to where it was headed, now past the arrow's room as well.
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending !== null && overflow.back) {
      el.scrollTo({
        left: scrollSign(el) * (pending + backArrowRoom(el, backRef.current)),
        behavior: "smooth",
      });
    }
  }, [overflow.back]);

  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    measure();
    // Tags change width on their own too: a title's math typesets after it
    // first paints.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [measure, tagCount]);

  const scroll = (direction: 1 | -1) => {
    const el = rowRef.current;
    if (!el) return;
    const room = backArrowRoom(el, backRef.current);
    // Most of a row's width, leaving a tag's edge in view for continuity.
    // Going back, it stops where the arrow's room begins: the arrow hides
    // there, and giving its room back lands the row at its true start.
    const target = Math.max(
      room,
      Math.abs(el.scrollLeft) + direction * el.clientWidth * 0.8,
    );
    if (!overflow.back) pendingRef.current = target;
    el.scrollTo({ left: scrollSign(el) * target, behavior: "smooth" });
  };

  const arrow = (direction: 1 | -1) => {
    const forward = direction === 1;
    return (
      <button
        ref={forward ? undefined : backRef}
        type="button"
        tabIndex={-1}
        disabled={forward && !overflow.forward}
        className={style.draftTagScroll}
        aria-label={
          forward
            ? t("calendar.showMorePages", "Show more pages")
            : t("calendar.showPreviousPages", "Show previous pages")
        }
        // Leave focus on the tag it was on, so the arrow keys carry on from there.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => scroll(direction)}
      >
        {forward ? (
          <ChevronRight size={14} className={style.draftTagScrollIcon} />
        ) : (
          <ChevronLeft size={14} className={style.draftTagScrollIcon} />
        )}
      </button>
    );
  };

  return (
    <div
      className={cn(style.draftTagRowFrame, nested && style.draftTagRowNested)}
    >
      {overflow.back && arrow(-1)}
      <div ref={rowRef} className={style.draftTagRow} onScroll={measure}>
        {children}
      </div>
      {overflow.any && arrow(1)}
    </div>
  );
}

/** RTL rows scroll into negative offsets; LTR rows into positive ones. */
function scrollSign(row: HTMLElement) {
  return getComputedStyle(row).direction === "rtl" ? -1 : 1;
}

/** The room a row's back arrow takes from it while showing: 0 while hidden. */
function backArrowRoom(row: HTMLElement, back: HTMLElement | null) {
  const frame = row.parentElement;
  if (!back || !frame) return 0;
  return (
    back.offsetWidth + (parseFloat(getComputedStyle(frame).columnGap) || 0)
  );
}

/**
 * Search mode of the draft parent picker: swaps in for the tag rows while the
 * user types, showing a flat, keyboard-navigable list over ALL pages in the
 * space with each result's ancestor path — flat, so a deep page is reachable
 * without drilling to it. Selecting hands the page back to the host, which
 * returns to browse mode; DraftTagPicker then remounts with the drill path
 * opened to the selection.
 */
export function DraftParentSearch({
  spaceId,
  onSelect,
  onCancel,
  excludeId,
}: {
  spaceId: string | null;
  onSelect: (page: ISearchPage) => void;
  onCancel: () => void;
  /** See {@link DraftTagPicker}; here its descendants have to go too. */
  excludeId?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  // Scoped: the draft is tagged onto a page inside its own space.
  const { data: allResults } = useSearchPages(query, {
    spaceId,
    enabled: !!spaceId,
  });
  const results = excludeId
    ? allResults?.filter(
        (p) =>
          p.id !== excludeId &&
          !p.path?.some((ancestor) => ancestor.id === excludeId),
      )
    : allResults;
  // Results shrink as the query narrows; keep the highlight on a real row.
  const active = Math.min(activeIndex, (results?.length ?? 0) - 1);
  const listRef = useRef<HTMLDivElement>(null);
  // Only the arrow keys drag the scroller along: hovering a row also moves the
  // highlight, and scrolling then would pull the list out from under the mouse.
  const keyNavRef = useRef(false);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!keyNavRef.current) return;
    keyNavRef.current = false;
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      // Back out of search only. A host that claims Escape at the window level
      // (the desktop popover does, to close the draft) gets it before this
      // handler and must route it to `onCancel` itself; this covers the rest.
      e.stopPropagation();
      onCancel();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      keyNavRef.current = true;
      setActiveIndex(Math.min(active + 1, (results?.length ?? 0) - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      keyNavRef.current = true;
      setActiveIndex(Math.max(active - 1, 0));
    } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      // Plain Enter picks the highlighted result; Ctrl/Cmd+Enter stays the
      // popover-wide save shortcut.
      e.preventDefault();
      const page = results?.[active];
      if (page) onSelect(page);
    }
  };

  return (
    <div className={style.parentSearch}>
      <div className={style.parentSearchInputRow}>
        <Search size={14} className={style.previewRowIcon} />
        <input
          autoFocus
          className={style.parentSearchInput}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={t("editor.searchPages", "Search pages...")}
        />
        <button
          type="button"
          className={style.parentSearchClear}
          onClick={onCancel}
          aria-label={t("common.cancel", "Cancel")}
        >
          <X size={14} />
        </button>
      </div>
      {results &&
        (results.length === 0 ? (
          <div className={style.parentSearchEmpty}>
            {t("page.noPagesFound", "No pages found")}
          </div>
        ) : (
          <div
            ref={listRef}
            className={style.parentSearchResults}
            role="listbox"
          >
            {results.map((page, i) => {
              const resolvedColor =
                page.color ??
                (page.path
                  ? [...page.path].reverse().find((p) => p.color)?.color
                  : null);
              return (
                <button
                  key={page.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={cn(
                    style.parentSearchItem,
                    i === active && style.parentSearchItemActive,
                  )}
                  onMouseMove={(e) => {
                    // A still pointer doesn't count: when the arrow keys
                    // scroll the list, rows slide under it and would drag the
                    // highlight back to wherever it rests.
                    const last = pointerRef.current;
                    pointerRef.current = { x: e.clientX, y: e.clientY };
                    if (last && last.x === e.clientX && last.y === e.clientY)
                      return;
                    if (i !== active) setActiveIndex(i);
                  }}
                  onClick={() => onSelect(page)}
                >
                  <span
                    className={style.draftTagDot}
                    style={{
                      backgroundColor:
                        resolvedColor || "var(--page-color-default)",
                      opacity: resolvedColor ? 1 : 0.3,
                    }}
                  />
                  <span className={style.parentSearchTitle}>
                    <TitlePreview
                      title={page.title}
                      titleMd={page.titleMd}
                      mathFontSize={12}
                    />
                  </span>
                  {page.path && page.path.length > 0 && (
                    <span className={style.parentSearchPath}>
                      {page.path.map((s, j) => (
                        <Fragment key={s.id}>
                          {j > 0 && " / "}
                          <TitlePreview
                            title={s.title}
                            titleMd={s.titleMd}
                            mathFontSize={11}
                          />
                        </Fragment>
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
    </div>
  );
}
