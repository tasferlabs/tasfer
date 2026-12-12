import { useState, useRef, useEffect } from "react";
import { Command } from "cmdk";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, ChevronRight, ChevronsUpDown, FileText, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchPages, type ISearchPage } from "@/app/api/pages.api";
import { TitlePreview } from "@/app/TitlePreview";
import type { PagePathSegment } from "@/platform/types";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Estimated row height; rows are measured once mounted. */
const ROW_HEIGHT = 32;

/** One row of the list: 30px on desktop, a 46px menu row on phone. */
const ROW_CLASS =
  "flex min-h-(--menu-row-h) cursor-pointer select-none items-center gap-2 rounded-(--radius-control-sm) px-2 py-1 data-[selected=true]:bg-hover mobile:gap-3 mobile:rounded-none mobile:px-4";

/**
 * Material's radio buttons for a pick list. Put it on a `list-card` with
 * `role="radiogroup"` whose rows are `role="radio"` buttons with
 * `aria-checked`. On Material each row gets a radio button at its start (a
 * 20px ring, with a 10px dot in the chosen one) and loses the check at its
 * end. It does nothing on glass or desktop, where the check marks the choice.
 *
 * Drawn on the row's `::after`, moved to the start, so a list whose rows are
 * built elsewhere (`SpaceSelect`) can take it through `className`.
 */
export const RADIO_ROWS = [
  "material:[&>[role=radio]]:after:order-first",
  "material:[&>[role=radio]]:after:mx-0.5",
  "material:[&>[role=radio]]:after:size-5",
  "material:[&>[role=radio]]:after:flex-none",
  "material:[&>[role=radio]]:after:rounded-full",
  "material:[&>[role=radio]]:after:border-2",
  "material:[&>[role=radio]]:after:bg-clip-content",
  "material:[&>[role=radio]]:after:p-[3px]",
  "material:[&>[aria-checked=false]]:after:border-muted-foreground",
  "material:[&>[aria-checked=true]]:after:border-primary",
  "material:[&>[aria-checked=true]]:after:bg-primary",
  "material:[&>[role=radio]>svg]:hidden",
].join(" ");

/**
 * A page's colour dot. A page with no colour of its own takes its nearest
 * coloured ancestor's, and one with none at all is a faint grey.
 */
function PageDot({
  page,
  className,
}: {
  page: ISearchPage;
  className?: string;
}) {
  const color =
    page.color ?? [...(page.path ?? [])].reverse().find((p) => p.color)?.color;
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-full", className)}
      style={{
        backgroundColor: color || "var(--page-color-default)",
        opacity: color ? 1 : 0.3,
      }}
    />
  );
}

interface PagePickerProps {
  spaceId: string | null;
  value?: ISearchPage | null;
  onChange: (page: ISearchPage | null) => void;
  noneLabel?: string;
  /** Says what picking does, in the pop-up's search field. Defaults to "Search pages...". */
  searchPlaceholder?: string;
  /** The page picked right now, when `value` is not held: its row gets a check. */
  currentId?: string | null;
  /** Pages that cannot be the parent — they and their subtrees are hidden. */
  excludeIds?: string[];
  showNoneOption?: boolean;
  className?: string;
  children?: React.ReactNode;
  popoverWidth?: number | string;
  align?: "start" | "center" | "end";
  /**
   * `list` lays the pages out as rows in one curved card, the way the phone's
   * sheets pick from a list. Defaults to the pop-up button.
   */
  variant?: "select" | "list";
}

/** A list this long gets a search field above it. */
const LIST_SEARCH_FROM = 8;
/** Rows drawn at once in the list; the search field reaches the rest. */
const LIST_MAX_ROWS = 50;

export function PagePicker({ variant = "select", ...props }: PagePickerProps) {
  return variant === "list" ? (
    <PagePickerList {...props} />
  ) : (
    <PagePickerSelect {...props} />
  );
}

/** Drops the pages that cannot be picked, with everything under them. */
function withoutExcluded(
  pages: ISearchPage[] | undefined,
  excludeIds?: string[],
) {
  if (!excludeIds?.length) return pages;
  return pages?.filter(
    (p) =>
      !excludeIds.includes(p.id) &&
      !p.path?.some((ancestor) => excludeIds.includes(ancestor.id)),
  );
}

function PagePickerList({
  spaceId,
  value,
  onChange,
  noneLabel,
  excludeIds,
  showNoneOption,
  className,
}: Omit<PagePickerProps, "variant">) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const { data: pages } = useSearchPages(search, {
    spaceId,
    enabled: !!spaceId,
    limit: null,
  });
  const filtered = withoutExcluded(pages, excludeIds) ?? [];

  // Whether to offer the search field is decided by the whole list, and must
  // not flip while someone is typing into it.
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    if (search === "" && pages) setIsLong(pages.length > LIST_SEARCH_FROM);
  }, [search, pages]);
  useEffect(() => setSearch(""), [spaceId]);

  const check = <Check aria-hidden />;

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {isLong && (
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("editor.searchPages", "Search pages...")}
          aria-label={t("editor.searchPages", "Search pages...")}
          // Material: an outlined field with no fill.
          className="surface-well h-(--field-h) w-full rounded-(--radius-field) px-(--field-px) outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring material:border material:border-edge material:bg-transparent material:shadow-none material:focus-visible:border-primary"
        />
      )}
      {/* Glass: a check at the end marks the choice. Material: a radio button
          at the start, and the page's colour dot moves to the end. */}
      <div role="radiogroup" className={cn("list-card", RADIO_ROWS)}>
        {showNoneOption && search === "" && (
          <button
            type="button"
            role="radio"
            aria-checked={!value}
            className="list-row"
            onClick={() => onChange(null)}
          >
            <span className="min-w-0 flex-1 truncate text-muted-foreground material:text-foreground">
              {noneLabel ?? t("page.noParent", "No parent (root)")}
            </span>
            {!value && check}
          </button>
        )}
        {filtered.slice(0, LIST_MAX_ROWS).map((page) => (
          <button
            key={page.id}
            type="button"
            role="radio"
            aria-checked={value?.id === page.id}
            className="list-row"
            onClick={() => onChange(page)}
          >
            <PageDot
              page={page}
              className="material:order-last material:mx-[7px]"
            />
            <span className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className="block truncate">
                <TitlePreview title={page.title} titleMd={page.titleMd} />
              </span>
              {page.path && <PathBreadcrumb path={page.path} />}
            </span>
            {value?.id === page.id && check}
          </button>
        ))}
        {filtered.length === 0 && search !== "" && (
          <p className="px-4 py-4 text-center text-muted-foreground">
            {t("page.noPagesFound", "No pages found")}
          </p>
        )}
      </div>
    </div>
  );
}

function PagePickerSelect({
  spaceId,
  value,
  onChange,
  noneLabel,
  searchPlaceholder,
  currentId,
  excludeIds,
  showNoneOption,
  className,
  children,
  popoverWidth,
  align = "start",
}: Omit<PagePickerProps, "variant">) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [anchorWidth, setAnchorWidth] = useState(0);

  // Held in state, not a ref: the popover mounts its content one pass after
  // this component renders, and the virtualizer has to hear about it or it
  // draws no rows until something else re-renders the picker.
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);

  // A parent must live in the picker's space, so this search stays scoped.
  // Uncapped: any page in the space must be reachable without typing, and
  // the list below only mounts the rows in view.
  const { data: pages } = useSearchPages(search, {
    spaceId,
    enabled: !!spaceId && open,
    limit: null,
  });

  const filtered = withoutExcluded(pages, excludeIds);

  const virtualizer = useVirtualizer({
    count: filtered?.length ?? 0,
    getScrollElement: () => listEl,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  useEffect(() => {
    if (open) {
      setSearch("");
      if (anchorRef.current) {
        setAnchorWidth(anchorRef.current.offsetWidth);
      }
    }
  }, [open]);

  const customTrigger = !!children;
  const pickedId = currentId ?? value?.id ?? null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {customTrigger ? (
        <PopoverTrigger asChild>{children}</PopoverTrigger>
      ) : (
        <PopoverAnchor asChild>
          <div
            ref={anchorRef}
            className={cn(
              // A well inside the dialog or sheet: page colour, hairline edge.
              // Material: an outlined field with no fill.
              "surface-well relative flex h-(--field-h) w-full min-w-0 items-center rounded-(--radius-field) transition-[color,box-shadow] has-focus-visible:ring-3 has-focus-visible:ring-ring material:border material:border-edge material:bg-transparent material:shadow-none material:has-focus-visible:border-primary",
              className,
            )}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 ps-(--field-px) outline-none"
              >
                {value && <PageDot page={value} />}
                <span
                  className={cn(
                    "flex-1 truncate text-start",
                    !value && "text-muted-foreground",
                  )}
                >
                  {value ? (
                    <TitlePreview title={value.title} titleMd={value.titleMd} />
                  ) : (
                    (noneLabel ?? t("common.none", "None"))
                  )}
                </span>
              </button>
            </PopoverTrigger>
            {/* With a "none" row in the list, that row is how to clear. */}
            {value && !showNoneOption && (
              <button
                type="button"
                aria-label={t("common.clear", "Clear")}
                className="grid h-full w-6 shrink-0 cursor-pointer place-items-center text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground mobile:w-11"
                onClick={() => onChange(null)}
              >
                <X size={14} />
              </button>
            )}
            <PopoverTrigger asChild>
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                className="grid h-full shrink-0 cursor-pointer place-items-center pe-2 ps-1 text-muted-foreground outline-none mobile:pe-3"
              >
                <ChevronsUpDown size={14} />
              </button>
            </PopoverTrigger>
          </div>
        </PopoverAnchor>
      )}
      <PopoverContent
        className="gap-0 overflow-hidden p-0"
        style={{
          width:
            popoverWidth ?? (customTrigger ? 260 : anchorWidth || undefined),
        }}
        align={align}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <Command shouldFilter={false}>
          <Command.Input
            ref={inputRef}
            value={search}
            onValueChange={setSearch}
            placeholder={
              searchPlaceholder ?? t("editor.searchPages", "Search pages...")
            }
            className="h-(--field-h) w-full border-b border-hairline bg-transparent px-3 outline-none placeholder:text-muted-foreground mobile:px-4"
          />
          <Command.List
            ref={setListEl}
            className="max-h-52 overflow-y-auto p-1 mobile:max-h-64 mobile:p-0"
          >
            <Command.Empty className="py-4 text-center text-muted-foreground">
              {t("page.noPagesFound", "No pages found")}
            </Command.Empty>
            {showNoneOption && (
              <Command.Item
                value="__none__"
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className={ROW_CLASS}
              >
                <FileText
                  size={14}
                  className="shrink-0 text-muted-foreground"
                />
                <span className="text-muted-foreground">
                  {noneLabel ?? t("page.noParent", "No parent (root)")}
                </span>
              </Command.Item>
            )}
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((row) => {
                const page = filtered![row.index];
                return (
                  <Command.Item
                    key={page.id}
                    value={page.id}
                    data-index={row.index}
                    ref={virtualizer.measureElement}
                    onSelect={() => {
                      onChange(page);
                      setOpen(false);
                    }}
                    className={cn("absolute inset-x-0 top-0", ROW_CLASS)}
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    <PageDot page={page} />
                    <div className="min-w-0 flex-1 flex gap-2">
                      <span className="truncate block">
                        <TitlePreview
                          title={page.title}
                          titleMd={page.titleMd}
                        />
                      </span>
                      {page.path && <PathBreadcrumb path={page.path} />}
                    </div>
                    {page.id === pickedId && (
                      <Check
                        size={14}
                        role="img"
                        aria-label={t("page.currentParent", "Current parent")}
                        className="shrink-0 text-muted-foreground mobile:text-primary material:text-foreground"
                      />
                    )}
                  </Command.Item>
                );
              })}
            </div>
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
function PathBreadcrumb({ path }: { path: PagePathSegment[] }) {
  const collapsed = path.length > 2;

  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex items-center gap-0.5 chrome-text-xs text-muted-foreground min-w-0 overflow-hidden">
            {collapsed ? (
              <>
                <span className="truncate max-w-[5rem]">
                  <TitlePreview
                    title={path[0].title}
                    titleMd={path[0].titleMd}
                    mathFontSize={12}
                  />
                </span>
                <ChevronRight
                  size={10}
                  className="shrink-0 opacity-50 rtl:rotate-180"
                />
                <span className="shrink-0">…</span>
                <ChevronRight
                  size={10}
                  className="shrink-0 opacity-50 rtl:rotate-180"
                />
                <span className="truncate max-w-[5rem]">
                  <TitlePreview
                    title={path[path.length - 1].title}
                    titleMd={path[path.length - 1].titleMd}
                    mathFontSize={12}
                  />
                </span>
              </>
            ) : (
              path.map((segment, i) => (
                <span
                  key={segment.id}
                  className="flex items-center gap-0.5 min-w-0"
                >
                  {i > 0 && (
                    <ChevronRight
                      size={10}
                      className="shrink-0 opacity-50 rtl:rotate-180"
                    />
                  )}
                  <span className="truncate max-w-[7rem]">
                    <TitlePreview
                      title={segment.title}
                      titleMd={segment.titleMd}
                      mathFontSize={12}
                    />
                  </span>
                </span>
              ))
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start">
          <div className="flex items-center gap-1 chrome-text-xs text-muted-foreground">
            {path.map((segment, i) => (
              <span key={segment.id} className="flex items-center gap-0.5">
                {i > 0 && (
                  <ChevronRight
                    size={10}
                    className="shrink-0 opacity-50 rtl:rotate-180"
                  />
                )}
                <span>
                  <TitlePreview
                    title={segment.title}
                    titleMd={segment.titleMd}
                    mathFontSize={12}
                  />
                </span>
              </span>
            ))}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
