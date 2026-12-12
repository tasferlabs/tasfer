import { Fragment, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Box, Check, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ISearchPage } from "../api/pages.api";
import type { ISpace } from "../api/spaces.api";
import usePhoneLook from "../hooks/usePhoneLook";
import { DraftTagPicker, parentOf } from "../pages/CalendarPage/DraftTagPicker";
import { TitlePreview } from "../TitlePreview";
import { PhoneSheet } from "./PageDialogShell";

interface NewPageSpaceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** In the order the spaces screen lists them. */
  spaces: ISpace[];
  /**
   * The space the page goes in, when that is already known: the one on
   * screen, or the only one there is. The sheet then skips the spaces and
   * opens on this space's pages.
   */
  spaceId?: string | null;
  /** `parentId` is the page that will hold the new one, or null for the space's top level. */
  onSelect: (spaceId: string, parentId: string | null) => void;
}

/**
 * Asks where a new page goes. The phone's new-page button opens it.
 *
 * Two steps: a tap on a space, then that space's pages one level at a time.
 * A tap on a page opens it, the back arrow goes up a level (and from the top
 * level back to the spaces), and the check button ("Create here" on Material)
 * makes the page in the level on screen. With `spaceId` the first step is
 * left out, and the top level has a close button in place of the arrow.
 */
export function NewPageSpaceSheet({
  open,
  onOpenChange,
  spaces,
  spaceId: knownSpaceId = null,
  onSelect,
}: NewPageSpaceSheetProps) {
  const { t } = useTranslation();
  const material = usePhoneLook() === "material";
  const createHere = t("page.newPageCreateHere", "Create here");
  // The space tapped in the first step; unused when the space is known.
  const [pickedSpaceId, setPickedSpaceId] = useState<string | null>(null);
  // The page whose sub-pages are on screen; null at the space's top level.
  const [parent, setParent] = useState<ISearchPage | null>(null);

  // Every opening starts from the top. Before paint, so the level the last
  // page was made in is never shown on the way in.
  useLayoutEffect(() => {
    if (!open) return;
    setPickedSpaceId(null);
    setParent(null);
  }, [open]);

  // A space archived on another device while the sheet is open drops out of
  // the list, and the sheet falls back to the spaces.
  const space = spaces.find((s) => s.id === (knownSpaceId ?? pickedSpaceId));
  // Whether the arrow has somewhere to go: up a level, or back to the spaces.
  const canGoBack = !!space && (!!parent || !knownSpaceId);
  const spaceName = (s: ISpace) => s.name || t("common.untitled", "Untitled");

  // Where "here" is: the space, then the pages opened on the way down. A long
  // way keeps its two ends, so the level on screen is always named.
  const trail = parent
    ? [
        ...(parent.path ?? []),
        { id: parent.id, title: parent.title ?? "", titleMd: parent.titleMd },
      ]
    : [];
  const shown = trail.length > 2 ? [null, trail[trail.length - 1]] : trail;
  const separator = (
    <ChevronRight
      aria-hidden
      className="size-3 shrink-0 opacity-50 rtl:-scale-x-100"
    />
  );

  // One sheet for both steps, so stepping does not close and reopen it.
  return (
    <PhoneSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("page.newPage", "New page")}
      description={
        !space ? (
          t("page.newPageChooseSpace", "Choose the space to put it in.")
        ) : (
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 shrink truncate">{spaceName(space)}</span>
            {shown.map((segment) =>
              segment ? (
                <Fragment key={segment.id}>
                  {separator}
                  <span className="min-w-0 shrink truncate">
                    <TitlePreview
                      title={segment.title}
                      titleMd={segment.titleMd ?? undefined}
                      mathFontSize={13}
                    />
                  </span>
                </Fragment>
              ) : (
                <Fragment key="more">
                  {separator}
                  <span className="shrink-0">…</span>
                </Fragment>
              ),
            )}
          </span>
        )
      }
      leading={canGoBack ? "back" : "close"}
      onClose={
        canGoBack
          ? () => {
              if (parent) setParent(parentOf(parent));
              else setPickedSpaceId(null);
            }
          : undefined
      }
      action={
        space && (
          // Glass: a round check button, named for screen readers only.
          // Material: a sheet's action is a text button, so it keeps its words.
          <Button
            size={material ? "default" : "icon"}
            aria-label={material ? undefined : createHere}
            className={material ? undefined : "px-0!"}
            onClick={() => onSelect(space.id, parent?.id ?? null)}
          >
            {material ? createHere : <Check aria-hidden />}
          </Button>
        )
      }
    >
      {/* Long lists scroll inside the sheet, under its title. */}
      <div className="max-h-[50dvh] overflow-y-auto rounded-card">
        {space ? (
          <DraftTagPicker
            full
            spaceId={space.id}
            value={parent}
            onChange={setParent}
          />
        ) : (
          <div className="list-card">
            {spaces.map((s) => (
              <button
                key={s.id}
                type="button"
                data-icon
                className="list-row"
                onClick={() => {
                  setPickedSpaceId(s.id);
                  setParent(null);
                }}
              >
                <Box aria-hidden />
                <span className="min-w-0 flex-1 truncate text-start">
                  {spaceName(s)}
                </span>
                {/* Material rows carry no chevron. */}
                <span className="text-muted-foreground/60 material:hidden">
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 rtl:-scale-x-100"
                  />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </PhoneSheet>
  );
}
