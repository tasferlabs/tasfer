import { ChevronsUpDown, PencilLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDatePreferred } from "@/lib/dateTimePreferences";
import { cn } from "@/lib/utils";
import type { SeriesScope } from "./useOccurrenceActions";
import { zonedWallDate } from "./utils";
import style from "./CalendarPage.module.css";

/**
 * "Changes apply to", for a page still in its series: which of its pages the
 * next change in the panel covers. A line in the popover's series card, or a
 * row of the phone's sheet.
 */
export function ScopeMenu({
  scope,
  canFollow,
  isTask,
  startsAt,
  onPickOne,
  onPick,
  row,
}: {
  scope: SeriesScope;
  /** Off on the series' first page, where it would mean every page. */
  canFollow: boolean;
  isTask: boolean;
  /** When this page is, to say which one "only this" and "from here" mean. */
  startsAt: string;
  /** Only this page: takes it out of its series at once. */
  onPickOne: () => void;
  onPick: (scope: SeriesScope) => void;
  /** Drawn as a row of the phone's sheet, with that row's classes. */
  row?: { iconClassName: string; valueClassName: string };
}) {
  const { t } = useTranslation();
  const date = formatDatePreferred(zonedWallDate(startsAt), {
    month: "short",
    day: "numeric",
  });
  const label = t("calendar.scope.label", "Changes apply to");
  const names = {
    one: isTask
      ? t("calendar.scope.oneTask", "Only this task")
      : t("calendar.scope.one", "Only this page"),
    following: t("calendar.scope.following", "From here on"),
    all: isTask
      ? t("calendar.scope.allTask", "Every task")
      : t("calendar.scope.all", "Every page"),
  };
  const choices: { value: "one" | SeriesScope; hint?: string }[] = [
    { value: "one", hint: date },
    ...(canFollow
      ? [
          {
            value: "following" as const,
            hint: t("calendar.scope.dateAndLater", "{{date}} and later", {
              date,
              interpolation: { escapeValue: false },
            }),
          },
        ]
      : []),
    { value: "all" },
  ];

  return (
    <DropdownMenu>
      {row ? (
        <DropdownMenuTrigger asChild>
          <button type="button" className="list-row">
            <PencilLine className={row.iconClassName} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span
              className={cn(
                row.valueClassName,
                "shrink-0 text-muted-foreground",
              )}
            >
              {names[scope]}
            </span>
            <ChevronsUpDown
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
          </button>
        </DropdownMenuTrigger>
      ) : (
        <div className={style.scopeLine}>
          <span aria-hidden>{label}</span>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={style.scopeButton}
              aria-label={`${label}: ${names[scope]}`}
            >
              {names[scope]}
              <ChevronsUpDown aria-hidden />
            </button>
          </DropdownMenuTrigger>
        </div>
      )}
      <DropdownMenuContent align={row ? "end" : "start"} className="min-w-64">
        <DropdownMenuRadioGroup
          value={scope}
          onValueChange={(value) => {
            if (value === "one") onPickOne();
            else onPick(value as SeriesScope);
          }}
        >
          {choices.map(({ value, hint }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <span className="flex-1">{names[value]}</span>
              {hint && (
                <span className="ps-4 text-muted-foreground tabular-nums">
                  {hint}
                </span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
