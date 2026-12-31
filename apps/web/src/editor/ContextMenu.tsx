import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronRight } from "lucide-react";
import { triggerHaptic } from "@/platform/bridge";
import { cn } from "@/lib/utils";
import {
  MENU_PANEL_PADDING,
  MENU_ROW,
  MENU_ROW_ACTIVE,
  MENU_ROW_DISABLED,
  MENU_ROW_ICON,
  MENU_ROW_IDLE,
  POPUP_PANEL,
} from "./menuStyles";

// Same panel as the shared dropdown menu, sized for the editor's menus.
const PANEL_CLASS = cn(
  POPUP_PANEL,
  MENU_PANEL_PADDING,
  "min-w-[170px] mobile:min-w-[220px] max-h-(--radix-popover-content-available-height) overflow-y-auto overscroll-contain pointer-events-auto animate-in fade-in zoom-in-95 duration-100",
);

export interface ContextMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  action?: () => void;
  disabled?: boolean;
  active?: boolean;
  children?: ContextMenuItem[];
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  collisionBoundary?: HTMLElement | null;
  container?: HTMLElement | null;
  hoveredItemId?: string | null;
  /** Opens above the point, clear of the finger, instead of down from it. */
  openedByTouch?: boolean;
}

interface SubmenuProps {
  item: ContextMenuItem;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeChildId: string | null;
  onActivateChild: (id: string | null) => void;
  onClose: () => void;
  isActive: boolean;
  onHover: () => void;
  collisionBoundary?: HTMLElement | null;
  container?: HTMLElement | null;
}

/** Disabled entries are never rendered, so this is also what the keyboard walks. */
const visibleItems = (items: ContextMenuItem[]) =>
  items.filter((item) => !item.disabled);

const isRtl = () =>
  typeof document !== "undefined" && document.documentElement.dir === "rtl";

/** How long a type-select prefix stays live between keystrokes. */
const TYPE_AHEAD_RESET_MS = 1000;

/**
 * Keep the highlighted row visible. A menu taller than the viewport scrolls
 * (`--radix-popover-content-available-height`), so arrow keys and type-select
 * can land on a row that is out of view; hovering already implies visible, so
 * `block: "nearest"` makes that case a no-op.
 */
const useScrollActiveIntoView = (
  panel: React.RefObject<HTMLDivElement | null>,
  activeId: string | null,
) => {
  useEffect(() => {
    if (!activeId) return;
    panel.current
      ?.querySelector(`[data-context-menu-item-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [panel, activeId]);
};

const Submenu: React.FC<SubmenuProps> = ({
  item,
  isOpen,
  onOpenChange,
  activeChildId,
  onActivateChild,
  onClose,
  isActive,
  onHover,
  collisionBoundary,
  container,
}) => {
  const children = visibleItems(item.children ?? []);
  const panelRef = useRef<HTMLDivElement>(null);
  useScrollActiveIntoView(panelRef, activeChildId);

  if (children.length === 0) {
    return null;
  }

  return (
    <Popover.Root open={isOpen} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          data-context-menu-item-id={item.id}
          className={cn(
            MENU_ROW,
            item.disabled
              ? MENU_ROW_DISABLED
              : isOpen
                ? "bg-selected"
                : isActive
                  ? MENU_ROW_ACTIVE
                  : MENU_ROW_IDLE,
          )}
          onMouseEnter={onHover}
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          disabled={item.disabled}
        >
          <span className={MENU_ROW_ICON}>{item.icon}</span>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
          />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Content
          ref={panelRef}
          className={cn(PANEL_CLASS, "z-[51]")}
          side={isRtl() ? "left" : "right"}
          align="start"
          sideOffset={4}
          alignOffset={-4}
          collisionBoundary={collisionBoundary}
          collisionPadding={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {children.map((child) => (
            <button
              key={child.id}
              data-context-menu-item-id={child.id}
              className={cn(
                MENU_ROW,
                activeChildId === child.id ? MENU_ROW_ACTIVE : MENU_ROW_IDLE,
                // The chosen option is marked by weight and a tick, not colour.
                child.active && "font-medium",
              )}
              onClick={() => {
                if (child.action) {
                  child.action();
                  onClose();
                }
              }}
              onMouseEnter={() => onActivateChild(child.id)}
              onMouseDown={(e) => {
                e.preventDefault();
              }}
            >
              <span className={MENU_ROW_ICON}>{child.icon}</span>
              <span className="min-w-0 flex-1 truncate">{child.label}</span>
              {child.active && (
                <Check
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-primary mobile:size-5"
                />
              )}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  items,
  onClose,
  collisionBoundary,
  container,
  hoveredItemId,
  openedByTouch = false,
}) => {
  // Keyboard highlight. Focus deliberately stays on the editor's hidden input —
  // the menu's actions (copy, formatting) act on the live editor selection — so
  // the menu can't be walked by focus. It tracks its own active row instead and
  // reads keys off a capture-phase document listener, the way a native menu
  // grabs the keyboard while it is up. The engine swallows keys meanwhile
  // (`hostMenuCapturing`), so nothing types into the document behind it.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const [activeChildId, setActiveChildId] = useState<string | null>(null);

  // Type-select prefix ("cu" jumps to Cut), held in a ref so accumulating it
  // doesn't re-render the menu — only the row it lands on does.
  const typeAheadRef = useRef<{ prefix: string; timer: number | null }>({
    prefix: "",
    timer: null,
  });

  const resetTypeAhead = useCallback(() => {
    const typeAhead = typeAheadRef.current;
    if (typeAhead.timer !== null) window.clearTimeout(typeAhead.timer);
    typeAhead.timer = null;
    typeAhead.prefix = "";
  }, []);

  // Drop a pending lapse timer when the menu goes away.
  useEffect(() => resetTypeAhead, [resetTypeAhead]);

  const rows = useMemo(() => visibleItems(items), [items]);

  const panelRef = useRef<HTMLDivElement>(null);
  useScrollActiveIntoView(panelRef, activeId);

  useEffect(() => {
    triggerHaptic("medium");
  }, []);

  const closeSubmenu = useCallback(() => {
    setOpenSubmenuId(null);
    setActiveChildId(null);
  }, []);

  const openSubmenu = useCallback((item: ContextMenuItem) => {
    const children = visibleItems(item.children ?? []);
    if (children.length === 0) return false;
    setOpenSubmenuId(item.id);
    setActiveChildId(children[0].id);
    return true;
  }, []);

  useEffect(() => {
    if (rows.length === 0) return;

    const step = (
      list: ContextMenuItem[],
      current: string | null,
      delta: number,
    ) => {
      const index = list.findIndex((entry) => entry.id === current);
      if (index === -1) return delta > 0 ? list[0] : list[list.length - 1];
      return list[(index + delta + list.length) % list.length];
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const openItem = openSubmenuId
        ? rows.find((item) => item.id === openSubmenuId)
        : undefined;
      const children = visibleItems(openItem?.children ?? []);
      const inSubmenu = children.length > 0;
      // In RTL the submenu opens on the left, so the chord that dives into it
      // flips with it.
      const diveKey = isRtl() ? "ArrowLeft" : "ArrowRight";
      const backKey = isRtl() ? "ArrowRight" : "ArrowLeft";

      const handled = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      // Type-select, as a native menu does: the typed prefix jumps to the first
      // row whose label starts with it, and lapses after a pause. A bare space
      // still invokes; once a prefix is live it belongs to the search instead,
      // so multi-word labels ("Select All") stay reachable.
      const isTypeSelect =
        event.key.length === 1 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        (event.key !== " " || typeAheadRef.current.prefix.length > 0);

      if (isTypeSelect) {
        handled();
        const typeAhead = typeAheadRef.current;
        if (typeAhead.timer !== null) window.clearTimeout(typeAhead.timer);
        typeAhead.timer = window.setTimeout(resetTypeAhead, TYPE_AHEAD_RESET_MS);
        typeAhead.prefix += event.key;

        const prefix = typeAhead.prefix.toLocaleLowerCase();
        const list = inSubmenu ? children : rows;
        const match = list.find((entry) =>
          entry.label.toLocaleLowerCase().startsWith(prefix),
        );
        if (match) {
          if (inSubmenu) setActiveChildId(match.id);
          else setActiveId(match.id);
        }
        return;
      }

      // Anything else ends the search — the next character starts a fresh one.
      resetTypeAhead();

      switch (event.key) {
        case "ArrowDown":
        case "ArrowUp": {
          handled();
          const delta = event.key === "ArrowDown" ? 1 : -1;
          if (inSubmenu) {
            setActiveChildId(step(children, activeChildId, delta).id);
          } else {
            setActiveId(step(rows, activeId, delta).id);
          }
          return;
        }
        case "Home":
        case "End": {
          handled();
          const list = inSubmenu ? children : rows;
          const target = event.key === "Home" ? list[0] : list[list.length - 1];
          if (inSubmenu) setActiveChildId(target.id);
          else setActiveId(target.id);
          return;
        }
        case diveKey: {
          if (inSubmenu) return;
          const item = rows.find((entry) => entry.id === activeId);
          if (item && openSubmenu(item)) handled();
          return;
        }
        case backKey: {
          if (!inSubmenu) return;
          handled();
          closeSubmenu();
          return;
        }
        case "Enter":
        case " ": {
          handled();
          if (inSubmenu) {
            const child = children.find((entry) => entry.id === activeChildId);
            child?.action?.();
            if (child) onClose();
            return;
          }
          const item = rows.find((entry) => entry.id === activeId);
          if (!item) return;
          if (openSubmenu(item)) return;
          item.action?.();
          onClose();
          return;
        }
        case "Escape": {
          handled();
          if (inSubmenu) closeSubmenu();
          else onClose();
          return;
        }
        case "Tab": {
          handled();
          onClose();
          return;
        }
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [
    rows,
    activeId,
    activeChildId,
    openSubmenuId,
    openSubmenu,
    closeSubmenu,
    resetTypeAhead,
    onClose,
  ]);

  if (rows.length === 0) {
    return null;
  }

  return (
    <Popover.Root open={true} onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor
        style={{
          position: "fixed",
          left: `${x}px`,
          top: `${y}px`,
          width: 1,
          height: 1,
        }}
      />
      <Popover.Portal container={container}>
        <Popover.Content
          ref={panelRef}
          className={cn(PANEL_CLASS, "z-50")}
          side={openedByTouch ? "top" : "bottom"}
          align="start"
          sideOffset={openedByTouch ? 5 : 1}
          collisionBoundary={collisionBoundary}
          collisionPadding={10}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {rows.map((item) => {
            // The touch long-press drag reports its own hover; the keyboard
            // highlight is the same row state, so either source lights a row.
            const isActive = hoveredItemId === item.id || activeId === item.id;

            if (item.children && item.children.length > 0) {
              return (
                <Submenu
                  key={item.id}
                  item={item}
                  isOpen={openSubmenuId === item.id}
                  onOpenChange={(open) => {
                    // Pointer-opened: highlight the trigger row but preselect no
                    // child — the keyboard path (openSubmenu) is what lands on
                    // the first one.
                    setActiveId(item.id);
                    setActiveChildId(null);
                    setOpenSubmenuId(open ? item.id : null);
                  }}
                  activeChildId={activeChildId}
                  onActivateChild={setActiveChildId}
                  onClose={onClose}
                  isActive={isActive}
                  onHover={() => {
                    setActiveId(item.id);
                    if (openSubmenuId !== item.id) closeSubmenu();
                  }}
                  collisionBoundary={collisionBoundary}
                  container={container}
                />
              );
            }

            return (
              <button
                key={item.id}
                data-context-menu-item-id={item.id}
                className={cn(
                  MENU_ROW,
                  isActive ? MENU_ROW_ACTIVE : MENU_ROW_IDLE,
                )}
                onClick={() => {
                  if (item.action) {
                    item.action();
                    onClose();
                  }
                }}
                onMouseEnter={() => {
                  setActiveId(item.id);
                  closeSubmenu();
                }}
                onMouseDown={(e) => {
                  // Prevent button from taking focus away from hidden input
                  e.preventDefault();
                }}
              >
                <span className={MENU_ROW_ICON}>{item.icon}</span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
