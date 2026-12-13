import { cn } from "@/lib/utils";
import { Command } from "cmdk";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { DateTime } from "luxon";
import { Popover } from "radix-ui";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import { useOwnPrefsStore } from "@/app/contexts/OwnPrefsContext";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import {
  buildZoneEntries,
  cityLabel,
  filterZones,
  formatGmtOffset,
  groupZonesByRegion,
  pushRecentZone,
  readRecentZones,
  regionLabelKey,
  timeOfDayColor,
  withZone,
  zoneOffsetMinutes,
  zoneRegion,
  type ZoneEntry,
  type ZoneGroup,
} from "./timezoneData";

/** English fallbacks for the region headings, paired with `regionLabelKey`. */
const REGION_FALLBACKS: Record<string, string> = {
  Africa: "Africa",
  America: "Americas",
  Antarctica: "Antarctica",
  Arctic: "Arctic",
  Asia: "Asia",
  Atlantic: "Atlantic",
  Australia: "Australia",
  Europe: "Europe",
  Indian: "Indian Ocean",
  Pacific: "Pacific",
  UTC: "UTC",
};

/** cmdk value of the "follow the device" row; never a zone id. */
const DEVICE_ITEM = "device:system";

/**
 * Searchable time-zone picker. The list shows each zone's live local time
 * with a time-of-day dot. Search accepts city names, localized zone names,
 * and offsets ("+2", "gmt-5", "utc+5:30").
 *
 * On a touch layout it opens as a bottom sheet instead of a popover: a popover
 * anchored to the trigger leaves ~7 rows of a 400-zone list visible, and the
 * soft keyboard — which Radix cannot position around, since it anchors against
 * the layout viewport — covers what is left. The sheet is nearly full height,
 * lifts its content above the keyboard, and does NOT focus the search field on
 * open, so the list is what you see first and the keyboard only appears if you
 * ask for it. The full list is grouped by region there rather than sorted by
 * offset; see `groupZonesByRegion`.
 */
export function TimezonePicker({
  value,
  onChange,
  isSystem,
  onUseSystem,
  disabled,
  className,
}: {
  /** IANA zone identifier, e.g. "Europe/Stockholm". */
  value: string;
  onChange: (zoneId: string) => void;
  /** Whether the host currently follows the device zone rather than `value`. */
  isSystem?: boolean;
  /**
   * Selects "follow this device" instead of a fixed zone. When given, the list
   * offers it as the first suggestion; otherwise the device zone is suggested
   * as an ordinary fixed zone.
   */
  onUseSystem?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const ownPrefs = useOwnPrefsStore();
  const locale = i18n.language || "en";
  const { isMobile } = useMobileLayout();
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);
  const [search, setSearch] = useState("");
  const [highlighted, setHighlighted] = useState("");
  const [recents, setRecents] = useState<string[]>([]);
  const [now, setNow] = useState(() => DateTime.local());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Minute-aligned tick so the trigger and list times stay live.
  useEffect(() => {
    let timeout: number;
    const schedule = () => {
      timeout = window.setTimeout(
        () => {
          setNow(DateTime.local());
          schedule();
        },
        60_000 - (Date.now() % 60_000) + 250,
      );
    };
    schedule();
    return () => window.clearTimeout(timeout);
  }, []);

  // Building the full zone list instantiates one formatter per zone, so it
  // is deferred until the picker is first opened.
  const baseEntries = useMemo(
    () => (everOpened ? buildZoneEntries(locale) : []),
    [everOpened, locale],
  );
  const entries = useMemo(
    () => (everOpened ? withZone(baseEntries, value) : []),
    [everOpened, baseEntries, value],
  );

  // Offsets are keyed to the hour, not to the minute tick: resolving 400 zones
  // and re-sorting them is the expensive part of this list, and a zone's offset
  // only moves at a DST transition — which always lands on an hour boundary.
  const offsetsAt = useMemo(() => now.startOf("hour"), [now]);
  const offsets = useMemo(
    () =>
      new Map(
        entries.map((entry) => [entry.id, zoneOffsetMinutes(entry.id, offsetsAt)]),
      ),
    [entries, offsetsAt],
  );

  const sorted = useMemo(
    () =>
      [...entries].sort(
        (a, b) =>
          (offsets.get(a.id) ?? 0) - (offsets.get(b.id) ?? 0) ||
          a.city.localeCompare(b.city),
      ),
    [entries, offsets],
  );

  const filtered = useMemo(
    () => filterZones(sorted, search, offsets),
    [sorted, search, offsets],
  );

  const regionLabel = useCallback(
    (region: string) => {
      const key = regionLabelKey(region);
      return key ? t(key, REGION_FALLBACKS[region] ?? region) : region;
    },
    [t],
  );

  const groups: ZoneGroup[] = useMemo(
    () =>
      isMobile
        ? groupZonesByRegion(entries, regionLabel, locale)
        : [
            {
              region: "all",
              label: t("timezone.allZones", "All time zones"),
              entries: sorted,
            },
          ],
    [isMobile, entries, regionLabel, locale, sorted, t],
  );

  const byId = useMemo(() => {
    const map = new Map<string, ZoneEntry>();
    for (const entry of entries) map.set(entry.id.toLowerCase(), entry);
    return map;
  }, [entries]);

  const localZoneId = useMemo(() => DateTime.local().zoneName, []);
  const pinned = useMemo(() => {
    // With a device row of its own the device zone is already suggested; as a
    // fixed zone it would read as a duplicate of the row above it.
    const ids = onUseSystem ? recents : [localZoneId, ...recents];
    const seen = new Set<string>();
    const result: ZoneEntry[] = [];
    for (const id of ids) {
      const entry = byId.get(id.toLowerCase());
      if (entry && !seen.has(entry.id)) {
        seen.add(entry.id);
        result.push(entry);
      }
    }
    return result;
  }, [onUseSystem, localZoneId, recents, byId]);

  // One shared formatter: a zone's wall time is (UTC now + offset) read as UTC.
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC",
      }),
    [locale],
  );
  // Zones sharing an offset share a clock face, so the whole list only needs
  // one formatted time and one dot color per distinct offset (~40, not ~400).
  const zoneDisplay = useMemo(() => {
    const cache = new Map<number, { time: string; color: string }>();
    const utc = now.toUTC();
    return (offsetMinutes: number) => {
      let display = cache.get(offsetMinutes);
      if (!display) {
        display = {
          time: timeFormatter.format(
            new Date(now.toMillis() + offsetMinutes * 60_000),
          ),
          color: timeOfDayColor(
            (utc.hour + utc.minute / 60 + offsetMinutes / 60 + 24) % 24,
          ),
        };
        cache.set(offsetMinutes, display);
      }
      return display;
    };
  }, [timeFormatter, now]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setEverOpened(true);
      const storedRecents = readRecentZones(ownPrefs);
      setRecents(storedRecents);
      // Highlight the pinned copy when there is one, so opening lands on the
      // Suggested group instead of scrolling past it into the full list. The
      // device zone only has one when it is suggested as a fixed zone.
      const isPinned =
        storedRecents.includes(value) ||
        (!onUseSystem && value === localZoneId);
      setHighlighted(
        isSystem && onUseSystem
          ? DEVICE_ITEM
          : `${isPinned ? "pinned" : "all"}:${value}`,
      );
    } else {
      setSearch("");
    }
  };

  const handleSearchChange = (nextSearch: string) => {
    setSearch(nextSearch);
    // Results change entirely, so any previous scroll position is stale.
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: 0 });
    });
  };

  const handleSelect = (itemValue: string) => {
    if (itemValue === DEVICE_ITEM) {
      onUseSystem?.();
      setOpen(false);
      setSearch("");
      return;
    }
    const zoneId = itemValue.slice(itemValue.indexOf(":") + 1);
    const entry = byId.get(zoneId.toLowerCase());
    if (!entry) return;
    pushRecentZone(ownPrefs, entry.id);
    onChange(entry.id);
    setOpen(false);
    setSearch("");
  };

  const selectedOffset = zoneOffsetMinutes(value, now);

  /**
   * One list row. `subtitle` is only rendered on the touch layout, where the
   * row is two lines tall to clear a 44px touch target anyway.
   */
  const renderItem = ({
    itemValue,
    offset,
    title,
    subtitle,
    isSelected,
  }: {
    itemValue: string;
    offset: number;
    title: string;
    subtitle: string;
    isSelected: boolean;
  }) => {
    const { time, color } = zoneDisplay(offset);
    return (
      <Command.Item
        key={itemValue}
        value={itemValue}
        onSelect={handleSelect}
        // Off-screen rows skip layout and paint; the row heights are fixed, so
        // the placeholder size is exact and the scrollbar never shifts.
        className={cn(
          "cursor-default select-none [content-visibility:auto]",
          "data-[selected=true]:bg-selected",
          isMobile
            ? // Material: a plain two-line row, 72px, edge to edge in the
              // sheet with its content 24px in.
              "flex min-h-[52px] items-center gap-3 rounded-2xl px-3 py-1.5 [contain-intrinsic-size:auto_52px] material:min-h-[72px] material:gap-4 material:rounded-none material:px-6 material:py-2 material:[contain-intrinsic-size:auto_72px]"
            : "chrome-text flex min-h-(--menu-row-h) items-center gap-2 rounded-control px-2 [contain-intrinsic-size:auto_30px]",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "shrink-0 rounded-full ring-1 ring-foreground/15",
            // Material: the dot stands where a row's 24px icon would.
            isMobile ? "size-2.5 material:mx-[7px]" : "size-2",
          )}
          style={{ background: color }}
        />
        {isMobile ? (
          <span className="min-w-0 flex-1">
            <span className="chrome-text block truncate">{title}</span>
            <span className="chrome-text-xs block truncate text-muted-foreground material:text-[14px] material:leading-5">
              {subtitle}
            </span>
          </span>
        ) : (
          <>
            <span className="truncate">{title}</span>
            <span className="chrome-text-xs shrink-0 text-muted-foreground tabular-nums">
              {formatGmtOffset(offset)}
            </span>
          </>
        )}
        {/* Desktop: the check sits before the time, so the times stay in one
            column down the row's end whichever row is selected. */}
        {!isMobile && isSelected && (
          <CheckIcon className="ms-auto size-4 shrink-0" />
        )}
        <span
          className={cn(
            "chrome-text-xs shrink-0 tabular-nums text-muted-foreground",
            // Material: what a row says at its end is 14/20.
            isMobile
              ? "material:text-[14px] material:leading-5"
              : !isSelected && "ms-auto",
          )}
        >
          {time}
        </span>
        {isMobile && (
          <span className="flex size-4 shrink-0 items-center justify-center material:size-6">
            {isSelected && (
              <CheckIcon className="size-4 material:size-6 material:text-accent-text" />
            )}
          </span>
        )}
      </Command.Item>
    );
  };

  /** `showRegion`: rows in a flat list carry the region their group would name. */
  const renderRow = (entry: ZoneEntry, prefix: string, showRegion = false) => {
    const offset = offsets.get(entry.id) ?? 0;
    const gmt = formatGmtOffset(offset);
    return renderItem({
      itemValue: `${prefix}:${entry.id}`,
      offset,
      title: entry.city,
      subtitle: showRegion
        ? `${regionLabel(zoneRegion(entry.id))} · ${gmt}`
        : gmt,
      isSelected: entry.id === value && !isSystem,
    });
  };

  const deviceRow = onUseSystem
    ? renderItem({
        itemValue: DEVICE_ITEM,
        offset: offsets.get(localZoneId) ?? zoneOffsetMinutes(localZoneId, now),
        title: t("timezone.deviceZone", "Device time zone"),
        subtitle: `${cityLabel(localZoneId)} · ${formatGmtOffset(
          offsets.get(localZoneId) ?? zoneOffsetMinutes(localZoneId, now),
        )}`,
        isSelected: isSystem === true,
      })
    : null;

  const list = (
    <>
      <Command.Empty
        className={cn(
          "px-3 py-3 text-center text-muted-foreground",
          isMobile ? "chrome-text-sm" : "chrome-text",
        )}
      >
        {t(
          "timezone.noResults",
          "No matches. Try a city name or an offset like GMT+2.",
        )}
      </Command.Empty>
      {search.trim() === "" ? (
        <>
          {(deviceRow || pinned.length > 0) && (
            <Command.Group heading={t("timezone.suggested", "Suggested")}>
              {deviceRow}
              {pinned.map((entry) => renderRow(entry, "pinned", true))}
            </Command.Group>
          )}
          {groups.map((group) => (
            <Command.Group key={group.region} heading={group.label}>
              {group.entries.map((entry) => renderRow(entry, "all"))}
            </Command.Group>
          ))}
        </>
      ) : (
        filtered.map((entry) => renderRow(entry, "all", true))
      )}
    </>
  );

  const trigger = (
    <button
      type="button"
      aria-label={t("timezone.pickerLabel", "Time zone")}
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
      disabled={isMobile ? disabled : undefined}
      className={cn(
        // The same box as the shared text field and select trigger: on
        // Material an outlined field with no fill.
        "chrome-text flex h-(--field-h) w-full items-center gap-2 rounded-(--radius-field) border border-input bg-background px-(--field-px) outline-none transition-[color,box-shadow]",
        "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring",
        "material:border-edge material:bg-transparent material:focus-visible:border-primary",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <span className="truncate">
        {isSystem
          ? t("timezone.deviceZone", "Device time zone")
          : cityLabel(value)}
      </span>
      <span className="chrome-text-xs shrink-0 text-muted-foreground tabular-nums">
        {formatGmtOffset(selectedOffset)}
      </span>
      <ChevronDownIcon className="ms-auto size-4 shrink-0 text-muted-foreground material:size-6" />
    </button>
  );

  if (isMobile) {
    return (
      <>
        {trigger}
        {/* `trapFocus`: the picker is opened from inside the settings drawer,
            whose own focus scope would otherwise pull focus straight back out
            of the search field. */}
        <BottomSheet open={open} onOpenChange={handleOpenChange} trapFocus>
          <Command
            shouldFilter={false}
            value={highlighted}
            onValueChange={setHighlighted}
            label={t("timezone.pickerLabel", "Time zone")}
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              // Sticky headings: with ~400 rows under a thumb, the heading is
              // the only thing telling you where in the list you are.
              "[&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10",
              // The sheet is the panel colour, so the heading that covers the
              // rows scrolling under it is painted in that colour too.
              "[&_[cmdk-group-heading]]:bg-panel [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2",
              "[&_[cmdk-group-heading]]:text-[13px] [&_[cmdk-group-heading]]:leading-[18px] [&_[cmdk-group-heading]]:text-muted-foreground",
              // Material: section labels, 14/20 medium, 24px in.
              "material:[&_[cmdk-group-heading]]:px-6 material:[&_[cmdk-group-heading]]:pt-[18px] material:[&_[cmdk-group-heading]]:pb-[10px] material:[&_[cmdk-group-heading]]:text-[14px] material:[&_[cmdk-group-heading]]:leading-5 material:[&_[cmdk-group-heading]]:font-medium",
            )}
          >
            {/* Material: the title at the start in regular weight, then a
                search bar: a 56px pill one tonal step up, with no outline. */}
            <div className="shrink-0 px-4 pt-1 pb-3 material:pt-0 material:pb-2">
              <p className="chrome-title pb-3 text-center material:px-2 material:text-start material:font-normal">
                {t("timezone.pickerLabel", "Time zone")}
              </p>
              <div className="surface-well flex h-11 items-center gap-2 rounded-(--radius-field) px-4 material:h-14 material:gap-4 material:rounded-full material:bg-surface-high material:shadow-none">
                <SearchIcon className="size-5 shrink-0 text-muted-foreground material:size-6" />
                {/* Not autofocused: the keyboard would cover the list it is
                    meant to narrow. Tapping the field opens it, and the sheet
                    lifts its content above the keyboard. `text-base` keeps iOS
                    from zooming the page in on focus. */}
                <Command.Input
                  ref={inputRef}
                  value={search}
                  onValueChange={handleSearchChange}
                  className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
                  placeholder={t(
                    "timezone.searchPlaceholder",
                    "Search city or GMT offset…",
                  )}
                />
              </div>
            </div>
            <Command.List
              ref={listRef}
              className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 material:px-0"
            >
              {list}
            </Command.List>
          </Command>
        </BottomSheet>
      </>
    );
  }

  return (
    // Modal per the layered-surface contract in components/ui/popover.tsx:
    // the background stays inert while the picker is open.
    <Popover.Root modal open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger asChild disabled={disabled}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={cn(
            "surface-popup z-50 w-[min(21rem,var(--radix-popover-content-available-width))] overflow-hidden rounded-popup text-foreground",
            "animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2",
          )}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          // Escape dismisses only this layer; see the layered-surface
          // contract in components/ui/popover.tsx.
          onEscapeKeyDown={(event) => event.stopPropagation()}
        >
          <Command
            shouldFilter={false}
            value={highlighted}
            onValueChange={setHighlighted}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-muted-foreground"
          >
            <Command.Input
              ref={inputRef}
              value={search}
              onValueChange={handleSearchChange}
              className="chrome-text h-9 w-full border-b border-hairline bg-transparent px-3 outline-none placeholder:text-muted-foreground"
              placeholder={t(
                "timezone.searchPlaceholder",
                "Search city or GMT offset…",
              )}
            />
            <Command.List
              ref={listRef}
              className="no-scrollbar max-h-56 overflow-y-auto overscroll-contain p-1"
            >
              {list}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
