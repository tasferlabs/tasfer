import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useToast, type ToastHandle } from "../../components/Toast";
import type { CalendarUndoEntry } from "./useCalendarUndo";
import type {
  AloneChange,
  AloneKind,
  SeriesScope,
} from "./useOccurrenceActions";

/** Long enough to read the message and pick between three buttons. */
const OFFER_MS = 10_000;
/** The confirmation after one was picked, like other toasts with an Undo. */
const DONE_MS = 6_000;

/** "Moved only this page", and what it says once more of the series follows. */
function message(
  t: TFunction,
  kind: AloneKind,
  isTask: boolean,
  scope: "one" | SeriesScope,
): string {
  switch (`${kind}.${scope}` as const) {
    case "moved.one":
      return isTask
        ? t("calendar.scope.movedOneTask", "Moved only this task")
        : t("calendar.scope.movedOne", "Moved only this page");
    case "moved.following":
      return isTask
        ? t("calendar.scope.movedFollowingTask", "Moved this and later tasks")
        : t("calendar.scope.movedFollowing", "Moved this and later pages");
    case "moved.all":
      return isTask
        ? t("calendar.scope.movedAllTask", "Moved every task")
        : t("calendar.scope.movedAll", "Moved every page");
    case "changed.one":
      return isTask
        ? t("calendar.scope.changedOneTask", "Changed only this task")
        : t("calendar.scope.changedOne", "Changed only this page");
    case "changed.following":
      return isTask
        ? t(
            "calendar.scope.changedFollowingTask",
            "Changed this and later tasks",
          )
        : t("calendar.scope.changedFollowing", "Changed this and later pages");
    case "changed.all":
      return isTask
        ? t("calendar.scope.changedAllTask", "Changed every task")
        : t("calendar.scope.changedAll", "Changed every page");
    case "archived.one":
      return isTask
        ? t("calendar.scope.archivedOneTask", "Archived only this task")
        : t("calendar.scope.archivedOne", "Archived only this page");
    case "archived.following":
      return isTask
        ? t(
            "calendar.scope.archivedFollowingTask",
            "Archived this and later tasks",
          )
        : t(
            "calendar.scope.archivedFollowing",
            "Archived this and later pages",
          );
    case "archived.all":
      return isTask
        ? t("calendar.scope.archivedAllTask", "Archived every task")
        : t("calendar.scope.archivedAll", "Archived every page");
  }
}

/**
 * The toast after a change to one page of a series: it says only that page
 * changed, and offers the same change to the later ones or to all of them.
 * One at a time: a newer change, or an undo, takes the offer away.
 */
export function useScopeToast({
  record,
  drop,
  undoEntry,
}: {
  record: (entry: CalendarUndoEntry) => void;
  drop: (entries: readonly CalendarUndoEntry[]) => void;
  undoEntry: (entry: CalendarUndoEntry) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const openRef = useRef<ToastHandle | null>(null);

  const dismiss = useCallback(() => {
    openRef.current?.dismiss();
    openRef.current = null;
  }, []);

  const offer = useCallback(
    ({ kind, isTask, undo, canFollow, replaces, widen }: AloneChange) => {
      dismiss();
      const undoAction = (entry: CalendarUndoEntry) => ({
        label: t("common.undo", "Undo"),
        onClick: () => void undoEntry(entry),
      });

      const choose = async (scope: SeriesScope) => {
        if (!widen) return;
        // The choices go at once, so a second press cannot land on them. The
        // Undo comes back with the change it undoes.
        handle.update({
          message: message(t, kind, isTask, scope),
          choices: undefined,
          action: undefined,
          duration: null,
        });
        // From here on no newer change may dismiss it half way.
        if (openRef.current === handle) openRef.current = null;
        try {
          const entry = await widen(scope);
          drop(replaces ?? []);
          if (entry) record(entry);
          handle.update({
            action: entry ? undoAction(entry) : undefined,
            duration: DONE_MS,
          });
        } catch (error) {
          console.error("Changing more of a series failed", error);
          handle.update({
            variant: "error",
            message: t(
              "calendar.scope.failed",
              "Couldn't change the rest of the series",
            ),
            duration: DONE_MS,
          });
        }
      };

      const handle = toast({
        message: message(t, kind, isTask, "one"),
        duration: widen ? OFFER_MS : DONE_MS,
        action: undoAction(undo),
        choices: widen && [
          ...(canFollow
            ? [
                {
                  label: t("calendar.scope.following", "From here on"),
                  onClick: () => void choose("following"),
                },
              ]
            : []),
          {
            label: isTask
              ? t("calendar.scope.allTask", "Every task")
              : t("calendar.scope.all", "Every page"),
            onClick: () => void choose("all"),
          },
        ],
      });
      openRef.current = handle;
    },
    [t, toast, dismiss, record, drop, undoEntry],
  );

  return { offer, dismiss };
}
