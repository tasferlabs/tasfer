import { useDroppable, useDndContext } from "@dnd-kit/core";
import clsx from "clsx";
import type { CSSProperties } from "react";
import style from "./PagesLinks.module.css";
import PagesLinks, { type IParentsStack } from "./PagesLinks";

export function PagesArea({
  className,
  parentId = null,
  spaceId,
  parentsStack = [],
  handleAdd = () => {},
  isCreating = false,
  color,
}: {
  className?: string;
  parentId?: string | null;
  spaceId?: string;
  parentsStack?: IParentsStack;
  handleAdd?: () => void;
  isCreating?: boolean;
  color?: string | null;
}) {
  const { active } = useDndContext();

  // Check if this pages area should be disabled
  const isInvalidTarget = () => {
    if (!active) return false;

    const activeId = active.id as string;

    // Can't drop into itself
    if (activeId === parentId) return true;

    // Check if any parent in the stack is the dragged item (would create circular reference)
    if (parentsStack.some((parent) => parent.id === activeId)) return true;

    return false;
  };

  const disabled = isInvalidTarget();

  const { isOver, setNodeRef } = useDroppable({
    id: `pages-area-${spaceId || "default"}-${parentId || "root"}`,
    disabled,
    data: {
      type: "pages-area",
      parentId,
      accepts: ["pageLink"],
      parentsStack,
      spaceId,
    },
  });

  return (
    <div
      className={clsx(
        style.pagesList,
        parentId === null && style.pagesListRoot,
        isOver && !disabled && style.pagesListOver,
        className,
      )}
      // How deep this list sits in the tree; its rows indent by it.
      style={{ "--depth": parentsStack.length } as CSSProperties}
      ref={setNodeRef}
    >
      <PagesLinks
        parentId={parentId}
        spaceId={spaceId}
        parentsStack={parentsStack}
        handleAdd={handleAdd}
        isCreating={isCreating}
        color={color}
      />
    </div>
  );
}
