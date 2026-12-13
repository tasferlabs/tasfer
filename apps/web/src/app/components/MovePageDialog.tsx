import { PagePicker } from "@/components/PagePicker";
import { Button } from "@/components/ui/button";
import { SpaceSelect } from "./SpaceSelect";
import { forkPageToSpace, movePageAcrossSpaces } from "@/lib/spaceMove";
import { useQueryClient } from "@tanstack/react-query";
import { GitFork, MoveRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { PopoverButton } from "@/components/ui/popover-button";
import { type ISearchPage, useMovePage } from "../api/pages.api";
import useMobileLayout from "../hooks/useMobileLayout";
import { DialogField, ResponsiveDialog } from "./PageDialogShell";
import { useToast } from "./Toast";

interface MovePageDialogProps {
  /**
   * The pages to move, in the order they should land. More than one comes
   * from a sidebar multi-selection; they always share a space.
   */
  pages: { id: string; parentId: string | null }[];
  sourceSpaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MovePageDialog({
  pages,
  sourceSpaceId,
  open,
  onOpenChange,
}: MovePageDialogProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { id: currentPageId } = useParams<{ id: string }>();
  const [selectedSpaceId, setSelectedSpaceId] = useState(sourceSpaceId);
  const [selectedParent, setSelectedParent] = useState<ISearchPage | null>(
    null,
  );
  const [isMovingAcrossSpaces, setIsMovingAcrossSpaces] = useState(false);
  const [isForking, setIsForking] = useState(false);

  const { mutateAsync: movePage, isPending: isMovingWithinSpace } =
    useMovePage();
  const isMoving = isMovingWithinSpace || isMovingAcrossSpaces;
  const isWorking = isMoving || isForking;
  const selectedParentId = selectedParent?.id ?? null;
  const count = pages.length;
  // Nothing to do only when every page is already sitting exactly there.
  const isSamePosition =
    selectedSpaceId === sourceSpaceId &&
    pages.every((p) => p.parentId === selectedParentId);

  useEffect(() => {
    if (!open) return;
    setSelectedSpaceId(sourceSpaceId);
    setSelectedParent(null);
  }, [open, sourceSpaceId]);

  function handleSpaceChange(spaceId: string) {
    setSelectedSpaceId(spaceId);
    setSelectedParent(null);
  }

  async function handleMove() {
    if (!selectedSpaceId || isSamePosition || isWorking) return;

    try {
      // One at a time, so a batch lands in the order it was listed: each move
      // appends to the end of the destination's children.
      if (selectedSpaceId === sourceSpaceId) {
        for (const page of pages) {
          await movePage({
            id: page.id,
            parentId: selectedParentId,
          });
        }
      } else {
        setIsMovingAcrossSpaces(true);
        for (const page of pages) {
          const { idMap } = await movePageAcrossSpaces(
            page.id,
            selectedSpaceId,
            { targetParentId: selectedParentId },
          );
          // The open page may have been inside this subtree: it now has a new
          // id, so follow it rather than leaving the editor on a dead route.
          if (currentPageId && idMap.has(currentPageId)) {
            navigate(`/page/${idMap.get(currentPageId)}`);
          }
        }
        queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
      }

      queryClient.invalidateQueries({ queryKey: ["pages"] });
      queryClient.invalidateQueries({ queryKey: ["page"] });
      toast.success(t("page.moveDone", "Moved"));
      onOpenChange(false);
    } catch (error) {
      console.error("[MovePageDialog] move failed", error);
      toast.error(t("page.moveFailed", "Move failed"));
    } finally {
      setIsMovingAcrossSpaces(false);
    }
  }

  async function handleFork() {
    if (!selectedSpaceId || isWorking) return;

    setIsForking(true);
    try {
      let firstNewRootId: string | null = null;
      for (const page of pages) {
        const { newRootId } = await forkPageToSpace(page.id, selectedSpaceId, {
          targetParentId: selectedParentId,
        });
        if (newRootId) {
          queryClient.invalidateQueries({ queryKey: ["page", newRootId] });
          firstNewRootId ??= newRootId;
        }
      }

      queryClient.invalidateQueries({ queryKey: ["pages"] });
      // A batch has no one copy to land on, so the first stands for the rest.
      if (firstNewRootId) navigate(`/page/${firstNewRootId}`);
      toast.success(
        t("page.forkPagesDone", {
          count,
          defaultValue_one: "Page forked",
          defaultValue_other: "{{count, number}} pages forked",
        }),
      );
      onOpenChange(false);
    } catch (error) {
      console.error("[MovePageDialog] fork failed", error);
      toast.error(t("page.forkFailed", "Fork failed"));
    } finally {
      setIsForking(false);
    }
  }

  const { isMobile } = useMobileLayout();
  const title = t("page.movePages", {
    count,
    defaultValue_one: "Move page",
    defaultValue_other: "Move pages",
  });

  // Desktop only: the list behind the split button's arrow.
  const actionRow =
    "w-full justify-start gap-2 rounded-(--radius-control-sm) px-2 font-normal hover:bg-hover focus-visible:bg-hover";
  const actions = (
    <div className="grid gap-0.5">
      <Button
        onClick={handleMove}
        disabled={isSamePosition || isWorking}
        loading={isMoving}
        variant="unstyled"
        className={actionRow}
      >
        <MoveRight className="text-muted-foreground rtl:rotate-180" />
        <span>{title}</span>
      </Button>

      <Button
        onClick={handleFork}
        disabled={isWorking}
        loading={isForking}
        variant="unstyled"
        className={actionRow}
      >
        <GitFork className="text-muted-foreground" />
        <span>{t("page.fork", "Fork")}</span>
      </Button>
    </div>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={t("page.movePagesDescription", {
        count,
        defaultValue_one:
          "Choose a space and, optionally, a parent page. Sub-pages move with it.",
        defaultValue_other:
          "Choose a space and, optionally, a parent page. Sub-pages move with them.",
      })}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={isWorking}
          >
            {t("common.cancel", "Cancel")}
          </Button>
          <PopoverButton
            content={actions}
            contentProps={{
              className: "w-44 gap-0 p-1",
              sideOffset: 6,
            }}
            disabled={isWorking}
            // The drawn split button: a 26px arrow part, 1px off the label.
            className="ms-px w-[26px] px-0! [&_svg]:size-[13px]!"
            popoverTriggerLabel={t("common.actions", "Actions")}
            primaryAction={{
              onClick: handleMove,
              disabled: isWorking || isSamePosition,
              loading: isMoving,
            }}
          >
            {t("common.move", "Move")}
          </PopoverButton>
        </>
      }
      sheetAction={
        <Button
          onClick={handleMove}
          disabled={isWorking || isSamePosition}
          loading={isMoving}
        >
          {t("common.move", "Move")}
        </Button>
      }
      sheetFooter={
        <Button
          variant="secondary"
          size="lg"
          onClick={handleFork}
          disabled={isWorking}
          loading={isForking}
        >
          {t("page.fork", "Fork")}
        </Button>
      }
      // Material: a full-screen dialog, with Move as the text button in its
      // bar. Apple keeps the bottom sheet.
      fullScreen
    >
      <DialogField label={t("space.space", "Space")}>
        <SpaceSelect
          value={selectedSpaceId}
          onChange={handleSpaceChange}
          variant={isMobile ? "list" : "select"}
          // Material: the list's rows start with a radio button.
          className="w-full"
          aria-label={t("space.space", "Space")}
        />
      </DialogField>

      {/* Phone: the note sits right under its card. Desktop: it is one more
          item of the dialog, a full gap below the field. */}
      <div className="flex flex-col gap-3.5 mobile:gap-2 material:gap-3">
        <DialogField
          label={t("page.parentPageOptional", "Parent page (optional)")}
        >
          <PagePicker
            variant={isMobile ? "list" : "select"}
            spaceId={selectedSpaceId}
            value={selectedParent}
            onChange={setSelectedParent}
            excludeIds={
              selectedSpaceId === sourceSpaceId
                ? pages.map((p) => p.id)
                : undefined
            }
            showNoneOption
            noneLabel={t("page.spaceRoot", "Space root (no parent)")}
          />
        </DialogField>

        <p className="text-[12px] leading-[1.45] text-muted-foreground mobile:px-4 mobile:text-[13px] mobile:leading-[18px] material:text-[12px] material:leading-4">
          {t(
            "page.copyStartsFresh",
            "Forking a page, or moving it into another space, starts it fresh: the content comes along, but its version history stays behind.",
          )}
        </p>
      </div>
    </ResponsiveDialog>
  );
}
